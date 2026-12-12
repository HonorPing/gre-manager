#!/usr/bin/env bash
# GRE Tunnel Manager - رجیستری سرورها (ایران/خارج) و اجرای کنترل‌شده روی سرور خارجی

server_usage() {
    cat <<'EOF'
استفاده: gre-manager server <زیردستور> [گزینه‌ها]

  add        ثبت سرور جدید
             --id <id> --role iran|foreign --public-ip <ip>
             [--name <alias>] [--os <name>] [--os-version <v>] [--notes <text>]
             [--ssh-host <host>] [--ssh-port <port>] [--ssh-user <user>]
             [--ssh-key <path>] [--ssh|--no-ssh]
  list       فهرست سرورها [--role iran|foreign]
  show       جزئیات یک سرور: server show <id>
  edit       ویرایش سرور: server edit <id> [همان گزینه‌های add] (بدون گزینه = پرسش تعاملی)
  probe      بررسی وضعیت/سیستم‌عامل سرور: server probe <id>
  delete     حذف سرور: server delete <id> [--force]

نمونه:
  gre-manager server add --id iran-1 --role iran --public-ip 203.0.113.5
  gre-manager server add --id de-1 --role foreign --public-ip 198.51.100.9 \
      --ssh-host 198.51.100.9 --ssh-user root --ssh-key /root/.ssh/id_ed25519
EOF
}

server_path() { printf '%s/%s.json' "$GM_SERVER_DIR" "$1"; }
server_exists() { [[ -f $(server_path "$1") ]]; }
server_load() { db_require_json "$(server_path "$1")"; jq . "$(server_path "$1")"; }
server_field() { db_get "$(server_path "$1")" "$2" "${3-}"; }

server_save() {
    local id=$1
    v_name "$id" || return 1
    save_stdin_to "$(server_path "$id")" 600
}

server_delete_file() { rm -f "$(server_path "$1")"; }

server_list() {
    local f
    for f in "$GM_SERVER_DIR"/*.json; do
        [[ -e $f ]] || continue
        basename "$f" .json
    done | sort
}

server_count() {
    local n=0 f
    for f in "$GM_SERVER_DIR"/*.json; do [[ -e $f ]] && ((n++)); done
    echo "$n"
}

server_list_role() {
    local role=$1 id
    while read -r id; do
        [[ -n $id ]] || continue
        [[ $(server_field "$id" role) == "$role" ]] && printf '%s\n' "$id"
    done < <(server_list)
}

server_public_ip() { server_field "$1" public_ip; }
server_role() { server_field "$1" role; }
server_ssh_enabled() { [[ $(server_field "$1" ssh.enabled 0) == true ]]; }

server_role_ok() { [[ $1 == iran || $1 == foreign ]]; }

server_by_public_ip() {
    local ip=$1 id
    while read -r id; do
        [[ -n $id ]] || continue
        [[ $(server_field "$id" public_ip) == "$ip" ]] && { printf '%s' "$id"; return 0; }
    done < <(server_list)
    return 1
}

# شناسه پیشنهادی از نقش و IP
server_suggest_id() {
    local role=$1 ip=$2 prefix base n=1 cand
    case $role in
        iran) prefix=ir ;;
        *) prefix=fo ;;
    esac
    base="$prefix-${ip//./-}"
    base=${base:0:18}
    cand=$base
    while server_exists "$cand"; do
        n=$((n + 1))
        cand="${base}-${n}"
        [[ ${#cand} -le 20 ]] || cand="${base:0:17}${n}"
    done
    printf '%s' "$cand"
}

server_resolve() {
    local id=$1
    [[ -n $id ]] || die "شناسه سرور لازم است."
    server_exists "$id" || die "سرور $id ثبت نشده است. با 'gre-manager server add' اضافه کنید."
    printf '%s' "$id"
}

server_require_role() {
    local id=$1 want=$2 have
    have=$(server_role "$id")
    [[ $have == "$want" ]] || die "سرور $id نقش '$have' دارد، نه '$want'."
}

# شناسه سرورهای ایران که در تونل‌ها ارجاع داده شده‌اند
server_referencing_tunnels() {
    local id=$1 name
    while read -r name; do
        [[ -n $name ]] || continue
        local a b
        a=$(tunnel_field "$name" server_iran "")
        b=$(tunnel_field "$name" server_foreign "")
        [[ $a == "$id" || $b == "$id" ]] && printf '%s\n' "$name"
    done < <(tunnel_list)
}

# ---------- ثبت و ویرایش ----------

# server_record <id> <role> <public_ip> [alias] [os] [os_ver] [notes]
server_record() {
    local id=$1 role=$2 ip=$3 alias=${4-} os=${5-} osver=${6-} notes=${7-}
    local now; now=$(now_ts)
    [[ -n $alias ]] || alias=$id
    jq -n --arg id "$id" --arg name "$alias" --arg role "$role" --arg ip "$ip" \
        --arg os "$os" --arg osver "$osver" --arg notes "$notes" --arg ts "$now" \
        '{id:$id, name:$name, role:$role, public_ip:$ip,
          os:(if $os=="" then null else $os end),
          os_version:(if $osver=="" then null else $osver end),
          status:"unknown", status_checked_at:null,
          ssh:{enabled:false, host:"", port:22, user:"root", key:""},
          notes:$notes, schema_version:2, created_at:$ts, updated_at:$ts}'
}

# server_ensure_for_ip <iran|foreign> <ip>  -> شناسه (بدون خروجی اضافه)
server_ensure_for_ip() {
    local role=$1 ip=$2 id
    if id=$(server_by_public_ip "$ip"); then
        printf '%s' "$id"
        return 0
    fi
    id=$(server_suggest_id "$role" "$ip")
    server_record "$id" "$role" "$ip" | server_save "$id" || return 1
    log_info "server registered: $id ($role $ip)"
    printf '%s' "$id"
}

server_add() {
    local id="" role="" ip="" alias="" os="" osver="" notes="" ssh_mode=""
    local ssh_host="" ssh_port=22 ssh_user="root" ssh_key=""
    while (( $# )); do
        case $1 in
            --id|--name-id) id=${2-}; shift 2 ;;
            --role) role=${2-}; shift 2 ;;
            --public-ip|--ip) ip=${2-}; shift 2 ;;
            --alias) alias=${2-}; shift 2 ;;
            --os) os=${2-}; shift 2 ;;
            --os-version) osver=${2-}; shift 2 ;;
            --notes) notes=${2-}; shift 2 ;;
            --ssh-host) ssh_host=${2-}; shift 2 ;;
            --ssh-port) ssh_port=${2-}; shift 2 ;;
            --ssh-user) ssh_user=${2-}; shift 2 ;;
            --ssh-key) ssh_key=${2-}; shift 2 ;;
            --ssh) ssh_mode=yes; shift ;;
            --no-ssh) ssh_mode=no; shift ;;
            -h|--help) server_usage; return 0 ;;
            *) die "گزینه ناشناخته در server add: $1" ;;
        esac
    done
    need_root
    ensure_dirs
    server_role_ok "$role" || die "نقش سرور باید iran یا foreign باشد."
    [[ -n $ip ]] || die "IP عمومی سرور لازم است (--public-ip)."
    v_ipv4 "$ip" || die "IP عمومی نامعتبر است: $ip"
    [[ -n $id ]] || id=$(server_suggest_id "$role" "$ip")
    v_name "$id" || die "شناسه سرور نامعتبر است: $id"
    server_exists "$id" && die "سرور $id از قبل ثبت شده است."
    if [[ -n $ssh_host ]]; then
        v_host "$ssh_host" || die "آدرس SSH نامعتبر است: $ssh_host"
        ssh_mode=${ssh_mode:-yes}
    fi
    v_port "$ssh_port" || die "پورت SSH نامعتبر است: $ssh_port"
    [[ -n $ssh_user && $ssh_user =~ ^[A-Za-z0-9._-]+$ ]] || die "کاربر SSH نامعتبر است."
    if [[ -n $ssh_key ]]; then
        [[ $ssh_key == /* ]] || die "مسیر کلید SSH باید مطلق باشد."
        [[ -r $ssh_key ]] || warn "کلید SSH خوانده نشد: $ssh_key"
        ssh_mode=${ssh_mode:-yes}
    fi
    [[ $ssh_mode == yes ]] && [[ -z $ssh_host ]] && ssh_host=$ip

    gm_lock || die "قفل در دسترس نیست."
    local rec
    rec=$(server_record "$id" "$role" "$ip" "$alias" "$os" "$osver" "$notes" | jq \
        --arg h "$ssh_host" --argjson p "$ssh_port" --arg u "$ssh_user" --arg k "$ssh_key" \
        --argjson en "$([[ ${ssh_mode:-no} == yes ]] && echo true || echo false)" \
        '.ssh = {enabled:$en, host:$h, port:$p, user:$u, key:$k}')
    printf '%s' "$rec" | server_save "$id" || { gm_unlock; die "ذخیره سرور ناموفق بود."; }
    gm_unlock
    log_audit "server added: $id ($role $ip)"
    ok "سرور $id ثبت شد ($role، $ip)."
}

server_edit() {
    local id=${1-}; shift || true
    server_resolve "$id" >/dev/null
    need_root
    local ip role alias os osver notes ssh_host ssh_port ssh_user ssh_key
    ip=$(server_public_ip "$id")
    role=$(server_role "$id")
    alias=$(server_field "$id" name "$id")
    os=$(server_field "$id" os "")
    osver=$(server_field "$id" os_version "")
    notes=$(server_field "$id" notes "")
    ssh_host=$(server_field "$id" ssh.host "")
    ssh_port=$(server_field "$id" ssh.port 22)
    ssh_user=$(server_field "$id" ssh.user root)
    ssh_key=$(server_field "$id" ssh.key "")

    local changed=0
    while (( $# )); do
        case $1 in
            --public-ip|--ip) ip=${2-}; shift 2; changed=1 ;;
            --role) role=${2-}; shift 2; changed=1 ;;
            --alias|--name) alias=${2-}; shift 2; changed=1 ;;
            --os) os=${2-}; shift 2; changed=1 ;;
            --os-version) osver=${2-}; shift 2; changed=1 ;;
            --notes) notes=${2-}; shift 2; changed=1 ;;
            --ssh-host) ssh_host=${2-}; shift 2; changed=1 ;;
            --ssh-port) ssh_port=${2-}; shift 2; changed=1 ;;
            --ssh-user) ssh_user=${2-}; shift 2; changed=1 ;;
            --ssh-key) ssh_key=${2-}; shift 2; changed=1 ;;
            --ssh) server_set_ssh_enabled "$id" true; shift; continue ;;
            --no-ssh) server_set_ssh_enabled "$id" false; shift; continue ;;
            *) die "گزینه ناشناخته در server edit: $1" ;;
        esac
    done

    if (( changed == 0 )) && [[ ! -t 0 ]]; then
        die "گزینه‌ای برای ویرایش داده نشد."
    fi
    if (( changed == 0 )); then
        title "ویرایش سرور $id"
        ask "IP عمومی" "$ip"; ip=$REPLY
        pick "نقش:" "iran" "foreign"
        role=$PICK_VALUE
        ask "نام نمایشی" "$alias"; alias=$REPLY
        ask "سیستم‌عامل" "$os"; os=$REPLY
        ask "نسخه سیستم‌عامل" "$osver"; osver=$REPLY
        ask "یادداشت" "$notes"; notes=$REPLY
        ask "میزبان SSH (خالی = بدون SSH)" "$ssh_host"; ssh_host=$REPLY
        if [[ -n $ssh_host ]]; then
            ask "پورت SSH" "$ssh_port"; ssh_port=$REPLY
            ask "کاربر SSH" "$ssh_user"; ssh_user=$REPLY
            ask "مسیر کلید SSH (خالی = پیش‌فرض)" "$ssh_key"; ssh_key=$REPLY
        fi
    fi

    server_role_ok "$role" || die "نقش سرور باید iran یا foreign باشد."
    v_ipv4 "$ip" || die "IP عمومی نامعتبر است: $ip"
    [[ -n $ssh_host ]] && { v_host "$ssh_host" || die "آدمس SSH نامعتبر است: $ssh_host"; }
    v_port "$ssh_port" || die "پورت SSH نامعتبر است: $ssh_port"

    gm_lock || die "قفل در دسترس نیست."
    local old_ip; old_ip=$(server_public_ip "$id")
    local rec
    rec=$(server_load "$id" | jq \
        --arg ip "$ip" --arg role "$role" --arg name "$alias" --arg os "$os" \
        --arg osver "$osver" --arg notes "$notes" --arg ts "$(now_ts)" \
        '.public_ip=$ip | .role=$role | .name=$name | .notes=$notes
         | .os=(if $os=="" then null else $os end)
         | .os_version=(if $osver=="" then null else $osver end)
         | .updated_at=$ts')
    if [[ -n $ssh_host && $ssh_host != "$old_ip" ]]; then
        rec=$(printf '%s' "$rec" | jq --arg h "$ssh_host" --argjson p "$ssh_port" \
            --arg u "$ssh_user" --arg k "$ssh_key" \
            '.ssh.enabled=true | .ssh.host=$h | .ssh.port=$p | .ssh.user=$u | .ssh.key=$k')
    elif [[ -z $ssh_host ]]; then
        rec=$(printf '%s' "$rec" | jq '.ssh.enabled=false | .ssh.host=""')
    fi
    printf '%s' "$rec" | server_save "$id" || { gm_unlock; die "ذخیره سرور ناموفق بود."; }
    gm_unlock
    log_audit "server edited: $id ($role $ip)"
    ok "سرور $id به‌روزرسانی شد."
}

server_set_ssh_enabled() {
    local id=$1 val=$2
    local rec
    rec=$(server_load "$id" | jq --argjson v "$val" --arg ts "$(now_ts)" '.ssh.enabled=$v | .updated_at=$ts')
    printf '%s' "$rec" | server_save "$id"
}

server_delete() {
    local id=${1-}; shift || true
    local force=0 yes=0
    while (( $# )); do
        case $1 in
            --force) force=1 ;;
            -y|--yes) yes=1 ;;
            *) die "گزینه ناشناخته در server delete: $1" ;;
        esac
        shift
    done
    server_resolve "$id" >/dev/null
    need_root
    local refs; refs=$(server_referencing_tunnels "$id")
    if [[ -n $refs && $force == 0 ]]; then
        warn "این سرور در تونل‌های زیر استفاده می‌شود:"
        printf '  - %s\n' $refs
        die "ابتدا تونل‌ها را حذف کنید یا از --force استفاده کنید (رکورد تونل‌ها حذف نمی‌شود)."
    fi
    if (( yes == 0 && force == 0 )); then
        if [[ ! -t 0 ]]; then
            die "برای حذف غیرتعاملی از -y استفاده کنید."
        fi
        ask_yes_no "حذف سرور $id؟" n || { info "لغو شد."; return 0; }
    fi
    gm_lock || die "قفل در دسترس نیست."
    server_delete_file "$id"
    gm_unlock
    log_audit "server deleted: $id"
    ok "سرور $id حذف شد."
}

server_show_cmd() {
    local id=${1-}
    server_resolve "$id" >/dev/null
    ensure_dirs
    title "جزئیات سرور $id"
    server_load "$id" | jq -r 'to_entries[] | "  \(.key): \(.value|tostring)"'
    local names; names=$(server_tunnels "$id")
    echo
    if [[ -n $names ]]; then
        info "تونل‌های مرتبط:"
        printf '  - %s\n' $names
    else
        info "هیچ تونلی به این سرور وصل نیست."
    fi
}

server_tunnels() {
    local id=$1 name
    while read -r name; do
        [[ -n $name ]] || continue
        local a b
        a=$(tunnel_field "$name" server_iran "")
        b=$(tunnel_field "$name" server_foreign "")
        [[ $a == "$id" || $b == "$id" ]] && printf '%s\n' "$name"
    done < <(tunnel_list)
}

server_list_cmd() {
    local filter=""
    while (( $# )); do
        case $1 in
            --role) filter=${2-}; shift 2 ;;
            -h|--help) server_usage; return 0 ;;
            *) die "گزینه ناشناخته در server list: $1" ;;
        esac
    done
    ensure_dirs
    local ids; ids=$(server_list)
    if [[ -z $ids ]]; then
        warn "هیچ سروری ثبت نشده است. با 'gre-manager server add' یکی اضافه کنید."
        return 0
    fi
    [[ -n $filter ]] && server_role_ok "$filter" || true
    title "سرورها"
    local rows=() id
    while read -r id; do
        [[ -n $id ]] || continue
        local role ip name status ssh tunnels
        role=$(server_role "$id")
        [[ -n $filter && $role != "$filter" ]] && continue
        ip=$(server_public_ip "$id")
        name=$(server_field "$id" name "$id")
        status=$(server_field "$id" status unknown)
        if server_ssh_enabled "$id"; then ssh=yes; else ssh=no; fi
        tunnels=$(server_tunnels "$id" | wc -l)
        rows+=("$id|$name|$role|$ip|$ssh|$status|$tunnels")
    done <<<"$ids"
    if (( ${#rows[@]} == 0 )); then
        warn "سروری با این فیلتر پیدا نشد."
        return 0
    fi
    print_table "شناسه|نام|نقش|IP عمومی|SSH|وضعیت|تونل" "${rows[@]}"
}

# ---------- بررسی سرور ----------

server_probe() {
    local id=${1-}
    server_resolve "$id" >/dev/null
    local ip role local_ip status os osver
    ip=$(server_public_ip "$id")
    role=$(server_role "$id")
    local_ip=$(detect_local_ip)
    os=""; osver=""; status="unknown"

    if [[ -n $local_ip && $ip == "$local_ip" ]]; then
        status="local"
        if [[ -r /etc/os-release ]]; then
            os=$(awk -F= '/^NAME=/{gsub(/"/,"",$2); print $2; exit}' /etc/os-release)
            osver=$(awk -F= '/^VERSION_ID=/{gsub(/"/,"",$2); print $2; exit}' /etc/os-release)
        fi
        os=${os:-Linux}
        osver=${osver:-$(uname -r)}
    elif server_ssh_enabled "$id"; then
        local out
        if out=$(ssh_run "$id" -- 'uname -s && (cat /etc/os-release 2>/dev/null | sed -n "s/^VERSION_ID=//p" | tr -d "\"")' 2>/dev/null); then
            status="reachable"
            os=$(printf '%s\n' "$out" | sed -n 1p)
            osver=$(printf '%s\n' "$out" | sed -n 2p)
        else
            status="unreachable"
        fi
    fi

    gm_lock || true
    local rec
    rec=$(server_load "$id" | jq --arg s "$status" --arg ts "$(now_ts)" \
        --arg os "$os" --arg osver "$osver" \
        '.status=$s | .status_checked_at=$ts
         | if $os=="" then . else .os=$os end
         | if $osver=="" then . else .os_version=$osver end')
    printf '%s' "$rec" | server_save "$id"
    gm_unlock

    case $status in
        local)     ok "سرور $id روی همین میزبان است ($os $osver)." ;;
        reachable) ok "سرور $id از طریق SSH در دسترس است ($os $osver)." ;;
        unreachable) warn "سرور $id از طریق SSH پاسخ نداد."; return 1 ;;
        *)         warn "وضعیت سرور $id نامشخص است (نه محلی و نه SSH فعال)." ;;
    esac
}

# ---------- SSH ----------
# فقط دستورهای کنترل‌شده؛ هیچ ورودی کاربر مستقیم در command line قرار نمی‌گیرد.
ssh_run() {
    local id=${1-}; shift || true
    [[ ${1:-} == -- ]] && shift
    server_exists "$id" || die "سرور $id ثبت نشده است."
    server_ssh_enabled "$id" || return 1
    local host port user key timeout
    host=$(server_field "$id" ssh.host "")
    port=$(server_field "$id" ssh.port 22)
    user=$(server_field "$id" ssh.user root)
    key=$(server_field "$id" ssh.key "")
    timeout=$(config_get ssh_timeout 10)
    [[ -n $host ]] || return 1
    local -a args=(-o BatchMode=yes -o StrictHostKeyChecking=accept-new
                   -o ConnectTimeout="$timeout" -p "$port")
    [[ -n $key ]] && args+=(-i "$key")
    local cmd; cmd=$(printf '%q ' "$@")
    log_debug "ssh $user@$host: $cmd"
    ssh "${args[@]}" "$user@$host" "$cmd"
}

ssh_check() {
    local id=${1-}
    server_resolve "$id" >/dev/null
    if ! server_ssh_enabled "$id"; then
        warn "SSH برای سرور $id فعال نیست."
        return 1
    fi
    if ssh_run "$id" -- true; then
        ok "اتصال SSH به $id برقرار شد."
    else
        warn "اتصال SSH به $id ناموفق بود."
        return 1
    fi
}

server_dispatch() {
    local sub=${1-}; shift || true
    case $sub in
        add) server_add "$@" ;;
        list|ls) server_list_cmd "$@" ;;
        show) server_show_cmd "${1-}" ;;
        edit) server_edit "$@" ;;
        delete|del|rm) server_delete "$@" ;;
        probe|status) server_probe "${1-}" ;;
        ssh-check) ssh_check "${1-}" ;;
        ""|help|-h|--help) server_usage ;;
        *) die "زیردستور نامعتبر: server $sub" ;;
    esac
}
