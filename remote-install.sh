#!/usr/bin/env bash
# GRE Tunnel Manager - نصب‌کننده سمت سرور خارجی (اجرای تک‌خطی)
#
# نمونه استفاده (روی سرور خارجی):
#   curl -fsSL https://example.com/gre-manager/remote-install.sh | \
#     bash -s -- --name gre-de --iran-ip 203.0.113.5 \
#                --iran-gre 10.10.0.1 --foreign-gre 10.10.0.2
#
# گزینه‌ها:
#   --name <name>          نام تونل (همان نام سمت ایران)
#   --iran-ip <ip>         IP عمومی سرور ایران
#   --iran-gre <ip>        IP تونل در سمت ایران
#   --foreign-gre <ip>     IP تونل در سمت خارجی
#   --own-ip <ip>          IP عمومی همین سرور (پیش‌فرض: تشخیص خودکار)
#   --key <n>              کلید GRE (همان مقدار سمت ایران)
#   --mtu <n>              MTU (پیش‌فرض 1390)
#   --ttl <n>              TTL (پیش‌فرض 64)
#   --status               وضعیت تونل
#   --down                 حذف interface و توقف سرویس
#   --uninstall            حذف کامل (interface + سرویس + فایل‌ها)
set -euo pipefail

REMOTE_LIB=${GM_REMOTE_LIB:-/usr/local/lib/gre-manager-remote}
REMOTE_UNIT_DIR=${GM_REMOTE_UNIT_DIR:-/etc/systemd/system}

say()  { printf '%s\n' "$*"; }
ok()   { printf '\033[32m[OK]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[WARN]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
    sed -n '7,24p' "$0" 2>/dev/null || say "استفاده: remote-install.sh --name <name> --iran-ip <ip> --iran-gre <ip> --foreign-gre <ip>"
}

# ---------- اعتبارسنجی ----------
v_ipv4() {
    [[ $1 =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || return 1
    local o
    for o in "${BASH_REMATCH[@]:1}"; do
        (( 10#$o <= 255 )) || return 1
    done
}

v_name() { [[ $1 =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]{0,30}$ ]]; }

remote_iface_name() {
    local suffix=${1#gre-}
    suffix=${suffix//[^a-z0-9]/-}
    printf 'gir-%s' "${suffix:0:10}"
}

detect_public_ip() {
    local ip=""
    ip=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}')
    [[ -n $ip ]] || ip=$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)
    printf '%s' "$ip"
}

# ---------- تولید اسکریپت پایدار ----------
write_apply_script() {
    local path=$1 iface=$2 own_pub=$3 iran_pub=$4 iran_gre=$5 foreign_gre=$6 mtu=$7 ttl=$8 key=$9 name=${10}
    local key_opt=""
    [[ -n $key ]] && key_opt=" key $key"
    mkdir -p "$(dirname "$path")"
    chmod 700 "$(dirname "$path")" 2>/dev/null || true
    cat >"$path" <<EOS
#!/usr/bin/env bash
# ساخته‌شده توسط remote-install.sh — سمت سرور خارجی
# تونل: $name  |  interface: $iface
set -euo pipefail

IFACE='$iface'
IRAN_PUB='$iran_pub'
OWN_PUB='$own_pub'
IRAN_GRE='$iran_gre'
FOREIGN_GRE='$foreign_gre'
MTU='$mtu'
TTL='$ttl'
NAME='$name'
TAG="gm-gre:\$NAME:remote"
SYSCTL_D=${GM_SYSCTL_D:-/etc/sysctl.d}
UP_LINK="ip link add \$IFACE type gre local \$OWN_PUB remote \$IRAN_PUB ttl \$TTL mtu \$MTU$key_opt"

log() { printf '[remote] %s\n' "\$*"; }
die() { printf '[remote][ERROR] %s\n' "\$*" >&2; exit 1; }

apply() {
    ip link del "\$IFACE" >/dev/null 2>&1 || true
    \$UP_LINK || die "ساخت interface ناموفق بود؛ ماژول ip_gre را بررسی کنید."
    ip addr replace "\$FOREIGN_GRE/30" dev "\$IFACE"
    ip link set dev "\$IFACE" up
    ip route replace "\$IRAN_GRE/32" dev "\$IFACE"
    sysctl -w "net.ipv4.conf.\${IFACE}.rp_filter=2" >/dev/null 2>&1 || true
    sysctl -w net.ipv4.conf.all.rp_filter=2 >/dev/null 2>&1 || true
    if command -v iptables >/dev/null 2>&1; then
        iptables -C INPUT -p gre -s "\$IRAN_PUB" -m comment --comment "\$TAG" -j ACCEPT 2>/dev/null || \
            iptables -I INPUT 1 -p gre -s "\$IRAN_PUB" -m comment --comment "\$TAG" -j ACCEPT
        iptables -C INPUT -i "\$IFACE" -m comment --comment "\$TAG" -j ACCEPT 2>/dev/null || \
            iptables -I INPUT 2 -i "\$IFACE" -m comment --comment "\$TAG" -j ACCEPT
        if [[ -d \$SYSCTL_D && -w \$SYSCTL_D ]]; then
            grep -qxF "net.ipv4.conf.\${IFACE}.rp_filter=2" "\$SYSCTL_D/99-gre-manager.conf" 2>/dev/null || \
                printf 'net.ipv4.conf.%s.rp_filter=2\n' "\$IFACE" >> "\$SYSCTL_D/99-gre-manager.conf"
        fi
    fi
    log "interface \$IFACE آماده شد (\$FOREIGN_GRE -> \$IRAN_GRE, MTU \$MTU)"
}

down() {
    if command -v iptables >/dev/null 2>&1; then
        while read -r line; do
            [[ -n \$line ]] && iptables \${line/-A/-D} >/dev/null 2>&1 || true
        done < <(iptables -S 2>/dev/null | grep -F -- "--comment \"\$TAG\"" || true)
    fi
    ip link del "\$IFACE" >/dev/null 2>&1 || true
    log "interface \$IFACE حذف شد"
}

case "\${1:---apply}" in
    --apply)
        apply
        if ping -c 2 -W 2 "\$IRAN_GRE" >/dev/null 2>&1; then
            log "پینگ به \$IRAN_GRE موفق است؛ تونل برقرار است."
        else
            log "پینگ به \$IRAN_GRE ناموفق؛ قاعده پروتکل 47 سمت ایران را بررسی کنید."
        fi
        ;;
    --down) down ;;
    --status)
        ip -4 addr show dev "\$IFACE" 2>/dev/null || die "interface \$IFACE وجود ندارد"
        ping -c 2 -W 2 "\$IRAN_GRE" >/dev/null 2>&1 && log "پینگ OK" || log "پینگ FAIL"
        ;;
    *) log "استفاده: \$0 [--apply|--down|--status]" ;;
esac
EOS
    chmod 700 "$path"
}

write_unit() {
    local name=$1 script=$2 unit="$REMOTE_UNIT_DIR/gre-$1-remote.service"
    mkdir -p "$REMOTE_UNIT_DIR"
    cat >"$unit" <<EOF
[Unit]
Description=GRE tunnel $name (remote side)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/bash $script --apply
ExecReload=/bin/bash $script --apply
ExecStop=/bin/bash $script --down
TimeoutStartSec=40

[Install]
WantedBy=multi-user.target
EOF
    chmod 644 "$unit"
    printf '%s' "$unit"
}

systemd_present() { have_systemctl && [[ -d /run/systemd/system ]]; }
have_systemctl() { command -v systemctl >/dev/null 2>&1; }

# ---------- main ----------
NAME=""; IRAN_PUB=""; IRAN_GRE=""; FOREIGN_GRE=""; OWN_PUB=""
KEY=""; MTU=1390; TTL=64; ACTION="install"

while (($#)); do
    case $1 in
        --name) NAME=${2-}; shift 2 ;;
        --iran-ip) IRAN_PUB=${2-}; shift 2 ;;
        --iran-gre) IRAN_GRE=${2-}; shift 2 ;;
        --foreign-gre) FOREIGN_GRE=${2-}; shift 2 ;;
        --own-ip) OWN_PUB=${2-}; shift 2 ;;
        --key) KEY=${2-}; shift 2 ;;
        --mtu) MTU=${2-}; shift 2 ;;
        --ttl) TTL=${2-}; shift 2 ;;
        --status) ACTION="status"; shift ;;
        --down) ACTION="down"; shift ;;
        --uninstall) ACTION="uninstall"; shift ;;
        -h|--help) usage; exit 0 ;;
        *) die "گزینه ناشناخته: $1" ;;
    esac
done

[[ -n $NAME ]] || die "نام تونل لازم است: --name gre-xx"
v_name "$NAME" || die "نام تونل نامعتبر: $NAME"
SCRIPT="$REMOTE_LIB/$NAME-remote.sh"
IFACE=$(remote_iface_name "$NAME")

if [[ $ACTION == "install" ]]; then
    [[ ${EUID} -eq 0 || ${GM_ALLOW_NONROOT:-0} == 1 ]] || die "نصب باید با root اجرا شود."
    command -v ip >/dev/null 2>&1 || die "iproute2 نصب نیست (apt-get install -y iproute2)."
    [[ -n $IRAN_PUB ]] || die "--iran-ip لازم است."
    [[ -n $IRAN_GRE ]] || die "--iran-gre لازم است."
    [[ -n $FOREIGN_GRE ]] || die "--foreign-gre لازم است."
    v_ipv4 "$IRAN_PUB" || die "IP عمومی ایران نامعتبر: $IRAN_PUB"
    v_ipv4 "$IRAN_GRE" || die "IP تونل ایران نامعتبر: $IRAN_GRE"
    v_ipv4 "$FOREIGN_GRE" || die "IP تونل خارجی نامعتبر: $FOREIGN_GRE"
    [[ -n $OWN_PUB ]] || OWN_PUB=$(detect_public_ip)
    [[ -n $OWN_PUB ]] || die "تشخیص IP عمومی ناموفق بود؛ با --own-ip وارد کنید."
    v_ipv4 "$OWN_PUB" || die "IP عمومی این سرور نامعتبر: $OWN_PUB"
    [[ $OWN_PUB != "$IRAN_PUB" ]] || die "IP این سرور با سرور ایران یکسان است."
    [[ $MTU =~ ^[0-9]+$ ]] && (( 10#$MTU >= 576 && 10#$MTU <= 9000 )) || die "MTU نامعتبر: $MTU"
    [[ $TTL =~ ^[0-9]+$ ]] && (( 10#$TTL >= 1 && 10#$TTL <= 255 )) || die "TTL نامعتبر: $TTL"
    if [[ -n $KEY ]]; then
        [[ $KEY =~ ^[0-9]+$ ]] && (( 10#$KEY <= 4294967295 )) || die "کلید GRE نامعتبر: $KEY"
    fi

    say "==> نصب سمت خارجی تونل $NAME"
    write_apply_script "$SCRIPT" "$IFACE" "$OWN_PUB" "$IRAN_PUB" "$IRAN_GRE" "$FOREIGN_GRE" "$MTU" "$TTL" "$KEY" "$NAME"
    ok "اسکریپت پایدار ساخته شد: $SCRIPT"

    bash "$SCRIPT" --apply || die "بالا آوردن interface ناموفق بود."

    if systemd_present; then
        unit=$(write_unit "$NAME" "$SCRIPT")
        systemctl daemon-reload >/dev/null 2>&1 || true
        systemctl enable "gre-$NAME-remote.service" >/dev/null 2>&1 || warn "enable سرویس ناموفق بود."
        ok "سرویس نصب شد: $unit"
    else
        warn "systemd در دسترس نیست؛ برای ماندگاری، اسکریپت را در boot اجرا کنید: $SCRIPT"
    fi

    say ""
    ok "سمت خارجی آماده است."
    say "وضعیت: bash $SCRIPT --status"
    say "حذف:   bash $SCRIPT --down"
    exit 0
fi

# دستورهای مدیریتی نیازمند اسکریپت پایدار هستند
[[ -f $SCRIPT ]] || die "تونل $NAME روی این سرور نصب نشده است ($SCRIPT)."
case $ACTION in
    status) bash "$SCRIPT" --status ;;
    down)
        bash "$SCRIPT" --down
        if systemd_present; then
            systemctl disable "gre-$NAME-remote.service" >/dev/null 2>&1 || true
        fi
        ok "تونل $NAME خاموش شد."
        ;;
    uninstall)
        bash "$SCRIPT" --down
        rm -f "$REMOTE_UNIT_DIR/gre-$NAME-remote.service" "$SCRIPT"
        systemd_present && systemctl daemon-reload >/dev/null 2>&1 || true
        ok "تونل $NAME از این سرور حذف شد."
        ;;
esac
