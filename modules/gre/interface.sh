#!/usr/bin/env bash
# GRE Tunnel Manager - ساخت و مدیریت interface تونل GRE

GRE_TUNNEL_CMD_TIMEOUT=10

# چاپ دستورات دقیقی که برای بالا آوردن تونل اجرا می‌شوند
gre_local_commands() {
    local name=$1
    local iface local_pub remote_pub local_ip remote_ip mtu ttl key
    iface=$(tunnel_field "$name" interface)
    local_pub=$(tunnel_field "$name" local_public_ip)
    remote_pub=$(tunnel_field "$name" remote_public_ip)
    local_ip=$(tunnel_field "$name" local_ip)
    remote_ip=$(tunnel_field "$name" remote_ip)
    mtu=$(tunnel_field "$name" mtu 1390)
    ttl=$(tunnel_field "$name" ttl 64)
    key=$(tunnel_field "$name" key "")

    local add="ip link add $iface type gre local $local_pub remote $remote_pub ttl $ttl mtu $mtu"
    [[ -n $key ]] && add+=" key $key"
    printf '%s\n' \
        "ip link del $iface 2>/dev/null || true" \
        "$add" \
        "ip addr add $local_ip/30 dev $iface" \
        "ip link set dev $iface up" \
        "ip route replace $remote_ip/32 dev $iface"
}

gre_apply_local() {
    local name=$1
    tunnel_exists "$name" || die "تونل $name وجود ندارد."
    local iface local_pub remote_pub local_ip remote_ip mtu ttl key
    iface=$(tunnel_field "$name" interface)
    local_pub=$(tunnel_field "$name" local_public_ip)
    remote_pub=$(tunnel_field "$name" remote_public_ip)
    local_ip=$(tunnel_field "$name" local_ip)
    remote_ip=$(tunnel_field "$name" remote_ip)
    mtu=$(tunnel_field "$name" mtu 1390)
    ttl=$(tunnel_field "$name" ttl 64)
    key=$(tunnel_field "$name" key "")

    log_info "gre_apply_local: $name ($iface $local_pub -> $remote_pub)"

    if iface_exists "$iface"; then
        run ip link del "$iface" >/dev/null 2>&1 || true
    fi

    local add_args=(ip link add "$iface" type gre local "$local_pub" remote "$remote_pub" ttl "$ttl" mtu "$mtu")
    [[ -n $key ]] && add_args+=(key "$key")
    if ! run "${add_args[@]}"; then
        die "ساخت interface $iface ناموفق بود (بررسی ماژول ip_gre و دسترسی root)."
    fi
    run ip addr add "$local_ip/30" dev "$iface" || { warn "افزودن آدرس به $iface ناموفق بود."; }
    run ip link set dev "$iface" up || warn "بالا آوردن $iface ناموفق بود."
    run ip route replace "$remote_ip/32" dev "$iface" >/dev/null 2>&1 || true

    set_rp_filter_loose "$iface"

    truthy "${GM_DRY_RUN:-0}" && return 0
    sleep 1
    if iface_exists "$iface"; then
        ok "interface $iface ساخته شد (MTU=$mtu, TTL=$ttl)."
    else
        die "interface $iface پس از اجرا یافت نشد."
    fi
    if iface_has_ip "$iface" "$local_ip"; then
        ok "آدرس $local_ip روی $iface تنظیم شد."
    else
        warn "آدرس $local_ip روی $iface دیده نمی‌شود."
    fi
    log_audit "gre applied: $name $iface $local_pub->$remote_pub $local_ip-$remote_ip"
}

gre_down_local() {
    local name=$1
    local iface; iface=$(tunnel_field "$name" interface 2>/dev/null || true)
    [[ -n $iface ]] || iface=$name
    if iface_exists "$iface"; then
        run ip link del "$iface" >/dev/null 2>&1 || warn "حذف $iface ناموفق بود."
        log_info "gre_down_local: $iface removed"
    fi
}

gre_ipv4_conf() {
    local name=$1 ip=$2
    local iface; iface=$(tunnel_field "$name" interface)
    ip -4 addr show dev "$iface" 2>/dev/null | grep -qF "inet $ip/"
}

gre_status_local() {
    local name=$1
    local iface remote_ip local_ip remote_pub
    iface=$(tunnel_field "$name" interface)
    remote_ip=$(tunnel_field "$name" remote_ip)
    local_ip=$(tunnel_field "$name" local_ip)
    remote_pub=$(tunnel_field "$name" remote_public_ip)

    if ! iface_exists "$iface"; then
        fail "interface $iface وجود ندارد"
        return 1
    fi
    ok "interface $iface موجود است"

    local state mtu
    state=$(cat "/sys/class/net/$iface/operstate" 2>/dev/null || echo unknown)
    mtu=$(iface_mtu "$iface")
    info "  state=$state mtu=${mtu:-?} local=$local_ip peer=$remote_ip"

    if gre_ipv4_conf "$name" "$local_ip"; then
        ok "آدرس $local_ip تنظیم شده است"
    else
        fail "آدرس $local_ip روی $iface نیست"
    fi

    if wait_for_ping "$remote_ip" 3; then
        ok "پینگ به $remote_ip موفق ($(ping_rtt "$remote_ip"))"
    else
        fail "پینگ به $remote_ip ناموفق"
    fi

    local ttl_ok
    if ping -c 1 -W 2 "$remote_pub" >/dev/null 2>&1; then
        info "  پینگ به IP عمومی سرور خارجی ($remote_pub) پاسخ می‌دهد"
    else
        warn "IP عمومی سرور خارجی پاسخ نمی‌دهد (firewall یا ICMP بسته)"
    fi
}
