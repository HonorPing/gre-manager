#!/usr/bin/env bash
# GRE Tunnel Manager - تشخیص و رفع اشکال تونل GRE

GRE_DIAG_FAILS=0
GRE_DIAG_WARNS=0

_diag_ok()   { ok "$*"; }
_diag_fail() { fail "$*"; GRE_DIAG_FAILS=$((GRE_DIAG_FAILS + 1)); }
_diag_warn() { warn "$*"; GRE_DIAG_WARNS=$((GRE_DIAG_WARNS + 1)); }

gre_diag_tunnel() {
    local name=$1
    GRE_DIAG_FAILS=0; GRE_DIAG_WARNS=0
    tunnel_exists "$name" || die "تونل $name یافت نشد."
    title "تست تونل $name"

    local iface local_pub remote_pub local_ip remote_ip subnet mtu ttl
    iface=$(tunnel_field "$name" interface)
    local_pub=$(tunnel_field "$name" local_public_ip)
    remote_pub=$(tunnel_field "$name" remote_public_ip)
    local_ip=$(tunnel_field "$name" local_ip)
    remote_ip=$(tunnel_field "$name" remote_ip)
    subnet=$(tunnel_field "$name" subnet)
    mtu=$(tunnel_field "$name" mtu 1390)
    ttl=$(tunnel_field "$name" ttl 64)

    # ۱. interface
    if iface_exists "$iface"; then
        _diag_ok "interface $iface وجود دارد (state=$(cat "/sys/class/net/$iface/operstate" 2>/dev/null))"
    else
        _diag_fail "interface $iface وجود ندارد"
        hint "  اجرا: gre-manager start $name"
    fi

    # ۲. آدرس
    if iface_has_ip "$iface" "$local_ip"; then
        _diag_ok "آدرس $local_ip روی $iface تنظیم شده است"
    else
        _diag_fail "آدرس $local_ip روی $iface نیست"
    fi

    # ۳. MTU
    local cur_mtu; cur_mtu=$(iface_mtu "$iface")
    if [[ -n $cur_mtu && $cur_mtu == "$mtu" ]]; then
        _diag_ok "MTU=$mtu"
    elif [[ -n $cur_mtu ]]; then
        _diag_warn "MTU فعلی $cur_mtu با تنظیمات ($mtu) فرق دارد"
    fi

    # ۴. پینگ IP عمومی طرف مقابل
    if ping_host "$remote_pub" 2 2; then
        _diag_ok "IP عمومی سرور خارجی ($remote_pub) در دسترس است"
    else
        _diag_fail "IP عمومی سرور خارجی ($remote_pub) پاسخ نمی‌دهد"
        hint "  فایروال/پروتکل 47 و مسیر شبکه را بررسی کنید."
    fi

    # ۵. پروتکل 47
    if have_cmd iptables; then
        if iptables -S 2>/dev/null | grep -q "gm-gre:${name}"; then
            _diag_ok "قاعده فایروال GRE Manager ثبت شده است"
        else
            _diag_warn "قاعده فایروال مخصوص این تونل پیدا نشد (ممکن است firewall_auto=false باشد)"
        fi
        local drop_gre
        drop_gre=$(iptables -L INPUT -n 2>/dev/null | grep -ci "gre" || true)
        [[ ${drop_gre:-0} -gt 0 ]] && info "  قواعد مرتبط با gre در INPUT: $drop_gre"
    fi

    # ۶. rp_filter
    local rp; rp=$(sysctl -n "net.ipv4.conf.${iface}.rp_filter" 2>/dev/null || echo "?")
    if [[ $rp == 2 || $rp == 0 ]]; then
        _diag_ok "rp_filter روی $iface برابر $rp است"
    else
        _diag_warn "rp_filter=$rp؛ بهتر است 2 (loose) باشد"
        hint "  sysctl -w net.ipv4.conf.${iface}.rp_filter=2"
    fi

    # ۷. پینگ داخل تونل
    local rtt
    if wait_for_ping "$remote_ip" 5; then
        rtt=$(ping_rtt "$remote_ip")
        _diag_ok "پینگ داخل تونل به $remote_ip موفق (${rtt:-—})"
    else
        _diag_fail "پینگ داخل تونل به $remote_ip ناموفق"
        hint "  سمت خارجی را با 'gre-manager remote $name' تنظیم کنید و firewall پروتکل 47 را باز کنید."
    fi

    # ۸. تست MTU
    if ping_host "$remote_ip" 1 2; then
        if mtu_check "$remote_ip" "$mtu"; then
            _diag_ok "بسته $((mtu - 28)) بایتی بدون تکه‌شدن عبور کرد (MTU مناسب)"
        else
            _diag_warn "بسته با اندازه MTU عبور نکرد؛ MTU را کمتر کنید (مثلاً $((mtu - 40)))"
        fi
    fi

    # ۹. سرویس
    if systemd_available; then
        if gre_service_is_active "$name"; then
            _diag_ok "سرویس $(gre_unit_name "$name") active است"
        else
            _diag_warn "سرویس $(gre_unit_name "$name") active نیست"
        fi
    else
        _diag_warn "systemd در دسترس نیست (container)؛ بررسی سرویس ممکن نشد"
    fi

    # ۱۰. مسیر
    if ip -4 route show 2>/dev/null | grep -q "^$remote_ip"; then
        _diag_ok "مسیر $remote_ip/32 از interface $iface موجود است"
    else
        _diag_warn "مسیر اختصاصی $remote_ip/32 یافت نشد (مسیر /30 معمولاً کافی است)"
    fi

    echo
    if (( GRE_DIAG_FAILS == 0 )); then
        ok "نتیجه: تونل سالم است (هشدار: $GRE_DIAG_WARNS)"
    else
        fail "نتیجه: $GRE_DIAG_FAILS خطا و $GRE_DIAG_WARNS هشدار"
    fi
    log_info "diag $name: fails=$GRE_DIAG_FAILS warns=$GRE_DIAG_WARNS"
    (( GRE_DIAG_FAILS == 0 ))
}

gre_diag_all() {
    local names; names=$(tunnel_list)
    if [[ -z $names ]]; then warn "تونلی وجود ندارد."; return 0; fi
    local fail_total=0 name out
    out=$(mktemp)
    while read -r name; do
        [[ -n $name ]] || continue
        gre_diag_tunnel "$name" >"$out" 2>&1 || fail_total=$((fail_total + 1))
        cat "$out"
        echo
    done <<<"$names"
    rm -f "$out"
    if (( fail_total == 0 )); then ok "همه تونل‌ها سالم‌اند."; else fail "$fail_total تونل مشکل دارد."; fi
    (( fail_total == 0 ))
}

gre_system_report() {
    title "وضعیت سیستم"
    info "کرنل: $(uname -r)"
    info "ip_forward: $(sysctl -n net.ipv4.ip_forward 2>/dev/null)"
    local gre_mod
    gre_mod=$(lsmod 2>/dev/null | awk '$1=="ip_gre"{print "loaded"}')
    info "ماژول ip_gre: ${gre_mod:-نامشخص/داخلی}"
    info "فایروال: $(fw_detect)"
    info "systemd: $(systemd_available && echo yes || echo no)"
    info "نسخه ابزار: $GM_VERSION"
    info "تونل‌ها: $(tunnel_count) | پنل‌ها: $(panel_count) | مپینگ‌ها: $(mapping_list | grep -c . || true)"
}
