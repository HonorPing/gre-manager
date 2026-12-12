#!/usr/bin/env bash
# آزمون پذیرش وب‌پنل: سرور واقعی + CLI واقعی (با mockbin) روی یک GM_ETC موقت
#
# اجرا:  bash web/tests/acceptance.sh
# پیش‌نیاز: build موجود یا npm run build قابل اجرا؛ root لازم نیست.
set -uo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
WEB=$ROOT/web
PW="acceptance-pass-123"

PASS=0 FAIL=0 SKIP=0
ok()   { printf '\033[32m✔\033[0m %s\n' "$*"; PASS=$((PASS + 1)); }
bad()  { printf '\033[31m✘\033[0m %s\n' "$*"; FAIL=$((FAIL + 1)); }
skip() { printf '\033[33m-\033[0m %s\n' "$*"; SKIP=$((SKIP + 1)); }
ck()   { local name=$1; shift; if "$@"; then ok "$name"; else bad "$name"; fi; }

TMP=$(mktemp -d)
SRV=""
cleanup() {
    [[ -n $SRV ]] && kill "$SRV" 2>/dev/null && wait "$SRV" 2>/dev/null
    rm -rf "$TMP"
}
trap cleanup EXIT

command -v curl >/dev/null 2>&1 || { echo "curl لازم است"; exit 1; }
command -v jq >/dev/null 2>&1 || { echo "jq لازم است"; exit 1; }
command -v node >/dev/null 2>&1 || { echo "node لازم است"; exit 1; }

# ---- محیط ایزوله، دقیقاً همان متغیرهایی که CLI می‌شناسد ----
export GM_ETC=$TMP/etc
export GM_LOG_DIR=$TMP/log
export GM_SYSTEMD_DIR=$TMP/systemd
export GM_LOCK_FILE=$TMP/lock
export GM_SYSCTL_FILE=$TMP/sysctl.conf
export GM_BIN_DIR=$TMP/bin
export GM_ALLOW_NONROOT=1
export GM_BIN=$ROOT/gre-manager
export MOCK_IP_STATE=$TMP/mock-ip
export MOCK_IPT_STATE=$TMP/mock-ipt
export MOCK_SYSTEM_STATE=$TMP/mock-sys
export MOCK_PUBLIC_IP=198.51.100.1
export PATH="$ROOT/tests/mockbin:$PATH"
export GM_WEB_HOST=127.0.0.1
export GM_WEB_PUBLIC_URL=""
export GM_WEB_LOG_LEVEL=warn

mkdir -p "$GM_ETC" "$GM_LOG_DIR" "$GM_SYSTEMD_DIR" "$GM_BIN_DIR" "$TMP/jar"
printf '{"range":"10.10.0.0/16","mtu":1390,"ttl":64}\n' >"$GM_ETC/config.json"

if [[ ! -f $WEB/dist/server/index.js ]]; then
    echo "==> build موجود نیست؛ npm run build"
    ( cd "$WEB" && npm run build ) || { echo "build ناموفق"; exit 1; }
fi

export GM_WEB_PORT
GM_WEB_PORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')
BASE="http://127.0.0.1:$GM_WEB_PORT"
COOKIE="$TMP/jar/cookies.txt"

echo "==> اجرای سرور روی $BASE (GM_ETC=$GM_ETC)"
node "$WEB/dist/server/index.js" >"$TMP/server.log" 2>&1 &
SRV=$!

up=0
for _ in $(seq 1 60); do
    if curl -fsS -m 1 "$BASE/healthz" >/dev/null 2>&1; then up=1; break; fi
    kill -0 "$SRV" 2>/dev/null || break
    sleep 0.5
done
if (( !up )); then
    echo "سرور بالا نیامد. لاگ:"; tail -30 "$TMP/server.log"
    bad "سرور شروع شود"
    printf '\nPASS=%d FAIL=%d SKIP=%d\n' "$PASS" "$FAIL" "$SKIP"
    exit 1
fi
ok "سرور شروع شد و /healthz پاسخ داد"

ck "نشست بدون ورود، دسترسی را رد می‌کند" \
    bash -c "[[ \$(curl -s -o /dev/null -w '%{http_code}' '$BASE/api/tunnels') == 401 ]]"

TOKEN=$(cat "$GM_ETC/web/setup.token" 2>/dev/null | tr -d '\n')
ck "توکن راه‌اندازی یک‌بارمصرف ساخته شد" test -n "$TOKEN"

SETUP=$(curl -s -c "$COOKIE" -X POST "$BASE/api/auth/setup" \
    -H 'content-type: application/json' \
    -d "$(jq -nc --arg t "$TOKEN" --arg p "$PW" '{username:"admin",password:$p,setup_token:$t}')")
CSRF=$(printf '%s' "$SETUP" | jq -r '.data.csrf_token // empty')
ck "ایجاد رمز مدیر و نشست" test -n "$CSRF"
ck "توکن راه‌اندازی پس از setup حذف شد" test ! -f "$GM_ETC/web/setup.token"

ck "ورود مجدد با رمز درست" bash -c \
    "[[ \$(curl -s -o /dev/null -w '%{http_code}' -X POST '$BASE/api/auth/login' -H 'content-type: application/json' -d '{\"username\":\"admin\",\"password\":\"$PW\"}') == 200 ]]"
ck "ورود با رمز غلط رد می‌شود" bash -c \
    "[[ \$(curl -s -o /dev/null -w '%{http_code}' -X POST '$BASE/api/auth/login' -H 'content-type: application/json' -d '{\"username\":\"admin\",\"password\":\"wrong-password\"}') == 401 ]]"

ck "POST بدون هدر CSRF رد می‌شود" bash -c \
    "[[ \$(curl -s -o /dev/null -w '%{http_code}' -b '$COOKIE' -X POST '$BASE/api/tunnels' -H 'content-type: application/json' -d '{\"name\":\"x\",\"remote_ip\":\"198.51.100.9\"}') == 403 ]]"

wait_job() {
    local id=$1 i status
    for i in $(seq 1 240); do
        status=$(curl -s -b "$COOKIE" "$BASE/api/jobs/$id" | jq -r '.data.status')
        case $status in
            succeeded | failed | cancelled) printf '%s' "$status"; return 0 ;;
        esac
        sleep 0.25
    done
    printf 'timeout'
}

api() { # api METHOD PATH [JSON] -> body
    local method=$1 path=$2 body=${3-}
    if [[ -n $body ]]; then
        curl -s -b "$COOKIE" -X "$method" "$BASE$path" \
            -H "x-csrf-token: $CSRF" -H 'content-type: application/json' -d "$body"
    else
        curl -s -b "$COOKIE" -X "$method" "$BASE$path" -H "x-csrf-token: $CSRF"
    fi
}

# ---- ساخت تونل GRE از طریق API (Job واقعی روی CLI) ----
RESP=$(api POST /api/tunnels '{"name":"acc-tunnel","remote_ip":"198.51.100.7"}')
JOB=$(printf '%s' "$RESP" | jq -r '.data.job.id // empty')
ck "ساخت تونل یک Job برمی‌گرداند" test -n "$JOB"
if [[ -n $JOB ]]; then
    STATE=$(wait_job "$JOB")
    ck "Job ساخت تونل موفق شد (وضعیت: $STATE)" test "$STATE" = succeeded
    ck "تونل در فایل‌های خود CLI ثبت شد" test -f "$GM_ETC/tunnels/acc-tunnel.json"
    LOGLINES=$(curl -s -b "$COOKIE" "$BASE/api/jobs/$JOB/log?offset=0" | jq -r '.data.lines | length')
    ck "لاگ Job خروجی CLI را دارد (خطوط: $LOGLINES)" test "${LOGLINES:-0}" -gt 0
    ERR=$(curl -s -b "$COOKIE" "$BASE/api/jobs/$JOB" | jq -r '.data.error // ""')
    ck "Job بدون خطا تمام شد" test -z "$ERR"

    ck "لیست تونل‌ها از همان فایل CLI خوانده می‌شود" bash -c \
        "curl -s -b '$COOKIE' '$BASE/api/tunnels' | jq -e '.data | map(.name) | index(\"acc-tunnel\")' >/dev/null"

    # SSE: رویدادهای زنده برای Job تمام‌شده هم قابل خواندن است
    SSE=$(curl -s -m 6 -N -b "$COOKIE" "$BASE/api/jobs/$JOB/events" | head -20)
    ck "جریان SSE رویداد پایان Job را می‌دهد" grep -q 'event:' <<<"$SSE"
fi

# ---- ساخت دومین تونل با Idempotency-Key ----
KEY="acc-$(date +%s%N)"
mk() {
    curl -s -b "$COOKIE" -X POST "$BASE/api/tunnels" -H "x-csrf-token: $CSRF" \
        -H 'content-type: application/json' -H "Idempotency-Key: $KEY" \
        -d '{"name":"acc-idem","remote_ip":"198.51.100.8"}'
}
ID1=$(mk | jq -r '.data.job.id // empty')
if [[ -n $ID1 ]]; then
    wait_job "$ID1" >/dev/null
    ID2=$(mk | jq -r '.data.job.id // empty')
    ck "Idempotency-Key تکراری همان Job را برمی‌گرداند" test "$ID1" = "$ID2"
else
    skip "Idempotency (Job ساخته نشد)"
fi

# ---- حذف از طریق API ----
if [[ -n $JOB ]]; then
    DEL=$(api DELETE "/api/tunnels/acc-tunnel")
    DJ=$(printf '%s' "$DEL" | jq -r '.data.job.id // empty')
    if [[ -n $DJ ]]; then
        DS=$(wait_job "$DJ")
        ck "Job حذف تونل موفق شد (وضعیت: $DS)" test "$DS" = succeeded
        ck "رکورد تونل از فایل‌های CLI حذف شد" test ! -f "$GM_ETC/tunnels/acc-tunnel.json"
    else
        skip "حذف تونل (Job ساخته نشد)"
    fi
fi

# ---- خواندن سایر منابع از هسته ----
for ep in /api/overview /api/panels /api/inbounds /api/outbounds /api/mappings /api/backups /api/settings /api/system/info; do
    code=$(curl -s -o /dev/null -w '%{http_code}' -b "$COOKIE" "$BASE$ep")
    ck "GET $ep → $code" test "$code" = 200
done

ck "ورود نشست را باطل می‌کند" bash -c \
    "curl -s -b '$COOKIE' -X POST '$BASE/api/auth/logout' -H 'x-csrf-token: $CSRF' >/dev/null; [[ \$(curl -s -o /dev/null -w '%{http_code}' -b '$COOKIE' '$BASE/api/tunnels') == 401 ]]"

printf '\nPASS=%d FAIL=%d SKIP=%d\n' "$PASS" "$FAIL" "$SKIP"
(( FAIL == 0 )) || { echo "--- server log ---"; tail -40 "$TMP/server.log"; exit 1; }
exit 0
