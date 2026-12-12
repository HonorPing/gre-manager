#!/usr/bin/env bash
# GRE Tunnel Manager - لاگ‌گیری

GM_LOG_MAX_SIZE=$((5 * 1024 * 1024))

_log_rotate() {
    [[ -f $GM_LOG_FILE ]] || return 0
    local size
    size=$(stat -c %s "$GM_LOG_FILE" 2>/dev/null || echo 0)
    if (( size > GM_LOG_MAX_SIZE )); then
        mv -f "$GM_LOG_FILE" "$GM_LOG_FILE.1" 2>/dev/null || true
    fi
}

_log_write() {
    local level=$1 msg=$2
    local line
    line="[$(date '+%Y-%m-%d %H:%M:%S')] [$level] [$GM_SCRIPT_NAME] $msg"
    _log_rotate
    if [[ -d $GM_LOG_DIR || -w $(dirname "$GM_LOG_DIR") ]]; then
        mkdir -p "$GM_LOG_DIR" 2>/dev/null || true
        printf '%s\n' "$line" >>"$GM_LOG_FILE" 2>/dev/null || true
    fi
}

log_debug() { truthy "${GM_DEBUG:-0}" || return 0; _log_write DEBUG "$*"; }
log_info()  { _log_write INFO "$*"; }
log_warn()  { _log_write WARN "$*"; }
log_error() { _log_write ERROR "$*"; }
log_audit() { _log_write AUDIT "$*"; }

# حذف مقادیر حساس از متن (رمز، توکن، کوکی)
redact_secrets() {
    sed -E 's/(password|passwd|token|api_token|secret|cookie)=[^&[:space:]]+/\1=***/gi; s/(authorization: *bearer )[A-Za-z0-9._-]+/\1***/gi'
}

log_show() {
    local lines=${1:-60}
    if [[ -r $GM_LOG_FILE ]]; then
        tail -n "$lines" "$GM_LOG_FILE"
    else
        warn "فایل لاگ یافت نشد: $GM_LOG_FILE"
    fi
}

log_clear() {
    need_root
    if [[ -f $GM_LOG_FILE ]]; then
        : >"$GM_LOG_FILE"
        chmod 640 "$GM_LOG_FILE"
        ok "لاگ پاک شد."
    fi
}
