#!/usr/bin/env bash
# GRE Tunnel Manager - مسیرها و تنظیمات سراسری

GM_SCRIPT_NAME=${GM_SCRIPT_NAME:-gre-manager}

# مسیرها (قابل بازنویسی با متغیر محیطی برای تست)
GM_ETC=${GM_ETC:-/etc/gre-manager}
GM_TUNNEL_DIR=$GM_ETC/tunnels
GM_SERVER_DIR=$GM_ETC/servers
GM_XUI_DIR=$GM_ETC/xui
GM_PANEL_DIR=$GM_XUI_DIR/panels
GM_INBOUND_DIR=$GM_XUI_DIR/inbounds
GM_OUTBOUND_DIR=$GM_XUI_DIR/outbounds
GM_MAPPING_DIR=$GM_XUI_DIR/mappings
GM_COOKIE_DIR=$GM_XUI_DIR/cookies
GM_BACKUP_DIR=$GM_ETC/backups
GM_STATE_DIR=$GM_ETC/state
GM_CONFIG_FILE=$GM_ETC/config.json
GM_ALLOC_FILE=$GM_STATE_DIR/allocations.json
GM_MIGRATE_LOG=$GM_STATE_DIR/migrations.json
GM_LOG_DIR=${GM_LOG_DIR:-/var/log/gre-manager}
GM_LOG_FILE=$GM_LOG_DIR/gre-manager.log
GM_LIB_DIR=${GM_LIB_DIR:-/usr/local/lib/gre-manager}
GM_SYSTEMD_DIR=${GM_SYSTEMD_DIR:-/etc/systemd/system}
GM_BIN_DIR=${GM_BIN_DIR:-/usr/local/bin}
GM_LOCK_FILE=${GM_LOCK_FILE:-/run/gre-manager.lock}
GM_SYSCTL_FILE=${GM_SYSCTL_FILE:-/etc/sysctl.d/99-gre-manager.conf}
GM_BIN=$GM_BIN_DIR/gre-manager

# پیش‌فرض‌های تنظیمات
GM_DEF_RANGE="10.10.0.0/16"
GM_DEF_MTU=1390
GM_DEF_TTL=64
GM_DEF_PING_COUNT=3
GM_DEF_BACKUP_KEEP=10
GM_DEF_LOG_LEVEL="info"
GM_DEF_INSTALL_SOURCE=""
GM_DEF_FORWARD_STRATEGY="AsIs"

ensure_dirs() {
    mkdir -p "$GM_ETC" "$GM_TUNNEL_DIR" "$GM_SERVER_DIR" "$GM_STATE_DIR" "$GM_XUI_DIR" \
             "$GM_PANEL_DIR" "$GM_INBOUND_DIR" "$GM_OUTBOUND_DIR" \
             "$GM_MAPPING_DIR" "$GM_COOKIE_DIR" "$GM_BACKUP_DIR" 2>/dev/null || true
    chmod 700 "$GM_ETC" "$GM_XUI_DIR" "$GM_PANEL_DIR" "$GM_COOKIE_DIR" 2>/dev/null || true
    chmod 700 "$GM_STATE_DIR" 2>/dev/null || true
    if [[ ! -f $GM_CONFIG_FILE ]]; then
        config_write_defaults
    fi
    if [[ ! -f $GM_ALLOC_FILE ]]; then
        printf '%s\n' '{"version":1,"range":"'"$GM_DEF_RANGE"'","allocations":{},"released":[]}' >"$GM_ALLOC_FILE"
        chmod 600 "$GM_ALLOC_FILE"
    fi
}

config_write_defaults() {
    local range=${1:-$GM_DEF_RANGE}
    jq -n --arg range "$range" --argjson mtu "$GM_DEF_MTU" --argjson ttl "$GM_DEF_TTL" \
        --argjson pc "$GM_DEF_PING_COUNT" --argjson bk "$GM_DEF_BACKUP_KEEP" \
        '{
            version: 1,
            range: $range,
            mtu: $mtu,
            ttl: $ttl,
            ping_count: $pc,
            backup_keep: $bk,
            log_level: "info",
            install_source: "",
            xray_protocol_pref: "auto",
            firewall_auto: true,
            created_at: (now | todate)
        }' | save_stdin_to "$GM_CONFIG_FILE" 600
}

config_get() {
    local key=$1 default=${2-}
    local v
    v=$(jq -r --arg k "$key" 'if has($k) then .[$k] else empty end' "$GM_CONFIG_FILE" 2>/dev/null) || v=""
    if [[ -z $v || $v == null ]]; then
        printf '%s' "$default"
    else
        printf '%s' "$v"
    fi
}

config_set() {
    local key=$1 value=$2
    [[ -f $GM_CONFIG_FILE ]] || config_write_defaults
    local tmp; tmp=$(mktemp "$GM_ETC/.cfg.XXXXXX")
    if jq --arg k "$key" --arg v "$value" '.[$k] = $v' "$GM_CONFIG_FILE" >"$tmp" 2>/dev/null; then
        chmod 600 "$tmp"; mv -f "$tmp" "$GM_CONFIG_FILE"
    else
        rm -f "$tmp"; return 1
    fi
}

config_set_number() {
    local key=$1 value=$2
    local tmp; tmp=$(mktemp "$GM_ETC/.cfg.XXXXXX")
    if jq --arg k "$key" --argjson v "$value" '.[$k] = $v' "$GM_CONFIG_FILE" >"$tmp" 2>/dev/null; then
        chmod 600 "$tmp"; mv -f "$tmp" "$GM_CONFIG_FILE"
    else
        rm -f "$tmp"; return 1
    fi
}

config_dump() {
    jq . "$GM_CONFIG_FILE"
}

# بررسی پیش‌نیازها در زمان اجرا
runtime_checks() {
    need_cmd jq ip curl
    if ! have_cmd flock; then
        warn "flock یافت نشد؛ قفل‌گذاری با mkdir انجام می‌شود."
    fi
}
