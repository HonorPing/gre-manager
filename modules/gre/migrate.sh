#!/usr/bin/env bash
# GRE Tunnel Manager - مهاجرت داده‌های نسخه قدیم به schema 2 (چندسروری)
#
# نسخه ۱ فقط یک تونل تخت با server محلی و IP عمومی خارجی داشت.
# در نسخه ۲ هر تونل به دو سرور ثبت‌شده در رجیستری ارجاع می‌دهد، ولی همه
# فیلدهای قبلی (interface، local_public_ip، remote_public_ip، local_ip،
# remote_ip، subnet، mtu، ttl، key) دست‌نخورده باقی می‌مانند تا CLI،
# systemd، firewall و پنل وب بدون تغییر کار کنند.

migrate_usage() {
    cat <<'EOF'
استفاده: gre-manager migrate [--dry-run] [--yes] [--no-backup]

  رکوردهای تونل نسخه ۱ را به schema 2 ارتقا می‌دهد:
    - سرورهای ایران/خارج را از روی IP عمومی هر تونل در رجیستری ثبت می‌کند
    - فیلدهای server_iran / server_foreign / interface_iran / interface_foreign را اضافه می‌کند
    - هیچ فیلد قبلی حذف یا بازنویسی نمی‌شود

  قبل از هر تغییر یک بکاپ کامل گرفته می‌شود (به‌جز --no-backup).
EOF
}

# رکوردهایی که هنوز به schema 2 ارتقا پیدا نکرده‌اند
migrate_pending() {
    local name sv
    while read -r name; do
        [[ -n $name ]] || continue
        sv=$(tunnel_field "$name" schema_version 1)
        [[ $sv == 2 ]] && continue
        printf '%s\n' "$name"
    done < <(tunnel_list)
}

migrate_plan() {
    local name
    printf '%-16s %-16s %-16s %s\n' "تونل" "سرور ایران" "سرور خارج" "زیرشبکه"
    while read -r name; do
        [[ -n $name ]] || continue
        local lpub rpub iran foreign subnet
        lpub=$(tunnel_field "$name" local_public_ip "")
        rpub=$(tunnel_field "$name" remote_public_ip "")
        subnet=$(tunnel_field "$name" subnet "-")
        iran=$(server_by_public_ip "$lpub" 2>/dev/null || printf 'new:%s' "$lpub")
        foreign=$(server_by_public_ip "$rpub" 2>/dev/null || printf 'new:%s' "$rpub")
        printf '%-16s %-16s %-16s %s\n' "$name" "$iran" "$foreign" "$subnet"
    done <<<"$(migrate_pending)"
}

migrate_log_entry() {
    local backup=$1 migrated=$2 dry=$3
    mkdir -p "$(dirname "$GM_MIGRATE_LOG")"
    [[ -f $GM_MIGRATE_LOG ]] || printf '%s\n' '{"version":1,"runs":[]}' >"$GM_MIGRATE_LOG"
    local names_json
    if [[ -n $migrated ]]; then
        names_json=$(printf '%s\n' "$migrated" | jq -R . | jq -s .)
    else
        names_json='[]'
    fi
    jq --arg ts "$(now_ts)" --arg b "$backup" --argjson dry "$dry" --argjson names "$names_json" \
        '.runs += [{at:$ts, to_schema:2, dry_run:$dry, backup:$b, tunnels:$names}]' \
        "$GM_MIGRATE_LOG" >"$GM_MIGRATE_LOG.tmp" && mv -f "$GM_MIGRATE_LOG.tmp" "$GM_MIGRATE_LOG"
    chmod 600 "$GM_MIGRATE_LOG"
}

migrate_run() {
    local dry=0 yes=0 backup=1
    while (( $# )); do
        case $1 in
            --dry-run) dry=1; shift ;;
            --yes|-y) yes=1; shift ;;
            --no-backup) backup=0; shift ;;
            -h|--help) migrate_usage; return 0 ;;
            *) die "گزینه ناشناخته در migrate: $1" ;;
        esac
    done
    need_root
    ensure_dirs

    if (( $(server_count) == 0 && $(tunnel_count) == 0 )); then
        info "داده‌ای برای مهاجرت وجود ندارد."
        return 0
    fi

    local pending; pending=$(migrate_pending)
    if [[ -z $pending ]]; then
        ok "همه رکوردها روی schema 2 هستند؛ مهاجرتی لازم نیست."
        return 0
    fi

    title "مهاجرت به schema 2 (چندسروری)"
    migrate_plan
    if (( dry == 1 )); then
        info "حالت --dry-run: هیچ تغییری اعمال نشد."
        return 0
    fi
    if (( yes == 0 )) && [[ -t 0 ]]; then
        ask_yes_no "مهاجرت انجام شود؟ (بکاپ: $([[ $backup == 1 ]] && echo بله || echo خیر))" y \
            || { info "لغو شد."; return 0; }
    fi

    local backup_path=""
    if (( backup == 1 )); then
        backup_path=$(backup_create "pre-migrate")
        [[ -n $backup_path ]] && info "بکاپ: $backup_path"
    fi

    local migrated=() name
    gm_lock || die "قفل در دسترس نیست."
    while read -r name; do
        [[ -n $name ]] || continue
        local lpub rpub iran foreign
        lpub=$(tunnel_field "$name" local_public_ip "")
        rpub=$(tunnel_field "$name" remote_public_ip "")
        if [[ -z $lpub || -z $rpub ]]; then
            warn "تونل $name IP عمومی ندارد؛ رد شد."
            continue
        fi
        iran=$(server_ensure_for_ip iran "$lpub") || { warn "ثبت سرور ایران برای $name ناموفق بود."; continue; }
        foreign=$(server_ensure_for_ip foreign "$rpub") || { warn "ثبت سرور خارج برای $name ناموفق بود."; continue; }

        local iface iface_foreign
        iface=$(tunnel_field "$name" interface "$name")
        iface_foreign=$(tunnel_field "$name" interface_foreign "")
        [[ -n $iface_foreign ]] || iface_foreign=$(remote_iface_name "$name")

        if ! tunnel_load "$name" | jq --arg iran "$iran" --arg foreign "$foreign" \
            --arg ii "$iface" --arg fi "$iface_foreign" --arg ts "$(now_ts)" \
            '.schema_version=2 | .server_iran=$iran | .server_foreign=$foreign
             | .interface_iran=$ii | .interface_foreign=$fi | .updated_at=$ts' \
            | tunnel_save "$name"; then
            warn "ذخیره تونل $name ناموفق بود."
            continue
        fi
        migrated+=("$name")
        log_info "migrated tunnel: $name ($iran -> $foreign)"
    done <<<"$pending"
    gm_unlock

    local listed=""
    (( ${#migrated[@]} )) && listed=$(printf '%s\n' "${migrated[@]}")
    migrate_log_entry "$backup_path" "$listed" 0

    # بازبینی: همه رکوردها JSON معتبر و schema 2 باشند
    local bad=0
    while read -r name; do
        [[ -n $name ]] || continue
        jq -e '.schema_version == 2' "$(tunnel_path "$name")" >/dev/null 2>&1 || ((bad++))
    done < <(tunnel_list)

    log_audit "migration to schema 2: ${#migrated[@]} tunnel(s)"
    if (( bad )); then
        warn "$bad رکورد پس از مهاجرت بررسی نشد؛ بکاپ: ${backup_path:-—}"
        return 1
    fi
    ok "مهاجرت انجام شد: ${#migrated[@]} تونل."
    info "همه رکوردها schema 2 و JSON معتبر هستند."
}
