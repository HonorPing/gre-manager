#!/usr/bin/env bash
# GRE Tunnel Manager - shared helpers and messages (English UI)

# ---------- Colors ----------
if [[ -t 1 ]]; then
    C_RESET=$'\033[0m'; C_BOLD=$'\033[1m'; C_DIM=$'\033[2m'
    C_RED=$'\033[31m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'
    C_BLUE=$'\033[34m'; C_MAGENTA=$'\033[35m'; C_CYAN=$'\033[36m'
    C_WHITE=$'\033[97m'; C_BG_BLUE=$'\033[44m'; C_BG_GREEN=$'\033[42m'
else
    C_RESET=''; C_BOLD=''; C_DIM=''; C_RED=''; C_GREEN=''
    C_YELLOW=''; C_BLUE=''; C_MAGENTA=''; C_CYAN=''; C_WHITE=''
    C_BG_BLUE=''; C_BG_GREEN=''
fi

# ---------- Messages ----------
say()  { printf '%s\n' "$*"; }
info() { printf '%s\n' "$*"; }
ok()   { printf '%s[ OK ]%s %s\n' "$C_GREEN$C_BOLD" "$C_RESET" "$*"; }
warn() { printf '%s[WARN]%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
err()  { printf '%s[FAIL]%s %s\n' "$C_RED$C_BOLD" "$C_RESET" "$*" >&2; }
fail() { printf '%s[FAIL]%s %s\n' "$C_RED$C_BOLD" "$C_RESET" "$*"; }
step() { printf '%s>>%s %s%s%s\n' "$C_CYAN$C_BOLD" "$C_RESET" "$C_BOLD" "$*" "$C_RESET"; }
hint() { printf '%s%s%s\n' "$C_DIM" "$*" "$C_RESET"; }
title() {
    printf '\n%s%s%s\n' "$C_BOLD$C_MAGENTA" "$*" "$C_RESET"
    hr
}
hr() { printf '%s' "$C_DIM"; printf '%s' '------------------------------------------------------------'; printf '%s\n' "$C_RESET"; }
box() {
    # box "heading"  -> colored heading frame
    local text=$1 width=60 line
    line=$(printf '%*s' "$width" '' | tr ' ' '=')
    printf '%s%s%s\n' "$C_CYAN$C_BOLD" "$line" "$C_RESET"
    printf '%s   %s%s\n' "$C_CYAN$C_BOLD" "$text" "$C_RESET"
    printf '%s%s%s\n' "$C_CYAN$C_BOLD" "$line" "$C_RESET"
}
kv() { printf '  %s%-22s%s %s\n' "$C_DIM" "$1" "$C_RESET" "${2:-}"; }

die() {
    err "$*"
    log_error "$*"
    exit 1
}

# ---------- Basic checks ----------
need_root() {
    truthy "${GM_ALLOW_NONROOT:-0}" && return 0
    if [[ ${EUID} -ne 0 ]]; then
        die "This action needs root. Run it with sudo."
    fi
}

need_cmd() {
    local c
    for c in "$@"; do
        command -v "$c" >/dev/null 2>&1 || die "Required command not found: $c"
    done
}

have_cmd() { command -v "$1" >/dev/null 2>&1; }

systemd_available() { [[ -d /run/systemd/system ]] && have_cmd systemctl; }

# ---------- Interactive input ----------
# ask "label" "default"  ->  value in REPLY
ask() {
    local label=$1 default=${2-} ans
    if [[ -n $default ]]; then
        read -r -p "$label [$default]: " ans || ans=""
        REPLY=${ans:-$default}
    else
        read -r -p "$label: " ans || ans=""
        REPLY=$ans
    fi
}

ask_secret() {
    local label=$1 ans
    read -r -s -p "$label: " ans || ans=""
    printf '\n' >&2
    REPLY=$ans
}

# ask_yes_no "label" [y|n]  -> exit code 0 means yes
ask_yes_no() {
    local label=$1 default=${2:-n} ans suffix
    case $default in
        y|Y|yes) suffix='[Y/n]' ;;
        *)       suffix='[y/N]' ;;
    esac
    while true; do
        read -r -p "$label $suffix: " ans || ans=$default
        ans=${ans:-$default}
        case ${ans,,} in
            y|yes) return 0 ;;
            n|no)  return 1 ;;
            *)     warn "Invalid answer. Type y or n." ;;
        esac
    done
}

# pick "title" "item 1" "item 2" ... -> PICK_INDEX and PICK_VALUE
pick() {
    local label=$1; shift
    local -a items=("$@")
    local i choice
    PICK_INDEX=0
    PICK_VALUE=""
    if [[ ${#items[@]} -eq 0 ]]; then
        return 1
    fi
    printf '%s%s%s\n' "$C_BOLD" "$label" "$C_RESET" >&2
    for i in "${!items[@]}"; do
        printf '  %s%2d)%s %s\n' "$C_CYAN" "$((i + 1))" "$C_RESET" "${items[$i]}" >&2
    done
    while true; do
        if ! read -r -p "$(printf '%sSelect%s: ' "$C_GREEN" "$C_RESET")" choice; then
            warn "Input ended; cancelled."
            return 1
        fi
        if [[ $choice =~ ^[0-9]+$ ]] && (( choice >= 1 && choice <= ${#items[@]} )); then
            PICK_INDEX=$choice
            PICK_VALUE=${items[$((choice - 1))]}
            return 0
        fi
        warn "Invalid number."
    done
}

pause() {
    [[ -t 0 ]] || return 0
    read -r -p "$(printf '%sPress Enter to continue...%s' "$C_DIM" "$C_RESET")" _ || true
}

confirm_or_die() {
    local msg=$1
    ask_yes_no "$msg" n || die "Cancelled by user."
}

# ---------- Helpers ----------
lower() { printf '%s' "${1,,}"; }
upper() { printf '%s' "${1^^}"; }

# semver_ge 26.11.9 25.8.3
semver_ge() {
    local a=$1 b=$2
    local -a x y
    IFS=. read -ra x <<<"$a"
    IFS=. read -ra y <<<"$b"
    local i n=${#y[@]}
    (( ${#x[@]} > n )) && n=${#x[@]}
    for ((i = 0; i < n; i++)); do
        local xi=${x[$i]:-0} yi=${y[$i]:-0}
        xi=${xi%%[!0-9]*}; yi=${yi%%[!0-9]*}
        xi=${xi:-0}; yi=${yi:-0}
        if ((10#$xi > 10#$yi)); then return 0; fi
        if ((10#$xi < 10#$yi)); then return 1; fi
    done
    return 0
}

rand_hex() {
    local n=${1:-8}
    if have_cmd openssl; then
        openssl rand -hex "$n"
    else
        head -c "$n" /dev/urandom | od -An -tx1 | tr -d ' \n'
    fi
}

gen_uuid() {
    if have_cmd uuidgen; then
        uuidgen | tr '[:upper:]' '[:lower:]'
    elif [[ -r /proc/sys/kernel/random/uuid ]]; then
        tr '[:upper:]' '[:lower:]' </proc/sys/kernel/random/uuid
    elif have_cmd openssl; then
        local h; h=$(openssl rand -hex 16)
        printf '%s-%s-%s-%s-%s\n' "${h:0:8}" "${h:8:4}" "${h:12:4}" "${h:16:4}" "${h:20:12}"
    else
        return 1
    fi
}

now_ts() { date -u +%Y-%m-%dT%H:%M:%SZ; }
now_stamp() { date -u +%Y%m%d-%H%M%S; }

json_escape() {
    if have_cmd jq; then jq -Rn --arg v "$1" '$v'; else printf '"%s"' "${1//\"/\\\"}"; fi
}

is_uint() { [[ $1 =~ ^[0-9]+$ ]]; }

truthy() {
    case ${1,,} in
        1|true|yes|on) return 0 ;;
        *) return 1 ;;
    esac
}

# Run a command with optional DRY_RUN
run() {
    log_debug "exec: $*"
    if truthy "${GM_DRY_RUN:-0}"; then
        printf '%s\n' "$*"
        return 0
    fi
    "$@"
}

run_quiet() {
    log_debug "exec(quiet): $*"
    if truthy "${GM_DRY_RUN:-0}"; then return 0; fi
    "$@" >/dev/null 2>&1
}

# ---------- Lock ----------
GM_LOCK_HELD=0
gm_lock() {
    local timeout=${1:-20}
    (( GM_LOCK_HELD )) && return 0
    mkdir -p "$(dirname "$GM_LOCK_FILE")" 2>/dev/null || true
    if have_cmd flock; then
        exec {GM_LOCK_FD}>"$GM_LOCK_FILE" || return 0
        if ! flock -w "$timeout" "$GM_LOCK_FD"; then
            err "Another operation is running (lock $GM_LOCK_FILE). Try again."
            return 1
        fi
        GM_LOCK_HELD=1
    else
        local lockdir="${GM_LOCK_FILE}.d"
        local waited=0
        while ! mkdir "$lockdir" 2>/dev/null; do
            ((waited++ >= timeout)) && { err "Lock is held: $lockdir"; return 1; }
            sleep 1
        done
        GM_LOCK_HELD=1
    fi
}
gm_unlock() {
    ((GM_LOCK_HELD)) || return 0
    if have_cmd flock && [[ -n ${GM_LOCK_FD:-} ]]; then
        flock -u "$GM_LOCK_FD" 2>/dev/null || true
        exec {GM_LOCK_FD}>&-
    else
        rmdir "${GM_LOCK_FILE}.d" 2>/dev/null || true
    fi
    GM_LOCK_HELD=0
}

# ---------- Simple table ----------
# print_table "col1|col2" "a|b" "c|d"
print_table() {
    local header=$1; shift
    local -a rows=("$@")
    local IFS='|'
    local -a widths=() cells
    local row i
    IFS='|' read -ra cells <<<"$header"
    for i in "${!cells[@]}"; do widths[$i]=${#cells[$i]}; done
    for row in "${rows[@]}"; do
        IFS='|' read -ra cells <<<"$row"
        for i in "${!cells[@]}"; do
            (( ${#cells[$i]} > widths[$i] )) && widths[$i]=${#cells[$i]}
        done
    done
    printf '%s' "$C_BOLD"
    IFS='|' read -ra cells <<<"$header"
    for i in "${!cells[@]}"; do printf "%-*s  " "${widths[$i]}" "${cells[$i]}"; done
    printf '%s\n' "$C_RESET"
    for row in "${rows[@]}"; do
        IFS='|' read -ra cells <<<"$row"
        for i in "${!cells[@]}"; do printf "%-*s  " "${widths[$i]}" "${cells[$i]:-}"; done
        printf '\n'
    done
}

# ---------- Save / restore ----------
save_stdin_to() {
    local path=$1 mode=${2:-600}
    local dir; dir=$(dirname "$path")
    mkdir -p "$dir"
    local tmp; tmp=$(mktemp "$dir/.tmp.XXXXXX")
    cat >"$tmp"
    chmod "$mode" "$tmp"
    mv -f "$tmp" "$path"
}
