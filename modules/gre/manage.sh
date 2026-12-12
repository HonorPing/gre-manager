#!/usr/bin/env bash
# GRE Tunnel Manager - مدیریت تونل‌های موجود

gre_list() {
    ensure_dirs
    local names; names=$(tunnel_list)
    if [[ -z $names ]]; then
        warn "هیچ تونلی ثبت نشده است. با 'gre-manager add' یکی بسازید."
        return 0
    fi
    title "تونل‌های GRE"
    local rows=() name
    while read -r name; do
        [[ -n $name ]] || continue
        local iface subnet remote_pub local_ip remote_ip mtu state status
        iface=$(tunnel_field "$name" interface)
        subnet=$(tunnel_field "$name" subnet)
        remote_pub=$(tunnel_field "$name" remote_public_ip)
        local_ip=$(tunnel_field "$name" local_ip)
        remote_ip=$(tunnel_field "$name" remote_ip)
        mtu=$(tunnel_field "$name" mtu "?")
        if iface_exists "$iface"; then
            state=$(cat "/sys/class/net/$iface/operstate" 2>/dev/null || echo unknown)
        else
            state="missing"
        fi
        status="stopped"
        gre_service_is_active "$name" && status="active"
        [[ $state == missing && $status == active ]] && status="active(no-iface)"
        rows+=("$name|$iface|$subnet|$local_ip|$remote_ip|$remote_pub|$mtu|$state|$status")
    done <<<"$names"
    print_table "نام|interface|زیرشبکه|GRE ایران|GRE خارج|IP خارج|MTU|link|سرویس" "${rows[@]}"
    info "تعداد: $(tunnel_count)"
}

gre_show() {
    local name=$1
    tunnel_exists "$name" || die "تونل $name یافت نشد."
    ensure_dirs
    title "جزئیات تونل $name"
    tunnel_load "$name" | jq -r 'to_entries[] | "  \(.key): \(.value)"'
    echo
    gre_status_local "$name" || true
    echo
    remote_artifact_status "$name"
    local maps; maps=$(mappings_for_tunnel "$name" | tr '\n' ' ')
    info "مپینگ‌های مرتبط: ${maps:-—}"
}

gre_edit() {
    local name=$1
    tunnel_exists "$name" || die "تونل $name یافت نشد."
    need_root
    title "ویرایش تونل $name"
    local cur_remote cur_mtu cur_ttl cur_key
    cur_remote=$(tunnel_field "$name" remote_public_ip)
    cur_mtu=$(tunnel_field "$name" mtu 1390)
    cur_ttl=$(tunnel_field "$name" ttl 64)
    cur_key=$(tunnel_field "$name" key "")

    local tmpj; tmpj=$(tunnel_load "$name")

    ask "IP عمومی سرور خارجی" "$cur_remote"; local new_remote=$REPLY
    require_ipv4 "$new_remote"
    ask "MTU" "$cur_mtu"; local new_mtu=$REPLY
    [[ $new_mtu =~ ^[0-9]+$ ]] && (( 10#$new_mtu >= 576 && 10#$new_mtu <= 9000 )) || die "MTU نامعتبر."
    ask "TTL" "$cur_ttl"; local new_ttl=$REPLY
    [[ $new_ttl =~ ^[0-9]+$ ]] && (( 10#$new_ttl >= 1 && 10#$new_ttl <= 255 )) || die "TTL نامعتبر."
    ask "کلید GRE (خالی = بدون کلید)" "$cur_key"; local new_key=$REPLY
    if [[ -n $new_key ]]; then
        [[ $new_key =~ ^[0-9]+$ ]] && (( 10#$new_key <= 4294967295 )) || die "کلید GRE نامعتبر."
    fi

    local updated
    updated=$(printf '%s' "$tmpj" | jq \
        --arg rp "$new_remote" --argjson mtu "$new_mtu" --argjson ttl "$new_ttl" \
        --arg key "$new_key" --arg ts "$(now_ts)" \
        '.remote_public_ip=$rp | .mtu=$mtu | .ttl=$ttl
         | .key = (if $key=="" then null else ($key|tonumber) end)
         | .updated_at=$ts')
    gm_lock || die "قفل در دسترس نیست."
    printf '%s' "$updated" | tunnel_save "$name"
    gm_unlock

    local iface; iface=$(tunnel_field "$name" interface)
    gm_lock
    fw_ensure_gre "$name" "$new_remote" "$iface" || true
    gm_unlock
    gre_systemd_write "$name"
    gre_systemd_reload
    gre_systemd_restart "$name" || warn "ری‌استارت سرویس ناموفق بود."
    log_audit "tunnel edited: $name -> $new_remote mtu=$new_mtu ttl=$new_ttl"
    ok "تونل $name به‌روزرسانی شد."
}

gre_start() {
    need_root
    local name=$1
    tunnel_exists "$name" || die "تونل $name یافت نشد."
    gm_lock
    fw_ensure_gre "$name" "$(tunnel_field "$name" remote_public_ip)" "$(tunnel_field "$name" interface)" || true
    gre_systemd_start "$name" && ok "سرویس $name اجرا شد." || die "اجرای $name ناموفق بود."
    gm_unlock
    log_audit "tunnel started: $name"
}

gre_stop() {
    need_root
    local name=$1
    tunnel_exists "$name" || die "تونل $name یافت نشد."
    gm_lock
    gre_systemd_stop "$name"
    gm_unlock
    ok "سرویس $name متوقف شد."
    log_audit "tunnel stopped: $name"
}

gre_restart() {
    need_root
    local name=$1
    tunnel_exists "$name" || die "تونل $name یافت نشد."
    gm_lock
    if systemd_available; then
        gre_systemd_restart "$name" || die "ری‌استارت $name ناموفق بود."
    else
        gre_down_local "$name"
        gre_apply_local "$name"
    fi
    gm_unlock
    ok "تونل $name ری‌استارت شد."
    log_audit "tunnel restarted: $name"
}

gre_delete_related_xui() {
    local name=$1
    if ! declare -F mapping_teardown_for_tunnel >/dev/null; then
        return 0
    fi
    mapping_teardown_for_tunnel "$name"
}

gre_delete() {
    need_root
    local name=$1
    tunnel_exists "$name" || die "تونل $name یافت نشد."

    title "حذف تونل $name"
    local maps; maps=$(mappings_for_tunnel "$name")
    if [[ -n $maps ]]; then
        warn "این تونل در مپینگ‌های X-UI زیر استفاده می‌شود:"
        printf '  - %s\n' $maps
        warn "با حذف تونل، مسیرهای X-UI از کار می‌افتند."
    fi

    local choice
    pick "نحوه حذف:" \
        "فقط تونل حذف شود؛ تنظیمات X-UI دست‌نخورده بماند" \
        "تونل + مسیرهای routing/outbound مرتبط در X-UI حذف شوند" \
        "انصراف"
    choice=$PICK_INDEX
    case $choice in
        1) ;;
        2) ;;
        *) info "لغو شد."; return 0 ;;
    esac

    if [[ $choice == 1 && -n $maps ]]; then
        warn "مپینگ‌ها به تونل حذف‌شده اشاره خواهند کرد و در تست ناموفق می‌شوند."
    fi
    ask_yes_no "حذف نهایی تونل $name؟" n || { info "لغو شد."; return 0; }

    local iface remote_pub
    iface=$(tunnel_field "$name" interface)
    remote_pub=$(tunnel_field "$name" remote_public_ip)

    gm_lock || die "قفل در دسترس نیست."
    gre_systemd_stop "$name" >/dev/null 2>&1 || true
    gre_down_local "$name"
    gre_systemd_disable_remove "$name"
    fw_remove_gre "$name"
    if [[ $choice == 2 ]]; then
        gre_delete_related_xui "$name" || warn "حذف تنظیمات X-UI کامل نشد."
    fi
    alloc_release "$name"
    tunnel_delete_file "$name"
    rm -f "$(remote_script_path "$name")"
    gm_unlock

    log_audit "tunnel deleted: $name ($iface, $remote_pub)"
    ok "تونل $name حذف شد."

    # هشدار باقی‌مانده
    if ip -4 route show 2>/dev/null | grep -q "$remote_pub"; then
        warn "برای حذف دستی مسیرهای باقی‌مانده بررسی کنید: ip route | grep $remote_pub"
    fi
}
