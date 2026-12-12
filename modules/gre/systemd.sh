#!/usr/bin/env bash
# GRE Tunnel Manager - سرویس systemd برای هر تونل

gre_unit_name() { printf 'gre-%s.service' "$1"; }
gre_unit_path() { printf '%s/%s' "$GM_SYSTEMD_DIR" "$(gre_unit_name "$1")"; }

gre_systemd_write() {
    local name=$1
    local iface remote_pub remote_ip mtu
    iface=$(tunnel_field "$name" interface)
    remote_pub=$(tunnel_field "$name" remote_public_ip)
    remote_ip=$(tunnel_field "$name" remote_ip)
    mtu=$(tunnel_field "$name" mtu 1390)

    mkdir -p "$GM_SYSTEMD_DIR"
    local unit; unit=$(gre_unit_path "$name")
    cat >"$unit" <<EOF
[Unit]
Description=GRE tunnel $name ($iface -> $remote_pub)
Documentation=man:gre-manager(8)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStartPre=$GM_BIN firewall apply $name
ExecStart=$GM_BIN internal-up $name
ExecReload=$GM_BIN internal-up $name
ExecStop=$GM_BIN internal-down $name
TimeoutStartSec=40
TimeoutStopSec=20

[Install]
WantedBy=multi-user.target
EOF
    chmod 644 "$unit"
    log_info "systemd unit written: $unit"
}

gre_systemd_reload() {
    systemd_available && systemctl daemon-reload >/dev/null 2>&1 || true
}

gre_systemd_enable() {
    local name=$1
    if ! systemd_available; then
        warn "systemd در دسترس نیست؛ تونل به‌صورت مستقیم بالا می‌ماند."
        return 0
    fi
    systemctl enable "$(gre_unit_name "$name")" >/dev/null 2>&1 || { warn "enable سرویس ناموفق بود."; return 1; }
    log_info "systemd enabled: $name"
}

gre_systemd_start() {
    local name=$1
    if ! systemd_available; then
        gm_lock && gre_apply_local "$name"; local rc=$?; gm_unlock
        return $rc
    fi
    systemctl start "$(gre_unit_name "$name")" || { warn "start سرویس ناموفق بود."; return 1; }
}

gre_systemd_stop() {
    local name=$1
    if ! systemd_available; then
        gre_down_local "$name"
        return 0
    fi
    systemctl stop "$(gre_unit_name "$name")" >/dev/null 2>&1 || true
}

gre_systemd_restart() {
    local name=$1
    if ! systemd_available; then
        gre_down_local "$name"; gre_apply_local "$name"; return $?
    fi
    systemctl restart "$(gre_unit_name "$name")" || { warn "restart سرویس ناموفق بود."; return 1; }
}

gre_systemd_disable_remove() {
    local name=$1
    local unit; unit=$(gre_unit_path "$name")
    if systemd_available; then
        systemctl stop "$(gre_unit_name "$name")" >/dev/null 2>&1 || true
        systemctl disable "$(gre_unit_name "$name")" >/dev/null 2>&1 || true
    fi
    rm -f "$unit"
    gre_systemd_reload
    log_info "systemd unit removed: $name"
}

gre_systemd_status() {
    local name=$1
    local unit; unit=$(gre_unit_path "$name")
    if [[ ! -f $unit ]]; then
        warn "سرویس systemd برای $name ثبت نشده است."
        return 1
    fi
    if ! systemd_available; then
        info "systemd در دسترس نیست (محیط container). سرویس روی سیستم واقعی اجرا می‌شود."
        return 0
    fi
    systemctl status "$(gre_unit_name "$name")" --no-pager --lines=5 || true
}

gre_service_is_active() {
    local name=$1
    systemd_available && systemctl is-active --quiet "$(gre_unit_name "$name")"
}
