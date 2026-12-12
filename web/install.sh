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
NGINX_DIR=${GM_NGINX_DIR:-/etc/nginx}
SSL_DIR=${GM_SSL_DIR:-/etc/ssl/gre-manager}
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
    NODE_BIN=${NODE_BIN:-$(command -v node || true)}
    if [[ -n ${NODE_BIN:-} && -x ${NODE_BIN:-/nonexistent} ]]; then
        local major
        major=$("$NODE_BIN" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
        (( major >= 20 )) && return 0
        warn "Node.js $("$NODE_BIN" -v) is too old; installing Node.js 20."
    else
        warn "Node.js is not installed; installing Node.js 20."
    fi
    install_nodejs || true
    NODE_BIN=$(command -v node || true)
    [[ -n ${NODE_BIN:-} ]] || die "Node.js installation failed. Install version 20 or newer manually (https://nodejs.org)."
    local major2
    major2=$("$NODE_BIN" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
    (( major2 >= 20 )) || die "Node.js $("$NODE_BIN" -v) is still older than 20 after the install attempt."
    command -v npm >/dev/null 2>&1 || die "npm not found after installing Node.js."
    ok "Node.js $("$NODE_BIN" -v) is ready."
}

# Install Node.js 20+ without asking: NodeSource repo on apt/dnf systems,
# official tarball from nodejs.org as a fallback.
install_nodejs() {
    (( NO_DEPS )) && { warn "--no-deps given; not installing Node.js."; return 1; }
    if command -v apt-get >/dev/null 2>&1; then
        step "Installing Node.js 20 from NodeSource"
        export DEBIAN_FRONTEND=noninteractive
        if curl -fsSL https://deb.nodesource.com/setup_20.x -o /tmp/nodesource_setup.sh 2>/dev/null; then
            bash /tmp/nodesource_setup.sh >/dev/null 2>&1 || warn "NodeSource setup script reported a problem."
            rm -f /tmp/nodesource_setup.sh
            apt-get install -y -qq nodejs >/dev/null 2>&1 && return 0
            warn "apt install of Node.js 20 failed; trying the official tarball."
        fi
    elif command -v dnf >/dev/null 2>&1 || command -v yum >/dev/null 2>&1; then
        step "Installing Node.js 20 from NodeSource (RPM)"
        local pm; pm=$(command -v dnf || command -v yum)
        if curl -fsSL https://rpm.nodesource.com/setup_20.x -o /tmp/nodesource_setup.sh 2>/dev/null; then
            bash /tmp/nodesource_setup.sh >/dev/null 2>&1 || warn "NodeSource setup script reported a problem."
            rm -f /tmp/nodesource_setup.sh
            "$pm" install -y nodejs >/dev/null 2>&1 && return 0
            warn "Package install of Node.js 20 failed; trying the official tarball."
        fi
    fi

    step "Installing Node.js 20 from nodejs.org"
    local arch tarball dir
    case $(uname -m) in
        x86_64|amd64) arch=x64 ;;
        aarch64|arm64) arch=arm64 ;;
        armv7l) arch=armv7l ;;
        *) warn "Unsupported architecture: $(uname -m)"; return 1 ;;
    esac
    tarball=$(curl -fsSL https://nodejs.org/dist/latest-v20.x/ 2>/dev/null | \
        grep -oE "node-v20\.[0-9]+\.[0-9]+-linux-${arch}\.tar\.xz" | head -1)
    [[ -n $tarball ]] || { warn "Could not find a Node.js 20 tarball for $arch."; return 1; }
    curl -fsSL "https://nodejs.org/dist/latest-v20.x/$tarball" -o "/tmp/$tarball" || return 1
    dir=${tarball%.tar.xz}
    tar -xJf "/tmp/$tarball" -C /tmp 2>/dev/null || { warn "Extracting $tarball failed (xz missing?)."; return 1; }
    mkdir -p /usr/local/lib/nodejs
    rm -rf "/usr/local/lib/nodejs/$dir"
    mv "/tmp/$dir" /usr/local/lib/nodejs/
    ln -sfn "/usr/local/lib/nodejs/$dir/bin/node" /usr/local/bin/node
    ln -sfn "/usr/local/lib/nodejs/$dir/bin/npm" /usr/local/bin/npm
    ln -sfn "/usr/local/lib/nodejs/$dir/bin/npx" /usr/local/bin/npx
    rm -f "/tmp/$tarball"
    hash -r 2>/dev/null || true
    command -v node >/dev/null 2>&1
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
    # Stamped so the panel reports the version it was actually built from.
    local build_version=""
    for f in "${LIB_DIR:-/usr/local/lib/gre-manager}/VERSION" "$APP_DIR/../VERSION" "$APP_DIR/VERSION"; do
        [[ -r $f ]] && build_version=$(head -1 "$f" | tr -d '[:space:]') && break
    done
    ( cd "$APP_DIR" && GM_VERSION="$build_version" "$npm_cmd" run build ) || die "Panel build failed."
    [[ -f $APP_DIR/dist/client/VERSION ]] || die "Panel build produced no version stamp."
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

has_ipv6() {
    [[ -r /proc/net/if_inet6 ]] && grep -qE '^[0-9a-f]{32}' /proc/net/if_inet6 2>/dev/null
}

do_nginx() {
    need_root
    [[ -n $DOMAIN ]] || die "A domain or server IP is required: --domain <domain|ip>"
    [[ -f $APP_DIR/nginx/gre-manager-web.conf ]] || die "Nginx template not found."

    if ! command -v nginx >/dev/null 2>&1; then
        step "Installing Nginx"
        if command -v apt-get >/dev/null 2>&1; then
            DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nginx >/dev/null 2>&1 || \
                die "Installing Nginx failed: apt-get install -y nginx"
        elif command -v dnf >/dev/null 2>&1; then
            dnf install -y nginx >/dev/null 2>&1 || die "Installing Nginx failed."
        else
            die "Nginx is not installed and no supported package manager was found."
        fi
        ok "Nginx installed."
    fi

    local conf=$NGINX_DIR/sites-available/$UNIT_NAME.conf
    local enabled=$NGINX_DIR/sites-enabled/$UNIT_NAME.conf
    local host port
    host=$(grep -E '^GM_WEB_HOST=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)
    port=$(grep -E '^GM_WEB_PORT=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)
    host=${host:-127.0.0.1}
    port=${port:-8787}

    mkdir -p "$NGINX_DIR/sites-available" "$NGINX_DIR/sites-enabled"
    sed -e "s/server_name [^;]*;/server_name $DOMAIN;/g" \
        -e "s#proxy_pass http://127.0.0.1:8787;#proxy_pass http://${host}:${port};#g" \
        "$APP_DIR/nginx/gre-manager-web.conf" >"$conf"

    local scheme="http"
    # "listen ... http2" is deprecated from nginx 1.25 and breaks older builds;
    # a plain 443 ssl listener serves HTTP/2 fine behind the proxy.
    local L80="    listen 80;" L443="    listen 443 ssl;"
    if has_ipv6; then
        L80+=$'\n    listen [::]:80;'
        L443+=$'\n    listen [::]:443 ssl;'
    fi
    if [[ $DOMAIN =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then
        # Let's Encrypt cannot issue certificates for bare IPs: sign locally.
        scheme="https"
        local certdir=$SSL_DIR
        mkdir -p "$certdir"
        chmod 700 "$certdir"
        step "Creating a self-signed certificate for IP $DOMAIN"
        if [[ ! -f $certdir/cert.pem || ! -f $certdir/key.pem ]]; then
            local ipa
            ipa=$(printf '%s' "$DOMAIN" | tr '.' '-')
            openssl req -x509 -newkey rsa:2048 -sha256 -days 825 -nodes \
                -keyout "$certdir/key.pem" -out "$certdir/cert.pem" \
                -subj "/CN=$DOMAIN" \
                -addext "subjectAltName=IP:$DOMAIN" \
                -addext "basicConstraints=critical,CA:FALSE" \
                -addext "keyUsage=digitalSignature,keyEncipherment" \
                -addext "extendedKeyUsage=serverAuth" >/dev/null 2>&1 || \
                die "openssl could not create the certificate. Install openssl: apt-get install -y openssl"
            chmod 600 "$certdir/key.pem"
            chmod 644 "$certdir/cert.pem"
            ok "Certificate created: $certdir/cert.pem (valid 825 days)"
        else
            ok "Existing certificate reused: $certdir/cert.pem"
        fi
        # Replace the template's server block with an HTTPS one bound to the IP
        cat >"$conf" <<EOF
server {
${L80}
    server_name $DOMAIN;
    return 301 https://\$host\$request_uri;
}

server {
${L443}
    server_name $DOMAIN;

    ssl_certificate     $certdir/cert.pem;
    ssl_certificate_key $certdir/key.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_ciphers         HIGH:!aNULL:!MD5;
    ssl_prefer_server_ciphers on;
    ssl_session_cache   shared:SSL:10m;
    ssl_session_timeout 10m;

    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "no-referrer" always;

    client_max_body_size 4m;

    location / {
        proxy_pass http://$host:$port;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 300s;
        proxy_buffering off;
    }
}
EOF
    fi

    # Test the new file before it goes live, so a bad config never breaks the site.
    local backup=""
    if [[ -f $conf ]]; then backup=$conf.prev; cp -f "$conf" "$backup"; fi
    ln -sfn "$conf" "$enabled"
    if ! nginx -t; then
        if [[ -n $backup ]]; then cp -f "$backup" "$conf"; else rm -f "$conf" "$enabled"; fi
        die "Invalid Nginx configuration: $conf (previous config restored)"
    fi
    systemctl reload nginx 2>/dev/null || nginx -s reload || warn "Nginx reload failed."
    ok "Nginx configured for $DOMAIN ($conf)"

    if [[ $scheme == "https" ]]; then
        warn "The certificate is self-signed, so browsers show a warning once: accept it and continue."
        _save_public_url "https://$DOMAIN"
        ok "Panel is now at https://$DOMAIN"
        hint "For a warning-free certificate, point a domain at this IP and run: sudo gre-manager web nginx --domain gm.example.com --email you@example.com"
        return 0
    fi

    if command -v certbot >/dev/null 2>&1 && [[ -n $EMAIL ]]; then
        certbot --nginx -d "$DOMAIN" --email "$EMAIL" --agree-tos --redirect -n || \
            die "Getting the HTTPS certificate failed. Check certbot manually."
        ok "HTTPS enabled."
        _save_public_url "https://$DOMAIN"
    else
        if [[ -z $EMAIL ]]; then
            step "Installing certbot and getting the HTTPS certificate"
            if command -v apt-get >/dev/null 2>&1; then
                DEBIAN_FRONTEND=noninteractive apt-get install -y -qq certbot python3-certbot-nginx >/dev/null 2>&1 || true
            fi
        fi
        if command -v certbot >/dev/null 2>&1; then
            certbot --nginx -d "$DOMAIN" --register-unsafely-without-email --agree-tos --redirect -n || \
                warn "Getting the certificate failed; the panel still works over http://$DOMAIN"
            _save_public_url "https://$DOMAIN"
        else
            warn "certbot is not available; HTTPS was not enabled."
            hint "apt-get install -y certbot python3-certbot-nginx && certbot --nginx -d $DOMAIN --agree-tos --redirect"
        fi
    fi
    hint "Public URL is recorded in $ENV_FILE; show the login with: sudo gre-manager web info"
}

# Store the public URL so cookies get the Secure flag
_save_public_url() {
    local url=$1
    [[ -f $ENV_FILE ]] || return 0
    if grep -qE '^GM_WEB_PUBLIC_URL=' "$ENV_FILE"; then
        sed -i "s#^GM_WEB_PUBLIC_URL=.*#GM_WEB_PUBLIC_URL=$url#" "$ENV_FILE"
    else
        printf 'GM_WEB_PUBLIC_URL=%s\n' "$url" >>"$ENV_FILE"
    fi
    # Behind Nginx the panel only sees 127.0.0.1 as the peer: trust the proxy so
    # X-Forwarded-Proto/Host decide the real scheme and the cookie keeps working.
    if grep -qE '^GM_WEB_TRUST_PROXY=' "$ENV_FILE"; then
        sed -i "s#^GM_WEB_TRUST_PROXY=.*#GM_WEB_TRUST_PROXY=true#" "$ENV_FILE"
    else
        printf 'GM_WEB_TRUST_PROXY=true\n' >>"$ENV_FILE"
    fi
    chmod 600 "$ENV_FILE"
    if systemd_ready; then
        systemctl restart "$UNIT_NAME" >/dev/null 2>&1 || warn "Restarting the service failed."
    fi
    if command -v curl >/dev/null 2>&1; then
        sleep 1
        if curl -fsSk -m 5 "$url/healthz" >/dev/null 2>&1; then
            ok "HTTPS answers on $url"
        else
            warn "Could not reach $url/healthz yet."
            hint "Check Nginx and the panel: sudo gre-manager web status; sudo nginx -t; sudo tail -50 /var/log/nginx/error.log"
        fi
    fi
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
