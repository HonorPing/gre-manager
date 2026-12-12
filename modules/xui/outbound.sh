#!/usr/bin/env bash
# GRE Tunnel Manager - ساخت/مدیریت VLESS Outbound از لینک vless://

urldecode() {
    local s=${1//+/ }
    printf -v s '%b' "${s//%/\\x}"
    printf '%s' "$s"
}

# پارامترهای مجاز لینک VLESS؛ هر پارامتر ناشناخته خطای صریح می‌دهد
VLESS_ALLOWED_PARAMS="type security encryption flow sni host path serviceName mode alpn fp pbk sid spx allowInsecure headerType seed quicSecurity key authority ed eh extra mldsa65Verify pinnedPeerCertSha256"

xui_parse_vless_link() {
    local link=$1
    local err=""
    link=$(printf '%s' "$link" | tr -d '\r\n' | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')
    [[ $link == vless://* ]] || { XUI_ERR="لینک باید با vless:// شروع شود."; return 1; }

    local rest=${link#vless://}
    local remark=""
    if [[ $rest == *'#'* ]]; then
        remark=$(urldecode "${rest#*#}")
        rest=${rest%%#*}
    fi
    local query=""
    if [[ $rest == *'?'* ]]; then
        query=${rest#*\?}
        rest=${rest%%\?*}
    fi
    [[ $rest == *@* ]] || { XUI_ERR="لینک UUID ندارد."; return 1; }
    local uuid=${rest%@*}
    local hp=${rest##*@}

    local addr port
    if [[ $hp == \[*\]:* ]]; then
        addr=${hp%%]*}
        addr=${addr#[}
        port=${hp##*]:}
    else
        addr=${hp%:*}
        port=${hp##*:}
    fi
    v_uuid "$uuid" || { XUI_ERR="UUID لینک نامعتبر است: $uuid"; return 1; }
    v_host "$addr" || { XUI_ERR="آدرس لینک نامعتبر است: $addr"; return 1; }
    v_port "$port" || { XUI_ERR="پورت لینک نامعتبر است: $port"; return 1; }

    local -A p=(
        [type]="tcp" [security]="none" [encryption]="none" [flow]=""
        [sni]="" [host]="" [path]="" [serviceName]="" [mode]=""
        [alpn]="" [fp]="" [pbk]="" [sid]="" [spx]=""
        [allowInsecure]="0" [headerType]="none" [seed]=""
        [quicSecurity]="" [key]="" [authority]="" [ed]="" [eh]=""
        [extra]="" [mldsa65Verify]="" [pinnedPeerCertSha256]=""
    )
    local unknown=()
    if [[ -n $query ]]; then
        local -a pairs
        IFS='&' read -ra pairs <<<"$query"
        local pair k v
        for pair in "${pairs[@]}"; do
            [[ -n $pair ]] || continue
            k=${pair%%=*}
            v=${pair#*=}
            [[ -z $k ]] && continue
            case " $VLESS_ALLOWED_PARAMS " in
                *" $k "*) p[$k]=$(urldecode "$v") ;;
                *) unknown+=("$k") ;;
            esac
        done
    fi
    if ((${#unknown[@]})); then
        XUI_ERR="پارامتر(های) ناشناخته در لینک: ${unknown[*]} — برای جلوگیری از تنظیم ناقص، ساخت outbound متوقف شد."
        return 2
    fi

    local network=${p[type]} security=${p[security]} encryption=${p[encryption]} flow=${p[flow]}
    v_choice "$network" tcp ws grpc httpupgrade xhttp kcp quic http || { XUI_ERR="transport پشتیبانی نمی‌شود: $network"; return 1; }
    v_choice "$security" none tls reality || { XUI_ERR="security پشتیبانی نمی‌شود: $security"; return 1; }
    [[ -z $encryption || $encryption == none ]] || { XUI_ERR="در VLESS مقدار encryption باید none باشد."; return 1; }
    if [[ $security == reality ]]; then
        [[ -n ${p[pbk]} ]] || { XUI_ERR="برای reality پارامتر pbk (publicKey) الزامی است."; return 1; }
    fi
    [[ $network == ws && -z ${p[path]} ]] && p[path]="/"
    [[ $network == grpc && -z ${p[serviceName]} ]] && p[serviceName]=""
    [[ $network == httpupgrade && -z ${p[path]} ]] && p[path]="/"

    jq -n \
        --arg uuid "$uuid" --arg address "$addr" --argjson port "$port" \
        --arg network "$network" --arg security "$security" --arg flow "$flow" \
        --arg sni "${p[sni]}" --arg host "${p[host]}" --arg path "${p[path]}" \
        --arg serviceName "${p[serviceName]}" --arg mode "${p[mode]}" \
        --arg alpn "${p[alpn]}" --arg fp "${p[fp]}" --arg pbk "${p[pbk]}" \
        --arg sid "${p[sid]}" --arg spx "${p[spx]}" \
        --arg allowInsecure "${p[allowInsecure]}" --arg headerType "${p[headerType]}" \
        --arg seed "${p[seed]}" --arg quicSecurity "${p[quicSecurity]}" \
        --arg key "${p[key]}" --arg authority "${p[authority]}" \
        --arg ed "${p[ed]}" --arg eh "${p[eh]}" --arg extra "${p[extra]}" \
        --arg mldsa "${p[mldsa65Verify]}" --arg remark "$remark" \
        '{uuid:$uuid, address:$address, port:$port, network:$network, security:$security,
          flow:$flow, sni:$sni, host:$host, path:$path, serviceName:$serviceName,
          mode:$mode, alpn:(if $alpn=="" then [] else ($alpn|split(",")) end),
          fp:$fp, pbk:$pbk, sid:$sid, spx:$spx,
          allowInsecure:(($allowInsecure=="1") or ($allowInsecure=="true")),
          headerType:$headerType, seed:$seed, quicSecurity:$quicSecurity, key:$key,
          authority:$authority, ed:$ed, eh:$eh,
          extra:(if $extra=="" then null else ($extra|try fromjson catch null) end),
          mldsa65Verify:$mldsa, remark:$remark}'
}

# ساخت streamSettings از خروجی پارسر
xui_outbound_stream() {
    local parsed=$1
    printf '%s' "$parsed" | jq -c '
      . as $p |
      ( if $p.security == "tls" then
          { security: "tls",
            tlsSettings: (
              { serverName: $p.sni, allowInsecure: $p.allowInsecure }
              + (if ($p.alpn|length) > 0 then {alpn: $p.alpn} else {} end)
              + (if $p.fp != "" then {fingerprint: $p.fp} else {} end)
            ) }
        elif $p.security == "reality" then
          { security: "reality",
            realitySettings: (
              { serverName: $p.sni, fingerprint: (if $p.fp=="" then "chrome" else $p.fp end),
                publicKey: $p.pbk, shortId: $p.sid, spiderX: $p.spx }
              + (if $p.mldsa65Verify != "" then {mldsa65Verify: $p.mldsa65Verify} else {} end)
            ) }
        else { security: "none" } end )
      + { network: $p.network }
      + ( if $p.network == "tcp" then
            { tcpSettings: { header: (
                if $p.headerType == "http" then
                  { type: "http", request: { path: [ (if $p.path=="" then "/" else $p.path end) ],
                                            headers: { Host: [ $p.host ] } } }
                else { type: "none" } end ) } }
          elif $p.network == "ws" then
            { wsSettings: ( { path: (if $p.path=="" then "/" else $p.path end) }
                            + (if $p.host != "" then {headers:{Host:$p.host}} else {} end)
                            + (if $p.ed != "" then {maxEarlyData: ($p.ed|tonumber? // 0)} else {} end)
                            + (if $p.eh != "" then {earlyDataHeaderName: $p.eh} else {} end) ) }
          elif $p.network == "grpc" then
            { grpcSettings: ( { serviceName: $p.serviceName }
                              + (if $p.mode == "multi" then {multiMode: true} else {} end)
                              + (if $p.authority != "" then {authority: $p.authority} else {} end) ) }
          elif $p.network == "httpupgrade" then
            { httpupgradeSettings: ( { path: (if $p.path=="" then "/" else $p.path end) }
                                     + (if $p.host != "" then {host:$p.host} else {} end) ) }
          elif $p.network == "xhttp" then
            { xhttpSettings: ( { path: (if $p.path=="" then "/" else $p.path end) }
                               + (if $p.host != "" then {host:$p.host} else {} end)
                               + (if $p.mode != "" then {mode:$p.mode} else {} end)
                               + (if $p.extra != null then {extra:$p.extra} else {} end) ) }
          elif $p.network == "kcp" then
            { kcpSettings: ( { header: { type: (if $p.headerType=="" then "none" else $p.headerType end) } }
                             + (if $p.seed != "" then {seed:$p.seed} else {} end) ) }
          elif $p.network == "quic" then
            { quicSettings: { security: $p.quicSecurity, key: $p.key,
                              header: { type: (if $p.headerType=="" then "none" else $p.headerType end) } } }
          elif $p.network == "http" then
            { httpSettings: ( { path: (if $p.path=="" then "/" else $p.path end) }
                              + (if $p.host != "" then {host:[$p.host]} else {} end) ) }
          else {} end )'
}

# ساخت outbound کامل با جایگزینی آدرس تونل
xui_outbound_build() {
    local parsed=$1 address=$2 tag=$3
    local stream
    stream=$(xui_outbound_stream "$parsed") || return 1
    printf '%s' "$parsed" | jq -c --arg addr "$address" --arg tag "$tag" --argjson st "$stream" '
      { tag: $tag, protocol: "vless",
        settings: { vnext: [ { address: $addr, port: .port,
                               users: [ { id: .uuid,
                                          encryption: "none",
                                          flow: (if .flow=="" then "" else .flow end) } ] } ] },
        streamSettings: $st }'
}

xui_tunnel_suffix() {
    local t=$1
    t=${t#gre-}
    printf '%s' "$t"
}

xui_default_outbound_tag() {
    local tunnel=$1 port=$2
    printf 'out-%s-vless-%s' "$(xui_tunnel_suffix "$tunnel")" "$port"
}

xui_outbound_usage() {
    cat <<'EOF'
استفاده: gre-manager outbound <add|list|show|test|delete> [گزینه‌ها]

add:
  --link '<vless://...>'   لینک VLESS
  --tunnel <gre>           تونل GRE که IP آن جایگزین آدرس لینک می‌شود
  --panel <نام پنل>        پنل مقصد (پیش‌فرض: پنل نقش iran)
  --tag <tag>              تگ outbound (پیش‌فرض: out-<tunnel>-vless-<port>)
  --no-apply               فقط پیش‌نمایش، بدون اعمال روی پنل
EOF
}

xui_pick_panel() {
    local role=${1:-}
    local -a panels=()
    if [[ -n $role ]]; then
        mapfile -t panels < <(panel_list | while read -r p; do [[ $(panel_field "$p" role "") == "$role" ]] && echo "$p"; done)
    else
        mapfile -t panels < <(panel_list)
    fi
    ((${#panels[@]})) || return 1
    if ((${#panels[@]} == 1)); then
        printf '%s' "${panels[0]}"
        return 0
    fi
    pick "انتخاب پنل:" "${panels[@]}" >&2
    printf '%s' "$PICK_VALUE"
}

xui_outbound_add() {
    need_root
    local link="" tunnel="" panel="" tag="" apply=1
    while (($#)); do
        case $1 in
            --link) link=${2-}; shift 2 ;;
            --tunnel) tunnel=${2-}; shift 2 ;;
            --panel) panel=${2-}; shift 2 ;;
            --tag) tag=${2-}; shift 2 ;;
            --no-apply) apply=0; shift ;;
            -h|--help) xui_outbound_usage; return 0 ;;
            *) die "گزینه ناشناخته: $1" ;;
        esac
    done

    title "ساخت outbound از لینک VLESS"
    if [[ -z $link ]]; then
        ask "لینک VLESS" ""
        link=$REPLY
    fi
    local parsed
    if ! parsed=$(xui_parse_vless_link "$link"); then
        die "${XUI_ERR:-لینک VLESS نامعتبر است.}"
    fi
    info "لینک معتبر است: $(printf '%s' "$parsed" | jq -r '"\(.network)/\(.security) @ \(.address):\(.port)"')"

    if [[ -z $tunnel ]]; then
        local -a tunnels=()
        mapfile -t tunnels < <(tunnel_list)
        ((${#tunnels[@]})) || die "ابتدا تونل GRE بسازید (add)."
        if ((${#tunnels[@]} == 1)); then
            tunnel=${tunnels[0]}
        else
            pick "تونل GRE:" "${tunnels[@]}"
            tunnel=$PICK_VALUE
        fi
    fi
    tunnel_exists "$tunnel" || die "تونل $tunnel یافت نشد."

    if [[ -z $panel ]]; then
        panel=$(xui_pick_panel iran) || panel=$(xui_pick_panel) || die "پنلی ثبت نشده است."
        info "پنل: $panel"
    fi
    panel_exists "$panel" || die "پنل $panel یافت نشد."

    local remote_gre port
    remote_gre=$(tunnel_field "$tunnel" remote_ip)
    port=$(printf '%s' "$parsed" | jq -r .port)
    [[ -z $tag ]] && tag=$(xui_default_outbound_tag "$tunnel" "$port")
    v_tag "$tag" || die "تگ نامعتبر: $tag"

    local out_json
    out_json=$(xui_outbound_build "$parsed" "$remote_gre" "$tag") || die "ساخت outbound ناموفق بود."

    info "پیش‌نمایش outbound:"
    printf '%s\n' "$out_json" | jq .

    if (( ! apply )); then
        info "با --no-apply اجرا شد؛ چیزی روی پنل تغییر نکرد."
        return 0
    fi
    ask_yes_no "این outbound روی پنل $panel اضافه شود؟" y || { info "لغو شد."; return 0; }

    local setting test_url
    setting=$(xui_xray_setting "$panel") || die "دریافت تنظیمات Xray ناموفق: ${XUI_ERR:-}"
    test_url=$(xui_xray_test_url "$panel")
    if printf '%s' "$setting" | jq -e --arg t "$tag" '[.outbounds[].tag] | index($t)' >/dev/null 2>&1; then
        die "outbound با تگ $tag از قبل وجود دارد."
    fi

    local dir; dir=$(xui_save_settings_backup "$panel") || die "پشتیبان‌گیری تنظیمات ناموفق."
    local new
    new=$(printf '%s' "$setting" | jq -c --argjson ob "$out_json" '.outbounds += [$ob]')
    xui_validate_setting "$new" || die "تنظیمات معتبر نیست: ${XUI_ERR:-}"

    if ! xui_xray_apply "$panel" "$new" "$test_url" >/dev/null; then
        warn "اعمال ناموفق: ${XUI_ERR:-}"
        xui_restore_settings_backup "$panel" "$dir" >/dev/null 2>&1 || true
        die "تنظیمات بازگردانی شد."
    fi
    ok "outbound $tag اضافه شد."
    xui_restart_xray "$panel"
    sleep 2

    local cfg
    if cfg=$(xui_config_json "$panel" 2>/dev/null); then
        if printf '%s' "$cfg" | jq -e --arg t "$tag" '[.outbounds[].tag] | index($t)' >/dev/null 2>&1; then
            ok "outbound در تنظیمات نهایی Xray حاضر است."
        else
            warn "outbound در تنظیمات نهایی Xray دیده نشد."
        fi
    fi

    local json
    json=$(jq -n \
        --arg name "$tag" --arg panel "$panel" --arg tag "$tag" --arg tunnel "$tunnel" \
        --arg orig_addr "$(printf '%s' "$parsed" | jq -r .address)" --arg orig_port "$port" \
        --arg addr "$remote_gre" --arg uuid "$(printf '%s' "$parsed" | jq -r .uuid)" \
        --arg network "$(printf '%s' "$parsed" | jq -r .network)" \
        --arg security "$(printf '%s' "$parsed" | jq -r .security)" \
        --argjson outbound "$out_json" --arg ts "$(now_ts)" \
        '{name:$name, panel:$panel, tag:$tag, gre_tunnel:$tunnel,
          original_address:$orig_addr, original_port:($orig_port|tonumber),
          address:$addr, uuid:$uuid, network:$network, security:$security,
          outbound:$outbound, created_at:$ts}')
    gm_lock
    printf '%s' "$json" | outbound_save "$tag"
    gm_unlock

    log_audit "outbound created: $tag panel=$panel tunnel=$tunnel addr=$remote_gre:$port"
    info "مرحله بعد: اتصال inbound به این outbound:"
    hint "  gre-manager route add --panel $panel --inbound-tag <in-tag> --outbound-tag $tag"
}

xui_outbound_list() {
    ensure_dirs
    local names; names=$(outbound_list)
    if [[ -z $names ]]; then
        warn "هیچ outboundی ثبت نشده است."
        return 0
    fi
    title "VLESS Outboundها"
    local rows=() n
    while read -r n; do
        [[ -n $n ]] || continue
        local panel tunnel addr port network security
        panel=$(outbound_load "$n" | jq -r .panel)
        tunnel=$(outbound_load "$n" | jq -r .gre_tunnel)
        addr=$(outbound_load "$n" | jq -r .address)
        port=$(outbound_load "$n" | jq -r .original_port)
        network=$(outbound_load "$n" | jq -r .network)
        security=$(outbound_load "$n" | jq -r .security)
        rows+=("$n|$panel|$tunnel|$addr:$port|$network/$security")
    done <<<"$names"
    print_table "تگ|پنل|تونل|مقصد|transport" "${rows[@]}"
}

xui_outbound_show() {
    local tag=$1
    [[ -f $(outbound_path "$tag") ]] || die "outbound $tag یافت نشد."
    outbound_load "$tag" | jq .
}

xui_outbound_find_by_link() {
    local panel=$1 vless_tag=$2
    local f
    for f in "$GM_OUTBOUND_DIR"/*.json; do
        [[ -e $f ]] || continue
        [[ $(jq -r .panel "$f") == "$panel" ]] || continue
        jq -r --arg t "$vless_tag" '.linked_vless // empty' "$f"
    done
}

xui_outbound_test() {
    local tag=$1
    [[ -f $(outbound_path "$tag") ]] || die "outbound $tag یافت نشد."
    local panel addr port
    panel=$(outbound_load "$tag" | jq -r .panel)
    addr=$(outbound_load "$tag" | jq -r .address)
    port=$(outbound_load "$tag" | jq -r .original_port)
    title "تست outbound $tag"
    if tcp_probe "$addr" "$port" 4; then
        ok "اتصال TCP به $addr:$port برقرار شد (مسیر GRE و VLESS سرور خارج در دسترس‌اند)."
    else
        fail "اتصال TCP به $addr:$port برقرار نشد."
        hint "  بررسی: پینگ IP تونل، فایروال پروتکل 47، و expose بودن VLESS روی IP GRE سمت خارج."
    fi
    if xui_config_json "$panel" 2>/dev/null | jq -e --arg t "$tag" '[.outbounds[].tag] | index($t)' >/dev/null 2>&1; then
        ok "outbound در تنظیمات Xray پنل $panel موجود است."
    else
        fail "outbound در تنظیمات Xray پنل $panel نیست."
    fi
}

xui_outbound_delete() {
    local tag=$1
    [[ -f $(outbound_path "$tag") ]] || die "outbound $tag یافت نشد."
    need_root
    local panel; panel=$(outbound_load "$tag" | jq -r .panel)
    local refs
    refs=$(xui_route_find_by_outbound "$panel" "$tag" 2>/dev/null || true)
    if [[ -n $refs ]]; then
        warn "قواعد routing زیر به این outbound اشاره می‌کنند:"
        printf '%s\n' "$refs" | sed 's/^/  - /'
        warn "حذف outbound بدون حذف قاعده‌ها باعث خطای Xray می‌شود."
    fi
    ask_yes_no "outbound $tag از پنل $panel حذف شود؟" n || { info "لغو شد."; return 0; }

    local setting test_url dir new
    setting=$(xui_xray_setting "$panel") || die "دریافت تنظیمات ناموفق."
    test_url=$(xui_xray_test_url "$panel")
    dir=$(xui_save_settings_backup "$panel")
    new=$(printf '%s' "$setting" | jq -c --arg t "$tag" \
        '.outbounds = [.outbounds[] | select(.tag != $t)]')
    xui_validate_setting "$new" || die "تنظیمات معتبر نیست: ${XUI_ERR:-}"
    if ! xui_xray_apply "$panel" "$new" "$test_url" >/dev/null; then
        xui_restore_settings_backup "$panel" "$dir" >/dev/null 2>&1 || true
        die "حذف ناموفق بود؛ تنظیمات بازگردانی شد: ${XUI_ERR:-}"
    fi
    xui_restart_xray "$panel"
    outbound_delete_file "$tag"
    ok "outbound $tag حذف شد."
    log_audit "outbound deleted: $tag panel=$panel"
}
