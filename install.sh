#!/usr/bin/env bash
# GRE Tunnel Manager - نصب‌کننده
set -euo pipefail

SRC_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
LIB_DIR=${LIB_DIR:-/usr/local/lib/gre-manager}
BIN_DIR=${BIN_DIR:-/usr/local/bin}
ETC_DIR=${ETC_DIR:-/etc/gre-manager}
LOG_DIR=${LOG_DIR:-/var/log/gre-manager}
ASSUME_YES=0
SKIP_DEPS=0
WITH_WEB=0

for arg in "$@"; do
    case $arg in
        -y|--yes) ASSUME_YES=1 ;;
        --no-deps) SKIP_DEPS=1 ;;
        --with-web) WITH_WEB=1 ;;
        -h|--help)
            cat <<'EOF'
نصب GRE Tunnel Manager
  -y, --yes     بدون پرسش
  --no-deps     نصب پیش‌نیازها انجام نشود
  --with-web    وب‌پنل هم نصب و راه‌اندازی شود (به Node.js 20+ نیاز دارد)
EOF
            exit 0 ;;
    esac
done

say() { printf '%s\n' "$*"; }
ok()  { printf '\033[32m[OK]\033[0m %s\n' "$*"; }
warn(){ printf '\033[33m[WARN]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }

[[ ${EUID} -eq 0 ]] || die "نصب باید با root اجرا شود: sudo bash install.sh"
[[ -f "$SRC_DIR/gre-manager" ]] || die "فایل gre-manager کنار install.sh پیدا نشد."
command -v bash >/dev/null || die "bash لازم است."

install_deps() {
    (( SKIP_DEPS )) && return 0
    local missing=()
    local c
    for c in jq curl ip iptables tar gzip flock; do
        command -v "$c" >/dev/null 2>&1 || missing+=("$c")
    done
    ((${#missing[@]})) || { ok "پیش‌نیازها موجودند."; return 0; }
    say "پیش‌نیازهای غایب: ${missing[*]}"
    if command -v apt-get >/dev/null 2>&1; then
        export DEBIAN_FRONTEND=noninteractive
        apt-get update -qq || warn "apt-get update با هشدار تمام شد."
        apt-get install -y -qq jq curl iproute2 iptables tar gzip util-linux ca-certificates || \
            die "نصب پیش‌نیازها ناموفق بود. دستی نصب کنید: jq curl iproute2 iptables"
    elif command -v dnf >/dev/null 2>&1; then
        dnf install -y jq curl iproute iptables tar gzip util-linux || die "نصب پیش‌نیازها ناموفق بود."
    elif command -v yum >/dev/null 2>&1; then
        yum install -y jq curl iproute iptables tar gzip util-linux || die "نصب پیش‌نیازها ناموفق بود."
    else
        die "مدیر بسته ناشناخته؛ jq، curl، iproute2 و iptables را دستی نصب کنید."
    fi
    for c in jq curl ip; do
        command -v "$c" >/dev/null 2>&1 || die "پس از نصب هم $c یافت نشد."
    done
}

install_files() {
    mkdir -p "$LIB_DIR" "$ETC_DIR/tunnels" "$ETC_DIR/state" "$ETC_DIR/xui/panels" \
        "$ETC_DIR/xui/inbounds" "$ETC_DIR/xui/outbounds" "$ETC_DIR/xui/mappings" \
        "$ETC_DIR/xui/cookies" "$ETC_DIR/backups" "$ETC_DIR/remote" "$LOG_DIR"
    chmod 700 "$ETC_DIR" "$ETC_DIR/xui" "$ETC_DIR/xui/panels" "$ETC_DIR/xui/cookies" "$ETC_DIR/remote"
    chmod 700 "$LOG_DIR" 2>/dev/null || true

    # انتقال اتمیک فایل‌ها: ابتدا در مسیر موقت، سپس جایگزینی
    local tmp="$LIB_DIR.new.$$"
    rm -rf "$tmp"
    mkdir -p "$tmp"
    cp -a "$SRC_DIR/gre-manager" "$SRC_DIR/VERSION" "$SRC_DIR/core" "$SRC_DIR/modules" \
          "$SRC_DIR/install.sh" "$SRC_DIR/update.sh" "$SRC_DIR/uninstall.sh" \
          "$SRC_DIR/remote-install.sh" "$tmp/"
    if [[ -f "$SRC_DIR/README.md" ]]; then
        cp -a "$SRC_DIR/README.md" "$tmp/"
    fi
    # منبع وب‌پنل همراه CLI نصب می‌شود تا «gre-manager web install» در دسترس باشد
    if [[ -d "$SRC_DIR/web" ]]; then
        mkdir -p "$tmp/web"
        tar -C "$SRC_DIR/web" --exclude=./node_modules --exclude=./dist -cf - . 2>/dev/null | \
            tar -C "$tmp/web" -xf - || die "کپی منبع وب‌پنل ناموفق بود."
    fi
    chmod +x "$tmp/gre-manager" "$tmp/install.sh" "$tmp/update.sh" "$tmp/uninstall.sh" "$tmp/remote-install.sh"
    chmod -R go-w "$tmp"

    # نگه‌داشتن نسخه قبلی برای بازگشت سریع
    if [[ -d $LIB_DIR ]]; then
        rm -rf "$LIB_DIR.prev"
        mv "$LIB_DIR" "$LIB_DIR.prev"
    fi
    mv "$tmp" "$LIB_DIR"
    ln -sfn "$LIB_DIR/gre-manager" "$BIN_DIR/gre-manager"
    chmod 755 "$BIN_DIR/gre-manager" 2>/dev/null || true
    ok "فایل‌ها در $LIB_DIR نصب شدند."
}

init_config() {
    if [[ ! -f $ETC_DIR/config.json ]]; then
        jq -n '{version:1, range:"10.10.0.0/16", mtu:1390, ttl:64, ping_count:3,
                backup_keep:10, log_level:"info", install_source:"",
                xray_protocol_pref:"auto", firewall_auto:true,
                created_at:(now|todate)}' >"$ETC_DIR/config.json"
        chmod 600 "$ETC_DIR/config.json"
        ok "تنظیمات پیش‌فرض ساخته شد."
    else
        ok "تنظیمات قبلی حفظ شد."
    fi
    if [[ ! -f $ETC_DIR/state/allocations.json ]]; then
        printf '%s\n' '{"version":1,"range":"10.10.0.0/16","allocations":{},"released":[]}' \
            >"$ETC_DIR/state/allocations.json"
        chmod 600 "$ETC_DIR/state/allocations.json"
    fi
}

verify_install() {
    "$BIN_DIR/gre-manager" version >/dev/null || die "اجرای gre-manager ناموفق بود."
    "$BIN_DIR/gre-manager" settings >/dev/null || die "خواندن تنظیمات ناموفق بود."
    local v
    v=$("$BIN_DIR/gre-manager" version)
    ok "نصب تأیید شد: $v"
}

main() {
    say "==> نصب GRE Tunnel Manager"
    install_deps
    install_files
    init_config
    verify_install
    if (( WITH_WEB )); then
        say "==> نصب وب‌پنل"
        if [[ -f $LIB_DIR/web/install.sh ]]; then
            APP_DIR=${WEB_APP_DIR:-/opt/gre-manager/web} bash "$LIB_DIR/web/install.sh" install || \
                warn "نصب وب‌پنل ناموفق بود؛ CLI سالم است. بعداً: sudo gre-manager web install"
        else
            warn "منبع وب‌پنل در بسته نیست؛ از نصب وب صرف‌نظر شد."
        fi
    fi

    say ""
    ok "نصب کامل شد."
    say "دستور اجرا: sudo gre-manager"
    say "داده‌ها: $ETC_DIR | لاگ: $LOG_DIR"
    if [[ -t 1 && $ASSUME_YES -eq 0 ]]; then
        read -r -p "منو همین حالا باز شود؟ [y/N]: " ans || ans=n
        [[ ${ans,,} == y* ]] && exec "$BIN_DIR/gre-manager" menu
    fi
}

main
