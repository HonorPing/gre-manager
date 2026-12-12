#!/usr/bin/env bash
# GRE Tunnel Manager - پشتیبان‌گیری و بازیابی

backup_create() {
    local reason=${1:-manual}
    need_root
    ensure_dirs
    local stamp dir
    stamp=$(now_stamp)
    dir="$GM_BACKUP_DIR/${stamp}-${reason}"
    mkdir -p "$dir"
    chmod 700 "$dir"

    local tunnels; tunnels=$(tunnel_list | tr '\n' ' ')
    local panels; panels=$(panel_list | tr '\n' ' ')
    local mappings; mappings=$(mapping_list | tr '\n' ' ')

    cp -a "$GM_CONFIG_FILE" "$dir/config.json" 2>/dev/null || true
    cp -a "$GM_ALLOC_FILE" "$dir/allocations.json" 2>/dev/null || true
    [[ -d $GM_TUNNEL_DIR ]] && cp -a "$GM_TUNNEL_DIR" "$dir/tunnels" 2>/dev/null || true
    [[ -d $GM_SERVER_DIR ]] && cp -a "$GM_SERVER_DIR" "$dir/servers" 2>/dev/null || true
    [[ -f $GM_MIGRATE_LOG ]] && cp -a "$GM_MIGRATE_LOG" "$dir/migrations.json" 2>/dev/null || true
    [[ -d $GM_MAPPING_DIR ]] && cp -a "$GM_MAPPING_DIR" "$dir/mappings" 2>/dev/null || true
    [[ -d $GM_INBOUND_DIR ]] && cp -a "$GM_INBOUND_DIR" "$dir/inbounds" 2>/dev/null || true
    [[ -d $GM_OUTBOUND_DIR ]] && cp -a "$GM_OUTBOUND_DIR" "$dir/outbounds" 2>/dev/null || true
    if [[ -d $GM_PANEL_DIR ]]; then
        mkdir -p "$dir/panels"
        local p
        for p in "$GM_PANEL_DIR"/*.json; do
            [[ -e $p ]] || continue
            # رمز و توکن در پشتیبان حفظ می‌شود چون فایل ۶۰۰ و پوشه ۷۰۰ است
            cp -a "$p" "$dir/panels/" 2>/dev/null || true
        done
    fi

    # فایل‌های systemd تونل‌ها
    mkdir -p "$dir/systemd"
    local t
    while read -r t; do
        [[ -n $t ]] || continue
        local unit="$GM_SYSTEMD_DIR/gre-${t}.service"
        [[ -f $unit ]] && cp -a "$unit" "$dir/systemd/" 2>/dev/null || true
    done < <(tunnel_list)
    [[ -f $GM_SYSCTL_FILE ]] && cp -a "$GM_SYSCTL_FILE" "$dir/" 2>/dev/null || true

    jq -n --arg ts "$(now_ts)" --arg reason "$reason" --arg ver "$GM_VERSION" \
        --arg host "$(hostname)" --arg tunnels "$tunnels" --arg panels "$panels" \
        --arg mappings "$mappings" \
        '{created_at:$ts, reason:$reason, version:$ver, host:$host,
          tunnels:($tunnels|split(" ")|map(select(length>0))),
          panels:($panels|split(" ")|map(select(length>0))),
          mappings:($mappings|split(" ")|map(select(length>0)))}' >"$dir/manifest.json"

    tar -C "$GM_BACKUP_DIR" -czf "$dir.tar.gz" "$(basename "$dir")" 2>/dev/null || true
    chmod 600 "$dir.tar.gz" 2>/dev/null || true
    rm -rf "$dir"

    backup_prune
    log_audit "backup created: $dir.tar.gz ($reason)"
    printf '%s' "$dir.tar.gz"
}

backup_list() {
    [[ -d $GM_BACKUP_DIR ]] || { warn "پوشه پشتیبان خالی است."; return 0; }
    local f found=0
    local -a rows=()
    for f in "$GM_BACKUP_DIR"/*.tar.gz; do
        [[ -e $f ]] || continue
        found=1
        local name size date
        name=$(basename "$f" .tar.gz)
        size=$(du -h "$f" | awk '{print $1}')
        date=$(date -r "$f" '+%Y-%m-%d %H:%M' 2>/dev/null || echo "-")
        rows+=("$name|$date|$size")
    done
    (( found )) || { warn "پشتیبانی موجود نیست."; return 0; }
    print_table "شناسه|تاریخ|حجم" "${rows[@]}"
}

backup_prune() {
    local keep; keep=$(config_get backup_keep "$GM_DEF_BACKUP_KEEP")
    is_uint "$keep" || keep=$GM_DEF_BACKUP_KEEP
    local -a files=()
    local f
    for f in "$GM_BACKUP_DIR"/*.tar.gz; do [[ -e $f ]] && files+=("$f"); done
    local count=${#files[@]}
    (( count <= keep )) && return 0
    local i
    for ((i = 0; i < count - keep; i++)); do
        rm -f "${files[$i]}"
    done
}

backup_restore() {
    local id=$1
    need_root
    [[ -n $id ]] || die "شناسه پشتیبان را وارد کنید."
    local file="$GM_BACKUP_DIR/${id}.tar.gz"
    [[ -f $file ]] || die "پشتیبان یافت نشد: $file"
    confirm_or_die "بازیابی، تنظیمات فعلی را جایگزین می‌کند. ادامه می‌دهید؟"

    backup_create "pre-restore" >/dev/null
    local tmp; tmp=$(mktemp -d)
    tar -xzf "$file" -C "$tmp" || die "استخراج پشتیبان ناموفق بود."
    local root; root=$(find "$tmp" -maxdepth 1 -mindepth 1 -type d | head -1)
    [[ -d $root ]] || die "ساختار پشتیبان نامعتبر است."

    [[ -f $root/config.json ]] && cp -f "$root/config.json" "$GM_CONFIG_FILE"
    [[ -f $root/allocations.json ]] && cp -f "$root/allocations.json" "$GM_ALLOC_FILE"
    [[ -f $root/migrations.json ]] && cp -f "$root/migrations.json" "$GM_MIGRATE_LOG"
    local d
    for d in tunnels servers mappings inbounds outbounds panels; do
        if [[ -d $root/$d ]]; then
            local target
            case $d in
                tunnels) target=$GM_TUNNEL_DIR ;;
                servers) target=$GM_SERVER_DIR ;;
                mappings) target=$GM_MAPPING_DIR ;;
                inbounds) target=$GM_INBOUND_DIR ;;
                outbounds) target=$GM_OUTBOUND_DIR ;;
                panels) target=$GM_PANEL_DIR ;;
            esac
            mkdir -p "$target"
            local x
            for x in "$root/$d"/*; do
                [[ -e $x ]] || continue
                cp -f "$x" "$target/" && chmod 600 "$target/$(basename "$x")" 2>/dev/null || true
            done
        fi
    done
    if [[ -d $root/systemd ]]; then
        local u
        for u in "$root/systemd"/*.service; do
            [[ -e $u ]] || continue
            cp -f "$u" "$GM_SYSTEMD_DIR/" || true
        done
        systemd_available && systemctl daemon-reload || true
    fi
    rm -rf "$tmp"
    chmod 700 "$GM_ETC" 2>/dev/null || true
    log_audit "backup restored: $id"
    ok "پشتیبان $id بازیابی شد. برای اعمال، سرویس‌ها را restart کنید یا X-UI را همگام کنید."
}
