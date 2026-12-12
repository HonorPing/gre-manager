#!/usr/bin/env bash
# GRE Tunnel Manager - کلاینت API پنل 3x-ui
#
# جریان احراز هویت (تأییدشده روی 3x-ui v3.12 و سازگار با v2.x):
#   1) اگر api_token تنظیم شده باشد -> Authorization: Bearer <token>
#   2) در غیر این صورت: GET /csrf-token (در v3 برای POST الزامی)، POST /login با کوکی،
#      و ارسال X-CSRF-Token برای هر درخواست تغییردهنده.
#
# همه درخواست‌ها با --noproxy '*' اجرا می‌شوند تا پروکسی محیط، پنل داخلی/GRE را قطع نکند.

XUI_HTTP=0
XUI_ERR=""
XUI_LAST_BODY=""

xui_jar() { printf '%s/%s.jar' "$GM_COOKIE_DIR" "$1"; }

# آرگومان‌های TLS برای curl (پنل با گواهی self-signed)
_xui_tls_args() {
    local panel=$1
    [[ $(panel_field "$panel" insecure false) == "true" ]] && printf '%s\n' "-k"
    return 0
}

xui_base() {
    local panel=$1 scheme host port base
    scheme=$(panel_field "$panel" scheme http)
    host=$(panel_field "$panel" host)
    port=$(panel_field "$panel" port)
    base=$(panel_field "$panel" base_path "")
    [[ -z $base || $base == "/" ]] && base=""
    base=${base%/}
    local hostport=$host
    [[ -n $port && $port != "0" ]] && hostport="$host:$port"
    printf '%s://%s%s' "$scheme" "$hostport" "$base"
}

xui_url() {
    local panel=$1 path=$2
    printf '%s%s' "$(xui_base "$panel")" "$path"
}

_xui_token_file() { printf '%s/%s.csrf' "$GM_XUI_DIR" "$1"; }

xui_csrf_fetch() {
    local panel=$1 base jar
    jar=$(xui_jar "$panel")
    base=$(xui_base "$panel")
    local out code token=""
    local -a tls=()
    mapfile -t tls < <(_xui_tls_args "$panel")
    out=$(mktemp)
    code=$(curl -sS --noproxy '*' --max-time 10 --connect-timeout 5 \
        -c "$jar" -b "$jar" -o "$out" -w '%{http_code}' \
        "${tls[@]}" \
        "$base/csrf-token" 2>/dev/null) || code=0
    if [[ $code == 200 ]]; then
        token=$(jq -r 'if (.obj|type)=="string" then .obj else empty end' "$out" 2>/dev/null || true)
    fi
    rm -f "$out"
    printf '%s' "$token"
}

# ساخت فایل form با URL-encode ایمن (بدون قرار گرفتن مقادیر حساس در argv)
xui_form_file() {
    local file=$1; shift
    local pair k v enc
    : >"$file"
    for pair in "$@"; do
        k=${pair%%=*}
        v=${pair#*=}
        enc=$(jq -rn --arg v "$v" '$v|@uri')
        printf '%s=%s&' "$k" "$enc" >>"$file"
    done
}

xui_login() {
    local panel=$1
    local user pass token form code base jar out
    user=$(panel_field "$panel" username "")
    pass=$(panel_field "$panel" password "")
    [[ -n $user && -n $pass ]] || { XUI_ERR="نام کاربری/رمز پنل $panel ثبت نشده است."; return 1; }

    base=$(xui_base "$panel")
    jar=$(xui_jar "$panel")
    mkdir -p "$GM_COOKIE_DIR"; chmod 700 "$GM_COOKIE_DIR" 2>/dev/null || true
    rm -f "$jar"; touch "$jar"; chmod 600 "$jar"

    token=$(xui_csrf_fetch "$panel")
    form=$(mktemp); out=$(mktemp)
    chmod 600 "$form" "$out"
    xui_form_file "$form" "username=$user" "password=$pass"

    local -a hdr=()
    [[ -n $token ]] && hdr+=(-H "X-CSRF-Token: $token")
    local -a tls=()
    mapfile -t tls < <(_xui_tls_args "$panel")

    code=$(curl -sS --noproxy '*' --max-time 20 --connect-timeout 8 \
        -c "$jar" -b "$jar" -o "$out" -w '%{http_code}' \
        "${hdr[@]}" "${tls[@]}" \
        -H 'Content-Type: application/x-www-form-urlencoded' \
        --data-binary "@$form" \
        -X POST "$base/login" 2>/dev/null) || code=0
    rm -f "$form"
    XUI_HTTP=$code

    if [[ $code != 200 ]]; then
        XUI_ERR="ورود به پنل $panel ناموفق بود (HTTP $code)."
        rm -f "$out"; return 1
    fi
    if ! jq -e '.success == true' "$out" >/dev/null 2>&1; then
        XUI_ERR="ورود ناموفق: $(jq -r '.msg // "خطای ناشناخته"' "$out" 2>/dev/null)"
        rm -f "$out"; return 1
    fi
    rm -f "$out"
    log_info "xui login ok: $panel"
    return 0
}

# xui_call <panel> <METHOD> <path> [k=v ...]
xui_call() {
    local panel=$1 method=$2 path=$3; shift 3
    XUI_ERR=""
    panel_exists "$panel" || { XUI_ERR="پنل $panel ثبت نشده است."; return 1; }
    need_cmd curl jq

    local base jar token form out code
    base=$(xui_base "$panel")
    jar=$(xui_jar "$panel")
    mkdir -p "$GM_COOKIE_DIR"; chmod 700 "$GM_COOKIE_DIR" 2>/dev/null || true

    local api_token; api_token=$(panel_field "$panel" api_token "")

    # ورود اولیه در حالت کوکی
    if [[ -z $api_token && ! -s $jar ]]; then
        xui_login "$panel" || return 1
    fi

    token=""
    local -a csrf_hdr=()
    if [[ -z $api_token && $method != "GET" ]]; then
        token=$(xui_csrf_fetch "$panel")
        [[ -n $token ]] && csrf_hdr=(-H "X-CSRF-Token: $token")
    fi

    form=""; out=$(mktemp)
    local -a data=()
    if (($#)); then
        form=$(mktemp); chmod 600 "$form"
        xui_form_file "$form" "$@"
        data=(--data-binary "@$form")
    fi

    local -a hdr=()
    [[ -n $api_token ]] && hdr+=(-H "Authorization: Bearer $api_token")

    local -a extra=()
    mapfile -t extra < <(_xui_tls_args "$panel")

    code=$(curl -sS --noproxy '*' --max-time 25 --connect-timeout 8 \
        -c "$jar" -b "$jar" -o "$out" -w '%{http_code}' \
        "${hdr[@]}" "${csrf_hdr[@]}" "${extra[@]}" \
        -H 'Content-Type: application/x-www-form-urlencoded' \
        "${data[@]}" -X "$method" "$base$path" 2>/dev/null) || code=0

    # تلاش مجدد یک‌باره در صورت انقضای نشست یا توکن CSRF
    if [[ $code == 401 || $code == 403 || $code == 302 ]]; then
        if [[ -z $api_token ]]; then
            xui_login "$panel" >/dev/null 2>&1 || true
            token=$(xui_csrf_fetch "$panel")
            csrf_hdr=(); [[ -n $token ]] && csrf_hdr=(-H "X-CSRF-Token: $token")
            code=$(curl -sS --noproxy '*' --max-time 25 --connect-timeout 8 \
                -c "$jar" -b "$jar" -o "$out" -w '%{http_code}' \
                "${csrf_hdr[@]}" "${extra[@]}" \
                -H 'Content-Type: application/x-www-form-urlencoded' \
                "${data[@]}" -X "$method" "$base$path" 2>/dev/null) || code=0
        fi
    fi

    [[ -n $form ]] && rm -f "$form"
    XUI_HTTP=$code

    if [[ $code == 0 ]]; then
        XUI_ERR="اتصال به پنل $panel برقرار نشد ($base)."
        rm -f "$out"; return 1
    fi
    if [[ $code -ge 400 ]]; then
        XUI_ERR="پنل $panel خطای HTTP $code برگرداند ($path)."
        [[ -s $out ]] && jq -e . "$out" >/dev/null 2>&1 && \
            XUI_ERR="پنل $panel: $(jq -r '.msg // empty' "$out" 2>/dev/null)"
        rm -f "$out"; return 1
    fi
    if ! jq -e '.success == false' "$out" >/dev/null 2>&1; then
        XUI_LAST_BODY=$(cat "$out")
        cat "$out"
        rm -f "$out"
        return 0
    fi
    XUI_ERR="پنل $panel: $(jq -r '.msg // "عملیات ناموفق"' "$out" 2>/dev/null)"
    XUI_LAST_BODY=$(cat "$out")
    rm -f "$out"
    return 1
}

xui_get() { xui_call "$1" GET "$2"; }

# استخراج obj (اگر رشته JSON باشد، پارس می‌شود)
xui_unwrap_obj() {
    jq -c '
      if .obj == null then null
      elif (.obj|type) == "string" then (.obj | try fromjson catch .)
      else .obj end'
}

xui_obj_get() {
    local panel=$1 path=$2
    xui_get "$panel" "$path" | xui_unwrap_obj
}

xui_ping() {
    local panel=$1
    local body
    body=$(xui_get "$panel" "/panel/api/server/status") || return 1
    printf '%s' "$body" | jq -e '.success == true' >/dev/null || return 1
    printf '%s' "$body" | xui_unwrap_obj
}

xui_panel_version() {
    xui_ping "$1" 2>/dev/null | jq -r '.panelVersion // .version // "unknown"'
}

xui_xray_version() {
    xui_ping "$1" 2>/dev/null | jq -r '(.xray.version // .xrayVersion // "") | ltrimstr("v")'
}

xui_xray_running() {
    local st
    st=$(xui_ping "$1" 2>/dev/null) || return 1
    [[ $(printf '%s' "$st" | jq -r '.xray.state // .xray.running // "unknown"') == "running" ]]
}

xui_restart_xray() {
    xui_call "$1" POST "/panel/api/server/restartXrayService" >/dev/null 2>&1
}

xui_inbounds() {
    local panel=$1
    xui_get "$panel" "/panel/api/inbounds/list" | xui_unwrap_obj
}

xui_inbound_get() {
    local panel=$1 id=$2
    xui_get "$panel" "/panel/api/inbounds/get/$id" | xui_unwrap_obj
}

xui_inbound_add() {
    local panel=$1; shift
    xui_call "$panel" POST "/panel/api/inbounds/add" "$@"
}

xui_inbound_update() {
    local panel=$1 id=$2; shift 2
    xui_call "$panel" POST "/panel/api/inbounds/update/$id" "$@"
}

xui_inbound_del() {
    local panel=$1 id=$2
    xui_call "$panel" POST "/panel/api/inbounds/del/$id" >/dev/null
}

xui_inbound_enable() {
    local panel=$1 id=$2 state=$3
    xui_call "$panel" POST "/panel/api/inbounds/setEnable/$id" "enable=$state" >/dev/null
}

xui_new_uuid() {
    local panel=$1 out
    out=$(xui_get "$panel" "/panel/api/inbounds/getNewUUID" 2>/dev/null | jq -r '.obj // empty' 2>/dev/null || true)
    if v_uuid "$out"; then printf '%s' "$out"; else gen_uuid; fi
}

# --- تنظیمات Xray (outboundها و routing) ---
xui_xray_obj() {
    local panel=$1
    xui_call "$panel" POST "/panel/api/xray/" >/dev/null || return 1
    printf '%s' "$XUI_LAST_BODY" | xui_unwrap_obj
}

xui_xray_setting() {
    local panel=$1
    xui_xray_obj "$panel" | jq -c '.xraySetting'
}

xui_xray_apply() {
    local panel=$1 setting=$2 test_url=${3-}
    local args=("xraySetting=$setting")
    [[ -n $test_url ]] && args+=("outboundTestUrl=$test_url")
    xui_call "$panel" POST "/panel/api/xray/update" "${args[@]}"
}

xui_xray_test_url() {
    local panel=$1
    xui_xray_obj "$panel" 2>/dev/null | jq -r '.outboundTestUrl // ""'
}

xui_config_json() {
    local panel=$1
    xui_get "$panel" "/panel/api/server/getConfigJson" | xui_unwrap_obj
}

xui_save_settings_backup() {
    local panel=$1
    local obj setting dir
    obj=$(xui_xray_obj "$panel") || return 1
    dir="$GM_BACKUP_DIR/xray-$panel-$(now_stamp)"
    mkdir -p "$dir"; chmod 700 "$dir"
    printf '%s' "$obj" >"$dir/xray-obj.json"
    printf '%s' "$obj" | jq -c '.xraySetting' >"$dir/xraySetting.json"
    chmod 600 "$dir"/*
    log_info "xray setting backup: $dir"
    printf '%s' "$dir"
}

xui_restore_settings_backup() {
    local panel=$1 dir=$2
    [[ -f $dir/xraySetting.json ]] || { err "پشتیبان تنظیمات Xray یافت نشد: $dir"; return 1; }
    local url; url=$(xui_xray_test_url "$panel")
    xui_xray_apply "$panel" "$(cat "$dir/xraySetting.json")" "$url" >/dev/null || return 1
    ok "تنظیمات Xray پنل $panel بازیابی شد."
}

# اعتبارسنجی ساختار تنظیمات پیش از ارسال (ساختار Xray)
xui_validate_setting() {
    local setting=$1
    printf '%s' "$setting" | jq -e . >/dev/null 2>&1 || { XUI_ERR="JSON تنظیمات Xray معتبر نیست."; return 1; }
    printf '%s' "$setting" | jq -e '.outbounds | type == "array"' >/dev/null 2>&1 || { XUI_ERR="outbounds در تنظیمات Xray یافت نشد."; return 1; }
    printf '%s' "$setting" | jq -e '.routing.rules | type == "array"' >/dev/null 2>&1 || { XUI_ERR="routing.rules در تنظیمات Xray یافت نشد."; return 1; }
    # تگ‌ها یکتا باشند
    local dup
    dup=$(printf '%s' "$setting" | jq -r '[.outbounds[].tag] | group_by(.) | map(select(length>1) | .[0]) | join(",")')
    [[ -z $dup ]] || { XUI_ERR="تگ outbound تکراری: $dup"; return 1; }
    return 0
}
