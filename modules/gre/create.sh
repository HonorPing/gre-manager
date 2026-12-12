#!/usr/bin/env bash
# GRE Tunnel Manager - ایجاد تونل GRE

gre_create_usage() {
    cat <<'EOF'
استفاده: gre-manager add [گزینه‌ها]
  --name <name>          نام تونل (مثلاً gre-de)
  --remote-ip <ip>       IP عمومی سرور خارجی
  --local-ip <ip>        IP عمومی سرور ایران (پیش‌فرض: تشخیص خودکار)
  --interface <if>       نام interface در ایران (پیش‌فرض: همان نام تونل)
  --subnet <cidr>        زیرشبکه /30 (پیش‌فرض: تخصیص خودکار)
  --mtu <n>              MTU (پیش‌فرض 1390)
  --ttl <n>              TTL (پیش‌فرض 64)
  --key <n>              کلید GRE (اختیاری، 0..4294967295)
  --no-start             سرویس را start نکن
  --no-firewall          قاعده فایروال اضافه نکن
  -y, --yes              بدون پرسش تأیید
EOF
}

gre_create_parse() {
    CREATE_NAME=""; CREATE_REMOTE=""; CREATE_LOCAL=""; CREATE_IFACE=""
    CREATE_SUBNET=""; CREATE_MTU=""; CREATE_TTL=""; CREATE_KEY=""
    CREATE_START=1; CREATE_FIREWALL=1; CREATE_YES=0
    while (($#)); do
        case $1 in
            --name) CREATE_NAME=${2-}; shift 2 ;;
            --remote-ip|--remote) CREATE_REMOTE=${2-}; shift 2 ;;
            --local-ip|--local) CREATE_LOCAL=${2-}; shift 2 ;;
            --interface) CREATE_IFACE=${2-}; shift 2 ;;
            --subnet) CREATE_SUBNET=${2-}; shift 2 ;;
            --mtu) CREATE_MTU=${2-}; shift 2 ;;
            --ttl) CREATE_TTL=${2-}; shift 2 ;;
            --key) CREATE_KEY=${2-}; shift 2 ;;
            --no-start) CREATE_START=0; shift ;;
            --no-firewall) CREATE_FIREWALL=0; shift ;;
            -y|--yes) CREATE_YES=1; shift ;;
            -h|--help) gre_create_usage; exit 0 ;;
            *) die "گزینه ناشناخته: $1" ;;
        esac
    done
}

gre_create() {
    need_root
    need_cmd ip jq
    gre_create_parse "$@"
    ensure_dirs
    runtime_checks

    title "ایجاد تونل GRE جدید"

    local name=$CREATE_NAME
    if [[ -z $name ]]; then
        local guess="gre-$(date +%d%H%M 2>/dev/null)"
        ask "نام تونل (مثلاً gre-de)" "$guess"
        name=$REPLY
    fi
    require_name "$name"
    tunnel_exists "$name" && die "تونل $name قبلاً وجود دارد."

    local remote=$CREATE_REMOTE
    if [[ -z $remote ]]; then
        while true; do
            ask "IP عمومی سرور خارجی" ""
            remote=$REPLY
            v_ipv4 "$remote" && break
            warn "IPv4 نامعتبر است."
        done
    fi
    require_ipv4 "$remote"

    local local_ip=$CREATE_LOCAL
    if [[ -z $local_ip ]]; then
        local_ip=$(detect_local_ip "$remote")
        [[ -n $local_ip ]] || die "تشخیص IP عمومی سرور ایران ناموفق بود؛ با --local-ip وارد کنید."
        info "IP عمومی سرور ایران (تشخیص خودکار): $local_ip"
        if (( ! CREATE_YES )); then
            ask "IP عمومی سرور ایران" "$local_ip"
            local_ip=$REPLY
        fi
    fi
    require_ipv4 "$local_ip"
    [[ $local_ip == "$remote" ]] && die "IP سرور ایران و خارجی نباید یکی باشند."

    if tunnel_by_remote_ip "$remote" >/dev/null 2>&1; then
        local other; other=$(tunnel_by_remote_ip "$remote")
        warn "برای IP $remote قبلاً تونل $other ساخته شده است."
    fi

    local iface=${CREATE_IFACE:-$name}
    v_iface "$iface" || die "نام interface نامعتبر است."
    if iface_exists "$iface"; then
        if tunnel_by_iface "$iface" >/dev/null 2>&1; then
            die "interface $iface متعلق به تونل دیگری است."
        fi
        warn "interface $iface از قبل روی سیستم وجود دارد و حذف/بازسازی می‌شود."
    fi

    local mtu=${CREATE_MTU:-$(config_get mtu 1390)}
    if ! [[ $mtu =~ ^[0-9]+$ ]] || (( 10#$mtu < 576 || 10#$mtu > 9000 )); then
        die "MTU نامعتبر: $mtu"
    fi
    local ttl=${CREATE_TTL:-$(config_get ttl 64)}
    if ! [[ $ttl =~ ^[0-9]+$ ]] || (( 10#$ttl < 1 || 10#$ttl > 255 )); then
        die "TTL نامعتبر: $ttl"
    fi
    local key=${CREATE_KEY:-}
    if [[ -n $key ]]; then
        [[ $key =~ ^[0-9]+$ ]] || die "کلید GRE باید عدد باشد."
        (( 10#$key <= 4294967295 )) || die "کلید GRE بیش از حد بزرگ است."
    fi

    local subnet="" local_gre="" remote_gre=""
    if [[ -n $CREATE_SUBNET ]]; then
        v_cidr "$CREATE_SUBNET" || die "زیرشبکه نامعتبر: $CREATE_SUBNET"
        [[ $CREATE_SUBNET == */30 ]] || die "زیرشبکه باید /30 باشد."
        subnet=$CREATE_SUBNET
        # نرمال‌سازی آدرس شبکه
        local base_int m
        base_int=$(ip_to_int "${subnet%/*}")
        m=$(cidr_mask 30)
        base_int=$(( base_int & m ))
        subnet="$(int_to_ip "$base_int")/30"
        local_gre=$(int_to_ip $(( base_int + 1 )))
        remote_gre=$(int_to_ip $(( base_int + 2 )))
        alloc_network_used "$subnet" "$name" && die "زیرشبکه $subnet قبلاً تخصیص یافته است."
    fi

    if [[ -z $subnet ]]; then
        gm_lock || die "امکان تخصیص زیرشبکه نیست."
        local alloc
        if ! alloc=$(alloc_reserve "$name"); then
            gm_unlock
            die "زیرشبکه آزادی در بازه $(alloc_range) پیدا نشد."
        fi
        gm_unlock
        IFS='|' read -r subnet local_gre remote_gre <<<"$alloc"
        info "زیرشبکه تخصیص‌یافته: $subnet (ایران: $local_gre، خارج: $remote_gre)"
    fi

    # چاپ خلاصه و تأیید
    title "خلاصه تونل"
    printf '  %-22s %s\n' "نام" "$name"
    printf '  %-22s %s\n' "interface (ایران)" "$iface"
    printf '  %-22s %s\n' "IP عمومی ایران" "$local_ip"
    printf '  %-22s %s\n' "IP عمومی خارج" "$remote"
    printf '  %-22s %s\n' "زیرشبکه" "$subnet"
    printf '  %-22s %s -> %s\n' "آدرس GRE" "$local_gre" "$remote_gre"
    printf '  %-22s %s\n' "MTU / TTL" "$mtu / $ttl"
    [[ -n $key ]] && printf '  %-22s %s\n' "کلید GRE" "$key"
    if (( ! CREATE_YES )); then
        ask_yes_no "ایجاد شود؟" y || die "لغو شد."
    fi

    local json
    json=$(jq -n \
        --arg name "$name" --arg iface "$iface" \
        --arg lp "$local_ip" --arg rp "$remote" \
        --arg li "$local_gre" --arg ri "$remote_gre" --arg sn "$subnet" \
        --argjson mtu "$mtu" --argjson ttl "$ttl" --arg key "$key" \
        --arg ts "$(now_ts)" \
        '{name:$name, role:"local", interface:$iface,
          local_public_ip:$lp, remote_public_ip:$rp,
          local_ip:$li, remote_ip:$ri, subnet:$sn,
          mtu:$mtu, ttl:$ttl, key:(if $key=="" then null else ($key|tonumber) end),
          status:"created", created_at:$ts, updated_at:$ts}')

    gm_lock || die "قفل در دسترس نیست."
    printf '%s' "$json" | tunnel_save "$name"
    if [[ -n $CREATE_SUBNET ]]; then
        alloc_assign "$name" "$subnet" "$local_gre" "$remote_gre"
    fi
    gm_unlock
    ok "تنظیمات تونل $name ذخیره شد."

    if (( CREATE_FIREWALL )); then
        gm_lock && fw_ensure_gre "$name" "$remote" "$iface" || warn "قاعده فایروال اضافه نشد."
        gm_unlock
    fi

    gre_systemd_write "$name"
    gre_systemd_reload
    gre_systemd_enable "$name"

    if (( CREATE_START )); then
        if gre_systemd_start "$name"; then
            ok "سرویس $(gre_unit_name "$name") اجرا شد."
        else
            warn "اجرای سرویس ناموفق بود؛ لاگ: journalctl -u $(gre_unit_name "$name")"
        fi
    fi

    # بررسی سریع
    if iface_exists "$iface"; then
        ok "interface $iface فعال است."
        if wait_for_ping "$remote_gre" 3; then
            ok "پینگ روی تونل به $remote_gre موفق است."
        else
            warn "پینگ به $remote_gre ناموفق است — سمت خارجی هنوز تنظیم نشده باشد."
        fi
    fi

    log_audit "tunnel created: $name $iface $local_ip->$remote $subnet"
    remote_write_artifact "$name"
    title "مرحله بعد: راه‌اندازی سمت خارجی"
    info "دستور نصب سمت خارجی:"
    hint "  gre-manager remote $name"
    info "فایل آماده انتقال: $GM_ETC/remote/${name}-remote.sh"
    info "پس از برقراری تونل: gre-manager test $name"
}
