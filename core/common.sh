#!/usr/bin/env bash
# GRE Tunnel Manager - توابع مشترک و کمکی

# ---------- رنگ‌ها ----------
if [[ -t 1 ]]; then
    C_RESET=$'\033[0m'; C_BOLD=$'\033[1m'; C_DIM=$'\033[2m'
    C_RED=$'\033[31m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'
    C_BLUE=$'\033[34m'; C_CYAN=$'\033[36m'
else
    C_RESET=''; C_BOLD=''; C_DIM=''; C_RED=''; C_GREEN=''
    C_YELLOW=''; C_BLUE=''; C_CYAN=''
fi

# ---------- پیام‌ها ----------
say()  { printf '%s\n' "$*"; }
info() { printf '%s\n' "$*"; }
ok()   { printf '%s[OK]%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn() { printf '%s[WARN]%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
err()  { printf '%s[ERROR]%s %s\n' "$C_RED" "$C_RESET" "$*" >&2; }
fail() { printf '%s[FAIL]%s %s\n' "$C_RED" "$C_RESET" "$*"; }
hint() { printf '%s%s%s\n' "$C_DIM" "$*" "$C_RESET"; }
title() {
    printf '\n%s%s%s\n' "$C_BOLD$C_CYAN" "$*" "$C_RESET"
    printf '%s\n' "------------------------------------------------------------"
}

die() {
    err "$*"
    log_error "$*"
    exit 1
}

# ---------- بررسی‌های پایه ----------
need_root() {
    truthy "${GM_ALLOW_NONROOT:-0}" && return 0
    if [[ ${EUID} -ne 0 ]]; then
        die "این عملیات نیاز به دسترسی root دارد. لطفاً با sudo اجرا کنید."
    fi
}

need_cmd() {
    local c
    for c in "$@"; do
        command -v "$c" >/dev/null 2>&1 || die "دستور موردنیاز یافت نشد: $c"
    done
}

have_cmd() { command -v "$1" >/dev/null 2>&1; }

systemd_available() { [[ -d /run/systemd/system ]] && have_cmd systemctl; }

# ---------- ورودی تعاملی ----------
# ask "متن" "پیش‌فرض"  ->  مقدار در REPLY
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

# ask_yes_no "متن" [y|n]  -> کد بازگشت 0 برای بله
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
            *)     warn "پاسخ نامعتبر است. y یا n وارد کنید." ;;
        esac
    done
}

# pick "عنوان" "گزینه۱" "گزینه۲" ... -> PICK_INDEX و PICK_VALUE
pick() {
    local label=$1; shift
    local -a items=("$@")
    local i choice
    PICK_INDEX=0
    PICK_VALUE=""
    if [[ ${#items[@]} -eq 0 ]]; then
        return 1
    fi
    printf '%s\n' "$label" >&2
    for i in "${!items[@]}"; do
        printf '  %d) %s\n' "$((i + 1))" "${items[$i]}" >&2
    done
    while true; do
        if ! read -r -p "انتخاب: " choice; then
            warn "ورودی تمام شد؛ لغو."
            return 1
        fi
        if [[ $choice =~ ^[0-9]+$ ]] && (( choice >= 1 && choice <= ${#items[@]} )); then
            PICK_INDEX=$choice
            PICK_VALUE=${items[$((choice - 1))]}
            return 0
        fi
        warn "شماره نامعتبر است."
    done
}

pause() {
    [[ -t 0 ]] || return 0
    read -r -p "برای ادامه Enter بزنید..." _ || true
}

confirm_or_die() {
    local msg=$1
    ask_yes_no "$msg" n || die "عملیات توسط کاربر لغو شد."
}

# ---------- کمکی ----------
lower() { printf '%s' "${1,,}"; }
upper() { printf '%s' "${1^^}"; }

# مقایسه نسخه‌ها: semver_ge 26.11.9 25.8.3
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

# اجرای دستور با امکان DRY_RUN (برای نمایش ایمن و تست)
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

# ---------- قفل ----------
GM_LOCK_HELD=0
gm_lock() {
    local timeout=${1:-20}
    (( GM_LOCK_HELD )) && return 0
    mkdir -p "$(dirname "$GM_LOCK_FILE")" 2>/dev/null || true
    if have_cmd flock; then
        exec {GM_LOCK_FD}>"$GM_LOCK_FILE" || return 0
        if ! flock -w "$timeout" "$GM_LOCK_FD"; then
            err "عملیات دیگری در حال اجراست (قفل $GM_LOCK_FILE). دوباره تلاش کنید."
            return 1
        fi
        GM_LOCK_HELD=1
    else
        local lockdir="${GM_LOCK_FILE}.d"
        local waited=0
        while ! mkdir "$lockdir" 2>/dev/null; do
            ((waited++ >= timeout)) && { err "قفل موجود است: $lockdir"; return 1; }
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

# ---------- نمایش جدول ساده ----------
# print_table "عنوان1|عنوان2" "a|b" "c|d"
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

# ---------- تصویر/بازیابی ----------
save_stdin_to() {
    local path=$1 mode=${2:-600}
    local dir; dir=$(dirname "$path")
    mkdir -p "$dir"
    local tmp; tmp=$(mktemp "$dir/.tmp.XXXXXX")
    cat >"$tmp"
    chmod "$mode" "$tmp"
    mv -f "$tmp" "$path"
}
