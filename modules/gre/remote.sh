#!/usr/bin/env bash
# GRE Tunnel Manager - تولید اسکریپت/دستور سمت خارجی

remote_iface_name() {
    local name=$1 suffix
    suffix=${name#gre-}
    suffix=${suffix//[^a-z0-9]/-}
    suffix=${suffix:0:10}
    printf 'gir-%s' "$suffix"
}

remote_script_path() { printf '%s/remote/%s-remote.sh' "$GM_ETC" "$1"; }

# اسکریپت مستقل و خودکفا برای اجرا روی سرور خارجی
remote_generate_script() {
    local name=$1
    tunnel_exists "$name" || die "تونل $name وجود ندارد."
    local iface iran_pub own_pub iran_gre foreign_gre subnet mtu ttl key
    iface=$(tunnel_field "$name" interface_foreign "")
    [[ -n $iface ]] || iface=$(remote_iface_name "$name")
    iran_pub=$(tunnel_field "$name" local_public_ip)
    own_pub=$(tunnel_field "$name" remote_public_ip)
    iran_gre=$(tunnel_field "$name" local_ip)
    foreign_gre=$(tunnel_field "$name" remote_ip)
    subnet=$(tunnel_field "$name" subnet)
    mtu=$(tunnel_field "$name" mtu 1390)
    ttl=$(tunnel_field "$name" ttl 64)
    key=$(tunnel_field "$name" key "")

    local key_opt=""
    [[ -n $key && $key != null ]] && key_opt=" key $key"

    local script
    script=$(cat <<'EOS'
#!/usr/bin/env bash
# ساخته‌شده توسط GRE Tunnel Manager — سمت سرور خارجی
# تونل: @@NAME@@  |  interface: @@IFACE@@
set -euo pipefail

IFACE='@@IFACE@@'
IRAN_PUB='@@IRAN_PUB@@'
OWN_PUB='@@OWN_PUB@@'
IRAN_GRE='@@IRAN_GRE@@'
FOREIGN_GRE='@@FOREIGN_GRE@@'
SUBNET='@@SUBNET@@'
MTU='@@MTU@@'
TTL='@@TTL@@'
KEY='@@KEY@@'
SELF=$(readlink -f "$0" 2>/dev/null || echo "$0")
UNIT="/etc/systemd/system/gre-@@NAME@@-remote.service"

log() { printf '[remote] %s\n' "$*"; }
die() { printf '[remote][ERROR] %s\n' "$*" >&2; exit 1; }

[[ ${EUID} -eq 0 ]] || die "این اسکریپت را با root اجرا کنید."
command -v ip >/dev/null || die "iproute2 نصب نیست."

UP_LINK="ip link add $IFACE type gre local $OWN_PUB remote $IRAN_PUB ttl $TTL mtu $MTU"
[[ -n $KEY ]] && UP_LINK="$UP_LINK key $KEY"

apply() {
    ip link del "$IFACE" >/dev/null 2>&1 || true
    $UP_LINK || die "ساخت interface ناموفق بود. ماژول ip_gre را بررسی کنید."
    ip addr add "$FOREIGN_GRE/30" dev "$IFACE"
    ip link set dev "$IFACE" up
    ip route replace "$IRAN_GRE/32" dev "$IFACE"
    sysctl -w "net.ipv4.conf.${IFACE}.rp_filter=2" >/dev/null 2>&1 || true
    sysctl -w net.ipv4.conf.all.rp_filter=2 >/dev/null 2>&1 || true
    if command -v iptables >/dev/null 2>&1; then
        iptables -C INPUT -p gre -s "$IRAN_PUB" -m comment --comment "gm-gre:@@NAME@@:remote" -j ACCEPT 2>/dev/null || \
            iptables -I INPUT 1 -p gre -s "$IRAN_PUB" -m comment --comment "gm-gre:@@NAME@@:remote" -j ACCEPT
        iptables -C INPUT -i "$IFACE" -m comment --comment "gm-gre:@@NAME@@:remote" -j ACCEPT 2>/dev/null || \
            iptables -I INPUT 2 -i "$IFACE" -m comment --comment "gm-gre:@@NAME@@:remote" -j ACCEPT
        if command -v mkdir >/dev/null 2>&1; then
            mkdir -p /etc/sysctl.d
            grep -qxF "net.ipv4.conf.${IFACE}.rp_filter=2" /etc/sysctl.d/99-gre-manager.conf 2>/dev/null || \
                printf 'net.ipv4.conf.%s.rp_filter=2\n' "$IFACE" >> /etc/sysctl.d/99-gre-manager.conf
        fi
    fi
    log "interface $IFACE آماده شد ($FOREIGN_GRE -> $IRAN_GRE, MTU $MTU)"
}

down() { ip link del "$IFACE" >/dev/null 2>&1 || true; log "interface $IFACE حذف شد"; }

install_unit() {
    cat > "$UNIT" <<EOF
[Unit]
Description=GRE tunnel @@NAME@@ (remote side)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/bash $SELF --apply
ExecStop=/bin/bash $SELF --down
ExecReload=/bin/bash $SELF --apply
TimeoutStartSec=40

[Install]
WantedBy=multi-user.target
EOF
    chmod 644 "$UNIT"
    systemctl daemon-reload
    systemctl enable "gre-@@NAME@@-remote.service" >/dev/null 2>&1 || true
    log "سرویس gre-@@NAME@@-remote.service نصب شد"
}

case "${1:---apply}" in
    --apply)
        apply
        if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
            if [[ "$(systemctl is-enabled "gre-@@NAME@@-remote.service" 2>/dev/null || true)" != "enabled" ]]; then
                install_unit
            fi
        fi
        if ping -c 2 -W 2 "$IRAN_GRE" >/dev/null 2>&1; then
            log "پینگ به $IRAN_GRE موفق است؛ تونل برقرار است."
        else
            log "پینگ به $IRAN_GRE ناموفق است. وضعیت firewall سمت ایران (پروتکل 47) را بررسی کنید."
        fi
        ;;
    --down) down ;;
    --status)
        ip -4 addr show dev "$IFACE" 2>/dev/null || die "interface $IFACE وجود ندارد"
        ping -c 2 -W 2 "$IRAN_GRE" >/dev/null 2>&1 && log "پینگ OK" || log "پینگ FAIL"
        ;;
    *) printf 'usage: %s [--apply|--down|--status]\n' "$0" ;;
esac
EOS
)
    script=${script//@@NAME@@/$name}
    script=${script//@@IFACE@@/$iface}
    script=${script//@@IRAN_PUB@@/$iran_pub}
    script=${script//@@OWN_PUB@@/$own_pub}
    script=${script//@@IRAN_GRE@@/$iran_gre}
    script=${script//@@FOREIGN_GRE@@/$foreign_gre}
    script=${script//@@SUBNET@@/$subnet}
    script=${script//@@MTU@@/$mtu}
    script=${script//@@TTL@@/$ttl}
    script=${script//@@KEY@@/${key_opt}}
    printf '%s\n' "$script"
}

remote_write_artifact() {
    local name=$1
    mkdir -p "$GM_ETC/remote"
    chmod 700 "$GM_ETC/remote" 2>/dev/null || true
    remote_generate_script "$name" >"$(remote_script_path "$name")"
    chmod 700 "$(remote_script_path "$name")"
    log_info "remote script generated: $(remote_script_path "$name")"
}

remote_print() {
    local name=$1
    tunnel_exists "$name" || die "تونل $name وجود ندارد."
    local path; path=$(remote_script_path "$name")
    [[ -f $path ]] || remote_write_artifact "$name"

    local iface iran_pub
    iface=$(remote_iface_name "$name")
    iran_pub=$(tunnel_field "$name" local_public_ip)

    title "راه‌اندازی سمت سرور خارجی"
    info "interface سمت خارج: $iface"
    info "IP عمومی سرور ایران: $iran_pub"
    echo
    info "روش ۱ — انتقال فایل:"
    hint "  scp $path root@<server>:/root/"
    hint "  ssh root@<server> 'bash /root/$(basename "$path")'"
    echo
    info "روش ۲ — کپی مستقیم متن اسکریپت:"
    hint "  gre-manager remote $name --print"
    echo
    local src; src=$(config_get install_source "")
    if [[ -n $src ]]; then
        local iran_gre foreign_gre key opt
        iran_gre=$(tunnel_field "$name" local_ip)
        foreign_gre=$(tunnel_field "$name" remote_ip)
        key=$(tunnel_field "$name" key "")
        opt="--name $name --iran-ip $iran_pub --iran-gre $iran_gre --foreign-gre $foreign_gre"
        [[ -n $key && $key != null ]] && opt="$opt --key $key"
        echo
        info "روش ۳ — نصب تک‌خطی (نیازمند دسترسی سرور خارجی به $src):"
        hint "  curl -fsSL ${src%/}/remote-install.sh | bash -s -- $opt"
        hint "  gre-manager remote $name --print  # نسخه کامل با mtu/ttl سفارشی"
    else
        echo
        hint "برای ساخت دستور نصب تک‌خطی، install_source را در settings تنظیم کنید."
    fi
}

remote_artifact_status() {
    local name=$1
    local path; path=$(remote_script_path "$name")
    if [[ -f $path ]]; then
        info "فایل سمت خارجی: $path"
    else
        info "فایل سمت خارجی هنوز ساخته نشده است."
    fi
}
