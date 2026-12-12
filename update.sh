#!/usr/bin/env bash
# GRE Tunnel Manager - update (English UI)
set -euo pipefail

LIB_DIR=${LIB_DIR:-/usr/local/lib/gre-manager}
BIN_DIR=${BIN_DIR:-/usr/local/bin}
ETC_DIR=${ETC_DIR:-/etc/gre-manager}
LOG_DIR=${LOG_DIR:-/var/log/gre-manager}

say()  { printf '%s\n' "$*"; }
ok()   { printf '\033[1;32m[ OK ]\033[0m %s\n' "$*"; }
step() { printf '\n\033[1;36m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[WARN]\033[0m %s\n' "$*" >&2; }
hint() { printf '\033[2m%s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m[FAIL]\033[0m %s\n' "$*" >&2; exit 1; }

[[ ${EUID} -eq 0 || ${GM_ALLOW_NONROOT:-0} == 1 ]] || die "Update must run as root (sudo gre-manager update)."
[[ -x $BIN_DIR/gre-manager ]] || die "No installed version found. Run install.sh first."

FROM=""
while (($#)); do
    case $1 in
        --from) FROM=${2-}; shift 2 ;;
        -h|--help) say "Usage: update.sh [--from <dir|url.tar.gz>]"; exit 0 ;;
        *) die "Unknown option: $1" ;;
    esac
done

CUR=$("$BIN_DIR/gre-manager" version 2>/dev/null || echo "unknown")

step "Updating GRE Tunnel Manager"
printf '  %-12s %s\n' "Current:" "$CUR"

# Backup before touching anything
if [[ -d $ETC_DIR ]] && command -v tar >/dev/null 2>&1; then
    stamp=$(date -u +%Y%m%d-%H%M%S)
    mkdir -p "$ETC_DIR/backups"
    tar -czf "$ETC_DIR/backups/pre-update-$stamp.tar.gz" -C "$(dirname "$ETC_DIR")" "$(basename "$ETC_DIR")" 2>/dev/null || \
        warn "Full backup was not possible."
    chmod 600 "$ETC_DIR/backups/pre-update-$stamp.tar.gz" 2>/dev/null || true
    ok "Pre-update backup created: pre-update-$stamp.tar.gz"
fi

SRC=${FROM:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}
TMPSRC=""
if [[ $SRC =~ ^https?:// ]]; then
    TMPSRC=$(mktemp -d)
    say "Downloading the new version..."
    curl -fsSL "$SRC" -o "$TMPSRC/pkg.tar.gz" || die "Download failed."
    tar -xzf "$TMPSRC/pkg.tar.gz" -C "$TMPSRC" || die "Extracting the package failed."
    SRC=$(find "$TMPSRC" -maxdepth 2 -name install.sh -printf '%h\n' | head -1)
    [[ -n $SRC ]] || die "The downloaded package has no install.sh."
fi

[[ -f "$SRC/install.sh" ]] || die "Invalid update source: $SRC"

say "Installing the new version from: $SRC"
LIB_DIR=$LIB_DIR BIN_DIR=$BIN_DIR ETC_DIR=$ETC_DIR LOG_DIR=$LOG_DIR \
    GM_ALLOW_NONROOT=${GM_ALLOW_NONROOT:-0} bash "$SRC/install.sh" --yes --no-deps

NEW=$("$BIN_DIR/gre-manager" version 2>/dev/null || echo "unknown")
ok "Update finished: $CUR -> $NEW"
hint "To apply it to running tunnels: sudo gre-manager restart <tunnel>"
[[ -n $TMPSRC ]] && rm -rf "$TMPSRC"
