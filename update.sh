#!/usr/bin/env bash
# GRE Tunnel Manager - به‌روزرسانی
set -euo pipefail

LIB_DIR=${LIB_DIR:-/usr/local/lib/gre-manager}
BIN_DIR=${BIN_DIR:-/usr/local/bin}
ETC_DIR=${ETC_DIR:-/etc/gre-manager}

say() { printf '%s\n' "$*"; }
ok()  { printf '\033[32m[OK]\033[0m %s\n' "$*"; }
warn(){ printf '\033[33m[WARN]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }

[[ ${EUID} -eq 0 ]] || die "به‌روزرسانی باید با root اجرا شود."
[[ -x $BIN_DIR/gre-manager ]] || die "نسخه نصب‌شده پیدا نشد. ابتدا install.sh را اجرا کنید."

FROM=""
while (($#)); do
    case $1 in
        --from) FROM=${2-}; shift 2 ;;
        -h|--help) say "استفاده: update.sh [--from <dir|url.tar.gz>]"; exit 0 ;;
        *) die "گزینه ناشناخته: $1" ;;
    esac
done

CUR=$("$BIN_DIR/gre-manager" version 2>/dev/null || echo "unknown")
say "نسخه فعلی: $CUR"

# پشتیبان پیش از به‌روزرسانی
if [[ -d $ETC_DIR ]] && command -v tar >/dev/null 2>&1; then
    stamp=$(date -u +%Y%m%d-%H%M%S)
    mkdir -p "$ETC_DIR/backups"
    tar -czf "$ETC_DIR/backups/pre-update-$stamp.tar.gz" -C "$(dirname "$ETC_DIR")" "$(basename "$ETC_DIR")" 2>/dev/null || \
        warn "پشتیبان‌گیری کامل ممکن نشد."
    chmod 600 "$ETC_DIR/backups/pre-update-$stamp.tar.gz" 2>/dev/null || true
    ok "پشتیبان پیش از به‌روزرسانی ساخته شد."
fi

SRC=${FROM:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}
TMPSRC=""
if [[ $SRC =~ ^https?:// ]]; then
    TMPSRC=$(mktemp -d)
    say "دانلود نسخه جدید..."
    curl -fsSL "$SRC" -o "$TMPSRC/pkg.tar.gz" || die "دانلود ناموفق."
    tar -xzf "$TMPSRC/pkg.tar.gz" -C "$TMPSRC" || die "استخراج ناموفق."
    SRC=$(find "$TMPSRC" -maxdepth 2 -name install.sh -printf '%h\n' | head -1)
    [[ -n $SRC ]] || die "بسته دانلودشده install.sh ندارد."
fi

[[ -f "$SRC/install.sh" ]] || die "منبع به‌روزرسانی معتبر نیست: $SRC"

say "نصب نسخه جدید از: $SRC"
LIB_DIR=$LIB_DIR BIN_DIR=$BIN_DIR ETC_DIR=$ETC_DIR bash "$SRC/install.sh" --yes --no-deps

NEW=$("$BIN_DIR/gre-manager" version 2>/dev/null || echo "unknown")
ok "به‌روزرسانی انجام شد: $CUR -> $NEW"
say "برای اعمال روی تونل‌ها: sudo gre-manager restart <tunnel>"
[[ -n $TMPSRC ]] && rm -rf "$TMPSRC"
