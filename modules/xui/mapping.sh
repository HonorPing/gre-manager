#!/usr/bin/env bash
# GRE Tunnel Manager - مپینگ سرویس‌ها (تونل + inbound + outbound + قاعده)

xui_mapping_usage() {
    cat <<'EOF'
استفاده: gre-manager map <add|list|show|test|delete|all-test> [گزینه‌ها]

add:
  --name <n> --tunnel <gre> --panel <panel>
  --inbound <نام رکورد Tunnel Inbound یا تگ آن>
  --outbound <تگ outbound>
  --remote-service <پورت سرویس سمت خارج>
  [--description "..."] [-y]
EOF
}

xui_mapping_add() {
    need_root
    local name="" tunnel="" panel="" inbound="" outbound="" rservice="" desc="" yes=0
    while (($#)); do
        case $1 in
            --name) name=${2-}; shift 2 ;;
            --tunnel) tunnel=${2-}; shift 2 ;;
            --panel) panel=${2-}; shift 2 ;;
            --inbound) inbound=${2-}; shift 2 ;;
            --outbound) outbound=${2-}; shift 2 ;;
            --remote-service) rservice=${2-}; shift 2 ;;
            --description) desc=${2-}; shift 2 ;;
            -y|--yes) yes=1; shift ;;
            -h|--help) xui_mapping_usage; return 0 ;;
            *) die "گزینه ناشناخته: $1" ;;
        esac
    done

    title "ایجاد مپینگ سرویس"
    if [[ -z $tunnel ]]; then
        local -a tunnels=()
        mapfile -t tunnels < <(tunnel_list)
        ((${#tunnels[@]})) || die "ابتدا تونل GRE بسازید."
        ((${#tunnels[@]} == 1)) && tunnel=${tunnels[0]} || { pick "تونل:" "${tunnels[@]}"; tunnel=$PICK_VALUE; }
    fi
    tunnel_exists "$tunnel" || die "تونل $tunnel یافت نشد."

    if [[ -z $panel ]]; then
        panel=$(xui_pick_panel iran 2>/dev/null) || panel=$(xui_pick_panel 2>/dev/null) || die "پنلی ثبت نشده."
    fi
    panel_exists "$panel" || die "پنل $panel یافت نشد."

    if [[ -z $inbound ]]; then
        local -a inb=()
        mapfile -t inb < <(inbound_list_by_panel "$panel")
        ((${#inb[@]})) || die "ابتدا Tunnel Inbound بسازید: gre-manager tunnel add"
        ((${#inb[@]} == 1)) && inbound=${inb[0]} || { pick "Tunnel Inbound:" "${inb[@]}"; inbound=$PICK_VALUE; }
    fi
    local in_rec; in_rec=$(xui_tunnel_find_record "$inbound") || die "رکورد inbound یافت نشد: $inbound"
    local in_tag in_panel in_port
    in_tag=$(inbound_load "$in_rec" | jq -r .tag)
    in_panel=$(inbound_load "$in_rec" | jq -r .panel)
    in_port=$(inbound_load "$in_rec" | jq -r .port)
    [[ $in_panel == "$panel" ]] || die "inbound روی پنل $in_panel است، نه $panel."

    if [[ -z $outbound ]]; then
        local -a outs=()
        mapfile -t outs < <(outbound_list_by_panel "$panel")
        ((${#outs[@]})) || die "ابتدا outbound بسازید: gre-manager outbound add --link ..."
        ((${#outs[@]} == 1)) && outbound=${outs[0]} || { pick "outbound:" "${outs[@]}"; outbound=$PICK_VALUE; }
    fi
    [[ -f $(outbound_path "$outbound") ]] || die "outbound $outbound یافت نشد."
    [[ $(outbound_load "$outbound" | jq -r .panel) == "$panel" ]] || die "outbound روی پنل دیگری است."
    local out_tunnel
    out_tunnel=$(outbound_load "$outbound" | jq -r .gre_tunnel)
    if [[ $out_tunnel != "$tunnel" ]]; then
        warn "outbound به تونل $out_tunnel اشاره می‌کند، نه $tunnel."
        (( yes )) || ask_yes_no "ادامه می‌دهید؟" n || return 0
    fi

    [[ -z $rservice ]] && { ask "پورت سرویس روی سرور خارج" "$in_port"; rservice=$REPLY; }
    v_port "$rservice" || die "پورت سرویس نامعتبر."
    [[ -z $name ]] && name="map-${tunnel#gre-}-${in_port}"
    v_name "$name" || die "نام مپینگ نامعتبر."
    mapping_exists "$name" && die "مپینگ $name وجود دارد."
    [[ -z $desc ]] && desc="forward ${in_port} -> ${rservice}"

    local rule_tag; rule_tag=$(xui_route_tag_for "$in_tag")
    local setting
    setting=$(xui_xray_setting "$panel") || die "دریافت تنظیمات ناموفق."

    local rule_ok=0
    if printf '%s' "$setting" | jq -e --arg rt "$rule_tag" --arg it "$in_tag" --arg ot "$outbound" \
        '[.routing.rules[] | select(.ruleTag==$rt and .outboundTag==$ot and ((.inboundTag//[])|index($it)))] | length > 0' >/dev/null 2>&1; then
        rule_ok=1
        ok "قاعده $rule_tag از قبل درست است."
    fi

    if (( ! yes )); then
        title "خلاصه مپینگ"
        printf '  %-16s %s\n' "نام" "$name"
        printf '  %-16s %s\n' "تونل" "$tunnel"
        printf '  %-16s %s\n' "پنل" "$panel"
        printf '  %-16s %s\n' "inbound" "$in_tag (پورت $in_port)"
        printf '  %-16s %s\n' "outbound" "$outbound"
        printf '  %-16s %s\n' "قاعده" "$rule_tag"
        printf '  %-16s %s\n' "سرویس خارج" "$rservice"
        ask_yes_no "ایجاد شود؟" y || return 0
    fi

    if (( ! rule_ok )); then
        xui_route_add --panel "$panel" --inbound-tag "$in_tag" --outbound-tag "$outbound" --rule-tag "$rule_tag" \
            || die "ساخت قاعده routing ناموفق بود."
    fi

    local json
    json=$(jq -n \
        --arg name "$name" --arg tunnel "$tunnel" --arg panel "$panel" \
        --arg it "$in_tag" --arg ot "$outbound" --arg rt "$rule_tag" \
        --argjson ip "$in_port" --argjson rs "$rservice" --arg desc "$desc" \
        --arg ts "$(now_ts)" \
        '{name:$name, gre_tunnel:$tunnel, panel:$panel, inbound_tag:$it,
          outbound_tag:$ot, routing_rule:$rt, inbound_port:$ip,
          remote_service:$rs, description:$desc, status:"created", created_at:$ts}')
    gm_lock
    printf '%s' "$json" | mapping_save "$name"
    local ob_json
    ob_json=$(outbound_load "$outbound" | jq --arg it "$in_tag" --arg m "$name" \
        '.linked_vless=$it | .mapping=$m')
    printf '%s' "$ob_json" | outbound_save "$outbound"
    gm_unlock

    log_audit "mapping created: $name ($inbound $in_tag -> $outbound, service $rservice)"
    ok "مپینگ $name ساخته شد."
    xui_mapping_test "$name" || true
}

xui_mapping_list() {
    ensure_dirs
    local names; names=$(mapping_list)
    if [[ -z $names ]]; then
        warn "هیچ مپینگی ثبت نشده است."
        return 0
    fi
    title "مپینگ‌های سرویس"
    local rows=() n
    while read -r n; do
        [[ -n $n ]] || continue
        rows+=("$(mapping_load "$n" | jq -r '"\(.name)|\(.gre_tunnel)|\(.panel)|\(.inbound_tag)|\(.outbound_tag)|\(.inbound_port)->\(.remote_service)|\(.status)"')")
    done <<<"$names"
    print_table "نام|تونل|پنل|inbound|outbound|پورت|وضعیت" "${rows[@]}"
}

xui_mapping_show() {
    local name=$1
    mapping_exists "$name" || die "مپینگ $name یافت نشد."
    mapping_load "$name" | jq .
}

_mapping_set_status() {
    local name=$1 status=$2
    local tmp; tmp=$(mktemp "$GM_MAPPING_DIR/.m.XXXXXX")
    jq --arg s "$status" --arg ts "$(now_ts)" '.status=$s | .last_test=$ts' "$(mapping_path "$name")" >"$tmp" \
        && chmod 600 "$tmp" && mv -f "$tmp" "$(mapping_path "$name")"
}

xui_mapping_test() {
    local name=$1
    mapping_exists "$name" || die "مپینگ $name یافت نشد."
    local tunnel panel in_tag out_tag rule ip rs
    tunnel=$(mapping_field "$name" gre_tunnel)
    panel=$(mapping_field "$name" panel)
    in_tag=$(mapping_field "$name" inbound_tag)
    out_tag=$(mapping_field "$name" outbound_tag)
    rule=$(mapping_field "$name" routing_rule)
    ip=$(mapping_field "$name" inbound_port)
    rs=$(mapping_field "$name" remote_service)

    local fails=0 warns=0
    title "تست مپینگ $name"

    # Gre
    if tunnel_exists "$tunnel"; then
        local iface remote_ip
        iface=$(tunnel_field "$tunnel" interface)
        remote_ip=$(tunnel_field "$tunnel" remote_ip)
        if iface_exists "$iface"; then
            ok "interface $iface تونل $tunnel موجود است."
            if wait_for_ping "$remote_ip" 3; then ok "پینگ تونل به $remote_ip موفق."; else fail "پینگ تونل به $remote_ip ناموفق."; fails=$((fails+1)); fi
        else
            fail "interface $iface موجود نیست."
            fails=$((fails+1))
        fi
    else
        fail "تونل $tunnel ثبت نشده است."
        fails=$((fails+1))
    fi

    # Panel + config
    local cfg=""
    if cfg=$(xui_config_json "$panel" 2>/dev/null); then
        ok "تنظیمات نهایی Xray پنل $panel دریافت شد."
        if printf '%s' "$cfg" | jq -e --arg t "$in_tag" '[.inbounds[].tag]|index($t)' >/dev/null 2>&1; then
            ok "inbound $in_tag در config هست."
        else
            fail "inbound $in_tag در config نیست."
            fails=$((fails+1))
        fi
        if printf '%s' "$cfg" | jq -e --arg t "$out_tag" '[.outbounds[].tag]|index($t)' >/dev/null 2>&1; then
            ok "outbound $out_tag در config هست."
        else
            fail "outbound $out_tag در config نیست."
            fails=$((fails+1))
        fi
        if printf '%s' "$cfg" | jq -e --arg t "$rule" '[.routing.rules[].ruleTag]|index($t)' >/dev/null 2>&1; then
            ok "قاعده $rule در config هست."
            xui_route_verify "$panel" "$rule" | grep -q 'بعد از قاعده block' && { warns=$((warns+1)); }
        else
            fail "قاعده $rule در config نیست."
            fails=$((fails+1))
        fi
    else
        fail "دریافت تنظیمات پنل $panel ناموفق: ${XUI_ERR:-}"
        fails=$((fails+1))
    fi

    # Outbound reachability
    if [[ -f $(outbound_path "$out_tag") ]]; then
        local addr port
        addr=$(outbound_load "$out_tag" | jq -r .address)
        port=$(outbound_load "$out_tag" | jq -r .original_port)
        if tcp_probe "$addr" "$port" 4; then
            ok "VLESS سرور خارج از طریق GRE در دسترس است ($addr:$port)."
        else
            fail "اتصال TCP به $addr:$port برقرار نشد."
            fails=$((fails+1))
        fi
    else
        warn "رکورد outbound $out_tag وجود ندارد (تست دسترسی انجام نشد)."
        warns=$((warns+1))
    fi

    # Local listening port
    if port_listening "$ip"; then
        ok "پورت $ip روی این سرور listen می‌کند."
    else
        if systemd_available; then
            warn "پورت $ip روی این سرور listen نمی‌کند (اگر پنل روی سرور دیگری است طبیعی است)."
            warns=$((warns+1))
        fi
    fi

    echo
    hint "زنجیره: $ip (ایران) -> تونل $tunnel -> $rs (سرور خارج)"
    if (( fails == 0 )); then
        _mapping_set_status "$name" "healthy"
        ok "وضعیت: healthy (هشدار: $warns)"
    else
        _mapping_set_status "$name" "failed"
        fail "وضعیت: failed — $fails خطا، $warns هشدار"
    fi
    log_info "mapping test $name: fails=$fails warns=$warns"
    (( fails == 0 ))
}

xui_mapping_all_test() {
    local names; names=$(mapping_list)
    [[ -n $names ]] || { warn "مپینگی وجود ندارد."; return 0; }
    local total=0 bad=0 n
    while read -r n; do
        [[ -n $n ]] || continue
        total=$((total+1))
        xui_mapping_test "$n" >/dev/null 2>&1 || bad=$((bad+1))
    done <<<"$names"
    if (( bad == 0 )); then
        ok "همه $total مپینگ سالم‌اند."
    else
        fail "$bad از $total مپینگ مشکل دارد."
    fi
    xui_mapping_list
    (( bad == 0 ))
}

xui_mapping_delete() {
    local name=$1
    mapping_exists "$name" || die "مپینگ $name یافت نشد."
    need_root
    local panel rule
    panel=$(mapping_field "$name" panel)
    rule=$(mapping_field "$name" routing_rule)
    warn "حذف مپینگ، قاعده routing «$rule» را هم از پنل حذف می‌کند."
    ask_yes_no "ادامه؟" n || { info "لغو شد."; return 0; }
    xui_route_delete --panel "$panel" --rule-tag "$rule" >/dev/null 2>&1 || warn "حذف قاعده ناموفق/موجود نبود."
    mapping_delete_file "$name"
    ok "مپینگ $name حذف شد."
    log_audit "mapping deleted: $name"
}

# برای حذف تونل: حذف قاعده‌ها و outboundهای مرتبط (inboundها دست‌نخورده می‌مانند)
mapping_teardown_for_tunnel() {
    local tunnel=$1
    local names; names=$(mappings_for_tunnel "$tunnel")
    [[ -n $names ]] || return 0
    local n
    while read -r n; do
        [[ -n $n ]] || continue
        local panel rule out
        panel=$(mapping_field "$n" panel)
        rule=$(mapping_field "$n" routing_rule)
        out=$(mapping_field "$n" outbound_tag)
        xui_route_delete --panel "$panel" --rule-tag "$rule" >/dev/null 2>&1 && \
            info "قاعده $rule حذف شد." || warn "حذف قاعده $rule ناموفق بود."
        if [[ -f $(outbound_path "$out") ]]; then
            local setting test_url dir new
            if setting=$(xui_xray_setting "$panel" 2>/dev/null); then
                test_url=$(xui_xray_test_url "$panel")
                dir=$(xui_save_settings_backup "$panel")
                new=$(printf '%s' "$setting" | jq -c --arg t "$out" '.outbounds=[.outbounds[]|select(.tag!=$t)]')
                if xui_validate_setting "$new" && xui_xray_apply "$panel" "$new" "$test_url" >/dev/null; then
                    outbound_delete_file "$out"
                    info "outbound $out حذف شد."
                else
                    xui_restore_settings_backup "$panel" "$dir" >/dev/null 2>&1 || true
                    warn "حذف outbound $out ناموفق بود."
                fi
            fi
        fi
        mapping_delete_file "$n"
    done <<<"$names"
    xui_restart_xray "$(mapping_field "$(echo "$names" | head -1)" panel)" 2>/dev/null || true
}
