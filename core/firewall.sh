#!/usr/bin/env bash
# GRE Tunnel Manager - فایروال (فقط قواعد متعلق به خودمان)

FW_COMMENT_PREFIX="gm-gre"

fw_detect() {
    if have_cmd ufw && ufw status 2>/dev/null | grep -q "Status: active"; then
        echo "ufw"
    elif have_cmd firewall-cmd && firewall-cmd --state >/dev/null 2>&1; then
        echo "firewalld"
    elif have_cmd iptables; then
        echo "iptables"
    else
        echo "none"
    fi
}

fw_rule_present() {
    local iface=$1
    iptables -C INPUT -i "$iface" -j ACCEPT -m comment --comment "${FW_COMMENT_PREFIX}:${iface}" 2>/dev/null
}

# اجازه ورود پروتکل GRE (47) از IP سرور خارجی + ترافیک روی interface تونل
fw_ensure_gre() {
    local name=$1 remote_ip=$2 iface=$3
    truthy "$(config_get firewall_auto true)" || { info "مدیریت فایروال غیرفعال است (firewall_auto=false)."; return 0; }
    have_cmd iptables || { warn "iptables یافت نشد؛ تنظیم فایروال انجام نشد."; return 1; }

    local tag="${FW_COMMENT_PREFIX}:${name}"
    if ! iptables -C INPUT -p gre -s "$remote_ip" -m comment --comment "$tag" -j ACCEPT 2>/dev/null; then
        run iptables -I INPUT 1 -p gre -s "$remote_ip" -m comment --comment "$tag" -j ACCEPT || {
            warn "افزودن قاعده GRE به iptables ناموفق بود."; return 1; }
    fi
    if ! iptables -C INPUT -i "$iface" -m comment --comment "$tag" -j ACCEPT 2>/dev/null; then
        run iptables -I INPUT 2 -i "$iface" -m comment --comment "$tag" -j ACCEPT || true
    fi
    log_info "firewall: GRE rules ensured for $name ($remote_ip, $iface)"
    fw_warn_ufw "$name" "$remote_ip"
}

fw_warn_ufw() {
    local name=$1 remote_ip=$2
    if fw_detect | grep -q ufw; then
        warn "UFW فعال است؛ قواعد بالا مستقیماً در iptables نوشته شدند."
        hint "برای پایداری پس از reboot، این ابزار قواعد را هنگام بالا آمدن سرویس دوباره اعمال می‌کند."
    fi
}

fw_remove_gre() {
    local name=$1
    have_cmd iptables || return 0
    local tag="${FW_COMMENT_PREFIX}:${name}"
    local line
    while read -r line; do
        [[ -n $line ]] || continue
        # shellcheck disable=SC2086
        run iptables ${line/-A/-D} >/dev/null 2>&1 || true
    done < <(iptables -S 2>/dev/null | grep -F -- "--comment \"$tag\"" || true)
    log_info "firewall: rules removed for $name"
}

fw_status() {
    local iface=$1
    local tag="${FW_COMMENT_PREFIX}:${iface}"
    title "وضعیت فایروال"
    info "سیستم فایروال: $(fw_detect)"
    info "ip_forward: $(sysctl -n net.ipv4.ip_forward 2>/dev/null)"
    local rules
    rules=$(iptables -S 2>/dev/null | grep -F -- "--comment \"$tag\"" || true)
    if [[ -n $rules ]]; then
        ok "قواعد GRE Manager برای $iface:"
        printf '%s\n' "$rules" | sed 's/^/    /'
    else
        warn "قاعده‌ای برای $iface ثبت نشده است."
    fi
    if have_cmd nft; then
        local nft_rules
        nft_rules=$(nft list ruleset 2>/dev/null | grep -c "gm-gre" || true)
        info "قواعد nft مرتبط: ${nft_rules:-0}"
    fi
}

fw_check_forward() {
    if [[ $(sysctl -n net.ipv4.ip_forward 2>/dev/null) == 1 ]]; then
        ok "ip_forward فعال است."
    else
        warn "ip_forward غیرفعال است؛ ترافیک بین تونل و سرویس عبور نمی‌کند."
    fi
}
