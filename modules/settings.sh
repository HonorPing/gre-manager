#!/usr/bin/env bash
# GRE Tunnel Manager - تنظیمات

settings_show() {
    title "تنظیمات فعلی"
    printf '  %-24s %s\n' "بازه زیرشبکه" "$(config_get range "$GM_DEF_RANGE")"
    printf '  %-24s %s\n' "MTU پیش‌فرض" "$(config_get mtu "$GM_DEF_MTU")"
    printf '  %-24s %s\n' "TTL پیش‌فرض" "$(config_get ttl "$GM_DEF_TTL")"
    printf '  %-24s %s\n' "تعداد پینگ تست" "$(config_get ping_count "$GM_DEF_PING_COUNT")"
    printf '  %-24s %s\n' "نگهداری پشتیبان" "$(config_get backup_keep "$GM_DEF_BACKUP_KEEP")"
    printf '  %-24s %s\n' "مدیریت خودکار فایروال" "$(config_get firewall_auto "true")"
    printf '  %-24s %s\n' "آدرس منبع نصب" "$(config_get install_source "—")"
    printf '  %-24s %s\n' "پروتکل Tunnel" "$(config_get xray_protocol_pref auto)"
    printf '  %-24s %s\n' "مسیر داده" "$GM_ETC"
    printf '  %-24s %s\n' "فایل لاگ" "$GM_LOG_FILE"
}

settings_set_mtu() {
    need_root
    ask "MTU پیش‌فرض" "$(config_get mtu "$GM_DEF_MTU")"
    local v=$REPLY
    [[ $v =~ ^[0-9]+$ ]] && (( 10#$v >= 576 && 10#$v <= 9000 )) || die "MTU نامعتبر."
    config_set_number mtu "$v" && ok "MTU=$v ذخیره شد."
}

settings_set_ttl() {
    need_root
    ask "TTL پیش‌فرض" "$(config_get ttl "$GM_DEF_TTL")"
    local v=$REPLY
    [[ $v =~ ^[0-9]+$ ]] && (( 10#$v >= 1 && 10#$v <= 255 )) || die "TTL نامعتبر."
    config_set_number ttl "$v" && ok "TTL=$v ذخیره شد."
}

settings_set_range() {
    need_root
    ask "بازه زیرشبکه (مثلاً 10.10.0.0/16)" "$(config_get range "$GM_DEF_RANGE")"
    local v=$REPLY
    v_cidr "$v" || die "CIDR نامعتبر."
    local bits=${v#*/}
    (( bits <= 30 )) || die "بازه باید حداقل /30 باشد."
    if [[ $(jq '.allocations|length' "$GM_ALLOC_FILE") != "0" ]]; then
        warn "با تغییر بازه، تخصیص‌های موجود دست‌نخورده می‌مانند."
        ask_yes_no "ادامه؟" n || return 0
    fi
    config_set range "$v"
    jq --arg r "$v" '.range=$r' "$GM_ALLOC_FILE" >"$GM_ALLOC_FILE.tmp" && mv -f "$GM_ALLOC_FILE.tmp" "$GM_ALLOC_FILE"
    chmod 600 "$GM_ALLOC_FILE"
    ok "بازه=$v ذخیره شد."
}

settings_set_ping() {
    need_root
    ask "تعداد پینگ تست" "$(config_get ping_count "$GM_DEF_PING_COUNT")"
    local v=$REPLY
    [[ $v =~ ^[1-9][0-9]?$ ]] || die "عدد نامعتبر."
    config_set_number ping_count "$v" && ok "ذخیره شد."
}

settings_set_backup() {
    need_root
    ask "تعداد پشتیبان‌های نگهداری‌شده" "$(config_get backup_keep "$GM_DEF_BACKUP_KEEP")"
    local v=$REPLY
    [[ $v =~ ^[0-9]+$ ]] && (( 10#$v >= 1 )) || die "عدد نامعتبر."
    config_set_number backup_keep "$v" && ok "ذخیره شد."
}

settings_toggle_firewall() {
    need_root
    local cur new
    cur=$(config_get firewall_auto "true")
    [[ $cur == true ]] && new=false || new=true
    config_set firewall_auto "$new"
    ok "مدیریت خودکار فایروال: $new"
}

settings_set_source() {
    need_root
    ask "آدرس منبع نصب (برای دستور تک‌خطی سمت خارجی)" "$(config_get install_source "")"
    local v=$REPLY
    if [[ -n $v ]]; then
        v=${v%/}
        [[ $v == http://* || $v == https://* ]] || die "آدرس باید با http:// یا https:// شروع شود."
    fi
    config_set install_source "$v"
    ok "ذخیره شد."
}

settings_set_protocol() {
    need_root
    pick "پروتکل Tunnel Inbound:" "auto (تشخیص از نسخه Xray)" "tunnel" "dokodemo-door"
    case $PICK_INDEX in
        1) config_set xray_protocol_pref auto ;;
        2) config_set xray_protocol_pref tunnel ;;
        3) config_set xray_protocol_pref dokodemo-door ;;
    esac
    ok "ذخیره شد."
}

settings_reset() {
    need_root
    ask_yes_no "بازگردانی تنظیمات به پیش‌فرض؟" n || return 0
    backup_create "pre-settings-reset" >/dev/null
    config_write_defaults "$(config_get range "$GM_DEF_RANGE")"
    ok "تنظیمات بازنشانی شد."
}
