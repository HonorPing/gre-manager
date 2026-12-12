#!/usr/bin/env bash
# GRE Tunnel Manager - عیب‌یابی X-UI / Xray

xui_diag() {
    local panel=${1:-}
    if [[ -z $panel ]]; then
        local -a panels=()
        mapfile -t panels < <(panel_list)
        ((${#panels[@]})) || die "پنلی ثبت نشده است."
        ((${#panels[@]} == 1)) && panel=${panels[0]} || { pick "پنل:" "${panels[@]}"; panel=$PICK_VALUE; }
    fi
    panel_exists "$panel" || die "پنل $panel یافت نشد."

    local fails=0 warns=0
    title "عیب‌یابی پنل $panel"

    # اتصال و نسخه
    local st
    if st=$(xui_ping "$panel"); then
        ok "اتصال و احراز هویت موفق."
    else
        fail "اتصال/احراز هویت ناموفق: ${XUI_ERR:-}"
        return 1
    fi
    local pv xv
    pv=$(printf '%s' "$st" | jq -r '.panelVersion // "?"')
    xv=$(printf '%s' "$st" | jq -r '(.xray.version // "?") | ltrimstr("v")')
    info "نسخه پنل: $pv | Xray: $xv"
    panel_store_versions "$panel" "$pv" "$xv"

    if [[ $(printf '%s' "$st" | jq -r '.xray.state // .xray.running // "unknown"') == "running" ]]; then
        ok "Xray در حال اجرا است."
    else
        fail "Xray اجرا نمی‌شود."
        fails=$((fails+1))
    fi

    # inboundها
    local inb
    if inb=$(xui_inbounds "$panel"); then
        ok "دریافت inboundها: $(printf '%s' "$inb" | jq 'length') عدد"
        printf '%s' "$inb" | jq -r '.[] | "  - \(.tag)  \(.protocol)  :\(.port)"' 2>/dev/null || true
        # پورت‌های تکراری
        local dup
        dup=$(printf '%s' "$inb" | jq -r '[.[].port] | group_by(.) | map(select(length>1)) | map(.[0]) | join(",")')
        [[ -z $dup ]] || { fail "پورت تکراری در inboundها: $dup"; fails=$((fails+1)); }
    else
        fail "دریافت inboundها ناموفق: ${XUI_ERR:-}"
        fails=$((fails+1))
    fi

    # outbound/routing
    local cfg
    if cfg=$(xui_config_json "$panel"); then
        ok "تنظیمات نهایی Xray دریافت شد."
        local nob nrule
        nob=$(printf '%s' "$cfg" | jq '.outbounds|length')
        nrule=$(printf '%s' "$cfg" | jq '.routing.rules|length')
        info "outbound: $nob | routing rules: $nrule"
        printf '%s' "$cfg" | jq -r '.routing.rules|to_entries[]|"  [\(.key)] \(.value.ruleTag // "-")  \(((.value.inboundTag//[])|join(","))) -> \(.value.outboundTag // "-")"' || true

        # ارجاع‌های ناموجود
        local broken
        broken=$(printf '%s' "$cfg" | jq -r '
          ([.outbounds[].tag]) as $o | ([.inbounds[].tag]) as $i
          | .routing.rules[]
          | select((.outboundTag // "") != "" and (($o|index(.outboundTag)) == null))
          | "outbound ناموجود: \(.outboundTag)"' 2>/dev/null || true)
        [[ -z $broken ]] || { warn "$broken"; warns=$((warns+1)); }
        broken=$(printf '%s' "$cfg" | jq -r '
          ([.inbounds[].tag]) as $i
          | .routing.rules[]
          | .inboundTag[]? as $t | select(($i|index($t)) == null)
          | "inbound ناموجود: \($t)"' 2>/dev/null || true)
        [[ -z $broken ]] || { warn "$broken"; warns=$((warns+1)); }
    else
        fail "دریافت تنظیمات نهایی ناموفق: ${XUI_ERR:-}"
        fails=$((fails+1))
    fi

    # outboundهای ثبت‌شده
    local outs; outs=$(outbound_list_by_panel "$panel")
    if [[ -n $outs ]]; then
        local t addr port
        while read -r t; do
            [[ -n $t ]] || continue
            addr=$(outbound_load "$t" | jq -r .address)
            port=$(outbound_load "$t" | jq -r .original_port)
            if tcp_probe "$addr" "$port" 3; then
                ok "outbound $t: اتصال به $addr:$port OK"
            else
                warn "outbound $t: اتصال به $addr:$port ناموفق"
                warns=$((warns+1))
            fi
        done <<<"$outs"
    fi

    # بلاک private در freedom
    if [[ -n $cfg ]]; then
        local blocking
        blocking=$(printf '%s' "$cfg" | jq -r '
          [.outbounds[]? | select(.protocol=="freedom")
           | (.settings.finalRules // [])[]
           | select(.action=="block" and ((.ip // []) | index("geoip:private")))] | length > 0')
        if [[ $blocking == "true" ]]; then
            warn "این پنل مقصدهای private را در freedom بلاک می‌کند؛ اگر سمت خارج است از 'vless add --prepare' استفاده کنید."
            warns=$((warns+1))
        fi
    fi

    echo
    if (( fails == 0 )); then
        ok "نتیجه: $fails خطا، $warns هشدار"
    else
        fail "نتیجه: $fails خطا، $warns هشدار"
    fi
    (( fails == 0 ))
}

xui_status_all() {
    ensure_dirs
    title "وضعیت کلی GRE Tunnel Manager"
    info "نسخه: $GM_VERSION | تونل‌ها: $(tunnel_count) | پنل‌ها: $(panel_count) | مپینگ‌ها: $(mapping_list | grep -c . || true)"
    local names; names=$(tunnel_list)
    if [[ -n $names ]]; then
        gre_list
    fi
    local panels; panels=$(panel_list)
    [[ -n $panels ]] && panel_show_list
    local maps; maps=$(mapping_list)
    [[ -n $maps ]] && xui_mapping_list
    return 0
}
