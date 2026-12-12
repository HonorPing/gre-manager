#!/usr/bin/env bash
# GRE Tunnel Manager - web panel install and management (English UI)
#
# This script installs only the web layer; it never changes CLI core files.
# It reads all state from the CLI's own files.
set -euo pipefail

SRC_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
APP_DIR=${APP_DIR:-/opt/gre-manager/web}
WEB_ETC_DIR=${WEB_ETC_DIR:-/etc/gre-manager/web}
ENV_FILE=${ENV_FILE:-$WEB_ETC_DIR/service.env}
UNIT_NAME=${UNIT_NAME:-gre-manager-web}
SYSTEMD_DIR=${GM_SYSTEMD_DIR:-/etc/systemd/system}
NODE_BIN=${NODE_BIN:-$(command -v node || true)}
BIN_DIR=${BIN_DIR:-/usr/local/bin}
# Panel data lives in the web folder of the CLI data dir (no parallel store)
GM_ETC_DIR=${GM_ETC_DIR:-$(dirname "$WEB_ETC_DIR")}

say()  { printf '%s\n' "$*"; }
ok()   { printf '\033[1;32m[ OK ]\033[0m %s\n' "$*"; }
step() { printf '\033[1;36m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[WARN]\033[0m %s\n' "$*" >&2; }
hint() { printf '\033[2m%s\033[0m\n' "$*"; }
die()  { printf '\033[1;31m[FAIL]\033[0m %s\n' "$*" >&2; exit 1; }

need_root() {
    [[ ${GM_ALLOW_NONROOT:-0} == 1 ]] && return 0
    [[ ${EUID} -eq 0 ]] || die "This action needs root: sudo gre-manager web $ACTION"
}

systemd_ready() {
    [[ ${SKIP_SYSTEMD:-0} == 1 ]] && return 1
    [[ -d /run/systemd/system ]] && command -v systemctl >/dev/null 2>&1
}

svc() { systemctl "$@" "$UNIT_NAME"; }

require_node() {
    if [[ -z ${NODE_BIN:-} || ! -x ${NODE_BIN:-/nonexistent} ]] || ! command -v npm >/dev/null 2>&1; then
        if (( NO_DEPS == 0 )) && command -v apt-get >/dev/null 2>&1; then
            warn "Node.js/npm not found; trying to install from the system repository."
            DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nodejs npm >/dev/null 2>&1 || true
            NODE_BIN=$(command -v node || true)
        fi
    fi
    [[ -n $NODE_BIN && -x $NODE_BIN ]] || die "Node.js is not installed. Version 20 or newer is required (https://nodejs.org)."
    local major
    major=$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')
    (( major >= 20 )) || die "Node.js $("$NODE_BIN" -v) found; version 20 or newer is required (NodeSource or nodejs.org)."
    command -v npm >/dev/null 2>&1 || die "npm not found."
}

# ---------- Arguments ----------
ACTION=${1:-install}
[[ $# -gt 0 ]] && shift

WEB_HOST=""
WEB_PORT=""
PUBLIC_URL=""
PASSWORD=""
PASSWORD_USER="admin"
DOMAIN=""
EMAIL=""
NO_BUILD=0
PURGE=0
NO_DEPS=0

while (($#)); do
    case $1 in
        --host) WEB_HOST=${2-}; shift 2 ;;
        --port) WEB_PORT=${2-}; shift 2 ;;
        --public-url) PUBLIC_URL=${2-}; shift 2 ;;
        --password) PASSWORD=${2-}; shift 2 ;;
        --user) PASSWORD_USER=${2-}; shift 2 ;;
        --domain) DOMAIN=${2-}; shift 2 ;;
        --email) EMAIL=${2-}; shift 2 ;;
        --no-build) NO_BUILD=1; shift ;;
        --no-deps) NO_DEPS=1; shift ;;
        --purge) PURGE=1; shift ;;
        --lines) LINES=${2-100}; shift 2 ;;
        [0-9]*) LINES=$1; shift ;;
        -h|--help)
            cat <<'EOF'
Usage: web/install.sh <install|update|start|stop|restart|status|logs|passwd|nginx|uninstall>

Options:
  --host H          listen address (default 127.0.0.1)
  --port N          listen port (default 8787)
  --public-url URL  public URL used for Secure cookies, e.g. https://gm.example.com
  --password PASS   admin password to set during install
  --user NAME       admin user name (default admin)
  --domain D        domain for Nginx/HTTPS
  --email E         email for certbot
  --no-build        reuse the existing build (no npm ci/build)
  --no-deps         do not install missing prerequisites automatically
  --purge           on uninstall, also delete web state (auth/sessions)

Environment: APP_DIR, WEB_ETC_DIR, ENV_FILE, UNIT_NAME, GM_SYSTEMD_DIR
EOF
            exit 0 ;;
        *) die "Unknown option: $1" ;;
    esac
done

# ---------- Install ----------
copy_source() {
    mkdir -p "$APP_DIR"
    # node_modules is always rebuilt; dist is copied only when no build runs
    local extra=()
    (( NO_BUILD )) && extra+=(--exclude=./.vite)
    (( NO_BUILD )) || extra+=(--exclude=./dist)
    tar -C "$SRC_DIR" --exclude=./node_modules "${extra[@]}" \
        -cf - . 2>/dev/null | tar -C "$APP_DIR" -xf - || die "Copying panel files failed."
    ok "Panel files copied to $APP_DIR"
}

build_app() {
    if (( NO_BUILD )); then
        [[ -f $APP_DIR/dist/server/index.js ]] || die "--no-build given but no existing build found."
        hint "Keeping the existing build (--no-build)."
        return 0
    fi
    require_node
    local npm_cmd
    npm_cmd=$(command -v npm)
    ( cd "$APP_DIR" && "$npm_cmd" ci --no-audit --no-fund ) || die "Installing dependencies (npm ci) failed."
    ( cd "$APP_DIR" && "$npm_cmd" run build ) || die "Panel build failed."
    # dev dependencies are only needed for the build
    ( cd "$APP_DIR" && "$npm_cmd" prune --omit=dev --no-audit --no-fund ) >/dev/null 2>&1 || \
        warn "Could not prune dev dependencies (harmless)."
    ok "Panel build finished."
}

write_env_file() {
    mkdir -p "$WEB_ETC_DIR"
    chmod 700 "$WEB_ETC_DIR" 2>/dev/null || true
    local host=${WEB_HOST:-} port=${WEB_PORT:-} url=${PUBLIC_URL:-}
    if [[ -f $ENV_FILE ]]; then
        host=${host:-$(grep -E '^GM_WEB_HOST=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true)}
        port=${port:-$(grep -E '^GM_WEB_PORT=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true)}
        url=${url:-$(grep -E '^GM_WEB_PUBLIC_URL=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true)}
    fi
    host=${host:-127.0.0.1}
    port=${port:-8787}
    [[ $host =~ ^[0-9a-zA-Z._:-]+$ ]] || die "Invalid listen address: $host"
    [[ $port =~ ^[0-9]+$ ]] || die "Invalid port: $port"
    if ((${#url})) && [[ ! $url =~ ^https?://[^[:space:]]+$ ]]; then
        die "Invalid public URL: $url"
    fi
    umask 077
    {
        printf '# GRE Manager Web - generated by web/install.sh\n'
        printf 'GM_ETC=%s\n' "$GM_ETC_DIR"
        printf 'GM_WEB_HOST=%s\n' "$host"
        printf 'GM_WEB_PORT=%s\n' "$port"
        printf 'GM_WEB_PUBLIC_URL=%s\n' "$url"
        printf 'GM_WEB_TRUST_PROXY=%s\n' "$([[ $host == 127.0.0.1 || $host == ::1 || $host == localhost ]] && echo false || echo true)"
    } >"$ENV_FILE"
    chmod 600 "$ENV_FILE"
    ok "Service settings written to $ENV_FILE ($host:$port)"
}

install_unit() {
    local template="$APP_DIR/systemd/gre-manager-web.service"
    [[ -f $template ]] || die "systemd unit template not found: $template"
    [[ -n $NODE_BIN ]] || NODE_BIN=$(command -v node || true)
    [[ -n $NODE_BIN ]] || die "node not found."
    mkdir -p "$SYSTEMD_DIR"
    sed -e "s#/opt/gre-manager/web#$APP_DIR#g" \
        -e "s#/usr/bin/node#$NODE_BIN#g" \
        -e "s#/etc/gre-manager/web/service.env#$ENV_FILE#g" \
        "$template" >"$SYSTEMD_DIR/$UNIT_NAME.service"
    chmod 644 "$SYSTEMD_DIR/$UNIT_NAME.service"
    if systemd_ready; then
        systemctl daemon-reload
        ok "systemd service installed: $SYSTEMD_DIR/$UNIT_NAME.service"
    else
        warn "systemd not available; unit written to $SYSTEMD_DIR/$UNIT_NAME.service but not enabled."
    fi
}

start_service() {
    if systemd_ready; then
        svc enable >/dev/null 2>&1 || true
        svc restart || die "Starting $UNIT_NAME failed. Log: journalctl -u $UNIT_NAME -n 100"
        local i
        for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
            if health_ok; then ok "Service $UNIT_NAME is active and healthy."; return 0; fi
            sleep 1
        done
        warn "Service started but health check did not answer. Log: journalctl -u $UNIT_NAME -n 100"
        return 0
    fi
    warn "systemd not available; run it in the foreground:"
    say "GM_ETC=$GM_ETC_DIR $NODE_BIN $APP_DIR/dist/server/index.js"
}

health_ok() {
    command -v curl >/dev/null 2>&1 || return 0
    local host port
    host=$(grep -E '^GM_WEB_HOST=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)
    port=$(grep -E '^GM_WEB_PORT=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)
    [[ $host == 0.0.0.0 || $host == :: ]] && host=127.0.0.1
    curl -fsS -m 3 "http://${host:-127.0.0.1}:${port:-8787}/healthz" >/dev/null 2>&1
}

random_password() {
    head -c 18 /dev/urandom | base64 | tr '+/' 'Aa' | tr -d '=' | cut -c1-16
}

set_admin_password() {
    local pass=${1:-}
    [[ -n $pass ]] || die "No password given (--password)."
    require_node
    ( cd "$APP_DIR" && GM_ETC="$GM_ETC_DIR" "$NODE_BIN" bin/admin.mjs "$PASSWORD_USER" "$pass" ) || exit $?
}

init_admin() {
    if [[ -f $WEB_ETC_DIR/auth.json ]]; then
        hint "Admin password is already set."
        return 0
    fi
    if [[ -z $PASSWORD ]]; then
        PASSWORD=$(random_password)
        set_admin_password "$PASSWORD"
        printf '\n'
        ok "Admin password generated:"
        printf '  \033[1mUser    :\033[0m %s\n' "$PASSWORD_USER"
        printf '  \033[1mPassword:\033[0m \033[1;32m%s\033[0m\n' "$PASSWORD"
        hint "Saved in $WEB_ETC_DIR/password.txt (mode 600). Change it later: sudo gre-manager web passwd"
        return 0
    fi
    set_admin_password "$PASSWORD"
}

do_install() {
    need_root
    [[ -f $SRC_DIR/package.json ]] || die "package.json missing in $SRC_DIR"
    step "Installing the GRE Manager web panel"
    copy_source
    build_app
    write_env_file
    chmod 700 "$WEB_ETC_DIR" 2>/dev/null || true
    install_unit
    start_service
    init_admin
    local url host port
    url=$(grep -E '^GM_WEB_PUBLIC_URL=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)
    host=$(grep -E '^GM_WEB_HOST=' "$ENV_FILE" | tail -1 | cut -d= -f2-)
    port=$(grep -E '^GM_WEB_PORT=' "$ENV_FILE" | tail -1 | cut -d= -f2-)
    printf '\n'
    ok "Web panel installed."
    if [[ -n $url ]]; then
        say "Address: $url"
    else
        say "Address: http://$host:$port (without Nginx only reachable from this server)"
        hint "For public access with HTTPS: sudo gre-manager web nginx --domain <domain> --email <email>"
    fi
    hint "Show address, user and password any time: sudo gre-manager web info"
}

do_update() {
    need_root
    step "Updating the web panel"
    [[ -f $APP_DIR/package.json ]] || die "Panel is not installed. Run: sudo gre-manager web install"
    copy_source
    NO_BUILD=0 build_app
    install_unit
    if systemd_ready; then
        svc restart || warn "Restarting the service failed."
        health_ok && ok "Panel updated and restarted." || warn "Health check did not answer after the update."
    fi
    ok "Web panel update finished."
}

do_passwd() {
    need_root
    [[ -f $APP_DIR/bin/admin.mjs ]] || die "Panel is not installed: sudo gre-manager web install"
    require_node
    if [[ -z $PASSWORD ]]; then
        [[ -t 0 ]] || die "No interactive terminal; pass the password with --password."
        local p1 p2
        read -r -s -p "New password (at least 10 characters): " p1; echo
        read -r -s -p "Repeat password: " p2; echo
        [[ $p1 == "$p2" ]] || die "Passwords do not match."
        PASSWORD=$p1
    fi
    set_admin_password "$PASSWORD"
    ok "Password for $PASSWORD_USER changed."
    hint "Show it later: sudo gre-manager web info"
}

do_nginx() {
    need_root
    [[ -n $DOMAIN ]] || die "A domain is required: --domain gm.example.com"
    [[ -f $APP_DIR/nginx/gre-manager-web.conf ]] || die "Nginx template not found."
    command -v nginx >/dev/null 2>&1 || die "Nginx is not installed: apt-get install -y nginx"
    local conf=/etc/nginx/sites-available/$UNIT_NAME.conf
    local enabled=/etc/nginx/sites-enabled/$UNIT_NAME.conf
    local host port
    host=$(grep -E '^GM_WEB_HOST=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)
    port=$(grep -E '^GM_WEB_PORT=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)
    sed -e "s/server_name [^;]*;/server_name $DOMAIN;/g" \
        -e "s#proxy_pass http://127.0.0.1:8787;#proxy_pass http://${host:-127.0.0.1}:${port:-8787};#g" \
        "$APP_DIR/nginx/gre-manager-web.conf" >"$conf"
    ln -sfn "$conf" "$enabled"
    nginx -t || die "Invalid Nginx configuration: $conf"
    systemctl reload nginx 2>/dev/null || nginx -s reload || warn "Nginx reload failed."
    ok "Nginx configured for $DOMAIN ($conf)"

    if command -v certbot >/dev/null 2>&1 && [[ -n $EMAIL ]]; then
        certbot --nginx -d "$DOMAIN" --email "$EMAIL" --agree-tos --redirect -n || \
            die "Getting the HTTPS certificate failed. Check certbot manually."
        ok "HTTPS enabled."
    else
        warn "certbot or an email is missing; HTTPS was not enabled."
        hint "apt-get install -y certbot python3-certbot-nginx && certbot --nginx -d $DOMAIN${EMAIL:+ --email $EMAIL} --agree-tos --redirect"
    fi
    hint "Set GM_WEB_PUBLIC_URL=https://$DOMAIN in service.env and restart the service."
}

do_uninstall() {
    need_root
    if systemd_ready; then
        svc stop >/dev/null 2>&1 || true
        svc disable >/dev/null 2>&1 || true
    fi
    rm -f "$SYSTEMD_DIR/$UNIT_NAME.service"
    systemd_ready && systemctl daemon-reload || true
    rm -rf "$APP_DIR"
    if (( PURGE )); then
        rm -rf "$WEB_ETC_DIR"
        ok "Web state (sessions, password, audit log) removed."
    else
        warn "Web state kept in $WEB_ETC_DIR (remove it fully with --purge)."
    fi
    if [[ -f /etc/nginx/sites-enabled/$UNIT_NAME.conf ]]; then
        rm -f "/etc/nginx/sites-enabled/$UNIT_NAME.conf"
        hint "Nginx site removed: /etc/nginx/sites-available/$UNIT_NAME.conf"
    fi
    ok "Web panel removed. CLI data in /etc/gre-manager is untouched."
}

case $ACTION in
    install) do_install ;;
    update) do_update ;;
    passwd) do_passwd ;;
    nginx) do_nginx ;;
    uninstall|remove) do_uninstall ;;
    start)
        need_root; systemd_ready || die "systemd is not available."
        svc start && ok "Service $UNIT_NAME started." ;;
    stop)
        need_root; systemd_ready || die "systemd is not available."
        svc stop && ok "Service $UNIT_NAME stopped." ;;
    restart)
        need_root; systemd_ready || die "systemd is not available."
        svc restart && ok "Service $UNIT_NAME restarted." ;;
    enable)
        need_root; systemd_ready || die "systemd is not available."
        svc enable && ok "Service $UNIT_NAME enabled at boot." ;;
    disable)
        need_root; systemd_ready || die "systemd is not available."
        svc disable && ok "Service $UNIT_NAME disabled at boot." ;;
    status)
        if ! [[ -f $APP_DIR/dist/server/index.js ]]; then
            warn "The web panel is not installed."
            exit 1
        fi
        if systemd_ready; then svc status --no-pager || true; else say "systemd is not available."; fi
        health_ok && ok "Health: OK" || warn "Health: no answer" ;;
    logs)
        if systemd_ready; then journalctl -u "$UNIT_NAME" -n "${1:-100}" --no-pager; else
            die "systemd is not available."
        fi ;;
    *) die "Invalid command: $ACTION" ;;
esac
