#!/usr/bin/env bash
# E2E روی پنل واقعی 3x-ui + Xray
#
#   XUI_HOST=127.0.0.1 XUI_PORT=2053 XUI_USER=admin XUI_PASS=... bash tests/e2e-xui.sh
#
# تونل GRE با mock ip/iptables شبیه‌سازی می‌شود (بدون CAP_NET_ADMIN در container)،
# اما همه تماس‌های پنل، inbound، outbound و routing واقعی هستند.
set -uo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
XUI_HOST=${XUI_HOST:-127.0.0.1}
XUI_PORT=${XUI_PORT:-2053}
XUI_USER=${XUI_USER:-admin}
XUI_PASS=${XUI_PASS:-testpass123}
# پورت آزاد روی همان هاستی که پنل گوش می‌دهد (پورت‌های ثابت با بقایای اجراهای
# قبلی روی پنل تصادم می‌کردند و کل زنجیره را fail می‌کردند).
pick_port() {
    python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()'
}
TUNNEL_PORT=${TUNNEL_PORT:-$(pick_port)}
VLESS_PORT=${VLESS_PORT:-$(pick_port)}
while [[ $VLESS_PORT == "$TUNNEL_PORT" ]]; do VLESS_PORT=$(pick_port); done
RULE_TAG="e2e-route-$TUNNEL_PORT"
VLESS_NAME="de-main-$TUNNEL_PORT"
IRAN_IP=${IRAN_IP:-198.51.100.1}
FOREIGN_IP=${FOREIGN_IP:-203.0.113.9}

TMP=$(mktemp -d)
cleanup() { [[ -n ${KEEP:-} ]] || rm -rf "$TMP"; }
trap cleanup EXIT

export PATH="$ROOT/tests/mockbin:$PATH"
export GM_ETC="$TMP/etc" GM_LOG_DIR="$TMP/log" GM_SYSTEMD_DIR="$TMP/systemd"
export GM_LOCK_FILE="$TMP/lock" GM_SYSCTL_FILE="$TMP/sysctl.conf" GM_BIN_DIR="$TMP/bin"
export GM_ALLOW_NONROOT=1
export MOCK_IP_STATE="$TMP/mock-ip" MOCK_IPT_STATE="$TMP/mock-ipt"
export MOCK_SYSTEM_STATE="$TMP/mock-sys" MOCK_PUBLIC_IP="$IRAN_IP"
mkdir -p "$GM_BIN_DIR"
ln -sf "$ROOT/gre-manager" "$GM_BIN_DIR/gre-manager"

PASS=0 FAIL=0 SKIP=0
pass() { PASS=$((PASS + 1)); printf '  \033[32mPASS\033[0m %s\n' "$1"; }
flunk() { FAIL=$((FAIL + 1)); printf '  \033[31mFAIL\033[0m %s\n' "$1"; [[ -n ${2:-} ]] && printf '       %s\n' "$2"; }
skip() { SKIP=$((SKIP + 1)); printf '  \033[33mSKIP\033[0m %s\n' "$1"; [[ -n ${2:-} ]] && printf '       %s\n' "$2"; }
step() { printf '\n\033[1m%s\033[0m\n' "$1"; }
gm() { "$ROOT/gre-manager" "$@" </dev/null; }
run_ok() {
    local name=$1; shift
    local out rc
    out=$("$@" 2>&1); rc=$?
    if (( rc == 0 )); then pass "$name"; else flunk "$name" "کد $rc: $(printf '%s' "$out" | tail -4 | tr '\n' ' ')"; fi
    LAST_OUT=$out
}

# ---------- پیش‌نیاز ----------
if ! curl -fsS -o /dev/null --max-time 5 "http://$XUI_HOST:$XUI_PORT/"; then
    printf '\033[33m[SKIP]\033[0m پنل روی %s:%s در دسترس نیست؛ E2E اجرا نشد.\n' "$XUI_HOST" "$XUI_PORT"
    exit 0
fi

step "۱. ثبت پنل‌ها و ورود واقعی"
run_ok "panel add iran" gm panel add --name iran --host "$XUI_HOST" --port "$XUI_PORT" \
    --username "$XUI_USER" --password "$XUI_PASS" --role iran --public-ip "$IRAN_IP"
run_ok "panel add de" gm panel add --name de --host "$XUI_HOST" --port "$XUI_PORT" \
    --username "$XUI_USER" --password "$XUI_PASS" --role foreign --public-ip "$FOREIGN_IP"
run_ok "panel test iran (login + xray setting)" gm panel test iran
[[ $LAST_OUT == *"Xray"* || $LAST_OUT == *"xray"* ]] && pass "نسخه Xray از پنل خوانده شد" || flunk "نسخه Xray از پنل خوانده شد"

step "۲. تونل GRE (شبیه‌سازی ip)"
run_ok "add gre-de" gm add --name gre-de --remote-ip "$FOREIGN_IP" -y
run_ok "remote gre-de --print" gm remote gre-de --print

step "۳. Tunnel Inbound در پنل ایران"
run_ok "tunnel add" gm tunnel add --panel iran --port "$TUNNEL_PORT" --tunnel gre-de \
    --target-address 10.10.0.2 --target-port "$VLESS_PORT" --follow-redirect false
REC=$(ls "$GM_ETC"/xui/inbounds/*.json 2>/dev/null | head -1)
TAG=$(jq -r '.tag' "$REC" 2>/dev/null)
[[ -n $TAG && $TAG != null ]] && pass "تگ inbound: $TAG" || flunk "رکورد inbound ساخته شد"
run_ok "tunnel list شامل $TAG" bash -c "grep -q '$TAG' <(\"$ROOT/gre-manager\" tunnel list 2>&1)"
run_ok "inbound در رکورد محلی ذخیره شد" test -f "$REC"

# بررسی واقعی سمت پنل: route check تنظیمات Xray را از پنل می‌خواند و inbound/outbound و ترتیب قواعد را می‌سنجد
run_ok "route check پس از افزودن inbound" gm route check iran

step "۴. VLESS سمت خارج + outbound + routing"
run_ok "vless add $VLESS_NAME" gm vless add --panel de --name "$VLESS_NAME" --port "$VLESS_PORT" --network tcp --security none
run_ok "vless link $VLESS_NAME" gm vless link "$VLESS_NAME"
LINK=$(printf '%s' "$LAST_OUT" | grep -m1 '^vless://' || true)
[[ -n $LINK ]] && pass "لینک VLESS ساخته شد" || flunk "لینک VLESS ساخته شد" "خروجی: $(printf '%s' "$LAST_OUT" | tail -3 | tr '\n' ' ')"
VLESS_TAG="out-de-vless-$VLESS_PORT"
run_ok "outbound add (آدرس = IP تونل)" gm outbound add --link "$LINK" --tunnel gre-de --panel iran --tag "$VLESS_TAG"
OUT_ADDR=$(jq -r '.address // .settings.address // empty' "$GM_ETC/xui/outbounds/$VLESS_TAG.json" 2>/dev/null)
[[ $OUT_ADDR == "10.10.0.2" ]] && pass "آدرس outbound با IP تونل جایگزین شد" || flunk "آدرس outbound با IP تونل جایگزین شد" "مقدار: ${OUT_ADDR:-خالی}"
run_ok "route add" gm route add --panel iran --inbound-tag "$TAG" --outbound-tag "$VLESS_TAG" --rule-tag "$RULE_TAG"
run_ok "route check iran" gm route check iran

step "۵. مپینگ و تست زنجیره"
run_ok "map add" gm map add --name map-de-$TUNNEL_PORT --tunnel gre-de --panel iran \
    --inbound "$TAG" --outbound "$VLESS_TAG" --remote-service "$VLESS_PORT" -y
# زنجیره واقعی به یک interface GRE کرنلی نیاز دارد که در container نیست؛
# 10.10.0.2 با mock ساخته می‌شود و هرگز قابل اتصال نیست.
skip "map test (نیازمند GRE واقعی)" "10.10.0.2 با mock ip ساخته می‌شود؛ TCP به آن وصل نمی‌شود"
skip "map all-test (نیازمند GRE واقعی)" "همان دلیل بالا"

step "۶. رفتار تکراری روی پنل واقعی"
# قرارداد پروژه (مثل map add با mapping_exists) رد کردن تکرار با پیام روشن است.
ID_BEFORE=$(jq -r '.id' "$REC")
out=$(gm tunnel add --panel iran --port "$TUNNEL_PORT" --tunnel gre-de \
    --target-address 10.10.0.2 --target-port "$VLESS_PORT" --follow-redirect false 2>&1)
rc=$?
if (( rc != 0 )) && [[ $out == *"قبلاً استفاده شده"* ]]; then
    pass "tunnel add تکراری با پیام روشن رد شد"
else
    flunk "tunnel add تکراری با پیام روشن رد شد" "کد $rc: $(printf '%s' "$out" | tail -3 | tr '\n' ' ')"
fi
ID_AFTER=$(jq -r '.id' "$REC" 2>/dev/null)
[[ $ID_BEFORE == "$ID_AFTER" ]] && pass "inbound تکراری ساخته نشد (همان id)" || flunk "inbound تکراری ساخته نشد" "$ID_BEFORE != $ID_AFTER"
run_ok "route check بعد از افزودن دوباره" gm route check iran

step "۷. پاک‌سازی"
# توجه: اینجا stdin باید همان pipe باشد؛ </dev/null پاسخ تأیید را می‌خورد.
del() { printf 'y\n' | "$ROOT/gre-manager" "$@"; }
[[ -f $REC ]] && pass "رکورد محلی قبل از پاک‌سازی هست" || flunk "رکورد محلی قبل از پاک‌سازی هست" "$REC"
run_ok "map delete" del map delete "map-de-$TUNNEL_PORT"
run_ok "route delete" del route delete --panel iran --rule-tag "$RULE_TAG"
run_ok "outbound delete" del outbound delete "$VLESS_TAG"
run_ok "vless delete" del vless delete "$VLESS_NAME"
run_ok "tunnel delete" del tunnel delete "$TAG"
[[ ! -f $REC ]] && pass "رکورد inbound واقعاً حذف شد" || flunk "رکورد inbound واقعاً حذف شد" "$REC هنوز هست"
run_ok "panel delete iran" del panel delete iran
run_ok "panel delete de" del panel delete de
run_ok "delete gre-de" bash -c "printf '1\ny\n' | '$ROOT/gre-manager' delete gre-de"

step "نتیجه E2E"
printf 'PASS=%d FAIL=%d SKIP=%d\n' "$PASS" "$FAIL" "$SKIP"
(( FAIL == 0 )) && printf '\033[32mE2E موفق بود.\033[0m\n' && exit 0
exit 1
