#!/usr/bin/env bash
# GRE Tunnel Manager - مدیریت وب‌پنل (لایه نازک روی web/install.sh)
#
# این فایل هیچ منطقی از هسته شیفت نمی‌دهد: نصب/اجرا/رمز را به
# web/install.sh و web/bin/admin.mjs می‌سپارد تا دو نسخه از یک کار نداشته باشیم.

WEB_UNIT="gre-manager-web"
WEB_APP_DIR=${WEB_APP_DIR:-/opt/gre-manager/web}
WEB_ENV_FILE=${WEB_ENV_FILE:-/etc/gre-manager/web/service.env}

web_installer() {
    local p="$GM_HOME/web/install.sh"
    [[ -f $p ]] || p="$WEB_APP_DIR/install.sh"
    [[ -f $p ]] || die "نصب‌کننده وب‌پنل پیدا نشد: $GM_HOME/web/install.sh"
    printf '%s' "$p"
}

web_is_installed() {
    [[ -f $WEB_APP_DIR/dist/server/index.js ]]
}

web_service_env() {
    # مقدار یک کلید از service.env؛ پیش‌فرض در آرگومان دوم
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

web_status() {
    title "وب‌پنل GRE Manager"
    if web_is_installed; then
        ok "نصب‌شده در $WEB_APP_DIR"
    else
        warn "نصب نشده است. برای نصب: sudo gre-manager web install"
    fi

    local state
    state=$(web_state)
    case $state in
        active) ok "سرویس $WEB_UNIT: فعال" ;;
        inactive|failed|deactivating) warn "سرویس $WEB_UNIT: $state" ;;
        unknown) hint "systemd در دسترس نیست؛ وضعیت سرویس خوانده نشد." ;;
        *) hint "سرویس $WEB_UNIT: $state" ;;
    esac

    say "شنونده: $(web_service_env GM_WEB_HOST 127.0.0.1):$(web_service_env GM_WEB_PORT 8787)"
    local url
    url=$(web_service_env GM_WEB_PUBLIC_URL "")
    [[ -n $url ]] && say "آدرس عمومی (Nginx/HTTPS): $url"
    say "فایل تنظیمات سرویس: $WEB_ENV_FILE"

    if [[ -f $WEB_APP_DIR/package.json ]]; then
        say "نسخه وب‌پنل: $(jq -r '.version // "?"' "$WEB_APP_DIR/package.json" 2>/dev/null || echo '?')"
    fi

    if [[ $state == active ]]; then
        if have_cmd curl && curl -fsS -m 5 "$(web_health_url)" >/dev/null 2>&1; then
            ok "پاسخ سلامت از $(web_health_url) دریافت شد."
        else
            warn "سرویس فعال است اما $(web_health_url) پاسخ نداد."
        fi
    fi

    if [[ -f /etc/nginx/sites-enabled/$WEB_UNIT ]] || [[ -f /etc/nginx/sites-enabled/${WEB_UNIT}.conf ]]; then
        ok "پیکربندی Nginx نصب است."
    else
        hint "Nginx/HTTPS پیکربندی نشده: sudo gre-manager web nginx --domain <domain> --email <email>"
    fi

    if [[ -f $GM_ETC/web/setup.token ]]; then
        warn "رمز عبور هنوز تنظیم نشده. توکن راه‌اندازی: sudo cat $GM_ETC/web/setup.token"
    fi
    return 0
}

web_usage() {
    cat <<'EOF'
استفاده: gre-manager web <subcommand> [options]

  install [--port N] [--host H] [--public-url URL] [--password PASS] [--no-deps]
                                  نصب و راه‌اندازی وب‌پنل (systemd)
  start | stop | restart          کنترل سرویس gre-manager-web
  status                          وضعیت نصب، سرویس، سلامت و Nginx
  logs [n]                        آخرین خطوط لاگ سرویس (پیش‌فرض 100)
  passwd [user] [--password P]    تعیین/تغییر رمز مدیر پنل
  nginx --domain D [--email E]    پیکربندی Nginx + HTTPS (certbot)
  update                          به‌روزرسانی کد پنل و build مجدد
  uninstall [--purge]             حذف سرویس و فایل‌های پنل (داده‌های CLI دست‌نخورده)
EOF
}

web_dispatch() {
    local sub=${1:-}
    [[ -n $sub ]] && shift

    case $sub in
        ""|help|-h|--help) web_usage; return 0 ;;
        status|st) web_status; return 0 ;;
        logs|log)
            local n=${1:-100}
            if systemd_available && command -v journalctl >/dev/null 2>&1; then
                journalctl -u "$WEB_UNIT" -n "$n" --no-pager 2>/dev/null || \
                    warn "خواندن journal برای $WEB_UNIT ممکن نشد."
            elif [[ -f /var/log/gre-manager/web.log ]]; then
                tail -n "$n" /var/log/gre-manager/web.log
            else
                warn "لاگی برای وب‌پنل پیدا نشد."
            fi
            return 0 ;;
        install|update|start|stop|restart|passwd|nginx|uninstall|enable|disable)
            need_root
            # shellcheck disable=SC1090
            exec bash "$(web_installer)" "$sub" "$@" ;;
        *)
            err "زیردستور نامعتبر: web $sub"
            web_usage
            return 1 ;;
    esac
}
