#!/usr/bin/env bash
# GRE Tunnel Manager - تونل چندسروری روی همان هسته
#
# هر تونل دو سرور ثبت‌شده دارد: یکی ایران و یکی خارج. رکورد تونل همان
# رکورد schema 2 است که همه فیلدهای نسخه قبلی را نگه می‌دارد، پس systemd،
# firewall، اسکریپت سمت خارجی و پنل وب بدون تغییر از آن استفاده می‌کنند.

mtunnel_usage() {
    cat <<'EOF'
استفاده: gre-manager mtunnel <زیردستور> [گزینه‌ها]

  create     ساخت تونل بین دو سرور ثبت‌شده
             --iran <server> --foreign <server> [--name <name>]
             [--interface <if>] [--foreign-interface <if>] [--subnet a.b.c.0/30]
             [--mtu <mtu>] [--ttl <ttl>] [--key <n>]
             [--no-start] [--no-firewall] [-y]
  list       فهرست تونل‌ها [--iran <server>] [--foreign <server>]
  show       جزئیات تونل: mtunnel show <name>
  status     وضعیت کامل یک یا همه تونل‌ها: mtunnel status [name]
  test       تست پینگ روی تونل: mtunnel test <name>
  start      اجرای تونل: mtunnel start <name>
  stop       توقف تونل: mtunnel stop <name>
  restart    ری‌استارت یک تونل (بقیه تونل‌ها دست نمی‌خورند): mtunnel restart <name>
  delete     حذف تونل: mtunnel delete <name> [-y] [--with-xui]
  deploy     اجرای اسکریپت سمت خارجی روی سرور خارجی از طریق SSH: mtunnel deploy <name> [-y]

نمونه:
  gre-manager mtunnel create --name gre-de --iran iran-1 --foreign de-1
  gre-manager mtunnel list --foreign de-1
  gre-manager topology
EOF
}

tunnel_count() {
    local n=0 name
    while read -r name; do [[ -n $name ]] && ((n++)); done < <(tunnel_list)
    echo "$n"
}

# آیا این نام interface (روی هر دو سمت) قبلاً استفاده شده است؟
mtunnel_iface_in_use() {
    local want=$1 me=${2-} name a b c
    while read -r name; do
        [[ -n $name ]] || continue
        [[ $name == "$me" ]] && continue
        a=$(tunnel_field "$name" interface "")
        b=$(tunnel_field "$name" interface_iran "")
        c=$(tunnel_field "$name" interface_foreign "")
        [[ $want == "$a" || $want == "$b" || $want == "$c" ]] && return 0
    done < <(tunnel_list)
    return 1
}

# تونل‌هایی که با فیلتر سرور هم‌خوان‌اند
mtunnel_names() {
    local iran=${1-} foreign=${2-} name
    while read -r name; do
        [[ -n $name ]] || continue
        if [[ -n $iran ]]; then
            [[ $(tunnel_field "$name" server_iran "") == "$iran" ]] || continue
        fi
        if [[ -n $foreign ]]; then
            [[ $(tunnel_field "$name" server_foreign "") == "$foreign" ]] || continue
        fi
        printf '%s\n' "$name"
    done < <(tunnel_list)
}

mtunnel_managed_locally() {
    local name=$1 v
    v=$(tunnel_field "$name" managed_locally "")
    [[ -n $v ]] && { [[ $v == true ]]; return; }
    # رکورد مهاجرت‌نشده: سمت ایران همان میزبان است
    local ip local_ip
    ip=$(tunnel_field "$name" local_public_ip "")
    local_ip=$(detect_local_ip)
    [[ -n $ip && $ip == "$local_ip" ]]
}

mtunnel_local_guard() {
    local name=$1
    if ! mtunnel_managed_locally "$name"; then
        die "تونل $name سمت ایرانش روی این میزبان نیست؛ از هاست $(tunnel_field "$name" server_iran) اجرا کنید."
    fi
}

mtunnel_parse_servers() {
    MT_IRAN=$(server_resolve "${MT_IRAN-}")
    MT_FOREIGN=$(server_resolve "${MT_FOREIGN-}")
    server_require_role "$MT_IRAN" iran
    server_require_role "$MT_FOREIGN" foreign
    [[ $(server_public_ip "$MT_IRAN") != "$(server_public_ip "$MT_FOREIGN")" ]] \
        || die "IP عمومی سرور ایران و خارج یکسان است."
}

mtunnel_create() {
    local name="" iran="" foreign="" iface="" fiface="" subnet=""
    local mtu="" ttl="" key="" start=1 firewall=1 yes=0

    while (( $# )); do
        case $1 in
            --name) name=${2-}; shift 2 ;;
            --iran|--iran-server) iran=${2-}; shift 2 ;;
            --foreign|--foreign-server) foreign=${2-}; shift 2 ;;
            --interface|--iface) iface=${2-}; shift 2 ;;
            --foreign-interface|--fiface) fiface=${2-}; shift 2 ;;
            --subnet) subnet=${2-}; shift 2 ;;
            --mtu) mtu=${2-}; shift 2 ;;
            --ttl) ttl=${2-}; shift 2 ;;
            --key) key=${2-}; shift 2 ;;
            --no-start) start=0; shift ;;
            --no-firewall) firewall=0; shift ;;
            -y|--yes) yes=1; shift ;;
            -h|--help) mtunnel_usage; return 0 ;;
            *) die "گزینه ناشناخته در mtunnel create: $1" ;;
        esac
    done

    need_root
    ensure_dirs
    [[ -n $iran ]] || die "سرور ایران را با --iran بدهید."
    [[ -n $foreign ]] || die "سرور خارج را با --foreign بدهید."
    MT_IRAN=$iran MT_FOREIGN=$foreign
    mtunnel_parse_servers

    local local_pub remote_pub
    local_pub=$(server_public_ip "$MT_IRAN")
    remote_pub=$(server_public_ip "$MT_FOREIGN")

    if [[ -z $name ]]; then
        name=$(mtunnel_suggest_name "$MT_IRAN" "$MT_FOREIGN")
    fi
    v_name "$name" || die "نام تونل نامعتبر است: $name"
    tunnel_exists "$name" && die "تونل $name از قبل وجود دارد."

    [[ -n $iface ]] || iface=$name
    v_iface "$iface" || die "نام interface ایران نامعتبر است: $iface"
    [[ -n $fiface ]] || fiface=$(mtunnel_suggest_iface "$name")
    v_iface "$fiface" || die "نام interface خارج نامعتبر است: $fiface"
    if mtunnel_iface_in_use "$iface" "$name" || mtunnel_iface_in_use "$fiface" "$name"; then
        die "این نام interface در تونل دیگری استفاده شده است."
    fi

    local mtu_v=${mtu:-$(config_get mtu 1390)}
    if ! [[ $mtu_v =~ ^[0-9]+$ ]] || (( 10#$mtu_v < 576 || 10#$mtu_v > 9000 )); then
        die "MTU نامعتبر: $mtu_v"
    fi
    local ttl_v=${ttl:-$(config_get ttl 64)}
    if ! [[ $ttl_v =~ ^[0-9]+$ ]] || (( 10#$ttl_v < 1 || 10#$ttl_v > 255 )); then
        die "TTL نامعتبر: $ttl_v"
    fi
    if [[ -n $key ]]; then
        [[ $key =~ ^[0-9]+$ ]] || die "کلید GRE باید عدد باشد."
        (( 10#$key <= 4294967295 )) || die "کلید GRE بیش از حد بزرگ است."
    fi

    local local_gre="" remote_gre="" manual_alloc=0
    if [[ -n $subnet ]]; then
        v_cidr "$subnet" || die "زیرشبکه نامعتبر: $subnet"
        [[ $subnet == */30 ]] || die "زیرشبکه باید /30 باشد."
        local base_int m
        base_int=$(ip_to_int "${subnet%/*}")
        m=$(cidr_mask 30)
        base_int=$(( base_int & m ))
        subnet="$(int_to_ip "$base_int")/30"
        local_gre=$(int_to_ip $(( base_int + 1 )))
        remote_gre=$(int_to_ip $(( base_int + 2 )))
        manual_alloc=1
        alloc_network_used "$subnet" "$name" && die "زیرشبکه $subnet قبلاً تخصیص یافته است."
        subnet_conflicts "$subnet" "$name" && die "زیرشبکه $subnet با شبکه‌های سیستم تداخل دارد."
        alloc_conflicts_tunnels "$subnet" "$name" && die "زیرشبکه $subnet با تونل دیگری تداخل دارد."
    fi

    local local_now; local_now=$(detect_local_ip)
    local managed=false
    [[ -n $local_now && $local_now == "$local_pub" ]] && managed=true

    title "خلاصه تونل چندسروری"
    printf '  %-22s %s\n' "نام" "$name"
    printf '  %-22s %s (%s)\n' "سرور ایران" "$MT_IRAN" "$local_pub"
    printf '  %-22s %s (%s)\n' "سرور خارج" "$MT_FOREIGN" "$remote_pub"
    printf '  %-22s %s\n' "interface ایران" "$iface"
    printf '  %-22s %s\n' "interface خارج" "$fiface"
    [[ -n $subnet ]] && printf '  %-22s %s (%s -> %s)\n' "زیرشبکه" "$subnet" "$local_gre" "$remote_gre"
    printf '  %-22s %s / %s\n' "MTU / TTL" "$mtu_v" "$ttl_v"
    [[ $managed == true ]] && printf '  %-22s %s\n' "اجرا روی این میزبان" "بله" \
                           || printf '  %-22s %s\n' "اجرا روی این میزبان" "خیر (سمت ایران روی $MT_IRAN)"
    if (( ! yes )); then
        ask_yes_no "ایجاد شود؟" y || { info "لغو شد."; return 0; }
    fi

    gm_lock || die "قفل در دسترس نیست."
    if (( manual_alloc == 0 )); then
        local alloc
        if ! alloc=$(alloc_reserve "$name" "$MT_IRAN" "$MT_FOREIGN"); then
            gm_unlock
            die "زیرشبکه آزادی در بازه $(alloc_range) پیدا نشد."
        fi
        IFS='|' read -r subnet local_gre remote_gre <<<"$alloc"
    else
        alloc_assign "$name" "$subnet" "$local_gre" "$remote_gre" "$MT_IRAN" "$MT_FOREIGN"
    fi

    local json
    json=$(jq -n \
        --arg name "$name" --arg iface "$iface" --arg fiface "$fiface" \
        --arg lp "$local_pub" --arg rp "$remote_pub" \
        --arg li "$local_gre" --arg ri "$remote_gre" --arg sn "$subnet" \
        --argjson mtu "$mtu_v" --argjson ttl "$ttl_v" --arg key "$key" \
        --arg iran "$MT_IRAN" --arg foreign "$MT_FOREIGN" \
        --argjson managed "$managed" --arg ts "$(now_ts)" \
        '{name:$name, role:"local", schema_version:2,
          server_iran:$iran, server_foreign:$foreign, managed_locally:$managed,
          interface:$iface, interface_iran:$iface, interface_foreign:$fiface,
          local_public_ip:$lp, remote_public_ip:$rp,
          local_ip:$li, remote_ip:$ri, subnet:$sn,
          mtu:$mtu, ttl:$ttl, key:(if $key=="" then null else ($key|tonumber) end),
          status:"created", created_at:$ts, updated_at:$ts}')
    if ! printf '%s' "$json" | tunnel_save "$name"; then
        alloc_release "$name"
        gm_unlock
        die "ذخیره تونل ناموفق بود."
    fi
    gm_unlock
    ok "تنظیمات تونل $name ذخیره شد."
    info "زیرشبکه: $subnet (ایران: $local_gre، خارج: $remote_gre)"

    if [[ $managed == true ]]; then
        mtunnel_bring_up "$name" "$firewall" "$start" || warn "راه‌اندازی محلی کامل نشد؛ وضعیت را بررسی کنید."
    else
        warn "سمت ایران روی این میزبان نیست؛ هیچ تغییر شبکه‌ای اعمال نشد."
        info "روی $MT_IRAN رکورد را وارد کنید و 'gre-manager mtunnel restart $name' بزنید."
    fi

    remote_write_artifact "$name"
    log_audit "multi tunnel created: $name $MT_IRAN($local_pub) -> $MT_FOREIGN($remote_pub) $subnet"
    echo
    if server_ssh_enabled "$MT_FOREIGN"; then
        hint "اجرای سمت خارجی روی $MT_FOREIGN: gre-manager mtunnel deploy $name"
    else
        hint "SSH برای $MT_FOREIGN فعال نیست؛ اسکریپت سمت خارجی را دستی اجرا کنید:"
        hint "  gre-manager remote $name"
    fi
}

mtunnel_suggest_name() {
    local iran=$1 foreign=$2 base cand n=1
    base="gre-$(printf '%s' "$iran" | tr -c 'a-z0-9-\n' '-')-$(printf '%s' "$foreign" | tr -c 'a-z0-9-\n' '-')"
    base=${base:0:20}
    base=${base%-}
    cand=$base
    while tunnel_exists "$cand"; do
        n=$((n + 1))
        cand="${base:0:18}-$n"
    done
    printf '%s' "$cand"
}

mtunnel_suggest_iface() {
    local name=$1 suffix
    suffix=${name#gre-}
    suffix=${suffix//[^a-z0-9]/-}
    suffix=${suffix:0:11}
    printf 'gf-%s' "$suffix"
}

# راه‌اندازی سمت محلی برای یک تونل (همان مسیر CLI فعلی)
mtunnel_bring_up() {
    local name=$1 firewall=${2:-1} start=${3:-1}
    local iface remote_pub
    iface=$(tunnel_field "$name" interface)
    remote_pub=$(tunnel_field "$name" remote_public_ip)

    if (( firewall )); then
        gm_lock && fw_ensure_gre "$name" "$remote_pub" "$iface" || warn "قاعده فایروال اضافه نشد."
        gm_unlock
    fi
    gre_systemd_write "$name" || return 1
    gre_systemd_reload
    gre_systemd_enable "$name"
    if (( start )); then
        gre_systemd_start "$name" || warn "اجرای سرویس ناموفق بود؛ لاگ: journalctl -u $(gre_unit_name "$name")"
    fi
    if (( start )) && iface_exists "$iface"; then
        wait_for_ping "$(tunnel_field "$name" remote_ip)" 3 \
            && ok "پینگ روی تونل به $(tunnel_field "$name" remote_ip) موفق است." \
            || warn "پینگ ناموفق است — سمت خارجی هنوز تنظیم نشده باشد."
    fi
}

mtunnel_list() {
    local iran="" foreign=""
    while (( $# )); do
        case $1 in
            --iran) iran=${2-}; shift 2 ;;
            --foreign) foreign=${2-}; shift 2 ;;
            -h|--help) mtunnel_usage; return 0 ;;
            *) die "گزینه ناشناخته در mtunnel list: $1" ;;
        esac
    done
    ensure_dirs
    local names rows=() name
    names=$(mtunnel_names "$iran" "$foreign")
    if [[ -z $names ]]; then
        warn "تونلی با این فیلتر ثبت نشده است."
        return 0
    fi
    title "تونل‌های چندسروری"
    while read -r name; do
        [[ -n $name ]] || continue
        local si sf iface subnet sv state
        si=$(tunnel_field "$name" server_iran "—")
        sf=$(tunnel_field "$name" server_foreign "—")
        iface=$(tunnel_field "$name" interface)
        subnet=$(tunnel_field "$name" subnet "—")
        sv="stopped"
        gre_service_is_active "$name" && sv="active"
        if mtunnel_managed_locally "$name"; then
            if iface_exists "$iface"; then
                state=$(cat "/sys/class/net/$iface/operstate" 2>/dev/null || echo unknown)
            else
                state="missing"
            fi
        else
            state="remote"
        fi
        rows+=("$name|$si|$sf|$iface|$subnet|$state|$sv")
    done <<<"$names"
    print_table "نام|ایران|خارج|interface|زیرشبکه|link|سرویس" "${rows[@]}"
    info "تعداد: ${#rows[@]}"
}

mtunnel_show() {
    local name=${1-}
    tunnel_resolve "$name" >/dev/null
    title "جزئیات تونل $name"
    tunnel_load "$name" | jq -r 'to_entries[] | "  \(.key): \(.value)"'
    echo
    mtunnel_managed_locally "$name" && gre_status_local "$name" || warn "این تونل روی این میزبان اجرا نمی‌شود."
    remote_artifact_status "$name"
}

mtunnel_status() {
    local name=${1-} names
    if [[ -n $name ]]; then
        tunnel_resolve "$name" >/dev/null
        names=$name
    else
        names=$(mtunnel_names "" "")
    fi
    [[ -n $names ]] || { warn "هیچ تونلی ثبت نشده است."; return 0; }
    local failed=0 n
    while read -r n; do
        [[ -n $n ]] || continue
        echo
        title "تونل $n ($(tunnel_field "$n" server_iran —) -> $(tunnel_field "$n" server_foreign —))"
        if ! mtunnel_managed_locally "$n"; then
            warn "سمت ایران روی این میزبان نیست؛ وضعیت محلی بررسی نشد."
            continue
        fi
        gre_status_local "$n" || failed=$((failed + 1))
    done <<<"$names"
    return $(( failed > 0 ))
}

mtunnel_test() {
    local name=${1-}
    tunnel_resolve "$name" >/dev/null
    mtunnel_local_guard "$name"
    gre_diag_tunnel "$name"
}

mtunnel_start() {
    local name=${1-}
    tunnel_resolve "$name" >/dev/null
    mtunnel_local_guard "$name"
    gre_start "$name"
}

mtunnel_stop() {
    local name=${1-}
    tunnel_resolve "$name" >/dev/null
    mtunnel_local_guard "$name"
    gre_stop "$name"
}

mtunnel_restart() {
    local name=${1-}
    tunnel_resolve "$name" >/dev/null
    mtunnel_local_guard "$name"
    gre_restart "$name"
}

mtunnel_delete() {
    local name="" yes=0 with_xui=0
    while (( $# )); do
        case $1 in
            -y|--yes) yes=1; shift ;;
            --with-xui) with_xui=1; shift ;;
            --*) die "گزینه ناشناخته در mtunnel delete: $1" ;;
            *) name=$1; shift ;;
        esac
    done
    need_root
    tunnel_resolve "$name" >/dev/null

    local maps; maps=$(mappings_for_tunnel "$name")
    if [[ -n $maps && $with_xui == 0 ]]; then
        warn "این تونل در مپینگ‌های X-UI استفاده می‌شود: $(printf '%s ' $maps)"
        warn "برای حذف هم‌زمان مسیرهای X-UI از --with-xui استفاده کنید."
    fi
    if (( ! yes )); then
        ask_yes_no "حذف نهایی تونل $name؟" n || { info "لغو شد."; return 0; }
    fi

    local iface remote_pub managed
    iface=$(tunnel_field "$name" interface)
    remote_pub=$(tunnel_field "$name" remote_public_ip)
    managed=$(mtunnel_managed_locally "$name" && echo 1 || echo 0)

    gm_lock || die "قفل در دسترس نیست."
    if (( managed )); then
        gre_systemd_stop "$name" >/dev/null 2>&1 || true
        gre_down_local "$name"
        gre_systemd_disable_remove "$name"
        fw_remove_gre "$name"
    fi
    if (( with_xui )); then
        gre_delete_related_xui "$name" || warn "حذف تنظیمات X-UI کامل نشد."
    fi
    alloc_release "$name"
    tunnel_delete_file "$name"
    rm -f "$(remote_script_path "$name")"
    gm_unlock

    log_audit "multi tunnel deleted: $name ($iface, $remote_pub)"
    ok "تونل $name حذف شد."
    info "زیرشبکه آزاد شد و بقیه تونل‌ها دست نخوردند."
}

# اجرای اسکریپت سمت خارجی روی سرور خارجی از طریق SSH
mtunnel_deploy() {
    local name="" yes=0
    while (( $# )); do
        case $1 in
            -y|--yes) yes=1; shift ;;
            --*) die "گزینه ناشناخته در mtunnel deploy: $1" ;;
            *) name=$1; shift ;;
        esac
    done
    need_root
    tunnel_resolve "$name" >/dev/null
    local foreign
    foreign=$(tunnel_field "$name" server_foreign "")
    [[ -n $foreign ]] || die "این تونل سرور خارج ثبت‌شده ندارد؛ از 'gre-manager remote' استفاده کنید."
    server_exists "$foreign" || die "سرور $foreign ثبت نشده است."
    if ! server_ssh_enabled "$foreign"; then
        warn "SSH برای $foreign فعال نیست."
        info "اسکریپت را دستی اجرا کنید: gre-manager remote $name"
        return 1
    fi

    local script; script=$(remote_script_path "$name")
    remote_write_artifact "$name" >/dev/null 2>&1 || true
    [[ -r $script ]] || die "اسکریپت سمت خارجی ساخته نشد: $script"

    if (( ! yes )); then
        ask_yes_no "اسکریپت روی $foreign اجرا شود؟" y || { info "لغو شد."; return 0; }
    fi
    info "اجرا روی $foreign ..."
    if ssh_run "$foreign" -- bash -s <"$script"; then
        ok "اسکریپت سمت خارجی روی $foreign اجرا شد."
        log_audit "remote deploy: $name on $foreign"
        mtunnel_managed_locally "$name" && wait_for_ping "$(tunnel_field "$name" remote_ip)" 3 \
            && ok "پینگ تونل برقرار است." || true
    else
        warn "اجرای اسکریپت روی $foreign ناموفق بود."
        return 1
    fi
}

topology_show() {
    ensure_dirs
    local servers; servers=$(server_list)
    if [[ -z $servers ]]; then
        warn "هیچ سروری ثبت نشده است. با 'gre-manager server add' شروع کنید."
        return 0
    fi
    title "توپولوژی شبکه"
    local irans foreigns id
    irans=$(server_list_role iran)
    foreigns=$(server_list_role foreign)

    if [[ -z $irans ]]; then
        warn "سرور ایران ثبت نشده است."
    fi
    while read -r id; do
        [[ -n $id ]] || continue
        local ip status local_flag
        ip=$(server_public_ip "$id")
        status=$(server_field "$id" status unknown)
        local_flag=""
        [[ -n $(detect_local_ip) && $ip == "$(detect_local_ip)" ]] && local_flag=" [این میزبان]"
        printf '\n%s%s  (%s, %s)%s\n' "● " "$id" "$ip" "$status" "$local_flag"
        local names; names=$(mtunnel_names "$id" "")
        if [[ -z $names ]]; then
            printf '   └─ (بدون تونل)\n'
            continue
        fi
        local n
        while read -r n; do
            [[ -n $n ]] || continue
            local f sv state
            f=$(tunnel_field "$n" server_foreign "—")
            sv="stopped"
            gre_service_is_active "$n" && sv="active"
            if mtunnel_managed_locally "$n" && iface_exists "$(tunnel_field "$n" interface)"; then
                state=$(cat "/sys/class/net/$(tunnel_field "$n" interface)/operstate" 2>/dev/null || echo unknown)
            else
                state="—"
            fi
            printf '   └─ %s → %s  %s  [%s / %s]\n' "$n" "$f" \
                "$(tunnel_field "$n" subnet —)" "$sv" "$state"
        done <<<"$names"
    done <<<"$irans"

    while read -r id; do
        [[ -n $id ]] || continue
        local cnt; cnt=$(mtunnel_names "" "$id" | grep -c . || true)
        printf '\n%s  (%s, %s) — %s تونل ورودی\n' "○ $id" "$(server_public_ip "$id")" \
            "$(server_field "$id" status unknown)" "$cnt"
    done <<<"$foreigns"
}

mtunnel_dispatch() {
    local sub=${1-}; shift || true
    case $sub in
        create|add|new) mtunnel_create "$@" ;;
        list|ls) mtunnel_list "$@" ;;
        show) mtunnel_show "${1-}" ;;
        status) mtunnel_status "${1-}" ;;
        test) mtunnel_test "${1-}" ;;
        start|up) mtunnel_start "${1-}" ;;
        stop|down) mtunnel_stop "${1-}" ;;
        restart) mtunnel_restart "${1-}" ;;
        delete|del|rm) mtunnel_delete "$@" ;;
        deploy) mtunnel_deploy "$@" ;;
        ""|help|-h|--help) mtunnel_usage ;;
        *) die "زیردستور نامعتبر: mtunnel $sub" ;;
    esac
}
