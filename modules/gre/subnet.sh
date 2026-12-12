#!/usr/bin/env bash
# GRE Tunnel Manager - تخصیص زیرشبکه (/30) و مدیریت دفتر تخصیص

alloc_init() {
    [[ -f $GM_ALLOC_FILE ]] || ensure_dirs
    jq -e . "$GM_ALLOC_FILE" >/dev/null 2>&1 || {
        printf '%s\n' '{"version":1,"range":"'"$(config_get range "$GM_DEF_RANGE")"'","allocations":{},"released":[]}' >"$GM_ALLOC_FILE"
        chmod 600 "$GM_ALLOC_FILE"
    }
}

alloc_range() { jq -r '.range' "$GM_ALLOC_FILE"; }

# شبکه‌های در حال استفاده توسط ما
alloc_taken_networks() {
    jq -r '.allocations | to_entries[] | .value.subnet' "$GM_ALLOC_FILE" 2>/dev/null
}

alloc_for_tunnel() {
    jq -r --arg n "$1" '.allocations[$n].subnet // empty' "$GM_ALLOC_FILE"
}

# آیا شبکه با سیستم یا تخصیص‌های دیگر تداخل دارد؟
subnet_conflicts() {
    local subnet=$1 ignore_name=${2-}
    local net
    while read -r net; do
        [[ -n $net ]] || continue
        if cidr_overlap "$subnet" "$net"; then
            return 0
        fi
    done < <(system_networks)
    local alloc_net
    while read -r alloc_net; do
        [[ -n $alloc_net ]] || continue
        [[ $alloc_net == "$subnet" ]] && return 0
    done < <(jq -r --arg me "$ignore_name" '.allocations | to_entries[] | select(.key != $me) | .value.subnet' "$GM_ALLOC_FILE" 2>/dev/null)
    return 1
}

# تخصیص اولین /30 آزاد داخل range
# alloc_reserve <name> [iran-server] [foreign-server]
alloc_reserve() {
    local name=$1 iran=${2-} foreign=${3-} range
    range=$(alloc_range)
    local base bits
    base=${range%/*}; bits=${range#*/}
    (( bits > 30 )) && die "بازه شبکه برای تخصیص /30 مناسب نیست: $range"
    local base_int; base_int=$(ip_to_int "$base")
    local block=$(( 1 << (32 - bits) ))
    local step=4
    local n cand
    # اگر range بزرگ باشد (بیشتر از 16384 بلوک) بررسی محدود می‌شود
    local max_blocks=$(( block / step ))
    (( max_blocks > 16384 )) && max_blocks=16384

    for ((n = 0; n < max_blocks; n++)); do
        cand=$(int_to_ip $(( base_int + n * step )))
        local subnet="${cand}/30"
        if ip_in_cidr "$cand" "127.0.0.0/8"; then continue; fi
        if alloc_network_used "$subnet" "$name"; then continue; fi
        if subnet_conflicts "$subnet" "$name"; then continue; fi
        if alloc_conflicts_tunnels "$subnet" "$name"; then continue; fi
        local local_ip remote_ip
        local_ip=$(int_to_ip $(( $(ip_to_int "$cand") + 1 )))
        remote_ip=$(int_to_ip $(( $(ip_to_int "$cand") + 2 )))
        alloc_assign "$name" "$subnet" "$local_ip" "$remote_ip" "$iran" "$foreign"
        printf '%s|%s|%s' "$subnet" "$local_ip" "$remote_ip"
        return 0
    done
    return 1
}

alloc_network_used() {
    local subnet=$1 me=$2
    jq -e --arg s "$subnet" --arg me "$me" \
        '[.allocations | to_entries[] | select(.key != $me) | .value.subnet] | index($s) != null' \
        "$GM_ALLOC_FILE" >/dev/null 2>&1
}

alloc_assign() {
    local name=$1 subnet=$2 local_ip=$3 remote_ip=$4 iran=${5-} foreign=${6-}
    jq --arg n "$name" --arg s "$subnet" --arg l "$local_ip" --arg r "$remote_ip" --arg t "$(now_ts)" \
        --arg ir "$iran" --arg fo "$foreign" \
        ' .allocations[$n] = ({subnet:$s, local_ip:$l, remote_ip:$r, assigned_at:$t}
            + (if $ir == "" then {} else {server_iran:$ir} end)
            + (if $fo == "" then {} else {server_foreign:$fo} end))' \
        "$GM_ALLOC_FILE" >"$GM_ALLOC_FILE.tmp" && mv -f "$GM_ALLOC_FILE.tmp" "$GM_ALLOC_FILE"
    chmod 600 "$GM_ALLOC_FILE"
}

# تداخل زیرشبکه با رکورد تونل‌های دیگر (فارغ از سروری که روی آن هستند)
alloc_conflicts_tunnels() {
    local subnet=$1 me=${2-} name other
    while read -r name; do
        [[ -n $name ]] || continue
        [[ $name == "$me" ]] && continue
        other=$(tunnel_field "$name" subnet "")
        [[ -n $other ]] || continue
        cidr_overlap "$subnet" "$other" && return 0
    done < <(tunnel_list)
    return 1
}

alloc_release() {
    local name=$1
    local subnet; subnet=$(alloc_for_tunnel "$name")
    [[ -n $subnet ]] || return 0
    jq --arg n "$name" --arg t "$(now_ts)" \
        '.released += [{name:$n, subnet:(.allocations[$n].subnet), released_at:$t}] | del(.allocations[$n])' \
        "$GM_ALLOC_FILE" >"$GM_ALLOC_FILE.tmp" && mv -f "$GM_ALLOC_FILE.tmp" "$GM_ALLOC_FILE"
    chmod 600 "$GM_ALLOC_FILE"
    log_info "subnet $subnet released from $name"
}

alloc_show() {
    title "تخصیص زیرشبکه‌ها"
    local rows=()
    local name
    while read -r name; do
        [[ -n $name ]] || continue
        local subnet t
        subnet=$(jq -r --arg n "$name" '.allocations[$n].subnet' "$GM_ALLOC_FILE")
        t=$(jq -r --arg n "$name" '.allocations[$n].assigned_at' "$GM_ALLOC_FILE")
        rows+=("$name|$subnet|$t")
    done < <(jq -r '.allocations | keys[]' "$GM_ALLOC_FILE" 2>/dev/null)
    if (( ${#rows[@]} == 0 )); then
        warn "هیچ تخصیصی ثبت نشده است."
        return 0
    fi
    print_table "تونل|زیرشبکه|تاریخ تخصیص" "${rows[@]}"
    info "بازه: $(alloc_range)"
    local rel
    rel=$(jq -r '.released | length' "$GM_ALLOC_FILE" 2>/dev/null || echo 0)
    info "تخصیص‌های آزادشده: $rel"
}

# چک نهایی: زیرشبکه با رابط‌های دیگر سیستم تداخل نداشته باشد
alloc_verify() {
    local name=$1 subnet=$2
    local iface; iface=$(tunnel_field "$name" interface)
    local dev cidr
    while read -r dev cidr; do
        [[ -n $cidr ]] || continue
        [[ $dev == "$iface" ]] && continue
        if cidr_overlap "$subnet" "$cidr"; then
            return 1
        fi
    done < <(ip -4 -o addr show 2>/dev/null | awk '{split($4,a,"/"); print $2, a[1]"/"a[2]}')
    return 0
}
