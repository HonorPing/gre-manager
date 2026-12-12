#!/usr/bin/env bash
# GRE Tunnel Manager - مدیریت VLESS Inbound سمت خارج و لینک VLESS

VLESS_FLOW_DEFAULT=""

xui_vless_usage() {
    cat <<'EOF'
استفاده: gre-manager vless <add|list|show|link|delete> [گزینه‌ها]

add:
  --panel <نام پنل خارجی>
  --name <برچسب>
  --port <پورت>               (پیش‌فرض 443)
  --network tcp|ws|grpc       (پیش‌فرض tcp)
  --security none|tls         (پیش‌فرض none)
  --flow <flow>               (مثلاً xtls-rprx-vision؛ فقط با tcp+tls)
  --uuid <uuid>               (پیش‌فرض: تولید در پنل)
  --sni <domain>              (برای TLS)
  --prepare                   اصلاح خودکار outbound برای رسیدن به مقصدهای private
EOF
}

xui_build_vless_link() {
    # args: uuid host port network security remark [flow] [sni] [fp]
    local uuid=$1 host=$2 port=$3 network=$4 security=$5 remark=$6 flow=${7-} sni=${8-} fp=${9-}
    local q="type=${network}&encryption=none"
    [[ -n $flow ]] && q+="&flow=$flow"
    if [[ -n $security && $security != none ]]; then
        q+="&security=$security"
    else
        q+="&security=none"
    fi
    [[ -n $sni ]] && q+="&sni=$sni"
    [[ -n $fp ]] && q+="&fp=$fp"
    local enc_remark
    enc_remark=$(printf '%s' "$remark" | jq -rn --arg s "$remark" '$s|@uri')
    printf 'vless://%s@%s:%s?%s#%s' "$uuid" "$host" "$port" "$q" "$enc_remark"
}

xui_vless_add() {
    need_root
    local panel="" name="" port="443" network="tcp" security="none" flow="" uuid=""
    local sni="" prepare=0
    while (($#)); do
        case $1 in
            --panel) panel=${2-}; shift 2 ;;
            --name) name=${2-}; shift 2 ;;
            --port) port=${2-}; shift 2 ;;
            --network) network=${2-}; shift 2 ;;
            --security) security=${2-}; shift 2 ;;
            --flow) flow=${2-}; shift 2 ;;
            --uuid) uuid=${2-}; shift 2 ;;
            --sni) sni=${2-}; shift 2 ;;
            --prepare) prepare=1; shift ;;
            -h|--help) xui_vless_usage; return 0 ;;
            *) die "گزینه ناشناخته: $1" ;;
        esac
    done

    title "ایجاد VLESS Inbound (سمت خارج)"
    if [[ -z $panel ]]; then
        local -a panels=()
        mapfile -t panels < <(panel_list)
        ((${#panels[@]})) || die "ابتدا پنل سمت خارج را اضافه کنید (panel add --role foreign)."
        if ((${#panels[@]} == 1)); then
            panel=${panels[0]}
        else
            pick "پنل سمت خارج:" "${panels[@]}"
            panel=$PICK_VALUE
        fi
    fi
    panel_exists "$panel" || die "پنل $panel یافت نشد."

    if [[ -z $port ]]; then
        ask "پورت VLESS Inbound" "443"; port=$REPLY
    fi
    v_port "$port" || die "پورت نامعتبر."
    v_choice "$network" tcp ws grpc httpupgrade || die "network باید tcp/ws/grpc/httpupgrade باشد."
    v_choice "$security" none tls reality || die "security باید none/tls/reality باشد."
    if [[ $security == reality ]]; then
        die "ساخت Reality از طریق API نیازمند کلیدهای آماده است؛ از none یا tls استفاده کنید (reality در outbound پشتیبانی می‌شود)."
    fi
    [[ -n $name ]] || name="vless-${port}-${network}"
    v_name "$name" || die "نام نامعتبر."
    if xui_tunnel_find_record "$name" >/dev/null 2>&1; then
        die "رکوردی با نام $name وجود دارد."
    fi

    if xui_tunnel_port_in_use "$panel" "$port"; then
        die "پورت $port روی پنل $panel قبلاً استفاده شده است."
    fi
    [[ -z $uuid ]] && uuid=$(xui_new_uuid "$panel")
    v_uuid "$uuid" || die "UUID نامعتبر."

    local settings stream remark
    remark="gre-manager-vless:${name}"
    settings=$(jq -n --arg id "$uuid" --arg flow "$flow" --arg email "${name}-client" \
        '{clients:[{id:$id, flow:$flow, email:$email}], decryption:"none"}')
    if [[ $security == tls ]]; then
        stream=$(jq -n --arg n "$network" --arg sni "$sni" \
            '{network:$n, security:"tls", tlsSettings:{serverName:$sni, certificates:[]}}')
    else
        stream=$(jq -n --arg n "$network" '{network:$n, security:"none"}')
    fi

    local out
    out=$(xui_inbound_add "$panel" \
        "up=0" "down=0" "total=0" "remark=$remark" "enable=true" "expiryTime=0" \
        "listen=" "port=$port" "protocol=vless" \
        "settings=$settings" "streamSettings=$stream" \
        "sniffing={\"enabled\":true,\"destOverride\":[\"http\",\"tls\"],\"metadataOnly\":false,\"routeOnly\":false}" \
        "allocate={\"strategy\":\"always\",\"refresh\":5,\"concurrency\":3}") || die "ساخت VLESS inbound ناموفق: ${XUI_ERR:-}"

    local id tag
    id=$(printf '%s' "$out" | xui_unwrap_obj | jq -r '.id // empty')
    tag=$(printf '%s' "$out" | xui_unwrap_obj | jq -r '.tag // empty')
    if [[ -z $id ]]; then
        local list; list=$(xui_inbounds "$panel")
        id=$(printf '%s' "$list" | jq -r --arg r "$remark" '[.[]|select(.remark==$r)]|last|.id // empty')
        tag=$(printf '%s' "$list" | jq -r --arg r "$remark" '[.[]|select(.remark==$r)]|last|.tag // empty')
    fi
    [[ -n $id ]] || die "VLESS inbound ساخته شد اما شناسه پیدا نشد."
    [[ -z $tag ]] && tag="in-${port}-${network}"

    xui_restart_xray "$panel"
    sleep 2
    ok "VLESS inbound ساخته شد: id=$id tag=$tag"

    local public_ip
    public_ip=$(panel_field "$panel" public_ip "")
    [[ -z $public_ip ]] && public_ip=$(panel_field "$panel" host)
    local link
    link=$(xui_build_vless_link "$uuid" "$public_ip" "$port" "$network" "$security" "$name" "$flow" "$sni")

    local json
    json=$(jq -n \
        --arg name "$name" --arg panel "$panel" --argjson id "$id" --arg tag "$tag" \
        --arg uuid "$uuid" --argjson port "$port" --arg network "$network" \
        --arg security "$security" --arg flow "$flow" --arg sni "$sni" \
        --arg remark "$remark" --arg link "$link" --arg ts "$(now_ts)" \
        '{name:$name, panel:$panel, id:$id, tag:$tag, kind:"vless", uuid:$uuid,
          port:$port, network:$network, security:$security, flow:$flow, sni:$sni,
          remark:$remark, link:$link, created_at:$ts}')
    gm_lock
    printf '%s' "$json" | inbound_save "$name"
    gm_unlock

    info "لینک VLESS:"
    printf '%s\n' "$link"
    log_audit "vless inbound created: $name panel=$panel id=$id tag=$tag port=$port"

    if (( prepare )); then
        xui_foreign_prepare "$panel" "$tag"
    else
        info "برای ساخت outbound: gre-manager outbound add --link '<link>' --tunnel <gre>"
    fi
}

# 3x-ui v3 در outbound پیش‌فرض freedom قاعده block برای geoip:private دارد.
# این تابع در صورت وجود چنین محدودیتی، یک outbound آزاد و یک قاعده routing
# مخصوص inbound VLESS ایجاد می‌کند تا مقصدهای GRE/loopback کار کنند.
xui_foreign_prepare() {
    local panel=$1 vless_tag=$2
    [[ -n $vless_tag ]] || die "تگ VLESS لازم است."
    local obj setting test_url
    obj=$(xui_xray_obj "$panel") || die "دریافت تنظیمات Xray ناموفق: ${XUI_ERR:-}"
    setting=$(printf '%s' "$obj" | jq -c '.xraySetting')
    test_url=$(printf '%s' "$obj" | jq -r '.outboundTestUrl // ""')

    local blocking
    blocking=$(printf '%s' "$setting" | jq -r '
        [.outbounds[]? | select(.protocol=="freedom")
         | (.settings.finalRules // [])[]
         | select(.action=="block" and ((.ip // []) | index("geoip:private")))] | length > 0')

    if [[ $blocking != "true" ]]; then
        ok "خروجی freedom مقصدهای private را بلاک نمی‌کند (یا از قبل اصلاح شده)."
        return 0
    fi

    warn "پنل $panel در outbound پیش‌فرض، مقصدهای private (شبکه GRE) را بلاک می‌کند."
    info "افزودن outbound آزاد + قاعده مخصوص VLESS..."

    local dir; dir=$(xui_save_settings_backup "$panel")

    local new
    new=$(printf '%s' "$setting" | jq -c --arg tag "$vless_tag" '
        .outbounds += [{
            tag: "gm-direct-free",
            protocol: "freedom",
            settings: {finalRules: [{action: "allow"}]}
        }]
        | .routing.rules = (
            [ .routing.rules[] | select((.ruleTag // "") != "gm-allow-"+$tag) ]
            | ([ .[0] | select((.inboundTag // []) | index("api")) ] + [{
                  type: "field", inboundTag: [$tag], outboundTag: "gm-direct-free",
                  ruleTag: "gm-allow-"+$tag
              }] + [ .[] | select(((.inboundTag // []) | index("api")) | not) ])
        )')

    xui_validate_setting "$new" || die "تنظیمات ساخته‌شده معتبر نیست: ${XUI_ERR:-}"
    if ! xui_xray_apply "$panel" "$new" "$test_url" >/dev/null; then
        warn "اعمال تنظیمات ناموفق: ${XUI_ERR:-}"
        xui_restore_settings_backup "$panel" "$dir" || true
        return 1
    fi
    xui_restart_xray "$panel"
    ok "قاعده gm-allow-$vless_tag اضافه شد (outbound gm-direct-free)."
    log_audit "foreign prepare: panel=$panel vless=$vless_tag added gm-direct-free allow rule"
}

xui_vless_list() {
    ensure_dirs
    local rows=() f found=0
    for f in "$GM_INBOUND_DIR"/*.json; do
        [[ -e $f ]] || continue
        [[ $(jq -r '.kind // "tunnel"' "$f") == "vless" ]] || continue
        found=1
        rows+=("$(jq -r '.name' "$f")|$(jq -r '.panel' "$f")|$(jq -r '.tag' "$f")|$(jq -r '.port' "$f")|$(jq -r '.network' "$f")|$(jq -r '.security' "$f")")
    done
    (( found )) || { warn "VLESS Inbound ثبت نشده است."; return 0; }
    title "VLESS Inboundها"
    print_table "نام|پنل|تگ|پورت|شبکه|امنیت" "${rows[@]}"
}

xui_vless_show() {
    local key=$1 rec
    rec=$(xui_tunnel_find_record "$key") || die "رکورد یافت نشد: $key"
    inbound_load "$rec" | jq .
    info "لینک:"
    inbound_load "$rec" | jq -r .link
}

xui_vless_link() {
    local key=$1 rec
    rec=$(xui_tunnel_find_record "$key") || die "رکورد یافت نشد: $key"
    inbound_load "$rec" | jq -r .link
}

xui_vless_delete() {
    local key=$1
    local rec; rec=$(xui_tunnel_find_record "$key") || die "رکورد یافت نشد."
    need_root
    local panel id tag
    panel=$(inbound_load "$rec" | jq -r .panel)
    id=$(inbound_load "$rec" | jq -r .id)
    tag=$(inbound_load "$rec" | jq -r .tag)

    local outs
    outs=$(xui_outbound_find_by_link "$panel" "$tag" 2>/dev/null || true)
    [[ -n $outs ]] && warn "outboundهای مرتبط: $(printf '%s' "$outs" | tr '\n' ' ')"
    ask_yes_no "VLESS inbound «$rec» از پنل $panel حذف شود؟" n || { info "لغو شد."; return 0; }
    xui_inbound_del "$panel" "$id" || warn "حذف ناموفق: ${XUI_ERR:-}"
    xui_restart_xray "$panel"
    inbound_delete_file "$rec"
    ok "VLESS inbound حذف شد (رکوردهای outbound/routing دست‌نخورده ماندند)."
}
