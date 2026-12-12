#!/usr/bin/env bash
# GRE Tunnel Manager - مدیریت Routing Rules در تنظیمات Xray پنل
#
# قواعد به‌صورت inboundTag -> outboundTag نوشته می‌شوند و بلافاصله بعد از قاعده
# «api» (و قبل از قواعد block مثل geoip:private) درج می‌شوند تا ترافیک تونل بلاک نشود.

xui_route_usage() {
    cat <<'EOF'
استفاده: gre-manager route <list|add|delete|destination|check> [گزینه‌ها]

add:
  --panel <نام پنل>
  --inbound-tag <tag>     (مثلاً in-232-tcp)
  --outbound-tag <tag>    (مثلاً out-de-vless-443)
  --rule-tag <tag>        (پیش‌فرض: route-<...>)
EOF
}

xui_route_tag_for() {
    local inbound_tag=$1
    printf 'route-%s' "${inbound_tag#in-}"
}

xui_route_list() {
    local panel=${1:-}
    if [[ -z $panel ]]; then
        local -a panels=()
        mapfile -t panels < <(panel_list)
        ((${#panels[@]})) || die "پنلی ثبت نشده است."
        ((${#panels[@]} == 1)) && panel=${panels[0]} || { pick "پنل:" "${panels[@]}"; panel=$PICK_VALUE; }
    fi
    panel_exists "$panel" || die "پنل $panel یافت نشد."
    local setting
    setting=$(xui_xray_setting "$panel") || die "دریافت تنظیمات ناموفق: ${XUI_ERR:-}"
    title "رouting Rules پنل $panel"
    printf '%s' "$setting" | jq -r '
      .routing.rules | to_entries[] |
      "\(.key)|\(.value.ruleTag // "-")|\(((.value.inboundTag // [])|join(",")) // "-")|\(.value.outboundTag // "-")|\(.value.type // "field")"' \
    | { printf '%s\n' "index|ruleTag|inboundTag|outboundTag|type"; cat; } | column -t -s'|' 2>/dev/null || true
}

xui_route_find_by_inbound() {
    local panel=$1 in_tag=$2
    local setting
    setting=$(xui_xray_setting "$panel" 2>/dev/null) || return 0
    printf '%s' "$setting" | jq -r --arg t "$in_tag" '
      .routing.rules[] | select((.inboundTag // []) | index($t)) | "\(.ruleTag // "-") -> \(.outboundTag // "-")"'
}

xui_route_find_by_outbound() {
    local panel=$1 out_tag=$2
    local setting
    setting=$(xui_xray_setting "$panel" 2>/dev/null) || return 0
    printf '%s' "$setting" | jq -r --arg t "$out_tag" '
      .routing.rules[] | select(.outboundTag == $t) | "\(.ruleTag // "-") (\((.inboundTag // [])|join(",")))"'
}

xui_route_add() {
    need_root
    local panel="" in_tag="" out_tag="" rule_tag=""
    while (($#)); do
        case $1 in
            --panel) panel=${2-}; shift 2 ;;
            --inbound-tag) in_tag=${2-}; shift 2 ;;
            --outbound-tag) out_tag=${2-}; shift 2 ;;
            --rule-tag) rule_tag=${2-}; shift 2 ;;
            -h|--help) xui_route_usage; return 0 ;;
            *) die "گزینه ناشناخته: $1" ;;
        esac
    done

    if [[ -z $panel ]]; then
        panel=$(xui_pick_panel iran 2>/dev/null) || die "پنلی ثبت نشده است."
    fi
    panel_exists "$panel" || die "پنل $panel یافت نشد."
    if [[ -z $in_tag ]]; then
        ask "تگ inbound (مثلاً in-232-tcp)" ""; in_tag=$REPLY
    fi
    if [[ -z $out_tag ]]; then
        ask "تگ outbound (مثلاً out-de-vless-443)" ""; out_tag=$REPLY
    fi
    v_tag "$in_tag" || die "تگ inbound نامعتبر."
    v_tag "$out_tag" || die "تگ outbound نامعتبر."
    [[ -z $rule_tag ]] && rule_tag=$(xui_route_tag_for "$in_tag")
    v_tag "$rule_tag" || die "تگ قاعده نامعتبر."

    local setting test_url
    setting=$(xui_xray_setting "$panel") || die "دریافت تنظیمات ناموفق: ${XUI_ERR:-}"
    test_url=$(xui_xray_test_url "$panel")

    if ! printf '%s' "$setting" | jq -e --arg t "$out_tag" '[.outbounds[].tag] | index($t)' >/dev/null 2>&1; then
        die "outbound با تگ $out_tag در تنظیمات پنل نیست."
    fi
    local inbound_exists
    inbound_exists=$(xui_inbounds "$panel" | jq -r --arg t "$in_tag" '[.[] | select(.tag==$t)] | length')
    [[ $inbound_exists != "0" ]] || die "inbound با تگ $in_tag در پنل $panel وجود ندارد."

    if printf '%s' "$setting" | jq -e --arg t "$rule_tag" '[.routing.rules[].ruleTag] | index($t)' >/dev/null 2>&1; then
        warn "قاعده‌ای با تگ $rule_tag از قبل وجود دارد و جایگزین می‌شود."
    fi

    local dir; dir=$(xui_save_settings_backup "$panel")
    local new
    new=$(printf '%s' "$setting" | jq -c --arg it "$in_tag" --arg ot "$out_tag" --arg rt "$rule_tag" '
      .routing.rules as $r
      | ($r | to_entries
         | map(select((.value.inboundTag // []) | index("api")))
         | .[0].key) as $api_idx
      | [ {type:"field", inboundTag:[$it], outboundTag:$ot, ruleTag:$rt} ] as $new
      | .routing.rules = (
          ([$r[] | select((.ruleTag // "") != $rt)])
          | (if $api_idx == null then [$new[]] + . else .[0:($api_idx+1)] + [$new[]] + .[($api_idx+1):] end)
        )')
    xui_validate_setting "$new" || die "تنظیمات معتبر نیست: ${XUI_ERR:-}"

    if ! xui_xray_apply "$panel" "$new" "$test_url" >/dev/null; then
        warn "اعمال ناموفق: ${XUI_ERR:-}"
        xui_restore_settings_backup "$panel" "$dir" >/dev/null 2>&1 || true
        die "تنظیمات بازگردانی شد."
    fi
    xui_restart_xray "$panel"
    sleep 2
    ok "قاعده $rule_tag ($in_tag -> $out_tag) اضافه شد."
    xui_route_verify "$panel" "$rule_tag" || warn "بررسی نهایی قاعده هشدار داد."
    log_audit "route added: panel=$panel $in_tag -> $out_tag ($rule_tag)"
}

# بررسی حضور قاعده و ترتیب آن نسبت به قواعد block
xui_route_verify() {
    local panel=$1 rule_tag=$2
    local cfg
    cfg=$(xui_config_json "$panel" 2>/dev/null) || { warn "تنظیمات نهایی Xray دریافت نشد."; return 1; }
    local idx block_idx
    idx=$(printf '%s' "$cfg" | jq -r --arg t "$rule_tag" \
        '[.routing.rules | to_entries[] | select(.value.ruleTag == $t) | .key] | .[0] // -1')
    [[ $idx != "-1" ]] || { fail "قاعده $rule_tag در تنظیمات نهایی نیست."; return 1; }
    block_idx=$(printf '%s' "$cfg" | jq -r '
        [.routing.rules | to_entries[]
         | select(((.value.ip // []) | index("geoip:private")) or (.value.outboundTag == "blocked"))
         | .key] | .[0] // 9999')
    if (( idx < block_idx )); then
        ok "قاعده در جایگاه $idx قبل از قواعد block ($block_idx) قرار دارد."
    else
        warn "قاعده در جایگاه $idx بعد از قاعده block ($block_idx) است؛ ممکن است ترافیک بلاک شود."
    fi
    return 0
}

xui_route_delete() {
    need_root
    local panel="" rule_tag=""
    while (($#)); do
        case $1 in
            --panel) panel=${2-}; shift 2 ;;
            --rule-tag) rule_tag=${2-}; shift 2 ;;
            *) rule_tag=${1:-}; shift ;;
        esac
    done
    if [[ -z $panel ]]; then
        panel=$(xui_pick_panel iran 2>/dev/null) || die "پنل یافت نشد."
    fi
    panel_exists "$panel" || die "پنل $panel یافت نشد."
    if [[ -z $rule_tag ]]; then
        ask "تگ قاعده (ruleTag)"; rule_tag=$REPLY
    fi
    [[ -n $rule_tag ]] || die "تگ قاعده لازم است."

    local setting test_url dir new
    setting=$(xui_xray_setting "$panel") || die "دریافت تنظیمات ناموفق."
    if ! printf '%s' "$setting" | jq -e --arg t "$rule_tag" '[.routing.rules[].ruleTag] | index($t)' >/dev/null 2>&1; then
        die "قاعده‌ای با تگ $rule_tag نیست."
    fi
    ask_yes_no "قاعده $rule_tag از پنل $panel حذف شود؟" n || { info "لغو شد."; return 0; }
    test_url=$(xui_xray_test_url "$panel")
    dir=$(xui_save_settings_backup "$panel")
    new=$(printf '%s' "$setting" | jq -c --arg t "$rule_tag" \
        '.routing.rules = [.routing.rules[] | select((.ruleTag // "") != $t)]')
    if ! xui_xray_apply "$panel" "$new" "$test_url" >/dev/null; then
        xui_restore_settings_backup "$panel" "$dir" >/dev/null 2>&1 || true
        die "حذف ناموفق: ${XUI_ERR:-}"
    fi
    xui_restart_xray "$panel"
    ok "قاعده $rule_tag حذف شد."
    log_audit "route deleted: panel=$panel rule=$rule_tag"
}

# تغییر مقصد قاعده: مقصد در Tunnel Inbound تعریف می‌شود
xui_route_set_destination() {
    need_root
    local panel="" rule_tag="" new_addr="" new_port=""
    while (($#)); do
        case $1 in
            --panel) panel=${2-}; shift 2 ;;
            --rule-tag) rule_tag=${2-}; shift 2 ;;
            --address) new_addr=${2-}; shift 2 ;;
            --port) new_port=${2-}; shift 2 ;;
            *) die "گزینه ناشناخته: $1" ;;
        esac
    done
    [[ -n $panel ]] || panel=$(xui_pick_panel iran 2>/dev/null) || die "پنل یافت نشد."
    [[ -n $rule_tag ]] || { ask "تگ قاعده"; rule_tag=$REPLY; }
    local setting in_tag
    setting=$(xui_xray_setting "$panel") || die "دریافت تنظیمات ناموفق."
    in_tag=$(printf '%s' "$setting" | jq -r --arg t "$rule_tag" \
        '[.routing.rules[] | select(.ruleTag==$t) | .inboundTag[]?] | .[0] // empty')
    [[ -n $in_tag ]] || die "قاعده $rule_tag یافت نشد."
    local rec
    rec=$(xui_tunnel_find_record "$in_tag" 2>/dev/null) || die "رکورد inbound با تگ $in_tag پیدا نشد (مقصد فقط برای inboundهای مدیریت‌شده قابل تغییر است)."
    info "inbound: $rec"
    [[ -z $new_addr ]] && { ask "آدرس مقصد جدید" "$(inbound_load "$rec" | jq -r .target_address)"; new_addr=$REPLY; }
    [[ -z $new_port ]] && { ask "پورت مقصد جدید" "$(inbound_load "$rec" | jq -r .target_port)"; new_port=$REPLY; }
    v_port "$new_port" || die "پورت نامعتبر."
    if [[ -n $new_addr ]]; then v_host "$new_addr" || die "آدرس نامعتبر."; fi

    local panel_of_rec id port network protocol settings
    panel_of_rec=$(inbound_load "$rec" | jq -r .panel)
    id=$(inbound_load "$rec" | jq -r .id)
    port=$(inbound_load "$rec" | jq -r .port)
    network=$(inbound_load "$rec" | jq -r .network)
    protocol=$(xui_tunnel_supported_protocol "$panel_of_rec")
    settings=$(xui_tunnel_settings "$protocol" "$new_addr" "$new_port" "$network")

    xui_inbound_update "$panel_of_rec" "$id" \
        "up=0" "down=0" "total=0" "remark=$(inbound_load "$rec" | jq -r .remark)" \
        "enable=true" "expiryTime=0" "listen=" "port=$port" "protocol=$protocol" \
        "settings=$settings" "streamSettings=$(xui_tunnel_stream "$network")" \
        "sniffing={\"enabled\":false}" || die "به‌روزرسانی ناموفق: ${XUI_ERR:-}"

    local json
    json=$(inbound_load "$rec" | jq --arg a "$new_addr" --argjson p "$new_port" '.target_address=$a | .target_port=$p')
    printf '%s' "$json" | inbound_save "$rec"
    xui_restart_xray "$panel_of_rec"
    ok "مقصد $rec به $new_addr:$new_port تغییر کرد."
    log_audit "route destination changed: $rule_tag -> $new_addr:$new_port"
}

xui_route_check() {
    local panel=${1:-}
    [[ -n $panel ]] || panel=$(xui_pick_panel iran 2>/dev/null) || die "پنل یافت نشد."
    local cfg
    cfg=$(xui_config_json "$panel") || die "دریافت تنظیمات ناموفق."
    title "بررسی یکپارچگی routing پنل $panel"
    printf '%s' "$cfg" | jq -r '
      ([.outbounds[].tag]) as $out
      | ([.inbounds[].tag]) as $in
      | .routing.rules | to_entries[]
      | select((.value.inboundTag // []) != [])
      | .value as $r
      | $r.inboundTag[] as $t
      | select(($in | index($t)) == null)
      | "inbound ناموجود: \($t) در قاعده \($r.ruleTag // "-")"' || true
    printf '%s' "$cfg" | jq -r '
      ([.outbounds[].tag]) as $out
      | .routing.rules | to_entries[]
      | .value as $r
      | select(($out | index($r.outboundTag // "")) == null)
      | "outbound ناموجود: \($r.outboundTag // "-") در قاعده \($r.ruleTag // "-")"' || true
    local rules_n
    rules_n=$(printf '%s' "$cfg" | jq '.routing.rules | length')
    ok "Xray پیکربندی معتبر دارد؛ تعداد قواعد routing: $rules_n"
}
