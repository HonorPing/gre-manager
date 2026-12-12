#!/usr/bin/env bash
# GRE Tunnel Manager - مدیریت Tunnel Inbound در 3x-ui
#
# نکات تأییدشده روی Xray 26.11.9 / 3x-ui v3.12:
#  - پروتکل "tunnel" از Xray 25.8.3 جای dokodemo-door را گرفت (نام‌های canonical:
#    allowedNetwork / rewriteAddress / rewritePort).
#  - portMap فقط وقتی معنا دارد که inbound روی چند پورت listen کند؛ در 3x-ui هر
#    inbound تک‌پورت است، بنابراین برای هر پورت یک Tunnel Inbound ساخته می‌شود.
#  - 3x-ui تگ inbound را به‌صورت in-<port>-<network> می‌سازد.

xui_tunnel_supported_protocol() {
    local panel=$1
    local pref; pref=$(config_get xray_protocol_pref auto)
    [[ $pref == dokodemo-door || $pref == tunnel ]] && { printf '%s' "$pref"; return; }
    local xv; xv=$(xui_xray_version "$panel")
    if [[ -n $xv ]] && semver_ge "$xv" "25.8.3"; then
        printf 'tunnel'
    else
        printf 'dokodemo-door'
    fi
}

xui_tunnel_expected_tag() {
    local port=$1 network=$2
    local n=${network%%,*}
    printf 'in-%s-%s' "$port" "$n"
}

xui_tunnel_settings() {
    local protocol=$1 target_addr=$2 target_port=$3 network=$4
    if [[ $protocol == tunnel ]]; then
        local addr=${target_addr:-localhost}
        local port_json
        if [[ -z $target_port ]]; then port_json=0; else port_json=$target_port; fi
        jq -n --arg a "$addr" --argjson p "$port_json" --arg n "$network" \
            '{allowedNetwork:$n, rewriteAddress:$a, rewritePort:$p, portMap:{}, followRedirect:false}'
    else
        local addr=${target_addr:-localhost}
        jq -n --arg a "$addr" --argjson p "$target_port" --arg n "$network" \
            '{address:$a, port:$p, network:$n, followRedirect:false}'
    fi
}

xui_tunnel_stream() {
    local network=$1
    jq -n --arg n "${network%%,*}" '{network:$n, security:"none"}'
}

xui_tunnel_port_in_use() {
    local panel=$1 port=$2
    local list
    list=$(xui_inbounds "$panel" 2>/dev/null) || return 0
    printf '%s' "$list" | jq -e --argjson p "$port" \
        '[.[] | select((.port|tonumber) == $p)] | length > 0' >/dev/null 2>&1
}

xui_tunnel_find_record() {
    local key=$1
    if [[ -f $(inbound_path "$key") ]]; then printf '%s' "$key"; return 0; fi
    local f
    for f in "$GM_INBOUND_DIR"/*.json; do
        [[ -e $f ]] || continue
        if [[ $(jq -r .tag "$f") == "$key" ]]; then basename "$f" .json; return 0; fi
    done
    return 1
}

xui_tunnel_usage() {
    cat <<'EOF'
استفاده: gre-manager tunnel <add|list|show|edit|delete> [گزینه‌ها]

add:
  --panel <نام پنل>
  --name <برچسب>            (پیش‌فرض: tr-<port>-<network>)
  --port <پورت ورودی>       (مثلاً 232)
  --network tcp|udp|tcp,udp (پیش‌فرض tcp)
  --target-address <ip>     (پیش‌فرض: IP خارجی تونل؛ خالی = localhost سمت خارج)
  --target-port <پورت>      (پیش‌فرض: همان پورت ورودی)
  --tunnel <gre>            تونل GRE مرتبط (برای تگ و مستندسازی)
  --follow-redirect true|false
EOF
}

xui_tunnel_add() {
    need_root
    local panel="" name="" port="" network="tcp" taddr="" tport="" gre="" follow="false"
    while (($#)); do
        case $1 in
            --panel) panel=${2-}; shift 2 ;;
            --name) name=${2-}; shift 2 ;;
            --port) port=${2-}; shift 2 ;;
            --network) network=${2-}; shift 2 ;;
            --target-address) taddr=${2-}; shift 2 ;;
            --target-port) tport=${2-}; shift 2 ;;
            --tunnel) gre=${2-}; shift 2 ;;
            --follow-redirect) follow=${2-}; shift 2 ;;
            -h|--help) xui_tunnel_usage; return 0 ;;
            *) die "گزینه ناشناخته: $1" ;;
        esac
    done

    title "ایجاد Tunnel Inbound"
    if [[ -z $panel ]]; then
        local -a panels=()
        mapfile -t panels < <(panel_list)
        ((${#panels[@]})) || die "ابتدا یک پنل اضافه کنید: gre-manager panel add"
        if ((${#panels[@]} == 1)); then
            panel=${panels[0]}
            info "پنل: $panel"
        else
            pick "پنل مقصد:" "${panels[@]}"
            panel=$PICK_VALUE
        fi
    fi
    panel_exists "$panel" || die "پنل $panel یافت نشد."

    if [[ -z $port ]]; then
        while true; do
            ask "پورت ورودی Tunnel Inbound" "232"
            port=$REPLY
            v_port "$port" && break
            warn "پورت نامعتبر."
        done
    fi
    v_port "$port" || die "پورت نامعتبر."
    v_network "$network" || die "network باید tcp یا udp یا tcp,udp باشد."

    if [[ -z $gre && -n $(panel_field "$panel" gre_tunnel "") ]]; then
        gre=$(panel_field "$panel" gre_tunnel "")
    fi
    if [[ -n $gre ]]; then
        tunnel_exists "$gre" || die "تونل $gre یافت نشد."
    fi

    if [[ -z $taddr ]]; then
        local def_addr=""
        [[ -n $gre ]] && def_addr=$(tunnel_field "$gre" remote_ip)
        info "مقصد (rewriteAddress) خالی یعنی localhost سمت سرور خارجی."
        ask "آدرس مقصد در سمت خارج" "$def_addr"
        taddr=$REPLY
    fi
    if [[ -n $taddr ]]; then
        v_host "$taddr" || die "آدرس مقصد نامعتبر است."
    fi

    if [[ -z $tport ]]; then
        ask "پورت مقصد در سمت خارج" "$port"
        tport=$REPLY
    fi
    v_port "$tport" || die "پورت مقصد نامعتبر."
    [[ $follow == true || $follow == false ]] || die "follow-redirect باید true یا false باشد."

    if xui_tunnel_port_in_use "$panel" "$port"; then
        die "پورت $port روی پنل $panel قبلاً استفاده شده است."
    fi

    local protocol settings stream tag_expected
    protocol=$(xui_tunnel_supported_protocol "$panel")
    settings=$(xui_tunnel_settings "$protocol" "$taddr" "$tport" "$network")
    stream=$(xui_tunnel_stream "$network")
    tag_expected=$(xui_tunnel_expected_tag "$port" "$network")

    info "پروتکل: $protocol | تگ انتظار: $tag_expected"
    [[ -z $name ]] && name="tun-${port}-${network%%,*}"
    v_name "$name" || die "نام/برچسب نامعتبر."

    local remark="gre-manager:${name}"
    info "در حال ساخت inbound روی پنل $panel..."
    local out
    out=$(xui_inbound_add "$panel" \
        "up=0" "down=0" "total=0" "remark=$remark" "enable=true" "expiryTime=0" \
        "listen=" "port=$port" "protocol=$protocol" \
        "settings=$settings" "streamSettings=$stream" \
        "sniffing={\"enabled\":false,\"destOverride\":[\"http\",\"tls\"]}" \
        "allocate={\"strategy\":\"always\",\"refresh\":5,\"concurrency\":3}") || die "ساخت inbound ناموفق: ${XUI_ERR:-نامشخص}"

    local id tag
    id=$(printf '%s' "$out" | xui_unwrap_obj | jq -r '.id // empty' 2>/dev/null)
    tag=$(printf '%s' "$out" | xui_unwrap_obj | jq -r '.tag // empty' 2>/dev/null)
    if [[ -z $id ]]; then
        # بازخوانی از لیست بر اساس remark
        local list
        list=$(xui_inbounds "$panel")
        id=$(printf '%s' "$list" | jq -r --arg r "$remark" \
            '[.[] | select(.remark==$r)] | sort_by(.id) | last | .id // empty')
        tag=$(printf '%s' "$list" | jq -r --arg r "$remark" \
            '[.[] | select(.remark==$r)] | sort_by(.id) | last | .tag // empty')
    fi
    [[ -n $id ]] || die "inbound ساخته شد اما شناسه آن پیدا نشد."
    [[ -z $tag ]] && tag=$tag_expected

    ok "inbound ساخته شد (id=$id, tag=$tag)."
    if [[ $tag != "$tag_expected" ]]; then
        warn "تگ واقعی ($tag) با تگ مورد انتظار ($tag_expected) فرق دارد؛ از تگ واقعی استفاده می‌شود."
    fi

    info "ری‌استارت Xray..."
    xui_restart_xray "$panel"
    sleep 2

    local cfg
    if cfg=$(xui_config_json "$panel" 2>/dev/null); then
        if printf '%s' "$cfg" | jq -e --arg t "$tag" '[.inbounds[].tag] | index($t)' >/dev/null 2>&1; then
            ok "inbound در تنظیمات نهایی Xray حاضر است."
        else
            warn "inbound در تنظیمات نهایی Xray دیده نشد؛ وضعیت پنل را بررسی کنید."
        fi
    fi

    local json
    json=$(jq -n \
        --arg name "$name" --arg panel "$panel" --argjson id "$id" --arg tag "$tag" \
        --arg protocol "$protocol" --argjson port "$port" --arg network "$network" \
        --arg taddr "$taddr" --argjson tport "$tport" --arg follow "$follow" \
        --arg gre "$gre" --arg remark "$remark" --arg ts "$(now_ts)" \
        '{name:$name, panel:$panel, id:$id, tag:$tag, protocol:$protocol,
          port:$port, network:$network, target_address:$taddr, target_port:$tport,
          follow_redirect:($follow=="true"), gre_tunnel:(if $gre=="" then null else $gre end),
          remark:$remark, created_at:$ts}')
    gm_lock
    printf '%s' "$json" | inbound_save "$name"
    gm_unlock

    log_audit "tunnel inbound created: $name panel=$panel id=$id tag=$tag port=$port target=$taddr:$tport"
    info "برای اتصال به outbound: gre-manager route add --panel $panel --inbound-tag $tag --outbound-tag <tag>"
}

xui_tunnel_list() {
    ensure_dirs
    local names; names=$(inbound_list)
    if [[ -z $names ]]; then
        warn "هیچ Tunnel Inbound ثبت نشده است."
        return 0
    fi
    title "Tunnel Inboundها"
    local rows=() n
    while read -r n; do
        [[ -n $n ]] || continue
        local panel tag port target network proto
        panel=$(inbound_load "$n" | jq -r .panel)
        tag=$(inbound_load "$n" | jq -r .tag)
        port=$(inbound_load "$n" | jq -r .port)
        target=$(inbound_load "$n" | jq -r '"\(.target_address):\(.target_port)"')
        network=$(inbound_load "$n" | jq -r .network)
        proto=$(inbound_load "$n" | jq -r .protocol)
        rows+=("$n|$panel|$tag|$port|$target|$network|$proto")
    done <<<"$names"
    print_table "نام|پنل|تگ|پورت|مقصد|شبکه|پروتکل" "${rows[@]}"
}

xui_tunnel_show() {
    local key=$1 rec
    rec=$(xui_tunnel_find_record "$key") || die "رکورد Tunnel Inbound یافت نشد: $key"
    inbound_load "$rec" | jq .
    local panel id
    panel=$(inbound_load "$rec" | jq -r .panel)
    id=$(inbound_load "$rec" | jq -r .id)
    if xui_inbound_get "$panel" "$id" >/dev/null 2>&1; then
        ok "در پنل $panel موجود است."
    else
        warn "در پنل $panel یافت نشد (ممکن است حذف شده باشد)."
    fi
}

xui_tunnel_edit() {
    local key=$1; shift
    local rec; rec=$(xui_tunnel_find_record "$key") || die "رکورد یافت نشد."
    need_root
    local panel id port network taddr tport
    panel=$(inbound_load "$rec" | jq -r .panel)
    id=$(inbound_load "$rec" | jq -r .id)
    port=$(inbound_load "$rec" | jq -r .port)
    network=$(inbound_load "$rec" | jq -r .network)
    taddr=$(inbound_load "$rec" | jq -r .target_address)
    tport=$(inbound_load "$rec" | jq -r .target_port)

    ask "آدرس مقصد" "$taddr"; taddr=$REPLY
    ask "پورت مقصد" "$tport"; tport=$REPLY
    v_port "$tport" || die "پورت مقصد نامعتبر."
    if [[ -n $taddr ]]; then
        v_host "$taddr" || die "آدرس نامعتبر."
    fi

    local cur protocol settings
    protocol=$(xui_tunnel_supported_protocol "$panel")
    settings=$(xui_tunnel_settings "$protocol" "$taddr" "$tport" "$network")

    xui_inbound_update "$panel" "$id" \
        "up=0" "down=0" "total=0" "remark=$(inbound_load "$rec" | jq -r .remark)" \
        "enable=true" "expiryTime=0" "listen=" "port=$port" "protocol=$protocol" \
        "settings=$settings" "streamSettings=$(xui_tunnel_stream "$network")" \
        "sniffing={\"enabled\":false}" || die "به‌روزرسانی inbound ناموفق: ${XUI_ERR:-}"

    local json
    json=$(inbound_load "$rec" | jq --arg a "$taddr" --argjson p "$tport" '.target_address=$a | .target_port=$p')
    printf '%s' "$json" | inbound_save "$rec"
    xui_restart_xray "$panel"
    ok "Tunnel Inbound $rec به‌روزرسانی شد."
}

xui_tunnel_delete() {
    local key=$1
    local rec; rec=$(xui_tunnel_find_record "$key") || die "رکورد یافت نشد."
    need_root
    local panel id tag
    panel=$(inbound_load "$rec" | jq -r .panel)
    id=$(inbound_load "$rec" | jq -r .id)
    tag=$(inbound_load "$rec" | jq -r .tag)

    local rules
    rules=$(xui_route_find_by_inbound "$panel" "$tag" 2>/dev/null || true)
    if [[ -n $rules ]]; then
        warn "قواعد routing زیر به این inbound اشاره می‌کنند:"
        printf '%s\n' "$rules" | sed 's/^/  - /'
    fi
    warn "این inbound از پنل $panel حذف می‌شود."
    ask_yes_no "ادامه می‌دهید؟" n || { info "لغو شد."; return 0; }

    xui_inbound_del "$panel" "$id" || warn "حذف از پنل ناموفق بود: ${XUI_ERR:-}"
    xui_restart_xray "$panel"
    inbound_delete_file "$rec"
    log_audit "tunnel inbound deleted: $rec panel=$panel id=$id"
    ok "حذف شد."
}
