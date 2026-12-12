#!/usr/bin/env bash
# GRE Tunnel Manager - اعتبارسنجی ورودی‌ها

v_name() {
    local n=$1
    [[ $n =~ ^[a-z][a-z0-9-]{1,19}$ ]] || { err "نام باید با حرف کوچک شروع شود، فقط a-z 0-9 - داشته باشد و ۲ تا ۲۰ کاراکتر باشد."; return 1; }
    if [[ $n == *--* ]]; then err "نام نباید دو خط تیره پشت‌سرهم داشته باشد."; return 1; fi
    return 0
}

v_iface() {
    local n=$1
    [[ $n =~ ^[a-z0-9][a-z0-9_-]{0,14}$ ]] || { err "نام interface نامعتبر است (حداکثر ۱۵ کاراکتر، a-z 0-9 _ -)."; return 1; }
}

v_ipv4() {
    local ip=$1 o
    [[ $ip =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || return 1
    for o in "${BASH_REMATCH[@]:1}"; do
        (( 10#$o >= 0 && 10#$o <= 255 )) || return 1
    done
    return 0
}

v_cidr() {
    local c=$1 ip mask
    [[ $c == */* ]] || return 1
    ip=${c%/*}; mask=${c#*/}
    v_ipv4 "$ip" || return 1
    [[ $mask =~ ^(3[0-2]|[12]?[0-9])$ ]] || return 1
}

v_port() {
    local p=$1
    [[ $p =~ ^[0-9]{1,5}$ ]] || return 1
    (( 10#$p >= 1 && 10#$p <= 65535 ))
}

v_uuid() {
    [[ $1 =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]]
}

v_domain() {
    local d=$1
    [[ ${#d} -le 253 ]] || return 1
    [[ $d =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$ ]]
}

v_host() { v_ipv4 "$1" || v_domain "$1"; }

v_scheme() {
    local s=${1,,}
    [[ $s == http || $s == https ]]
}

v_base_path() {
    local p=$1
    [[ $p == /* ]] || return 1
    [[ $p == *..* ]] && return 1
    [[ $p =~ ^/[A-Za-z0-9._/-]*$ ]] || return 1
    [[ $p != */ ]] || [[ $p == / ]]
    return 0
}

v_network() {
    case ${1,,} in
        tcp|udp|tcp,udp|udp,tcp) return 0 ;;
        *) return 1 ;;
    esac
}

v_choice() {
    local value=$1; shift
    local o
    for o in "$@"; do
        [[ $value == "$o" ]] && return 0
    done
    return 1
}

# جلوگیری از تزریق در مقادیری که مستقیم در دستور/فایل می‌روند
v_safe_token() {
    local s=$1
    local re='^[A-Za-z0-9._:/?=&%,@#+*\[\]-]*$'
    [[ $s =~ $re ]] || return 1
    [[ $s == *$'\n'* ]] && return 1
    return 0
}

# اعتبارسنجی نام تگ Xray
v_tag() {
    [[ $1 =~ ^[A-Za-z0-9._-]{1,40}$ ]]
}

require_ipv4() {
    v_ipv4 "$1" || die "آدرس IPv4 نامعتبر است: $1"
}
require_port() {
    v_port "$1" || die "پورت نامعتبر است: $1"
}
require_name() {
    v_name "$1" || die "نام تونل نامعتبر است: $1"
}
