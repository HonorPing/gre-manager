#!/usr/bin/env bash
# GRE Tunnel Manager - update (English UI)
#
# An update is only reported as successful when every component was really
# replaced: the CLI, core scripts, panel backend, panel frontend and API schema
# are read back from disk after installing and compared with the package that
# was staged. A failed check restores the previous code tree.
set -euo pipefail

LIB_DIR=${LIB_DIR:-/usr/local/lib/gre-manager}
BIN_DIR=${BIN_DIR:-/usr/local/bin}
ETC_DIR=${ETC_DIR:-/etc/gre-manager}
LOG_DIR=${LOG_DIR:-/var/log/gre-manager}
WEB_DIR=${WEB_DIR:-/opt/gre-manager/web}
WEB_SERVICE=${WEB_SERVICE:-gre-manager-web}

REPO=${GM_REPO:-HonorPing/gre-manager}
BRANCH=${GM_REPO_BRANCH:-main}
VERSION_URL=${GM_UPDATE_VERSION_URL:-https://raw.githubusercontent.com/$REPO/$BRANCH/VERSION}
TARBALL_URL=${GM_UPDATE_TARBALL:-https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH}
CHECK_TIMEOUT=${GM_UPDATE_TIMEOUT:-8}

say()  { printf '%s\n' "$*"; }
ok()   { printf '\033[1;32m[ OK ]\033[0m %s\n' "$*"; }
step() { printf '\n\033[1;36m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[WARN]\033[0m %s\n' "$*" >&2; }
hint() { printf '\033[2m%s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m[FAIL]\033[0m %s\n' "$*" >&2; exit 1; }

MODE=update
JSON=0
FROM=""
ASSUME_YES=0
while (($#)); do
    case $1 in
        --check) MODE=check; shift ;;
        --json) JSON=1; shift ;;
        --from) FROM=${2-}; shift 2 ;;
        --yes|-y) ASSUME_YES=1; shift ;;
        -h|--help)
            cat <<'EOF'
Usage: update.sh [--check] [--json] [--from <dir|url.tar.gz>] [--yes]

  --check   compare the installed version with the latest one and exit
            (0 up to date, 10 update available, 2 check failed); needs no root
  --json    machine readable report (used by the web panel)
  --from    update from a directory or a tarball URL instead of GitHub
  --yes     do not ask anything
EOF
            exit 0 ;;
        *) die "Unknown option: $1" ;;
    esac
done

version_of() { [[ -f $1 ]] && head -1 "$1" 2>/dev/null | tr -d '[:space:]' || true; }

# ---------------------------------------------------------------- versions
cli_version()  { version_of "$LIB_DIR/VERSION"; }
backend_version() { version_of "$WEB_DIR/dist/server/VERSION"; }
frontend_version() { version_of "$WEB_DIR/dist/client/VERSION"; }
schema_version() {
    [[ -f $WEB_DIR/openapi.yaml ]] || return 0
    sed -n 's/^[[:space:]]*version:[[:space:]]*"\?\([0-9][^"]*\)"\?[[:space:]]*$/\1/p' "$WEB_DIR/openapi.yaml" | head -1
}
build_id() {
    [[ -f $WEB_DIR/dist/client/build.json ]] || return 0
    sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$WEB_DIR/dist/client/build.json" | head -1
}
installed_version() {
    local v
    v=$(backend_version)
    [[ -n $v ]] || v=$(cli_version)
    printf '%s' "$v"
}

json_str() { printf '"%s"' "$(printf '%s' "${1-}" | sed 's/\\/\\\\/g; s/"/\\"/g')"; }

print_components() {
    local pairs=(
        "cli" "$(cli_version)"
        "web_backend" "$(backend_version)"
        "web_frontend" "$(frontend_version)"
        "web_assets" "$(build_id)"
        "api_schema" "$(schema_version)"
    )
    local i key val
    for ((i = 0; i < ${#pairs[@]}; i += 2)); do
        key=${pairs[i]} val=${pairs[i + 1]}
        printf '  %-14s %s\n' "$key" "${val:-unknown}"
    done
}

LATEST=""
LATEST_ERROR=""
resolve_latest() {
    # Sets LATEST on success, LATEST_ERROR on failure. Never invents a version.
    LATEST=""
    LATEST_ERROR=""
    local out
    if ! command -v curl >/dev/null 2>&1; then
        LATEST_ERROR="curl is not installed"
        return 1
    fi
    if ! out=$(curl -fsSL --max-time "$CHECK_TIMEOUT" "$VERSION_URL" 2>/dev/null); then
        LATEST_ERROR="github is unreachable"
        return 1
    fi
    out=${out%%$'\n'*}
    out=${out//[[:space:]]/}
    if [[ ! $out =~ ^[0-9]+(\.[0-9]+)*$ ]]; then
        LATEST_ERROR="unexpected version '$out'"
        return 1
    fi
    LATEST=$out
    return 0
}

# version_cmp A B -> prints -1, 0 or 1
version_cmp() {
    local a=${1#v} b=${2#v}
    local -a pa pb
    IFS=. read -r -a pa <<<"$a"
    IFS=. read -r -a pb <<<"$b"
    local i max=${#pa[@]}
    ((${#pb[@]} > max)) && max=${#pb[@]}
    for ((i = 0; i < max; i++)); do
        local x=${pa[i]:-0} y=${pb[i]:-0}
        [[ $x =~ ^[0-9]+$ ]] || x=0
        [[ $y =~ ^[0-9]+$ ]] || y=0
        if ((10#$x > 10#$y)); then printf '1'; return 0; fi
        if ((10#$x < 10#$y)); then printf '%s' '-1'; return 0; fi
    done
    printf '0'
}

write_state() {
    # write_state <result> <from> <to> <reason>
    local result=$1 from=$2 to=$3 reason=${4-}
    local dir="$ETC_DIR/web"
    mkdir -p "$dir" 2>/dev/null || return 0
    printf '{"result":%s,"from":%s,"to":%s,"at":%s,"commit":%s,"reason":%s}\n' \
        "$(json_str "$result")" "$(json_str "$from")" "$(json_str "$to")" \
        "$(json_str "$(date -u +%Y-%m-%dT%H:%M:%SZ)")" \
        "$(json_str "${GM_UPDATE_COMMIT:-}")" "$(json_str "$reason")" >"$dir/update.json" 2>/dev/null || true
}

# ---------------------------------------------------------------- check mode
do_check() {
    local cur latest rc status
    cur=$(installed_version)
    [[ -n $cur ]] || cur="unknown"
    if resolve_latest; then
        latest=$LATEST
        if [[ $cur == unknown ]]; then
            status="unknown"
        else
            rc=$(version_cmp "$latest" "$cur")
            if [[ $rc == 0 ]]; then status="up_to_date"
            elif [[ $rc == 1 ]]; then status="update_available"
            else status="ahead"; fi
        fi
        if ((JSON)); then
            printf '{"check":"ok","installed":%s,"latest":%s,"status":%s,"components":{%s}}\n' \
                "$(json_str "$cur")" "$(json_str "$latest")" "$(json_str "$status")" \
                "$(printf '"cli":%s,"web_backend":%s,"web_frontend":%s,"web_assets":%s,"api_schema":%s' \
                    "$(json_str "$(cli_version)")" "$(json_str "$(backend_version)")" \
                    "$(json_str "$(frontend_version)")" "$(json_str "$(build_id)")" \
                    "$(json_str "$(schema_version)")")"
        else
            step "Version check"
            printf '  %-12s %s\n' "Installed:" "$cur"
            printf '  %-12s %s\n' "Latest:" "$latest"
            print_components
            case $status in
                up_to_date) ok "Already on the latest version." ;;
                update_available) ok "An update is available: $cur -> $latest" ;;
                ahead) warn "Installed version is newer than the published one." ;;
                *) warn "Installed version is unknown." ;;
            esac
        fi
        case $status in
            up_to_date) return 0 ;;
            update_available) return 10 ;;
            *) return 0 ;;
        esac
    fi
    # Never show a made-up "latest version".
    if ((JSON)); then
        printf '{"check":"failed","error":%s,"installed":%s,"components":{%s}}\n' \
            "$(json_str "$LATEST_ERROR")" "$(json_str "$cur")" \
            "$(printf '"cli":%s,"web_backend":%s,"web_frontend":%s,"web_assets":%s,"api_schema":%s' \
                "$(json_str "$(cli_version)")" "$(json_str "$(backend_version)")" \
                "$(json_str "$(frontend_version)")" "$(json_str "$(build_id)")" \
                "$(json_str "$(schema_version)")")"
    else
        warn "Version check failed: $LATEST_ERROR"
        printf '  %-12s %s\n' "Installed:" "$cur"
        print_components
        hint "Updates cannot be checked right now; the installed version keeps running."
    fi
    return 2
}

if [[ $MODE == check ]]; then
    do_check
    exit $?
fi

# ---------------------------------------------------------------- update mode
[[ ${EUID} -eq 0 || ${GM_ALLOW_NONROOT:-0} == 1 ]] || die "Update must run as root (sudo gre-manager update)."
[[ -x $BIN_DIR/gre-manager ]] || die "No installed version found. Run install.sh first."

CUR=$(installed_version)
CUR=${CUR:-unknown}

step "Updating GRE Tunnel Manager"
printf '  %-12s %s\n' "Installed:" "$CUR"
if resolve_latest; then
    printf '  %-12s %s\n' "Latest:" "$LATEST"
else
    warn "Version check failed ($LATEST_ERROR); continuing with the update source."
fi

SRC=${FROM:-}
TMPSRC=""
if [[ -z $SRC ]]; then
    TMPSRC=$(mktemp -d /tmp/gre-update.XXXXXX)
    say "Downloading $TARBALL_URL"
    curl -fsSL --max-time 120 "$TARBALL_URL" -o "$TMPSRC/pkg.tar.gz" || die "Download failed; nothing was changed."
    tar -xzf "$TMPSRC/pkg.tar.gz" -C "$TMPSRC" || die "Extracting the package failed; nothing was changed."
    SRC=$(find "$TMPSRC" -maxdepth 2 -name install.sh -printf '%h\n' | head -1)
    [[ -n $SRC ]] || die "The downloaded package has no install.sh."
elif [[ $SRC =~ ^https?:// ]]; then
    TMPSRC=$(mktemp -d /tmp/gre-update.XXXXXX)
    say "Downloading $SRC"
    curl -fsSL --max-time 120 "$SRC" -o "$TMPSRC/pkg.tar.gz" || die "Download failed; nothing was changed."
    tar -xzf "$TMPSRC/pkg.tar.gz" -C "$TMPSRC" || die "Extracting the package failed; nothing was changed."
    SRC=$(find "$TMPSRC" -maxdepth 2 -name install.sh -printf '%h\n' | head -1)
    [[ -n $SRC ]] || die "The downloaded package has no install.sh."
fi

cleanup() { [[ -n $TMPSRC ]] && rm -rf "$TMPSRC"; }
trap cleanup EXIT

[[ -f "$SRC/install.sh" ]] || die "Invalid update source: $SRC"

WANT=$(version_of "$SRC/VERSION")
[[ -n $WANT ]] || die "The update source has no VERSION file; refusing to install it."

step "Checking the update package"
say "  Source: $SRC"
say "  Target version: $WANT"
bad=0
while IFS= read -r f; do
    bash -n "$f" || bad=1
done < <(find "$SRC" -name '*.sh' -o -name 'gre-manager' | sort)
((bad == 0)) || die "The update package has shell syntax errors; nothing was changed."
[[ -d $SRC/web ]] || die "The update package has no web panel; nothing was changed."
avail=$(df -Pk "$(dirname "$LIB_DIR")" 2>/dev/null | awk 'NR==2 {print $4}')
if [[ -n $avail ]] && ((avail < 204800)); then
    die "Not enough free space for the update (need about 200 MB)."
fi
ok "Update package is complete and valid."

# The panel must build from the new source before anything is replaced: a build
# failure is the usual reason a panel "updates" but keeps showing the old UI.
if command -v npm >/dev/null 2>&1 && [[ -f $SRC/web/package.json ]]; then
    step "Building the new panel from the staged source"
    if ! (cd "$SRC/web" && GM_VERSION=$WANT npm run build >/tmp/gre-update-build.log 2>&1); then
        tail -20 /tmp/gre-update-build.log >&2 || true
        write_state failed "$CUR" "$WANT" "panel build failed"
        die "The new panel did not build; nothing was changed. Log: /tmp/gre-update-build.log"
    fi
    [[ -f $SRC/web/dist/client/VERSION ]] || die "The panel build produced no version stamp."
    ok "New panel built ($(version_of "$SRC/web/dist/client/VERSION"), build $(sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$SRC/web/dist/client/build.json" 2>/dev/null))."
else
    warn "npm is not available; the panel will be installed without a rebuild."
fi

step "Backing up"
STAMP=$(date -u +%Y%m%d-%H%M%S)
BK_DIR=${BK_DIR:-$LOG_DIR/backups}
mkdir -p "$BK_DIR"
BMAP=""
if [[ -d $ETC_DIR ]]; then
    mkdir -p "$ETC_DIR/backups"
    tar -czf "$ETC_DIR/backups/pre-update-$STAMP.tar.gz" -C "$(dirname "$ETC_DIR")" "$(basename "$ETC_DIR")" 2>/dev/null &&
        ok "Data backup: $ETC_DIR/backups/pre-update-$STAMP.tar.gz" ||
        warn "Data backup was not possible."
fi
if [[ -d $LIB_DIR ]]; then
    tar -czf "$BK_DIR/code-$STAMP.tar.gz" -C "$(dirname "$LIB_DIR")" "$(basename "$LIB_DIR")" 2>/dev/null &&
        BMAP=code && ok "Code backup: $BK_DIR/code-$STAMP.tar.gz" ||
        warn "Code backup was not possible; rollback will be limited."
fi
if [[ -d $WEB_DIR ]]; then
    tar -czf "$BK_DIR/web-$STAMP.tar.gz" --exclude=node_modules -C "$(dirname "$WEB_DIR")" "$(basename "$WEB_DIR")" 2>/dev/null &&
        BMAP="$BMAP web" && ok "Panel backup: $BK_DIR/web-$STAMP.tar.gz" ||
        warn "Panel backup was not possible."
fi

# ---------------------------------------------------------------- apply
tunnels_before=$(find "$ETC_DIR/tunnels" -name '*.json' 2>/dev/null | wc -l)

step "Installing"
if [[ -n ${GM_UPDATE_INSTALL_CMD:-} ]]; then
    # Test seam: lets the suite exercise verification and rollback without root.
    if [[ -f $GM_UPDATE_INSTALL_CMD ]]; then
        LIB_DIR=$LIB_DIR BIN_DIR=$BIN_DIR ETC_DIR=$ETC_DIR WEB_DIR=$WEB_DIR \
            bash "$GM_UPDATE_INSTALL_CMD" "$SRC" "$WANT" || {
            write_state failed "$CUR" "$WANT" "installer failed"
            die "The installer failed; see the log above."
        }
    else
        LIB_DIR=$LIB_DIR BIN_DIR=$BIN_DIR ETC_DIR=$ETC_DIR WEB_DIR=$WEB_DIR \
            bash -c "$GM_UPDATE_INSTALL_CMD" _ "$SRC" "$WANT" || {
            write_state failed "$CUR" "$WANT" "installer failed"
            die "The installer failed; see the log above."
        }
    fi
else
    LIB_DIR=$LIB_DIR BIN_DIR=$BIN_DIR ETC_DIR=$ETC_DIR LOG_DIR=$LOG_DIR \
        GM_ALLOW_NONROOT=${GM_ALLOW_NONROOT:-0} bash "$SRC/install.sh" --yes --no-deps || {
        write_state failed "$CUR" "$WANT" "installer failed"
        die "The installer failed; see the log above."
    }
fi

# ---------------------------------------------------------------- verify
step "Verifying the installed version"
FAILED_CHECKS=()
check() {
    local name=$1 want=$2 got=$3
    if [[ $want == "$got" ]]; then
        ok "$name: $got"
    else
        FAILED_CHECKS+=("$name (expected '$want', found '${got:-missing}')")
        printf '\033[1;31m[FAIL]\033[0m %s: expected %s, found %s\n' "$name" "$want" "${got:-missing}" >&2
    fi
}

check "cli" "$WANT" "$(cli_version)"
check "web_backend" "$WANT" "$(backend_version)"
check "web_frontend" "$WANT" "$(frontend_version)"
check "api_schema" "$WANT" "$(schema_version)"

# Every core script from the package must be byte-identical after install.
if [[ -d $SRC/core ]]; then
    while IFS= read -r f; do
        rel=${f#"$SRC/"}
        want=$(sha256sum "$f" | awk '{print $1}')
        got=$(sha256sum "$LIB_DIR/$rel" 2>/dev/null | awk '{print $1}')
        check "file $rel" "$want" "$got"
    done < <(find "$SRC/core" -name '*.sh' | sort)
fi

# The served index.html must reference an asset that exists on disk.
index=$WEB_DIR/dist/client/index.html
if [[ -f $index ]]; then
    entry=$(sed -n 's/.*src="\/\?\(assets\/[^"]*\.js\)".*/\1/p' "$index" | head -1)
    [[ -n $entry && -f $WEB_DIR/dist/client/$entry ]] &&
        ok "web_assets: $entry" ||
        FAILED_CHECKS+=("web_assets (index.html does not point at a built file)")
else
    FAILED_CHECKS+=("web_assets (index.html missing)")
fi

# Data must still be there and untouched.
tunnels_after=$(find "$ETC_DIR/tunnels" -name '*.json' 2>/dev/null | wc -l)
check "tunnels kept" "$tunnels_before" "$tunnels_after"

# The panel must answer with the new version - only when a panel is installed.
if [[ -f $ETC_DIR/web/web.env ]] && command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet "$WEB_SERVICE" 2>/dev/null; then
    PORT=$(sed -n 's/^GM_WEB_PORT=//p' "$ETC_DIR/web/web.env" 2>/dev/null | head -1)
    PORT=${PORT:-8787}
    health=$(curl -fsS --max-time 5 "http://127.0.0.1:$PORT/healthz" 2>/dev/null || true)
    if [[ $health == *"\"version\":\"$WANT\""* ]]; then
        ok "panel service: answering with $WANT"
    else
        FAILED_CHECKS+=("panel service (no healthy answer on 127.0.0.1:$PORT)")
    fi
fi

# ---------------------------------------------------------------- rollback
rollback() {
    step "Rolling back"
    local svc_was_active=0
    if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet "$WEB_SERVICE" 2>/dev/null; then
        svc_was_active=1
        systemctl stop "$WEB_SERVICE" >/dev/null 2>&1 || true
    fi
    if [[ -f $BK_DIR/code-$STAMP.tar.gz && -d $LIB_DIR ]]; then
        rm -rf "$LIB_DIR.rollback"
        if tar -xzf "$BK_DIR/code-$STAMP.tar.gz" -C "$(dirname "$LIB_DIR")" 2>/dev/null; then
            ok "CLI and core scripts restored"
        else
            warn "Restoring the CLI failed; backup: $BK_DIR/code-$STAMP.tar.gz"
        fi
    fi
    if [[ -f $BK_DIR/web-$STAMP.tar.gz ]]; then
        local nm="$WEB_DIR/node_modules"
        local keep=""
        if [[ -d $nm ]]; then keep=$(mktemp -d); mv "$nm" "$keep/node_modules"; fi
        rm -rf "$WEB_DIR"
        mkdir -p "$(dirname "$WEB_DIR")"
        if tar -xzf "$BK_DIR/web-$STAMP.tar.gz" -C "$(dirname "$WEB_DIR")" 2>/dev/null; then
            ok "Panel restored"
        else
            warn "Restoring the panel failed; backup: $BK_DIR/web-$STAMP.tar.gz"
        fi
        if [[ -n $keep && -d $keep/node_modules ]]; then
            mkdir -p "$WEB_DIR"
            mv "$keep/node_modules" "$WEB_DIR/node_modules"
        fi
        [[ -n $keep ]] && rm -rf "$keep"
    fi
    if ((svc_was_active)); then
        systemctl start "$WEB_SERVICE" >/dev/null 2>&1 || warn "Starting the panel service failed."
    fi
}

if ((${#FAILED_CHECKS[@]})); then
    printf '\n\033[1;31mUpdate verification failed:\033[0m\n' >&2
    printf '  - %s\n' "${FAILED_CHECKS[@]}" >&2
    reason=$(printf '%s; ' "${FAILED_CHECKS[@]}")
    if [[ $BMAP == *code* || $BMAP == *web* ]]; then
        rollback
    else
        warn "No code backup is available to roll back to."
    fi
    NEW=$(installed_version)
    write_state failed "$CUR" "${NEW:-$WANT}" "verification failed: $reason"
    die "Update failed and was rolled back. Installed version: ${NEW:-unknown} (was $CUR)."
fi

NEW=$(installed_version)
write_state success "$CUR" "$NEW" ""
ok "Update verified: $CUR -> $NEW"
say ""
print_components
hint "Restart running tunnels to pick up core changes: sudo gre-manager restart <tunnel>"
hint "Check any time with: sudo gre-manager update --check"
