#!/usr/bin/env bash
# GRE Tunnel Manager - نصب و مدیریت وب‌پنل
#
# این اسکریپت فقط لایه وب را نصب می‌کند و هیچ فایلی از هسته CLI را تغییر
# نمی‌دهد. همه حالت‌ها را از فایل‌های خود CLI می‌خواند.
set -euo pipefail

SRC_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
APP_DIR=${APP_DIR:-/opt/gre-manager/web}
WEB_ETC_DIR=${WEB_ETC_DIR:-/etc/gre-manager/web}
ENV_FILE=${ENV_FILE:-$WEB_ETC_DIR/service.env}
UNIT_NAME=${UNIT_NAME:-gre-manager-web}
SYSTEMD_DIR=${GM_SYSTEMD_DIR:-/etc/systemd/system}
NODE_BIN=${NODE_BIN:-$(command -v node || true)}
BIN_DIR=${BIN_DIR:-/usr/local/bin}
# داده‌های پنل همان پوشه web داخل مسیر داده CLI است (بدون منبع موازی)
GM_ETC_DIR=${GM_ETC_DIR:-$(dirname "$WEB_ETC_DIR")}

say() { printf '%s\n' "$*"; }
ok()  { printf '\033[32m[OK]\033[0m %s\n' "$*"; }
warn(){ printf '\033[33m[WARN]\033[0m %s\n' "$*" >&2; }
hint(){ printf '\033[2m%s\033[0m\n' "$*"; }
die() { printf '\033[31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }

need_root() {
    [[ ${GM_ALLOW_NONROOT:-0} == 1 ]] && return 0
    [[ ${EUID} -eq 0 ]] || die "این عملیات به root نیاز دارد: sudo gre-manager web $ACTION"
}

systemd_ready() {
    [[ ${SKIP_SYSTEMD:-0} == 1 ]] && return 1
    [[ -d /run/systemd/system ]] && command -v systemctl >/dev/null 2>&1
}

svc() { systemctl "$@" "$UNIT_NAME"; }

require_node() {
    if [[ -z ${NODE_BIN:-} || ! -x ${NODE_BIN:-/nonexistent} ]] || ! command -v npm >/dev/null 2>&1; then
        if (( NO_DEPS == 0 )) && command -v apt-get >/dev/null 2>&1; then
            warn "Node.js/npm یافت نشد؛ نصب از مخزن سیستم تلاش می‌شود."
            DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nodejs npm >/dev/null 2>&1 || true
            NODE_BIN=$(command -v node || true)
        fi
    fi
    [[ -n $NODE_BIN && -x $NODE_BIN ]] || die "Node.js نصب نیست. نسخه 20 یا بالاتر لازم است (https://nodejs.org)."
    local major
    major=$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')
    (( major >= 20 )) || die "Node.js نسخه $("$NODE_BIN" -v) است؛ حداقل 20 لازم است (NodeSource یا nodejs.org)."
    command -v npm >/dev/null 2>&1 || die "npm یافت نشد."
}

# ---------- آرگومان‌ها ----------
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
استفاده: web/install.sh <install|update|start|stop|restart|status|logs|passwd|nginx|uninstall>

گزینه‌ها:
  --host H          آدرس شنود (پیش‌فرض 127.0.0.1)
  --port N          پورت شنود (پیش‌فرض 8787)
  --public-url URL  آدرس عمومی برای کوکی Secure، مثل https://gm.example.com
  --password PASS   تعیین رمز مدیر پنل هنگام نصب
  --user NAME       نام کاربری مدیر (پیش‌فرض admin)
  --domain D        دامنه برای Nginx/HTTPS
  --email E         ایمیل برای certbot
  --no-build        استفاده از build موجود (بدون npm ci/build)
  --no-deps         نصب خودکار پیش‌نیازها انجام نشود
  --purge           در uninstall، تنظیمات وب (auth/sessions) هم حذف شود

متغیرهای محیطی: APP_DIR، WEB_ETC_DIR، ENV_FILE، UNIT_NAME، GM_SYSTEMD_DIR
EOF
            exit 0 ;;
        *) die "گزینه ناشناخته: $1" ;;
    esac
done

# ---------- نصب ----------
copy_source() {
    mkdir -p "$APP_DIR"
    # node_modules همیشه بازسازی می‌شود؛ dist فقط وقتی build انجام نمی‌شود منتقل می‌شود
    local extra=()
    (( NO_BUILD )) && extra+=(--exclude=./.vite)
    (( NO_BUILD )) || extra+=(--exclude=./dist)
    tar -C "$SRC_DIR" --exclude=./node_modules "${extra[@]}" \
        -cf - . 2>/dev/null | tar -C "$APP_DIR" -xf - || die "کپی فایل‌های پنل ناموفق بود."
    ok "فایل‌های پنل در $APP_DIR قرار گرفتند."
}

build_app() {
    if (( NO_BUILD )); then
        [[ -f $APP_DIR/dist/server/index.js ]] || die "--no-build داده شد اما build موجود نیست."
        hint "build موجود نگه داشته شد (--no-build)."
        return 0
    fi
    require_node
    local npm_cmd
    npm_cmd=$(command -v npm)
    ( cd "$APP_DIR" && "$npm_cmd" ci --no-audit --no-fund ) || die "نصب وابستگی‌ها (npm ci) ناموفق بود."
    ( cd "$APP_DIR" && "$npm_cmd" run build ) || die "build پنل ناموفق بود."
    # وابستگی‌های توسعه فقط برای build لازم‌اند
    ( cd "$APP_DIR" && "$npm_cmd" prune --omit=dev --no-audit --no-fund ) >/dev/null 2>&1 || \
        warn "حذف وابستگی‌های توسعه انجام نشد (بی‌خطر)."
    ok "build پنل کامل شد."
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
    [[ $host =~ ^[0-9a-zA-Z._:-]+$ ]] || die "آدرس شنود نامعتبر: $host"
    [[ $port =~ ^[0-9]+$ ]] || die "پورت نامعتبر: $port"
    if ((${#url})) && [[ ! $url =~ ^https?://[^[:space:]]+$ ]]; then
        die "آدرس عمومی نامعتبر: $url"
    fi
    umask 077
    {
        printf '# GRE Manager Web - تولید‌شده توسط web/install.sh\n'
        printf 'GM_ETC=%s\n' "$GM_ETC_DIR"
        printf 'GM_WEB_HOST=%s\n' "$host"
        printf 'GM_WEB_PORT=%s\n' "$port"
        printf 'GM_WEB_PUBLIC_URL=%s\n' "$url"
        printf 'GM_WEB_TRUST_PROXY=%s\n' "$([[ $host == 127.0.0.1 || $host == ::1 || $host == localhost ]] && echo false || echo true)"
    } >"$ENV_FILE"
    chmod 600 "$ENV_FILE"
    ok "تنظیمات سرویس در $ENV_FILE نوشته شد ($host:$port)."
}

install_unit() {
    local template="$APP_DIR/systemd/gre-manager-web.service"
    [[ -f $template ]] || die "قالب سرویس systemd پیدا نشد: $template"
    [[ -n $NODE_BIN ]] || NODE_BIN=$(command -v node || true)
    [[ -n $NODE_BIN ]] || die "node پیدا نشد."
    mkdir -p "$SYSTEMD_DIR"
    sed -e "s#/opt/gre-manager/web#$APP_DIR#g" \
        -e "s#/usr/bin/node#$NODE_BIN#g" \
        -e "s#/etc/gre-manager/web/service.env#$ENV_FILE#g" \
        "$template" >"$SYSTEMD_DIR/$UNIT_NAME.service"
    chmod 644 "$SYSTEMD_DIR/$UNIT_NAME.service"
    if systemd_ready; then
        systemctl daemon-reload
        ok "سرویس systemd نصب شد: $SYSTEMD_DIR/$UNIT_NAME.service"
    else
        warn "systemd در دسترس نیست؛ واحد در $SYSTEMD_DIR/$UNIT_NAME.service نوشته شد ولی فعال نشد."
    fi
}

start_service() {
    if systemd_ready; then
        svc enable >/dev/null 2>&1 || true
        svc restart || die "اجرای سرویس $UNIT_NAME ناموفق بود. لاگ: journalctl -u $UNIT_NAME -n 100"
        local i
        for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
            if health_ok; then ok "سرویس $UNIT_NAME فعال و سالم است."; return 0; fi
            sleep 1
        done
        warn "سرویس فعال شد اما پاسخ سلامت دریافت نشد. لاگ: journalctl -u $UNIT_NAME -n 100"
        return 0
    fi
    warn "systemd در دسترس نیست؛ اجرای مستقیم در پیش‌زمینه:"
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

set_admin_password() {
    local pass=${1:-}
    [[ -n $pass ]] || die "رمز عبور داده نشد (--password)."
    require_node
    ( cd "$APP_DIR" && GM_ETC="$GM_ETC_DIR" "$NODE_BIN" bin/admin.mjs "$PASSWORD_USER" "$pass" ) || exit $?
}

init_admin() {
    if [[ -f $WEB_ETC_DIR/auth.json ]]; then
        hint "رمز مدیر از قبل تنظیم شده است."
        return 0
    fi
    if [[ -n $PASSWORD ]]; then
        set_admin_password "$PASSWORD"
        return 0
    fi
    PASSWORD=$(head -c 18 /dev/urandom | base64 | tr '+/' 'Aa' | tr -d '=' | cut -c1-16)
    set_admin_password "$PASSWORD"
    ok "رمز مدیر ساخته شد (فقط همین یک بار نمایش داده می‌شود):"
    say "    کاربر: $PASSWORD_USER"
    say "    رمز:   $PASSWORD"
    hint "آن را جایی ذخیره کنید؛ تغییر بعدی: sudo gre-manager web passwd"
}

do_install() {
    need_root
    [[ -f $SRC_DIR/package.json ]] || die "package.json در $SRC_DIR نیست."
    say "==> نصب وب‌پنل GRE Manager"
    copy_source
    build_app
    write_env_file
    chmod 700 "$WEB_ETC_DIR" 2>/dev/null || true
    install_unit
    start_service
    init_admin
    local url
    url=$(grep -E '^GM_WEB_PUBLIC_URL=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)
    local host port
    host=$(grep -E '^GM_WEB_HOST=' "$ENV_FILE" | tail -1 | cut -d= -f2-)
    port=$(grep -E '^GM_WEB_PORT=' "$ENV_FILE" | tail -1 | cut -d= -f2-)
    say ""
    ok "وب‌پنل نصب شد."
    if [[ -n $url ]]; then
        say "آدرس: $url"
    else
        say "آدرس محلی: http://$host:$port (بدون Nginx فقط از همان سرور قابل دسترسی است)"
        hint "برای دسترسی عمومی و HTTPS: sudo gre-manager web nginx --domain <domain> --email <email>"
    fi
}

do_update() {
    need_root
    say "==> به‌روزرسانی وب‌پنل"
    [[ -f $APP_DIR/package.json ]] || die "وب‌پنل نصب نشده است. ابتدا: sudo gre-manager web install"
    copy_source
    NO_BUILD=0 build_app
    install_unit
    if systemd_ready; then
        svc restart || warn "راه‌اندازی مجدد سرویس ناموفق بود."
        health_ok && ok "پنل به‌روزرسانی و راه‌اندازی شد." || warn "پس از به‌روزرسانی پاسخ سلامت دریافت نشد."
    fi
    ok "به‌روزرسانی وب‌پنل کامل شد."
}

do_passwd() {
    need_root
    [[ -f $APP_DIR/bin/admin.mjs ]] || die "پنل نصب نشده است: sudo gre-manager web install"
    require_node
    if [[ -z $PASSWORD ]]; then
        [[ -t 0 ]] || die "پاسورد تعاملی ممکن نیست؛ با --password بدهید."
        local p1 p2
        read -r -s -p "رمز جدید (حداقل ۱۰ کاراکتر): " p1; echo
        read -r -s -p "تکرار رمز: " p2; echo
        [[ $p1 == "$p2" ]] || die "رمزها یکسان نیستند."
        PASSWORD=$p1
    fi
    set_admin_password "$PASSWORD"
    ok "رمز کاربر $PASSWORD_USER تغییر کرد."
}

do_nginx() {
    need_root
    [[ -n $DOMAIN ]] || die "دامنه لازم است: --domain gm.example.com"
    [[ -f $APP_DIR/nginx/gre-manager-web.conf ]] || die "قالب Nginx پیدا نشد."
    command -v nginx >/dev/null 2>&1 || die "Nginx نصب نیست: apt-get install -y nginx"
    local conf=/etc/nginx/sites-available/$UNIT_NAME.conf
    local enabled=/etc/nginx/sites-enabled/$UNIT_NAME.conf
    local host port
    host=$(grep -E '^GM_WEB_HOST=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)
    port=$(grep -E '^GM_WEB_PORT=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2-)
    sed -e "s/server_name [^;]*;/server_name $DOMAIN;/g" \
        -e "s#proxy_pass http://127.0.0.1:8787;#proxy_pass http://${host:-127.0.0.1}:${port:-8787};#g" \
        "$APP_DIR/nginx/gre-manager-web.conf" >"$conf"
    ln -sfn "$conf" "$enabled"
    nginx -t || die "پیکربندی Nginx نامعتبر است: $conf"
    systemctl reload nginx 2>/dev/null || nginx -s reload || warn "reload Nginx انجام نشد."
    ok "Nginx برای $DOMAIN پیکربندی شد ($conf)."

    if command -v certbot >/dev/null 2>&1 && [[ -n $EMAIL ]]; then
        certbot --nginx -d "$DOMAIN" --email "$EMAIL" --agree-tos --redirect -n || \
            die "دریافت گواهی HTTPS ناموفق بود. certbot را دستی بررسی کنید."
        ok "HTTPS فعال شد."
    else
        warn "certbot یا ایمیل موجود نیست؛ HTTPS فعال نشد."
        hint "apt-get install -y certbot python3-certbot-nginx && certbot --nginx -d $DOMAIN${EMAIL:+ --email $EMAIL} --agree-tos --redirect"
    fi
    hint "در service.env مقدار GM_WEB_PUBLIC_URL=https://$DOMAIN را بگذارید و سرویس را restart کنید."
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
        ok "تنظیمات وب (نشست‌ها، رمز، لاگ حسابرسی) حذف شد."
    else
        warn "تنظیمات وب در $WEB_ETC_DIR باقی ماند (برای حذف کامل: --purge)."
    fi
    if [[ -f /etc/nginx/sites-enabled/$UNIT_NAME.conf ]]; then
        rm -f "/etc/nginx/sites-enabled/$UNIT_NAME.conf"
        hint "پرونده Nginx حذف شد: /etc/nginx/sites-available/$UNIT_NAME.conf"
    fi
    ok "وب‌پنل حذف شد. داده‌های CLI در /etc/gre-manager دست‌نخورده است."
}

case $ACTION in
    install) do_install ;;
    update) do_update ;;
    passwd) do_passwd ;;
    nginx) do_nginx ;;
    uninstall|remove) do_uninstall ;;
    start)
        need_root; systemd_ready || die "systemd در دسترس نیست."
        svc start && ok "سرویس $UNIT_NAME شروع شد." ;;
    stop)
        need_root; systemd_ready || die "systemd در دسترس نیست."
        svc stop && ok "سرویس $UNIT_NAME متوقف شد." ;;
    restart)
        need_root; systemd_ready || die "systemd در دسترس نیست."
        svc restart && ok "سرویس $UNIT_NAME راه‌اندازی مجدد شد." ;;
    enable)
        need_root; systemd_ready || die "systemd در دسترس نیست."
        svc enable && ok "سرویس $UNIT_NAME در بوت فعال شد." ;;
    disable)
        need_root; systemd_ready || die "systemd در دسترس نیست."
        svc disable && ok "سرویس $UNIT_NAME از بوت حذف شد." ;;
    status)
        if ! [[ -f $APP_DIR/dist/server/index.js ]]; then
            warn "وب‌پنل نصب نشده است."
            exit 1
        fi
        if systemd_ready; then svc status --no-pager || true; else say "systemd در دسترس نیست."; fi
        health_ok && ok "سلامت: OK" || warn "سلامت: پاسخ نداد" ;;
    logs)
        if systemd_ready; then journalctl -u "$UNIT_NAME" -n "${1:-100}" --no-pager; else
            die "systemd در دسترس نیست."
        fi ;;
    *) die "دستور نامعتبر: $ACTION" ;;
esac
