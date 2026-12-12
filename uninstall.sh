#!/usr/bin/env bash
# GRE Tunnel Manager - uninstall (English UI)
set -euo pipefail

LIB_DIR=${LIB_DIR:-/usr/local/lib/gre-manager}
BIN_DIR=${BIN_DIR:-/usr/local/bin}
ETC_DIR=${ETC_DIR:-/etc/gre-manager}
SYSCTL_FILE=${SYSCTL_FILE:-/etc/sysctl.d/99-gre-manager.conf}

say()  { printf '%s\n' "$*"; }
ok()   { printf '\033[1;32m[ OK ]\033[0m %s\n' "$*"; }
step() { printf '\n\033[1;36m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[WARN]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[FAIL]\033[0m %s\n' "$*" >&2; exit 1; }

PURGE=0
YES=0
for arg in "$@"; do
    case $arg in
        --purge) PURGE=1 ;;
        -y|--yes) YES=1 ;;
        -h|--help) say "Usage: uninstall.sh [--purge] [-y]"; exit 0 ;;
    esac
done

[[ ${EUID} -eq 0 || ${GM_ALLOW_NONROOT:-0} == 1 ]] || die "Uninstall must run as root."

if (( ! YES )); then
    warn "This stops existing tunnels and removes their services."
    read -r -p "Continue? [y/N]: " ans || ans=n
    [[ ${ans,,} == y* ]] || { say "Cancelled."; exit 0; }
fi

step "Removing tunnels"
# Stop tunnels from our own records
if [[ -d $ETC_DIR/tunnels ]]; then
    for f in "$ETC_DIR/tunnels"/*.json; do
        [[ -e $f ]] || continue
        name=$(basename "$f" .json)
        iface=$(jq -r .interface "$f" 2>/dev/null || true)
        if [[ -n $iface ]]; then
            ip link del "$iface" >/dev/null 2>&1 || true
        fi
        if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
            systemctl stop "gre-$name.service" >/dev/null 2>&1 || true
            systemctl disable "gre-$name.service" >/dev/null 2>&1 || true
        fi
        rm -f "/etc/systemd/system/gre-$name.service"
        say "Tunnel $name stopped."
    done
    if command -v systemctl >/dev/null 2>&1 && [[ -d /run/systemd/system ]]; then
        systemctl daemon-reload >/dev/null 2>&1 || true
    fi
fi

step "Removing files"
rm -f "$BIN_DIR/gre-manager"
rm -rf "$LIB_DIR.prev"
if (( PURGE )); then
    rm -rf "$LIB_DIR" "$ETC_DIR" "$SYSCTL_FILE"
    ok "Library, data and sysctl settings removed."
else
    rm -rf "$LIB_DIR"
    ok "Library removed; data kept in $ETC_DIR (remove it fully with --purge)."
fi
ok "Uninstall complete."
