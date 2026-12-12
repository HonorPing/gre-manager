#!/usr/bin/env bash
# GRE Tunnel Manager - web panel management (thin layer over web/install.sh)
#
# No core logic lives here: install/start/passwd are delegated to
# web/install.sh and web/bin/admin.mjs so there is one implementation only.

WEB_UNIT="gre-manager-web"
WEB_APP_DIR=${WEB_APP_DIR:-/opt/gre-manager/web}
WEB_ENV_FILE=${WEB_ENV_FILE:-/etc/gre-manager/web/service.env}

web_installer() {
    local p="$GM_HOME/web/install.sh"
    [[ -f $p ]] || p="$WEB_APP_DIR/install.sh"
    [[ -f $p ]] || die "web installer not found: $GM_HOME/web/install.sh"
    printf '%s' "$p"
}

web_is_installed() {
    [[ -f $WEB_APP_DIR/dist/server/index.js ]]
}

web_service_env() {
    # value of one key in service.env; second argument is the default
    local key=$1 def=${2-} line
    if [[ -r $WEB_ENV_FILE ]]; then
        line=$(grep -E "^${key}=" "$WEB_ENV_FILE" 2>/dev/null | tail -1 || true)
        if [[ -n $line ]]; then
            printf '%s' "${line#*=}"
            return 0
        fi
    fi
    printf '%s' "$def"
}

web_state() {
    if ! systemd_available; then
        printf 'unknown'
    elif ! command -v systemctl >/dev/null 2>&1; then
        printf 'unknown'
    else
        systemctl is-active "$WEB_UNIT" 2>/dev/null || true
    fi
}

web_health_url() {
    local host port
    host=$(web_service_env GM_WEB_HOST 127.0.0.1)
    port=$(web_service_env GM_WEB_PORT 8787)
    [[ $host == "0.0.0.0" || $host == "::" ]] && host=127.0.0.1
    printf 'http://%s:%s/healthz' "$host" "$port"
}

# Public address a browser should open: Nginx URL when configured, else host:port
web_url() {
    local url host port
    url=$(web_service_env GM_WEB_PUBLIC_URL "")
    if [[ -n $url ]]; then
        printf '%s' "$url"
        return 0
    fi
    host=$(web_service_env GM_WEB_HOST 127.0.0.1)
    port=$(web_service_env GM_WEB_PORT 8787)
    case $host in
        0.0.0.0|"::"|127.0.0.1|localhost) printf 'http://SERVER-IP:%s' "$port" ;;
        *) printf 'http://%s:%s' "$host" "$port" ;;
    esac
}

# Highest IPv4 that is not loopback, used when the panel listens on 0.0.0.0
web_server_ip() {
    local ip
    ip=$(ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -1 || true)
    printf '%s' "${ip:-SERVER-IP}"
}

web_creds_file() { printf '%s' "$GM_ETC/web/password.txt"; }

web_cred_field() {
    # field 1 = user, field 2 = password
    local f
    f=$(web_creds_file)
    [[ -r $f ]] || return 1
    cut -f"$1" "$f" 2>/dev/null | head -1
}

web_summary() {
    local state url
    state=$(web_state)
    url=$(web_url)
    [[ $url == *SERVER-IP* ]] && url=$(printf '%s' "$url" | sed "s/SERVER-IP/$(web_server_ip)/")
    case $state in
        active) kv "Service" "$(printf '%sactive%s' "$C_GREEN" "$C_RESET")" ;;
        inactive|failed|deactivating) kv "Service" "$(printf '%s%s%s' "$C_YELLOW" "$state" "$C_RESET")" ;;
        *) kv "Service" "$state" ;;
    esac
    kv "Address" "$url"
    if [[ -f $GM_ETC/web/auth.json ]]; then
        kv "User" "$(web_cred_field 1 || printf 'admin')"
    else
        kv "User" "$(printf '%snot configured%s' "$C_DIM" "$C_RESET")"
    fi
}

web_info() {
    title "Web panel login"
    if ! web_is_installed; then
        warn "The web panel is not installed yet."
        hint "Install it: sudo gre-manager web install   (or menu option 24 -> 6)"
        return 1
    fi
    local state url user pass
    state=$(web_state)
    url=$(web_url)
    [[ $url == *SERVER-IP* ]] && url=$(printf '%s' "$url" | sed "s/SERVER-IP/$(web_server_ip)/")
    user=$(web_cred_field 1 2>/dev/null || printf 'admin')

    printf '\n'
    printf '  %sAddress :%s %s%s%s\n' "$C_BOLD" "$C_RESET" "$C_GREEN$C_BOLD" "$url" "$C_RESET"
    printf '  %sUser    :%s %s%s%s\n' "$C_BOLD" "$C_RESET" "$C_GREEN$C_BOLD" "$user" "$C_RESET"
    if pass=$(web_cred_field 2 2>/dev/null) && [[ -n $pass ]]; then
        printf '  %sPassword:%s %s%s%s\n' "$C_BOLD" "$C_RESET" "$C_GREEN$C_BOLD" "$pass" "$C_RESET"
        hint "Stored in $(web_creds_file) (mode 600, root only)."
    else
        if [[ -f $GM_ETC/web/setup.token ]]; then
            printf '  %sPassword:%s not set yet - one-time setup token:\n' "$C_BOLD" "$C_RESET"
            printf '            %s\n' "$(cat "$GM_ETC/web/setup.token" 2>/dev/null)"
        else
            printf '  %sPassword:%s unknown (set before this version)\n' "$C_BOLD" "$C_RESET"
            hint "Set a new one: menu option 24 -> 5, or sudo gre-manager web passwd"
        fi
    fi
    case $state in
        active) printf '  %sStatus  :%s %sactive%s\n' "$C_BOLD" "$C_RESET" "$C_GREEN" "$C_RESET" ;;
        *) printf '  %sStatus  :%s %s%s%s\n' "$C_BOLD" "$C_RESET" "$C_YELLOW" "$state" "$C_RESET"
           hint "Start it: sudo gre-manager web start" ;;
    esac
    printf '\n'
    return 0
}

web_reset_password() {
    title "New random web panel password"
    if ! web_is_installed; then
        warn "The web panel is not installed yet."
        return 1
    fi
    ask_yes_no "Generate a new random password now?" y || { info "Cancelled."; return 0; }
    local pass user
    user=$(web_cred_field 1 2>/dev/null || printf 'admin')
    pass=$(head -c 18 /dev/urandom | base64 | tr '+/' 'Aa' | tr -d '=' | cut -c1-16)
    if ( cd "$WEB_APP_DIR" && GM_ETC="$GM_ETC" node bin/admin.mjs "$user" "$pass" ); then
        if systemd_available && command -v systemctl >/dev/null 2>&1; then
            systemctl restart "$WEB_UNIT" >/dev/null 2>&1 || warn "Could not restart $WEB_UNIT."
        fi
        ok "New password set."
        printf '  %sUser    :%s %s\n' "$C_BOLD" "$C_RESET" "$user"
        printf '  %sPassword:%s %s%s%s\n' "$C_BOLD" "$C_RESET" "$C_GREEN$C_BOLD" "$pass" "$C_RESET"
        web_info
    else
        err "Password change failed."
        return 1
    fi
}

web_install_cli() {
    need_root
    bash "$(web_installer)" install
}

web_nginx() {
    need_root
    local target=${1:-}
    if [[ -z $target ]]; then
        local detected
        detected=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}')
        ask "Domain or server IP for HTTPS" "${detected:-}"
        target=$REPLY
    fi
    [[ -n $target ]] || { warn "A domain or IP is required."; return 1; }
    if [[ $target =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then
        hint "IP address: a self-signed certificate is created (browsers warn once)."
        bash "$(web_installer)" nginx --domain "$target"
        return $?
    fi
    local email
    ask "Email for Let's Encrypt (optional)" ""
    email=$REPLY
    if [[ -n $email ]]; then
        bash "$(web_installer)" nginx --domain "$target" --email "$email"
    else
        bash "$(web_installer)" nginx --domain "$target"
    fi
}

web_start() {
    need_root
    if ! web_is_installed; then
        warn "The web panel is not installed yet."
        hint "Install it first: sudo gre-manager web install"
        return 1
    fi
    bash "$(web_installer)" start
}

web_stop() {
    need_root
    bash "$(web_installer)" stop
}

web_logs() {
    local n=${1:-100}
    if systemd_available && command -v journalctl >/dev/null 2>&1; then
        journalctl -u "$WEB_UNIT" -n "$n" --no-pager 2>/dev/null || \
            warn "Could not read the journal for $WEB_UNIT."
    elif [[ -f /var/log/gre-manager/web.log ]]; then
        tail -n "$n" /var/log/gre-manager/web.log
    else
        warn "No web panel log found."
    fi
}

web_status() {
    title "GRE Manager web panel"
    if web_is_installed; then
        ok "Installed in $WEB_APP_DIR"
    else
        warn "Not installed. Install it with: sudo gre-manager web install"
    fi

    local state
    state=$(web_state)
    case $state in
        active) ok "Service $WEB_UNIT: active" ;;
        inactive|failed|deactivating) warn "Service $WEB_UNIT: $state" ;;
        unknown) hint "systemd not available; service state unknown." ;;
        *) hint "Service $WEB_UNIT: $state" ;;
    esac

    say "Listening on: $(web_service_env GM_WEB_HOST 127.0.0.1):$(web_service_env GM_WEB_PORT 8787)"
    say "Address: $(web_url)"
    local url
    url=$(web_service_env GM_WEB_PUBLIC_URL "")
    [[ -n $url ]] && say "Public URL (Nginx/HTTPS): $url"
    say "Service env file: $WEB_ENV_FILE"

    if [[ -f $WEB_APP_DIR/package.json ]]; then
        say "Panel version: $(jq -r '.version // "?"' "$WEB_APP_DIR/package.json" 2>/dev/null || echo '?')"
    fi

    if [[ $state == active ]]; then
        if have_cmd curl && curl -fsS -m 5 "$(web_health_url)" >/dev/null 2>&1; then
            ok "Health check answered from $(web_health_url)."
        else
            warn "Service is active but $(web_health_url) did not answer."
        fi
    fi

    if [[ -f /etc/nginx/sites-enabled/$WEB_UNIT ]] || [[ -f /etc/nginx/sites-enabled/${WEB_UNIT}.conf ]]; then
        ok "Nginx configuration is installed."
    else
        hint "Nginx/HTTPS not configured: sudo gre-manager web nginx --domain <domain> --email <email>"
    fi

    if [[ -f $GM_ETC/web/setup.token ]]; then
        warn "The admin password is not set yet. Setup token: sudo cat $GM_ETC/web/setup.token"
    fi
    web_info || true
    return 0
}

web_usage() {
    cat <<'EOF'
Usage: gre-manager web <subcommand> [options]

  install [--port N] [--host H] [--public-url URL] [--password PASS] [--no-deps]
                                  install and start the panel (systemd)
  start | stop | restart          control the gre-manager-web service
  status                          install state, service, health and Nginx
  info                            show panel address, user and password
  passwd [user] [--password P]    set or change the panel admin password
  logs [n]                        last service log lines (default 100)
  nginx --domain D [--email E]    configure Nginx + HTTPS (certbot)
  update                          update panel code and rebuild
  patch                           re-apply the panel from the installed source (data kept)
  uninstall [--purge]             remove service and panel files (CLI data kept)

Examples:
  sudo gre-manager web install            # random password is generated and shown
  sudo gre-manager web info               # address + user + password
  sudo gre-manager web patch              # apply a fix to the panel without touching data
EOF
}

web_dispatch() {
    local sub=${1:-}
    [[ -n $sub ]] && shift

    case $sub in
        ""|help|-h|--help) web_usage; return 0 ;;
        status|st) web_status; return 0 ;;
        info|show) web_info; return 0 ;;
        logs|log) web_logs "${1:-100}"; return 0 ;;
        install|update|start|stop|restart|passwd|nginx|uninstall|enable|disable)
            need_root
            # shellcheck disable=SC1090
            exec bash "$(web_installer)" "$sub" "$@" ;;
        # Patch = refresh just the panel from the installed source (keeps data,
        # settings and the admin password), rebuild it and restart the service.
        patch|upgrade)
            need_root
            ok "Patching the web panel from $GM_HOME/web"
            # shellcheck disable=SC1090
            exec bash "$(web_installer)" install ;;
        *)
            err "Invalid subcommand: web $sub"
            web_usage
            return 1 ;;
    esac
}
