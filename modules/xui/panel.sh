#!/usr/bin/env bash
# GRE Tunnel Manager - مدیریت پنل‌های 3x-ui (ایران و خارج)

xui_panel_usage() {
    cat <<'EOF'
استفاده: gre-manager panel <add|list|show|edit|delete|test> [گزینه‌ها]

add:
  --name <n> --host <host> --port <p> [--base-path /x] [--scheme http|https]
  [--username u] [--password p] [--api-token t] [--insecure true|false]
  [--role iran|foreign] [--gre-tunnel <tunnel>] [--public-ip <ip>] [-y]
EOF
}

panel_prompt_common() {
    : # placeholder
}

panel_add() {
    need_root
    need_cmd curl jq
    ensure_dirs
    local name="" host="" port="2053" base="/" scheme="http" user="" pass="" token=""
    local insecure="false" role="iran" gre="" public_ip="" yes=0

    while (($#)); do
        case $1 in
            --name) name=${2-}; shift 2 ;;
            --host) host=${2-}; shift 2 ;;
            --port) port=${2-}; shift 2 ;;
            --base-path) base=${2-}; shift 2 ;;
            --scheme) scheme=${2-}; shift 2 ;;
            --username) user=${2-}; shift 2 ;;
            --password) pass=${2-}; shift 2 ;;
            --api-token) token=${2-}; shift 2 ;;
            --insecure) insecure=${2-}; shift 2 ;;
            --role) role=${2-}; shift 2 ;;
            --gre-tunnel) gre=${2-}; shift 2 ;;
            --public-ip) public_ip=${2-}; shift 2 ;;
            -y|--yes) yes=1; shift ;;
            -h|--help) xui_panel_usage; return 0 ;;
            *) die "گزینه ناشناخته: $1" ;;
        esac
    done

    title "افزودن پنل X-UI"
    if [[ -z $name ]]; then
        while true; do
            ask "نام پنل (مثلاً iran-panel یا de-panel)" ""
            name=$REPLY
            v_name "$name" && break
        done
    fi
    require_name "$name"
    panel_exists "$name" && die "پنل $name قبلاً ثبت شده است."

    if [[ -z $host ]]; then
        while true; do
            ask "آدرس پنل (IP یا دامنه)" ""
            host=$REPLY
            v_host "$host" && break
            warn "آدرس نامعتبر است."
        done
    fi
    v_host "$host" || die "آدرس پنل نامعتبر است: $host"

    if [[ -z $user ]]; then
        ask "نام کاربری پنل" "admin"; user=$REPLY
    fi
    if [[ -z $pass ]]; then
        ask_secret "رمز عبور پنل"; pass=$REPLY
    fi
    if [[ -z $token && -z $pass ]]; then
        die "رمز عبور یا API Token لازم است."
    fi

    v_port "$port" || die "پورت پنل نامعتبر است."
    [[ $scheme == http || $scheme == https ]] || die "scheme باید http یا https باشد."
    v_base_path "$base" || die "base path نامعتبر است (باید با / شروع شود)."
    [[ $role == iran || $role == foreign ]] || die "role باید iran یا foreign باشد."
    [[ $insecure == true || $insecure == false ]] || die "insecure باید true یا false باشد."
    if [[ -n $gre ]]; then
        tunnel_exists "$gre" || die "تونل $gre یافت نشد."
    fi

    local json
    json=$(jq -n \
        --arg name "$name" --arg host "$host" --argjson port "$port" \
        --arg base "$base" --arg scheme "$scheme" --arg user "$user" \
        --arg pass "$pass" --arg token "$token" \
        --arg insecure "$insecure" --arg role "$role" --arg gre "$gre" \
        --arg pip "$public_ip" --arg ts "$(now_ts)" \
        '{name:$name, host:$host, port:$port, base_path:$base, scheme:$scheme,
          username:$user, password:$pass, api_token:$token,
          insecure:($insecure=="true"), role:$role,
          gre_tunnel:(if $gre=="" then null else $gre end),
          public_ip:$pip, panel_version:"", xray_version:"",
          created_at:$ts, updated_at:$ts}')

    gm_lock
    printf '%s' "$json" | panel_save "$name"
    gm_unlock
    ok "پنل $name ذخیره شد."

    info "تست اتصال..."
    if xui_test_panel "$name" >/dev/null 2>&1; then
        ok "اتصال و احراز هویت موفق بود."
        local pv xv
        pv=$(xui_panel_version "$name")
        xv=$(xui_xray_version "$name")
        panel_store_versions "$name" "$pv" "$xv"
        info "نسخه پنل: $pv | نسخه Xray: $xv"
    else
        warn "اتصال به پنل ناموفق: ${XUI_ERR:-نامشخص}"
        if (( ! yes )); then
            if ! ask_yes_no "با این وجود ذخیره شود؟" n; then
                panel_delete_file "$name"
                die "پنل ذخیره نشد."
            fi
        fi
    fi
    log_audit "panel added: $name ($host:$port, role=$role)"
}

panel_store_versions() {
    local name=$1 pv=$2 xv=$3
    [[ -f $(panel_path "$name") ]] || return 0
    local tmp
    tmp=$(mktemp "$GM_PANEL_DIR/.p.XXXXXX")
    jq --arg pv "$pv" --arg xv "$xv" --arg ts "$(now_ts)" \
        '.panel_version=$pv | .xray_version=$xv | .updated_at=$ts' \
        "$(panel_path "$name")" >"$tmp" && chmod 600 "$tmp" && mv -f "$tmp" "$(panel_path "$name")"
}

xui_test_panel() {
    local name=$1
    panel_exists "$name" || { XUI_ERR="پنل $name یافت نشد."; return 1; }
    local st
    st=$(xui_ping "$name") || return 1
    [[ -n $st ]] || { XUI_ERR="پاسخ پنل خالی بود."; return 1; }
    printf '%s' "$st"
}

panel_show_list() {
    ensure_dirs
    local names; names=$(panel_list)
    if [[ -z $names ]]; then
        warn "هیچ پنلی ثبت نشده است."
        return 0
    fi
    title "پنل‌های X-UI"
    local rows=() name
    while read -r name; do
        [[ -n $name ]] || continue
        local role host port scheme base gre pv xv
        role=$(panel_field "$name" role "?")
        host=$(panel_field "$name" host)
        port=$(panel_field "$name" port)
        scheme=$(panel_field "$name" scheme http)
        base=$(panel_field "$name" base_path "")
        gre=$(panel_field "$name" gre_tunnel "")
        pv=$(panel_field "$name" panel_version "-")
        xv=$(panel_field "$name" xray_version "-")
        rows+=("$name|$role|$scheme://$host:$port$base|${gre:--}|$pv|$xv")
    done <<<"$names"
    print_table "نام|نقش|آدرس|تونل|نسخه پنل|نسخه Xray" "${rows[@]}"
}

panel_show() {
    local name=$1
    panel_exists "$name" || die "پنل $name یافت نشد."
    title "جزئیات پنل $name"
    panel_load "$name" | jq -r 'to_entries[]
        | select(.key != "password" and .key != "api_token")
        | "  \(.key): \(.value)"'
    if [[ -n $(panel_field "$name" password "") ]]; then
        info "  password: (ذخیره‌شده، نمایش داده نمی‌شود)"
    fi
    info "  api_token: $( [[ -n $(panel_field "$name" api_token "") ]] && echo 'تنظیم شده' || echo 'ندارد' )"
    echo
    local inb outb maps
    inb=$(inbound_list_by_panel "$name" | grep -c . || true)
    outb=$(outbound_list_by_panel "$name" | grep -c . || true)
    maps=$(mapping_list | while read -r m; do [[ $(mapping_field "$m" panel "") == "$name" ]] && echo "$m"; done | grep -c . || true)
    info "  inboundهای ثبت‌شده: ${inb:-0} | outboundها: ${outb:-0} | مپینگ‌ها: ${maps:-0}"
}

panel_edit() {
    local name=$1; shift
    panel_exists "$name" || die "پنل $name یافت نشد."
    need_root
    title "ویرایش پنل $name"
    local cur
    cur=$(panel_load "$name")
    local host port base scheme user pass token insecure role public_ip
    host=$(panel_field "$name" host)
    port=$(panel_field "$name" port)
    base=$(panel_field "$name" base_path "")
    scheme=$(panel_field "$name" scheme http)
    user=$(panel_field "$name" username "")
    pass=$(panel_field "$name" password "")
    token=$(panel_field "$name" api_token "")
    insecure=$(panel_field "$name" insecure false)
    role=$(panel_field "$name" role iran)
    public_ip=$(panel_field "$name" public_ip "")

    ask "آدرس" "$host"; host=$REPLY
    ask "پورت" "$port"; port=$REPLY
    ask "base path" "$base"; base=$REPLY
    ask "scheme" "$scheme"; scheme=$REPLY
    ask "نام کاربری" "$user"; user=$REPLY
    ask "رمز عبور (خالی = بدون تغییر)" ""; [[ -n $REPLY ]] && pass=$REPLY
    ask "API Token (خالی = بدون تغییر)" ""; [[ -n $REPLY ]] && token=$REPLY
    ask "پذیرش گواهی self-signed (true/false)" "$insecure"; insecure=$REPLY
    ask "نقش (iran/foreign)" "$role"; role=$REPLY
    ask "IP عمومی برای ساخت لینک" "$public_ip"; public_ip=$REPLY

    v_host "$host" || die "آدرس نامعتبر."
    v_port "$port" || die "پورت نامعتبر."
    v_base_path "$base" || die "base path نامعتبر."
    [[ $scheme == http || $scheme == https ]] || die "scheme نامعتبر."
    [[ $role == iran || $role == foreign ]] || die "role نامعتبر."
    [[ $insecure == true || $insecure == false ]] || die "insecure نامعتبر."

    local updated
    updated=$(printf '%s' "$cur" | jq \
        --arg host "$host" --argjson port "$port" --arg base "$base" \
        --arg scheme "$scheme" --arg user "$user" --arg pass "$pass" \
        --arg token "$token" --arg insecure "$insecure" --arg role "$role" \
        --arg pip "$public_ip" --arg ts "$(now_ts)" \
        '.host=$host | .port=$port | .base_path=$base | .scheme=$scheme
         | .username=$user | .password=$pass | .api_token=$token
         | .insecure=($insecure=="true") | .role=$role | .public_ip=$pip
         | .updated_at=$ts')
    printf '%s' "$updated" | panel_save "$name"
    rm -f "$(xui_jar "$name")"
    ok "پنل $name به‌روزرسانی شد."
    xui_test_panel "$name" >/dev/null && {
        ok "اتصال مجدد موفق."
        panel_store_versions "$name" "$(xui_panel_version "$name")" "$(xui_xray_version "$name")"
    } || warn "اتصال با تنظیمات جدید ناموفق: ${XUI_ERR:-}"
    log_audit "panel edited: $name"
}

panel_delete() {
    local name=$1
    panel_exists "$name" || die "پنل $name یافت نشد."
    need_root
    local inb
    inb=$(inbound_list_by_panel "$name")
    [[ -n $inb ]] && warn "inboundهای ثبت‌شده این پنل: $(echo "$inb" | tr '\n' ' ')"
    warn "این عمل فقط رکورد پنل را از ابزار حذف می‌کند؛ تنظیمات خود پنل دست‌نخورده می‌ماند."
    ask_yes_no "حذف رکورد پنل $name؟" n || { info "لغو شد."; return 0; }
    panel_delete_file "$name"
    rm -rf "$GM_BACKUP_DIR/xray-$name-"* 2>/dev/null || true
    ok "پنل $name حذف شد."
    log_audit "panel deleted: $name"
}

panel_test_cli() {
    local name=$1
    panel_exists "$name" || die "پنل $name یافت نشد."
    title "تست پنل $name"
    local st pv xv
    if ! st=$(xui_test_panel "$name"); then
        fail "اتصال/احراز هویت: ${XUI_ERR:-نامشخص}"
        return 1
    fi
    ok "اتصال و احراز هویت (HTTP $( [[ -n $XUI_HTTP ]] && echo "$XUI_HTTP" ))"
    pv=$(printf '%s' "$st" | jq -r '.panelVersion // .version // "?"')
    xv=$(printf '%s' "$st" | jq -r '(.xray.version // .xrayVersion // "?") | ltrimstr("v")')
    info "نسخه پنل: $pv | نسخه Xray: $xv"
    local state
    state=$(printf '%s' "$st" | jq -r '.xray.state // .xray.running // "unknown"')
    [[ $state == running ]] && ok "Xray در حال اجرا است." || warn "وضعیت Xray: $state"
    panel_store_versions "$name" "$pv" "$xv"

    local inb
    inb=$(xui_inbounds "$name" 2>/dev/null) || { fail "دریافت inboundها ناموفق: ${XUI_ERR:-}"; return 1; }
    ok "دریافت inboundها: $(printf '%s' "$inb" | jq 'length' 2>/dev/null || echo 0) عدد"
    if xui_config_json "$name" >/dev/null 2>&1; then
        ok "تنظیمات نهایی Xray قابل دریافت است."
    else
        warn "دریافت تنظیمات نهایی Xray ناموفق: ${XUI_ERR:-}"
    fi
    printf '%s' "$st" | jq -r 'if (.netIO // null) then "  net: \(.netIO.up // 0)↑ \(.netIO.down // 0)↓" else empty end' 2>/dev/null || true
}
