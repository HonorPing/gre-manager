#!/usr/bin/env bash
# GRE Tunnel Manager - توابع شبکه

ip_to_int() {
    local a b c d
    IFS=. read -r a b c d <<<"$1"
    printf '%s' $(( (10#$a << 24) | (10#$b << 16) | (10#$c << 8) | 10#$d ))
}

int_to_ip() {
    local n=$1
    printf '%d.%d.%d.%d' $(( (n >> 24) & 255 )) $(( (n >> 16) & 255 )) $(( (n >> 8) & 255 )) $(( n & 255 ))
}

cidr_mask() { printf '%s' $(( 0xFFFFFFFF << (32 - $1) & 0xFFFFFFFF )); }

# آیا ip داخل cidr است؟
ip_in_cidr() {
    local ip=$1 cidr=$2
    local net=${cidr%/*} bits=${cidr#*/}
    local m; m=$(cidr_mask "$bits")
    local a b
    a=$(( $(ip_to_int "$ip") & m ))
    b=$(( $(ip_to_int "$net") & m ))
    (( a == b ))
}

# آیا دو شبکه همپوشانی دارند؟
cidr_overlap() {
    local a=$1 b=$2
    local am bm
    am=$(cidr_mask "${a#*/}")
    bm=$(cidr_mask "${b#*/}")
    local an bn
    an=$(( $(ip_to_int "${a%/*}") & am ))
    bn=$(( $(ip_to_int "${b%/*}") & bm ))
    local aend=$(( an | (~am & 0xFFFFFFFF) ))
    local bend=$(( bn | (~bm & 0xFFFFFFFF) ))
    (( an <= bend && bn <= aend ))
}

iface_exists() { ip link show dev "$1" >/dev/null 2>&1; }

iface_is_up() {
    [[ $(cat "/sys/class/net/$1/operstate" 2>/dev/null) == up ]]
}

iface_has_ip() {
    ip -4 addr show dev "$1" 2>/dev/null | grep -qF "inet $2/"
}

iface_ip() {
    ip -4 -o addr show dev "$1" 2>/dev/null | awk '{print $4}' | head -1
}

iface_mtu() {
    cat "/sys/class/net/$1/mtu" 2>/dev/null
}

# تشخیص IP عمومی محلی؛ ابتدا از مسیر خروجی و سپس از اینترفیس پیش‌فرض
detect_local_ip() {
    local target=${1:-1.1.1.1} ip=""
    ip=$(ip -4 route get "$target" 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}')
    if [[ -z $ip ]]; then
        ip=$(ip -4 -o addr show scope global 2>/dev/null | awk 'NR==1{split($4,a,"/"); print a[1]}')
    fi
    printf '%s' "$ip"
}

default_iface() {
    ip -4 route show default 2>/dev/null | awk '{print $5; exit}'
}

# همه شبکه‌های موجود روی سیستم (برای تشخیص تداخل)
system_networks() {
    {
        ip -4 -o addr show 2>/dev/null | awk '{print $4}'
        ip -4 route show 2>/dev/null | awk '/\//{print $1}'
    } | grep -E '^[0-9]' | sort -u
}

ping_host() {
    local host=$1 count=${2:-$(config_get ping_count 3)} timeout=${3:-2}
    ping -c "$count" -W "$timeout" -q "$host" >/dev/null 2>&1
}

ping_rtt() {
    local host=$1
    ping -c 2 -W 2 "$host" 2>/dev/null | awk -F'/' '/rtt|round-trip/{print $5" ms"}' | head -1
}

# بررسی MTU با بسته‌های غیرقابل تکه‌شدن (28 بایت سرآیند IP+ICMP)
mtu_check() {
    local host=$1 mtu=$2
    local size=$(( mtu - 28 ))
    (( size < 1 )) && return 1
    ping -c 2 -W 2 -M "do" -s "$size" "$host" >/dev/null 2>&1
}

port_listening() {
    local port=$1
    if have_cmd ss; then
        ss -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]$port\$"
    else
        return 1
    fi
}

# اتصال TCP ساده بدون نیاز به nc
tcp_probe() {
    local host=$1 port=$2 timeout=${3:-3}
    timeout "$timeout" bash -c "exec 3<>/dev/tcp/$host/$port" 2>/dev/null
}

service_active() {
    local unit=$1
    systemd_available || return 1
    systemctl is-active --quiet "$unit"
}

iface_rx_tx() {
    local iface=$1
    local rx tx
    rx=$(cat "/sys/class/net/$iface/statistics/rx_bytes" 2>/dev/null || echo 0)
    tx=$(cat "/sys/class/net/$iface/statistics/tx_bytes" 2>/dev/null || echo 0)
    printf '%s %s' "$rx" "$tx"
}

# تنظیم rp_filter روی interface و همه (loose mode = 2)
set_rp_filter_loose() {
    local iface=$1
    sysctl -w "net.ipv4.conf.${iface}.rp_filter=2" >/dev/null 2>&1 || true
    sysctl -w "net.ipv4.conf.all.rp_filter=2" >/dev/null 2>&1 || true
    persist_sysctl "net.ipv4.conf.${iface}.rp_filter=2"
    persist_sysctl "net.ipv4.conf.all.rp_filter=2"
}

persist_sysctl() {
    local line=$1
    [[ -d /etc/sysctl.d ]] || return 0
    if [[ -f $GM_SYSCTL_FILE ]] && grep -qxF "$line" "$GM_SYSCTL_FILE"; then
        return 0
    fi
    {
        [[ -f $GM_SYSCTL_FILE ]] || echo "# managed by gre-manager"
        printf '%s\n' "$line"
    } >>"$GM_SYSCTL_FILE"
}

ip_forward_enabled() {
    [[ $(sysctl -n net.ipv4.ip_forward 2>/dev/null) == 1 ]]
}

enable_ip_forward() {
    sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || return 1
    persist_sysctl "net.ipv4.ip_forward=1"
}

wait_for_ping() {
    local host=$1 tries=${2:-5} i
    for ((i = 1; i <= tries; i++)); do
        ping_host "$host" 1 1 && return 0
        sleep 1
    done
    return 1
}
