#!/usr/bin/env bash
# GRE Tunnel Manager - حذف نصب
set -euo pipefail

LIB_DIR=${LIB_DIR:-/usr/local/lib/gre-manager}
BIN_DIR=${BIN_DIR:-/usr/local/bin}
ETC_DIR=${ETC_DIR:-/etc/gre-manager}
SYSCTL_FILE=${SYSCTL_FILE:-/etc/sysctl.d/99-gre-manager.conf}

say() { printf '%s\n' "$*"; }
ok()  { printf '\033[32m[OK]\033[0m %s\n' "$*"; }
warn(){ printf '\033[33m[WARN]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }

PURGE=0
YES=0
for arg in "$@"; do
    case $arg in
        --purge) PURGE=1 ;;
        -y|--yes) YES=1 ;;
        -h|--help) say "استفاده: uninstall.sh [--purge] [-y]"; exit 0 ;;
    esac
done

[[ ${EUID} -eq 0 ]] || die "حذف نصب باید با root اجرا شود."

if (( ! YES )); then
    warn "این عملیات تونل‌های ساخته‌شده را متوقف و سرویس‌ها را حذف می‌کند."
    read -r -p "ادامه می‌دهید؟ [y/N]: " ans || ans=n
    [[ ${ans,,} == y* ]] || { say "لغو شد."; exit 0; }
fi

# توقف تونل‌ها بر اساس رکوردهای خودمان
if [[ -d $ETC_DIR/tunnels ]]; then
    for f in "$ETC_DIR/tunnels"/*.json; do
        [[ -e $f ]] || continue
        name=$(basename "$f" .json)
        iface=$(jq -r .interface "$f" 2>/dev/null || true)
        if [[ -n $iface ]]; then
            ip link del "$iface" >/dev/null 2>&1 || true
        fi
        if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
            systemctl stop "gre-$name.service" >/dev/null 2>&1 || true
            systemctl disable "gre-$name.service" >/dev/null 2>&1 || true
        fi
        rm -f "/etc/systemd/system/gre-$name.service"
        say "تونل $name متوقف شد."
    done
    if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
        systemctl daemon-reload >/dev/null 2>&1 || true
    fi
fi

rm -f "$BIN_DIR/gre-manager"
rm -rf "$LIB_DIR.prev"
if (( PURGE )); then
    rm -rf "$LIB_DIR" "$ETC_DIR" "$SYSCTL_FILE"
    ok "کتابخانه، داده‌ها و تنظیمات sysctl حذف شدند."
else
    rm -rf "$LIB_DIR"
    ok "کتابخانه حذف شد؛ داده‌ها در $ETC_DIR باقی ماندند (برای حذف کامل: --purge)."
fi
ok "حذف نصب کامل شد."
