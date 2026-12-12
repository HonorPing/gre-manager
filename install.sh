#!/usr/bin/env bash
# GRE Tunnel Manager - installer (English UI)
set -euo pipefail

SRC_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
LIB_DIR=${LIB_DIR:-/usr/local/lib/gre-manager}
BIN_DIR=${BIN_DIR:-/usr/local/bin}
ETC_DIR=${ETC_DIR:-/etc/gre-manager}
LOG_DIR=${LOG_DIR:-/var/log/gre-manager}
ASSUME_YES=0
SKIP_DEPS=0
WITH_WEB=0

say()  { printf '%s\n' "$*"; }
ok()   { printf '\033[1;32m[ OK ]\033[0m %s\n' "$*"; }
step() { printf '\n\033[1;36m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[WARN]\033[0m %s\n' "$*" >&2; }
hint() { printf '\033[2m%s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m[FAIL]\033[0m %s\n' "$*" >&2; exit 1; }

for arg in "$@"; do
    case $arg in
        -y|--yes) ASSUME_YES=1 ;;
        --no-deps) SKIP_DEPS=1 ;;
        --with-web) WITH_WEB=1 ;;
        -h|--help)
            cat <<'EOF'
Install GRE Tunnel Manager
  -y, --yes     no questions
  --no-deps     do not install prerequisites
  --with-web    also install and start the web panel (needs Node.js 20+)
EOF
            exit 0 ;;
    esac
done

[[ ${EUID} -eq 0 || ${GM_ALLOW_NONROOT:-0} == 1 ]] || die "Install must run as root: sudo bash install.sh"
[[ -f "$SRC_DIR/gre-manager" ]] || die "gre-manager not found next to install.sh"
command -v bash >/dev/null || die "bash is required."

install_deps() {
    (( SKIP_DEPS )) && return 0
    local missing=()
    local c
    for c in jq curl ip iptables tar gzip flock; do
        command -v "$c" >/dev/null 2>&1 || missing+=("$c")
    done
    ((${#missing[@]})) || { ok "All prerequisites are present."; return 0; }
    say "Missing prerequisites: ${missing[*]}"
    if command -v apt-get >/dev/null 2>&1; then
        export DEBIAN_FRONTEND=noninteractive
        apt-get update -qq || warn "apt-get update finished with warnings."
        apt-get install -y -qq jq curl iproute2 iptables tar gzip util-linux ca-certificates || \
            die "Installing prerequisites failed. Install manually: jq curl iproute2 iptables"
    elif command -v dnf >/dev/null 2>&1; then
        dnf install -y jq curl iproute iptables tar gzip util-linux || die "Installing prerequisites failed."
    elif command -v yum >/dev/null 2>&1; then
        yum install -y jq curl iproute iptables tar gzip util-linux || die "Installing prerequisites failed."
    else
        die "Unknown package manager; install jq, curl, iproute2 and iptables manually."
    fi
    for c in jq curl ip; do
        command -v "$c" >/dev/null 2>&1 || die "$c still missing after install."
    done
}

install_files() {
    mkdir -p "$LIB_DIR" "$BIN_DIR" "$ETC_DIR/tunnels" "$ETC_DIR/state" "$ETC_DIR/xui/panels" \
        "$ETC_DIR/xui/inbounds" "$ETC_DIR/xui/outbounds" "$ETC_DIR/xui/mappings" \
        "$ETC_DIR/xui/cookies" "$ETC_DIR/backups" "$ETC_DIR/remote" "$LOG_DIR"
    chmod 700 "$ETC_DIR" "$ETC_DIR/xui" "$ETC_DIR/xui/panels" "$ETC_DIR/xui/cookies" "$ETC_DIR/remote"
    chmod 700 "$LOG_DIR" 2>/dev/null || true

    # Atomic file move: write to a temp path first, then swap in
    local tmp="$LIB_DIR.new.$$"
    rm -rf "$tmp"
    mkdir -p "$tmp"
    cp -a "$SRC_DIR/gre-manager" "$SRC_DIR/VERSION" "$SRC_DIR/core" "$SRC_DIR/modules" \
          "$SRC_DIR/install.sh" "$SRC_DIR/update.sh" "$SRC_DIR/uninstall.sh" \
          "$SRC_DIR/remote-install.sh" "$tmp/"
    if [[ -f "$SRC_DIR/README.md" ]]; then
        cp -a "$SRC_DIR/README.md" "$tmp/"
    fi
    # The web panel source ships with the CLI so "gre-manager web install" works
    if [[ -d "$SRC_DIR/web" ]]; then
        mkdir -p "$tmp/web"
        tar -C "$SRC_DIR/web" --exclude=./node_modules --exclude=./dist -cf - . 2>/dev/null | \
            tar -C "$tmp/web" -xf - || die "Copying the web panel source failed."
    fi
    chmod +x "$tmp/gre-manager" "$tmp/install.sh" "$tmp/update.sh" "$tmp/uninstall.sh" "$tmp/remote-install.sh"
    chmod -R go-w "$tmp"

    # Keep the previous version for a quick rollback
    if [[ -d $LIB_DIR ]]; then
        rm -rf "$LIB_DIR.prev"
        mv "$LIB_DIR" "$LIB_DIR.prev"
    fi
    mv "$tmp" "$LIB_DIR"
    ln -sfn "$LIB_DIR/gre-manager" "$BIN_DIR/gre-manager"
    chmod 755 "$BIN_DIR/gre-manager" 2>/dev/null || true
    ok "Files installed in $LIB_DIR"
}

init_config() {
    if [[ ! -f $ETC_DIR/config.json ]]; then
        jq -n '{version:1, range:"10.10.0.0/16", mtu:1390, ttl:64, ping_count:3,
                backup_keep:10, log_level:"info", install_source:"",
                xray_protocol_pref:"auto", firewall_auto:true,
                created_at:(now|todate)}' >"$ETC_DIR/config.json"
        chmod 600 "$ETC_DIR/config.json"
        ok "Default settings created."
    else
        ok "Existing settings kept."
    fi
    if [[ ! -f $ETC_DIR/state/allocations.json ]]; then
        printf '%s\n' '{"version":1,"range":"10.10.0.0/16","allocations":{},"released":[]}' \
            >"$ETC_DIR/state/allocations.json"
        chmod 600 "$ETC_DIR/state/allocations.json"
    fi
}

verify_install() {
    "$BIN_DIR/gre-manager" version >/dev/null || die "Running gre-manager failed."
    "$BIN_DIR/gre-manager" settings >/dev/null || die "Reading settings failed."
    local v
    v=$("$BIN_DIR/gre-manager" version)
    ok "Install verified: $v"
}

main() {
    step "Installing GRE Tunnel Manager"
    install_deps
    install_files
    init_config
    # Custom data paths need to reach the launcher too
    export GM_ETC="$ETC_DIR" GM_LOG_DIR="$LOG_DIR"
    verify_install
    if (( WITH_WEB )); then
        step "Installing the web panel"
        if [[ -f $LIB_DIR/web/install.sh ]]; then
            APP_DIR=${WEB_APP_DIR:-/opt/gre-manager/web} bash "$LIB_DIR/web/install.sh" install || \
                warn "Web panel install failed; the CLI is healthy. Retry later: sudo gre-manager web install"
        else
            warn "Web panel source is not in the package; skipping the web install."
        fi
    fi

    printf '\n'
    ok "Installation complete."
    printf '  %-12s %s\n' "Run:" "sudo gre-manager"
    printf '  %-12s %s\n' "Data:" "$ETC_DIR"
    printf '  %-12s %s\n' "Log:" "$LOG_DIR"
    hint "Later commands: sudo gre-manager menu | sudo gre-manager web info | sudo gre-manager update"
    if [[ -t 1 && $ASSUME_YES -eq 0 ]]; then
        read -r -p "Open the menu now? [y/N]: " ans || ans=n
        [[ ${ans,,} == y* ]] && exec "$BIN_DIR/gre-manager" menu
    fi
}

main
