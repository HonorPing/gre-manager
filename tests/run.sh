#!/usr/bin/env bash
# تست‌های واحد و یکپارچه GRE Tunnel Manager
# اجرا بدون root: ip، iptables، systemctl، ping و sysctl با mock جایگزین می‌شوند.
#
#   bash tests/run.sh
#   bash tests/run.sh --shellcheck     # اجرای shellcheck هم (اگر نصب باشد)
set -uo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
RUN_SHELLCHECK=0
[[ ${1:-} == "--shellcheck" ]] && RUN_SHELLCHECK=1

TMP=$(mktemp -d)
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

export PATH="$ROOT/tests/mockbin:$PATH"
export GM_ETC="$TMP/etc" GM_LOG_DIR="$TMP/log" GM_SYSTEMD_DIR="$TMP/systemd"
export GM_LOCK_FILE="$TMP/lock" GM_SYSCTL_FILE="$TMP/sysctl.conf" GM_BIN_DIR="$TMP/bin"
export GM_ALLOW_NONROOT=1
export MOCK_IP_STATE="$TMP/mock-ip" MOCK_IPT_STATE="$TMP/mock-ipt"
export MOCK_SYSTEM_STATE="$TMP/mock-sys" MOCK_PUBLIC_IP=198.51.100.1
export GM_ALLOC_FILE="$TMP/etc/state/allocations.json"
export MOCK_SSH_STATE="$TMP/mock-ssh"
mkdir -p "$GM_BIN_DIR" "$TMP/remotelib" "$TMP/remoteunit"
ln -sf "$ROOT/gre-manager" "$GM_BIN_DIR/gre-manager"

PASS=0 FAIL=0
FAILED=()
pass() { PASS=$((PASS + 1)); printf '  \033[32mPASS\033[0m %s\n' "$1"; }
flunk() {
    FAIL=$((FAIL + 1)); FAILED+=("$1")
    printf '  \033[31mFAIL\033[0m %s\n' "$1"
    [[ -n ${2:-} ]] && printf '       %s\n' "$2"
}
section() { printf '\n\033[1m%s\033[0m\n' "$1"; }

gm() { "$ROOT/gre-manager" "$@" </dev/null; }

assert_ok() {
    local name=$1; shift
    local out rc
    out=$("$@" 2>&1); rc=$?
    if (( rc == 0 )); then pass "$name"; else flunk "$name" "خروج با کد $rc: $(printf '%s' "$out" | tail -2 | tr '\n' ' ')"; fi
}
assert_fail() {
    local name=$1; shift
    local out rc
    out=$("$@" 2>&1); rc=$?
    if (( rc != 0 )); then pass "$name"; else flunk "$name" "باید شکست می‌خورد ولی با کد 0 تمام شد"; fi
}
assert_eq() {
    local name=$1 want=$2 got=$3
    if [[ $want == "$got" ]]; then pass "$name"; else flunk "$name" "انتظار '$want' دریافت '$got'"; fi
}
assert_contains() {
    local name=$1 hay=$2 needle=$3
    if [[ $hay == *"$needle"* ]]; then pass "$name"; else flunk "$name" "«$needle» پیدا نشد"; fi
}
assert_file() {
    if [[ -f $2 ]]; then pass "$1"; else flunk "$1" "فایل نیست: $2"; fi
}
assert_no_file() {
    if [[ ! -e $2 ]]; then pass "$1"; else flunk "$1" "فایل نباید می‌بود: $2"; fi
}
assert_json() {
    local name=$1 file=$2 filter=$3 want=$4 got
    got=$(jq -r "$filter" "$file" 2>/dev/null)
    assert_eq "$name" "$want" "$got"
}
ipt_count() {
    local n
    n=$(grep -cF -- "$1" "$MOCK_IPT_STATE/rules" 2>/dev/null || true)
    printf '%s' "${n:-0}"
}

# ---------------------------------------------------------------- سینتکس
section "سینتکس و static analysis"
syntax_bad=0
while IFS= read -r f; do
    bash -n "$f" 2>/dev/null || { syntax_bad=$((syntax_bad + 1)); flunk "bash -n $f"; }
done < <(printf '%s\n' "$ROOT"/gre-manager "$ROOT"/*.sh "$ROOT"/core/*.sh "$ROOT"/modules/*.sh "$ROOT"/modules/*/*.sh)
(( syntax_bad == 0 )) && pass "bash -n روی همه اسکریپت‌ها ($(printf '%s\n' "$ROOT"/gre-manager "$ROOT"/*.sh "$ROOT"/core/*.sh "$ROOT"/modules/*.sh "$ROOT"/modules/*/*.sh | wc -l) فایل)"

if (( RUN_SHELLCHECK )); then
    SC=$(command -v shellcheck || true)
    if [[ -n $SC ]]; then
        if out=$("$SC" -x -S error "$ROOT"/gre-manager "$ROOT"/*.sh "$ROOT"/core/*.sh "$ROOT"/modules/*.sh "$ROOT"/modules/*/*.sh 2>&1); then
            pass "shellcheck -S error بدون خطا"
        else
            flunk "shellcheck -S error" "$out"
        fi
    else
        printf '  \033[33mSKIP\033[0m shellcheck نصب نیست\n'
    fi
fi

# ---------------------------------------------------------------- پایه
section "دستورهای پایه"
assert_eq "version با فایل VERSION یکی است" "$(cat "$ROOT/VERSION")" "$(gm version | awk '{print $NF}' | sed 's/^v//')"
out=$(gm --help 2>&1)
assert_contains "help دستور map را نشان می‌دهد" "$out" "map"
assert_contains "help دستور tunnel را نشان می‌دهد" "$out" "tunnel"
assert_ok "settings اجرا می‌شود" gm settings
assert_contains "settings مقدار MTU را نشان می‌دهد" "$(gm settings 2>&1)" "MTU"
assert_json "تنظیمات MTU پیش‌فرض" "$GM_ETC/config.json" '.mtu' "1390"

# ---------------------------------------------------------------- تونل
section "ایجاد تونل"
assert_ok "add gre-de" gm add --name gre-de --remote-ip 203.0.113.9 -y
REC=$GM_ETC/tunnels/gre-de.json
assert_file "رکورد تونل ذخیره شد" "$REC"
assert_json "interface" "$REC" '.interface' "gre-de"
assert_json "زیرشبکه تخصیص‌یافته" "$REC" '.subnet' "10.10.0.0/30"
assert_json "IP تونل ایران" "$REC" '.local_ip' "10.10.0.1"
assert_json "IP تونل خارج" "$REC" '.remote_ip' "10.10.0.2"
assert_json "MTU ذخیره شد" "$REC" '.mtu' "1390"
assert_json "TTL ذخیره شد" "$REC" '.ttl' "64"

IPLOG=$MOCK_IP_STATE/invocations.log
assert_contains "دستور ip link add درست ساخته شد" "$(cat "$IPLOG")" \
    "ip link add gre-de type gre local 198.51.100.1 remote 203.0.113.9 ttl 64 mtu 1390"
assert_contains "آدرس /30 روی interface تنظیم شد" "$(cat "$MOCK_IP_STATE"/addrs/gre-de 2>/dev/null)" "10.10.0.1/30"
assert_contains "مسیر /32 به سمت خارج اضافه شد" "$(cat "$IPLOG")" "ip route replace 10.10.0.2/32 dev gre-de"
assert_eq "دو قاعده iptables برای تونل اضافه شد" "2" "$(ipt_count 'gm-gre:gre-de')"
assert_contains "قاعده پروتکل gre از IP خارجی" "$(cat "$MOCK_IPT_STATE/rules")" "-p gre -s 203.0.113.9"
assert_file "اسکریپت سمت خارجی تولید شد" "$GM_ETC/remote/gre-de-remote.sh"
assert_contains "اسکریپت خارجی IP تونل را دارد" "$(cat "$GM_ETC/remote/gre-de-remote.sh")" "10.10.0.1"

section "تخصیص زیرشبکه و idempotency"
assert_ok "add gre-tr (زیرشبکه دوم)" gm add --name gre-tr --remote-ip 203.0.113.10 -y
assert_json "زیرشبکه دوم متفاوت است" "$GM_ETC/tunnels/gre-tr.json" '.subnet' "10.10.0.4/30"
assert_ok "restart gre-de" gm restart gre-de
assert_eq "قواعد iptables تکراری نشد" "2" "$(ipt_count 'gm-gre:gre-de')"
assert_eq "آدرس فقط یک بار ثبت شد" "1" "$(grep -cF '10.10.0.1/30' "$MOCK_IP_STATE"/addrs/gre-de)"

section "اعتبارسنجی ورودی"
assert_fail "نام نامعتبر رد می‌شود" gm add --name "bad name" --remote-ip 203.0.113.20 -y
assert_fail "نام با دو خط تیره رد می‌شود" gm add --name "gre--bad" --remote-ip 203.0.113.21 -y
assert_fail "IP نامعتبر رد می‌شود" gm add --name gre-bad --remote-ip 999.0.0.1 -y
assert_fail "IP یکسان ایران و خارج رد می‌شود" gm add --name gre-same --remote-ip 198.51.100.1 -y
assert_fail "زیرشبکه تکراری رد می‌شود" gm add --name gre-dup --remote-ip 203.0.113.22 --subnet 10.10.0.0/30 -y
assert_fail "MTU خارج از بازه رد می‌شود" gm add --name gre-mtu --remote-ip 203.0.113.23 --mtu 100 -y

section "تست و حذف"
assert_ok "test gre-de (پینگ mock)" gm test gre-de
assert_ok "delete gre-tr" bash -c 'printf "1\ny\n" | "$1" delete gre-tr' _ "$ROOT/gre-manager"
assert_no_file "رکورد gre-tr حذف شد" "$GM_ETC/tunnels/gre-tr.json"
assert_contains "interface gre-tr حذف شد" "$(cat "$IPLOG")" "ip link del gre-tr"
assert_no_file "interface gre-tr در mock نیست" "$MOCK_IP_STATE/links/gre-tr"
assert_no_file "قاعده iptables gre-tr حذف شد" "$MOCK_IPT_STATE/rules.keep"
out=$(gm list 2>&1)
assert_contains "list فقط gre-de را دارد" "$out" "gre-de"
if [[ $out == *gre-tr* ]]; then flunk "gre-tr در list نیست"; else pass "gre-tr در list نیست"; fi

# ---------------------------------------------------------------- توابع شبکه
section "توابع شبکه"
net_out=$(bash -c "set -uo pipefail; . '$ROOT/core/network.sh'; echo \"\$(ip_to_int 10.10.0.1) \$(int_to_ip 168427521) \$(cidr_mask 30) \$(ip_to_int 255.255.255.255)\"" 2>&1)
assert_eq "ip_to_int / int_to_ip / cidr_mask" "168427521 10.10.0.1 4294967292 4294967295" "$net_out"

# ---------------------------------------------------------------- پشتیبان
section "پشتیبان‌گیری"
assert_ok "backup" gm backup
bcount=$(find "$GM_ETC/backups" -name '*.tar.gz' | wc -l)
assert_eq "یک آرشیو ساخته شد" "1" "$bcount"
bad_json=0
while IFS= read -r f; do jq empty "$f" 2>/dev/null || bad_json=$((bad_json + 1)); done < <(find "$GM_ETC" -name '*.json')
assert_eq "همه فایل‌های JSON معتبرند" "0" "$bad_json"

# ---------------------------------------------------------------- remote-install
section "نصب سمت خارجی (remote-install.sh)"
RI() {
    env GM_REMOTE_LIB="$TMP/remotelib" GM_REMOTE_UNIT_DIR="$TMP/remoteunit" GM_ALLOW_NONROOT=1 \
        bash "$ROOT/remote-install.sh" "$@"
}
assert_fail "IP نامعتبر رد می‌شود" RI --name gre-de --iran-ip 1.2.3.999 --iran-gre 10.10.0.1 --foreign-gre 10.10.0.2
assert_fail "بدون نام رد می‌شود" RI --iran-ip 203.0.113.5 --iran-gre 10.10.0.1 --foreign-gre 10.10.0.2
assert_ok "نصب سمت خارجی" RI --name gre-de --iran-ip 203.0.113.5 --iran-gre 10.10.0.1 --foreign-gre 10.10.0.2
RSCRIPT=$TMP/remotelib/gre-de-remote.sh
assert_file "اسکریپت پایدار ساخته شد" "$RSCRIPT"
assert_contains "interface سمت خارج gir-de است" "$(cat "$RSCRIPT")" "IFACE='gir-de'"
assert_contains "دستور GRE سمت خارج اجرا شد" "$(cat "$IPLOG")" \
    "ip link add gir-de type gre local 198.51.100.1 remote 203.0.113.5 ttl 64 mtu 1390"
assert_eq "قواعد سمت خارج اضافه شد" "2" "$(ipt_count 'gm-gre:gre-de:remote')"
assert_ok "اجرای دوباره (idempotent)" RI --name gre-de --iran-ip 203.0.113.5 --iran-gre 10.10.0.1 --foreign-gre 10.10.0.2
assert_eq "اجرای دوباره قاعده تکراری نساخت" "2" "$(ipt_count 'gm-gre:gre-de:remote')"
assert_ok "وضعیت سمت خارج" RI --name gre-de --status
assert_ok "خاموش کردن" RI --name gre-de --down
assert_no_file "interface سمت خارج حذف شد" "$MOCK_IP_STATE/links/gir-de"
assert_fail "status بعد از down شکست می‌خورد" RI --name gre-de --status
assert_ok "حذف کامل" RI --name gre-de --uninstall
assert_no_file "اسکریپت سمت خارج پاک شد" "$RSCRIPT"

# ---------------------------------------------------------------- چندسروری
section "رجیستری سرورها"
assert_ok "server add iran-1 (ایران، همین میزبان)" gm server add --id iran-1 --role iran --public-ip 198.51.100.1
assert_ok "server add de-1 (خارج)" gm server add --id de-1 --role foreign --public-ip 203.0.113.9
assert_ok "server add fr-1 با SSH" gm server add --id fr-1 --role foreign --public-ip 192.0.2.77 \
    --ssh-host 192.0.2.77 --ssh-user root --ssh-port 22
SRV=$GM_ETC/servers/iran-1.json
assert_file "رکورد سرور ذخیره شد" "$SRV"
assert_json "نقش سرور" "$SRV" '.role' "iran"
assert_json "IP عمومی سرور" "$SRV" '.public_ip' "198.51.100.1"
assert_json "SSH برای fr-1 فعال شد" "$GM_ETC/servers/fr-1.json" '.ssh.enabled' "true"
assert_json "SSH برای de-1 خاموش است" "$GM_ETC/servers/de-1.json" '.ssh.enabled' "false"
assert_fail "نقش نامعتبر رد می‌شود" gm server add --id bad-1 --role moon --public-ip 203.0.113.30
assert_fail "شناسه تکراری رد می‌شود" gm server add --id iran-1 --role iran --public-ip 203.0.113.31
assert_fail "IP عمومی نامعتبر رد می‌شود" gm server add --id bad-2 --role foreign --public-ip 999.1.1.1
assert_contains "server list سرورها را نشان می‌دهد" "$(gm server list 2>&1)" "de-1"
assert_contains "server list --role فقط خارجی‌ها" "$(gm server list --role foreign 2>&1 | grep -c 'iran-1' || true)" "0"
assert_ok "server probe سرور محلی" gm server probe iran-1
assert_json "وضعیت سرور محلی = local" "$SRV" '.status' "local"
assert_ok "server edit یادداشت" gm server edit de-1 --notes "test-foreign"
assert_json "یادداشت ذخیره شد" "$GM_ETC/servers/de-1.json" '.notes' "test-foreign"
assert_ok "server show" gm server show de-1

section "مهاجرت به schema 2"
assert_json "gre-de قبل از مهاجرت schema ندارد" "$REC" '.schema_version' "null"
assert_ok "migrate --dry-run" gm migrate --dry-run
assert_json "dry-run چیزی را تغییر نداد" "$REC" '.schema_version' "null"
assert_ok "migrate" gm migrate --yes
assert_json "schema_version = 2" "$REC" '.schema_version' "2"
assert_json "سرور ایران به رکورد اضافه شد" "$REC" '.server_iran' "iran-1"
assert_json "سرور خارج به رکورد اضافه شد" "$REC" '.server_foreign' "de-1"
assert_json "interface_foreign پر شد" "$REC" '.interface_foreign' "gir-de"
assert_json "فیلد قدیمی local_ip حفظ شد" "$REC" '.local_ip' "10.10.0.1"
assert_json "فیلد قدیمی subnet حفظ شد" "$REC" '.subnet' "10.10.0.0/30"
bcount=$(find "$GM_ETC/backups" -name '*.tar.gz' | wc -l)
assert_eq "قبل از مهاجرت بکاپ گرفته شد" "2" "$bcount"
assert_ok "migrate دوباره (idempotent)" gm migrate --yes
assert_contains "پیام idempotent" "$(gm migrate --yes 2>&1)" "schema 2"

section "تونل چندسروری (۱ ایران، چند خارج)"
assert_ok "mtunnel create gre-a (de-1)" gm mtunnel create --name gre-a --iran iran-1 --foreign de-1 -y
MTA=$GM_ETC/tunnels/gre-a.json
assert_json "سرور ایران تونل" "$MTA" '.server_iran' "iran-1"
assert_json "سرور خارج تونل" "$MTA" '.server_foreign' "de-1"
assert_json "interface سمت خارج" "$MTA" '.interface_foreign' "gf-a"
assert_json "زیرشبکه بعدی آزاد" "$MTA" '.subnet' "10.10.0.4/30"
assert_contains "زیرشبکه در دفتر تخصیص ثبت شد" "$(cat "$GM_ALLOC_FILE")" '"server_foreign": "de-1"'
assert_contains "GRE سمت ایران ساخته شد" "$(cat "$IPLOG")" "ip link add gre-a type gre local 198.51.100.1 remote 203.0.113.9"
assert_ok "mtunnel create gre-b (fr-1)" gm mtunnel create --name gre-b --iran iran-1 --foreign fr-1 -y
assert_json "زیرشبکه gre-b" "$GM_ETC/tunnels/gre-b.json" '.subnet' "10.10.0.8/30"
assert_ok "mtunnel create gre-c با زیرشبکه دستی" gm mtunnel create --name gre-c --iran iran-1 --foreign de-1 --subnet 10.10.0.100/30 -y
assert_json "زیرشبکه دستی نرمال شد" "$GM_ETC/tunnels/gre-c.json" '.subnet' "10.10.0.100/30"
assert_eq "همه زیرشبکه‌ها در دفتر یکتا هستند" "true" \
    "$(jq -r '.allocations|to_entries|map(.value.subnet)|(.|length) == ((.|unique)|length)' "$GM_ALLOC_FILE")"
assert_fail "زیرشبکه تکراری بین دو سرور رد می‌شود" gm mtunnel create --name gre-dup2 --iran iran-1 --foreign de-1 --subnet 10.10.0.0/30 -y
assert_fail "سرور ثبت‌نشده رد می‌شود" gm mtunnel create --name gre-nosrv --iran iran-1 --foreign de-9 -y
assert_fail "نقش اشتباه سرور رد می‌شود" gm mtunnel create --name gre-wrong --iran de-1 --foreign fr-1 -y
assert_fail "interface تکراری رد می‌شود" gm mtunnel create --name gre-ifd --iran iran-1 --foreign de-1 --interface gre-a -y

section "چند ایران / چند خارج"
assert_ok "server add iran-2" gm server add --id iran-2 --role iran --public-ip 203.0.113.50
assert_ok "mtunnel create gre-x روی iran-2" gm mtunnel create --name gre-x --iran iran-2 --foreign de-1 -y
assert_json "تونل iran-2 محلی اجرا نمی‌شود" "$GM_ETC/tunnels/gre-x.json" '.managed_locally' "false"
assert_no_file "برای تونل غیرمحلی interface ساخته نشد" "$MOCK_IP_STATE/links/gre-x"
assert_fail "start روی تونل غیرمحلی رد می‌شود" gm mtunnel start gre-x
assert_fail "delete سرور در حال استفاده رد می‌شود" gm server delete de-1
assert_ok "server delete --force" gm server delete iran-2 --force
assert_file "رکورد تونل با حذف سرور پاک نمی‌شود" "$GM_ETC/tunnels/gre-x.json"
assert_ok "server add ne-1" gm server add --id ne-1 --role foreign --public-ip 192.0.2.90
assert_ok "server delete -y بدون ارجاع" gm server delete ne-1 -y
assert_no_file "سرور حذف شد" "$GM_ETC/servers/ne-1.json"

section "فهرست، توپولوژی و وضعیت"
LISTOUT=$(gm mtunnel list 2>&1)
assert_contains "list تونل چندسروری gre-a" "$LISTOUT" "gre-a"
assert_contains "list ستون ایران" "$LISTOUT" "iran-1"
FILTERED=$(gm mtunnel list --foreign fr-1 2>&1)
assert_contains "فیلتر --foreign gre-b" "$FILTERED" "gre-b"
if [[ $FILTERED == *gre-a* ]]; then flunk "فیلتر --foreign gre-a را نشان نداد"; else pass "فیلتر --foreign gre-a را نشان نمی‌دهد"; fi
TOPO=$(gm topology 2>&1)
assert_contains "توپولوژی سرور ایران" "$TOPO" "iran-1"
assert_contains "توپولوژی مسیر تونل" "$TOPO" "gre-a → de-1"
assert_contains "توپولوژی سرور خارج" "$TOPO" "de-1"
assert_ok "mtunnel show gre-a" gm mtunnel show gre-a
assert_ok "mtunnel status gre-a" gm mtunnel status gre-a
assert_ok "mtunnel test gre-a (پینگ mock)" gm mtunnel test gre-a

section "ری‌استارت و حذف فقط همان تونل"
restart_before=$(grep -cF 'gre-b' "$IPLOG" || true)
assert_ok "mtunnel restart gre-a" gm mtunnel restart gre-a
restart_after=$(grep -cF 'gre-b' "$IPLOG" || true)
assert_eq "ری‌استارت gre-a به gre-b دست نزد" "$restart_before" "$restart_after"
assert_ok "mtunnel stop gre-a" gm mtunnel stop gre-a
assert_no_file "interface gre-a پایین آمد" "$MOCK_IP_STATE/links/gre-a"
assert_file "interface gre-b دست‌نخورده ماند" "$MOCK_IP_STATE/links/gre-b"
assert_ok "mtunnel start gre-a" gm mtunnel start gre-a
assert_ok "mtunnel delete gre-c -y" gm mtunnel delete gre-c -y
assert_no_file "رکورد gre-c حذف شد" "$GM_ETC/tunnels/gre-c.json"
assert_json "زیرشبکه gre-c آزاد شد" "$GM_ALLOC_FILE" '.allocations|has("gre-c")' "false"
assert_file "رکورد gre-a دست‌نخورده" "$MTA"
assert_file "interface gre-a دست‌نخورده" "$MOCK_IP_STATE/links/gre-a"
assert_file "interface gre-b دست‌نخورده" "$MOCK_IP_STATE/links/gre-b"
assert_ok "ساخت دوباره gre-c با همان زیرشبکه" gm mtunnel create --name gre-c --iran iran-1 --foreign de-1 --subnet 10.10.0.100/30 -y
assert_ok "حذف دوباره gre-c" gm mtunnel delete gre-c -y

section "اجرای سمت خارجی روی سرور خارجی (SSH)"
assert_ok "mtunnel deploy gre-b روی fr-1" gm mtunnel deploy gre-b -y
SSHLOG="$MOCK_SSH_STATE/log"
assert_file "فراخوانی ssh ثبت شد" "$SSHLOG"
assert_contains "ssh به میزبان خارجی" "$(cat "$SSHLOG")" "root@192.0.2.77"
assert_contains "اسکریپت از stdin اجرا شد" "$(tail -1 "$SSHLOG")" "bash -s"
assert_contains "اسکریپت سمت خارجی در stdin ارسال شد" "$(cat "$MOCK_SSH_STATE/stdin.last" 2>/dev/null)" "IFACE="
assert_fail "deploy روی سرور بدون SSH شکست می‌خورد" gm mtunnel deploy gre-a -y

# ---------------------------------------------------------------- سیستم به‌روزرسانی
section "سیستم به‌روزرسانی: بررسی نسخه و تأیید نصب"

UPD="$TMP/upd"
mkdir -p "$UPD/lib/core" "$UPD/bin" "$UPD/etc/tunnels" "$UPD/web/dist/server" "$UPD/web/dist/client/assets" \
    "$UPD/src/core" "$UPD/src/web" "$UPD/log"
printf '1.0.0\n' >"$UPD/lib/VERSION"
printf '#!/usr/bin/env bash\nprintf "1.0.0\\n"\n' >"$UPD/bin/gre-manager"
chmod +x "$UPD/bin/gre-manager"
printf 'core-old\n' >"$UPD/lib/core/common.sh"
printf '1.0.0\n' >"$UPD/web/dist/server/VERSION"
printf '1.0.0\n' >"$UPD/web/dist/client/VERSION"
printf '{"version":"1.0.0","id":"old0","built_at":"2024-01-01T00:00:00Z"}\n' >"$UPD/web/dist/client/build.json"
printf '<script type="module" src="/assets/old.js"></script>\n' >"$UPD/web/dist/client/index.html"
printf 'x\n' >"$UPD/web/dist/client/assets/old.js"
printf 'info:\n  version: 1.0.0\n' >"$UPD/web/openapi.yaml"
printf '{"version":1,"allocations":{}}\n' >"$UPD/etc/tunnels/gre-a.json"

# بستهٔ جدید (9.9.9)
printf '9.9.9\n' >"$UPD/src/VERSION"
printf '#!/usr/bin/env bash\n# installer\n' >"$UPD/src/install.sh"
printf 'core-new\n' >"$UPD/src/core/common.sh"
mkdir -p "$UPD/src/web"
printf 'info:\n  version: 9.9.9\n' >"$UPD/src/web/openapi.yaml"
printf '9.9.9\n' >"$UPD/src/web/version-stamp"
tar -czf "$UPD/pkg.tar.gz" -C "$UPD" src

# نصب‌کنندهٔ تست: بسته را واقعاً روی درخت نصب کپی می‌کند
cat >"$UPD/good-install.sh" <<'EOS'
set -eu
SRC=$1 WANT=$2
cp "$SRC/VERSION" "$LIB_DIR/VERSION"
mkdir -p "$LIB_DIR/core"
cp "$SRC"/core/*.sh "$LIB_DIR/core/"
cp "$SRC/install.sh" "$LIB_DIR/install.sh"
mkdir -p "$WEB_DIR/dist/server" "$WEB_DIR/dist/client/assets"
printf '%s\n' "$WANT" >"$WEB_DIR/dist/server/VERSION"
printf '%s\n' "$WANT" >"$WEB_DIR/dist/client/VERSION"
printf '{"version":"%s","id":"new1","built_at":"2026-01-01T00:00:00Z"}\n' "$WANT" >"$WEB_DIR/dist/client/build.json"
printf '<script type="module" src="/assets/new.js"></script>\n' >"$WEB_DIR/dist/client/index.html"
printf 'x\n' >"$WEB_DIR/dist/client/assets/new.js"
printf 'info:\n  version: %s\n' "$WANT" >"$WEB_DIR/openapi.yaml"
EOS

# نصب‌کنندهٔ ناقص: فقط CLI را عوض می‌کند و پنل را جا می‌گذارد
cat >"$UPD/half-install.sh" <<'EOS'
set -eu
SRC=$1 WANT=$2
printf '%s\n' "$WANT" >"$LIB_DIR/VERSION"
cp "$SRC"/core/*.sh "$LIB_DIR/core/"
EOS

run_update() {
    local out rc
    out=$(LIB_DIR="$UPD/lib" BIN_DIR="$UPD/bin" ETC_DIR="$UPD/etc" LOG_DIR="$UPD/log" WEB_DIR="$UPD/web" \
        GM_ALLOW_NONROOT=1 GM_UPDATE_VERSION_URL="file://$UPD/latest" GM_UPDATE_TARBALL="file://$UPD/pkg.tar.gz" \
        GM_UPDATE_INSTALL_CMD=${1:-} bash "$ROOT/update.sh" 2>&1)
    rc=$?
    LAST_OUT=$out
    return $rc
}

printf '9.9.9\n' >"$UPD/latest"
LIB_DIR="$UPD/lib" BIN_DIR="$UPD/bin" WEB_DIR="$UPD/web" GM_UPDATE_VERSION_URL="file://$UPD/latest" \
    bash "$ROOT/update.sh" --check >/dev/null 2>&1
assert_eq "بررسی نسخه: نسخهٔ جدید کد 10 می‌دهد" "10" "$?"

printf '1.0.0\n' >"$UPD/latest"
LIB_DIR="$UPD/lib" BIN_DIR="$UPD/bin" WEB_DIR="$UPD/web" GM_UPDATE_VERSION_URL="file://$UPD/latest" \
    bash "$ROOT/update.sh" --check >/dev/null 2>&1
assert_eq "بررسی نسخه: به‌روز بودن کد 0 می‌دهد" "0" "$?"

LIB_DIR="$UPD/lib" BIN_DIR="$UPD/bin" WEB_DIR="$UPD/web" GM_UPDATE_VERSION_URL="file://$UPD/missing" \
    bash "$ROOT/update.sh" --check >"$UPD/check-offline.txt" 2>&1
assert_eq "بررسی نسخه بدون شبکه کد 2 می‌دهد" "2" "$?"
assert_contains "بدون شبکه: وضعیت Check failed اعلام می‌شود" "$(cat "$UPD/check-offline.txt")" "Version check failed"
if grep -q "Latest:" "$UPD/check-offline.txt"; then
    flunk "بدون شبکه هیچ Latest جعلی نمایش داده نمی‌شود" "خط Latest: چاپ شد"
else
    pass "بدون شبکه هیچ Latest جعلی نمایش داده نمی‌شود"
fi

LIB_DIR="$UPD/lib" BIN_DIR="$UPD/bin" WEB_DIR="$UPD/web" GM_UPDATE_VERSION_URL="file://$UPD/missing" \
    bash "$ROOT/update.sh" --check --json >"$UPD/check.json" 2>/dev/null
assert_contains "خروجی JSON وضعیت failed دارد" "$(cat "$UPD/check.json")" '"check":"failed"'
assert_contains "خروجی JSON نسخهٔ نصب‌شده را دارد" "$(cat "$UPD/check.json")" '"installed":"1.0.0"'

# نصب نصفه‌کاره باید شکست بخورد، وضعیت failed ثبت شود و نسخهٔ قبلی برگردد
run_update "$UPD/half-install.sh"
rc=$?
if (( rc != 0 )); then pass "نصب ناقص به‌عنوان شکست گزارش می‌شود"; else flunk "نصب ناقص به‌عنوان شکست گزارش می‌شود"; fi
assert_contains "خطای تأیید نام جزء گم‌شده را می‌آورد" "$LAST_OUT" "web_frontend"
assert_eq "به‌روزرسانی ناموفق در update.json ثبت شد" "failed" "$(sed -n 's/.*"result":"\([^"]*\)".*/\1/p' "$UPD/etc/web/update.json")"
assert_eq "نسخهٔ پنل بعد از شکست دست‌نخورده ماند" "1.0.0" "$(head -1 "$UPD/web/dist/server/VERSION")"

# نصب کامل باید تأیید و موفقیت واقعی گزارش شود
printf '9.9.9\n' >"$UPD/latest"
run_update "$UPD/good-install.sh"
rc=$?
if (( rc == 0 )); then pass "به‌روزرسانی کامل موفق گزارش می‌شود"; else flunk "به‌روزرسانی کامل موفق گزارش می‌شود" "$(printf '%s' "$LAST_OUT" | tail -3 | tr '\n' ' ')"; fi
assert_eq "CLI روی نسخهٔ جدید است" "9.9.9" "$(head -1 "$UPD/lib/VERSION")"
assert_eq "بک‌اند پنل روی نسخهٔ جدید است" "9.9.9" "$(head -1 "$UPD/web/dist/server/VERSION")"
assert_eq "فرانت پنل روی نسخهٔ جدید است" "9.9.9" "$(head -1 "$UPD/web/dist/client/VERSION")"
assert_eq "API schema روی نسخهٔ جدید است" "9.9.9" "$(sed -n 's/^[[:space:]]*version:[[:space:]]*//p' "$UPD/web/openapi.yaml" | head -1)"
assert_eq "core هم‌نسخه شد" "core-new" "$(cat "$UPD/lib/core/common.sh")"
assert_eq "موفقیت در update.json ثبت شد" "success" "$(sed -n 's/.*"result":"\([^"]*\)".*/\1/p' "$UPD/etc/web/update.json")"
assert_file "داده‌های تونل‌ها دست‌نخورده ماند" "$UPD/etc/tunnels/gre-a.json"

# ---------------------------------------------------------------- نتیجه
section "نتیجه"
printf 'PASS=%d FAIL=%d\n' "$PASS" "$FAIL"
if (( FAIL )); then
    printf '\nتست‌های ناموفق:\n'
    printf '  - %s\n' "${FAILED[@]}"
    exit 1
fi
printf '\033[32mهمه تست‌ها موفق بودند.\033[0m\n'
