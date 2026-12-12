#!/usr/bin/env bash
# GRE Tunnel Manager - نقاط ورود منو

menu_header() {
    clear 2>/dev/null || true
    printf '%s' "$C_BOLD$C_CYAN"
    cat <<'EOF'
   ____ ____  _____   _____ _   _ _   _ _   _ _____
  / ___|  _ \| ____| |_   _| | | | \ | | \ | | ____|
 | |  _| |_) |  _|     | | | | | |  \| |  \| |  _|
 | |_| |  _ <| |___    | | | |_| | |\  | |\  | |___
  \____|_| \_\_____|   |_|  \___/|_| \_|_| \_|_____|
EOF
    printf '%s' "$C_RESET"
    printf '  %sGRE Tunnel + X-UI Manager%s  v%s\n' "$C_BOLD" "$C_RESET" "$GM_VERSION"
    info "  تونل‌ها: $(tunnel_count) | پنل‌ها: $(panel_count) | مپینگ‌ها: $(mapping_list | grep -c . || true)"
    printf '%s\n' "============================================================"
}

menu_main() {
    while true; do
        menu_header
        cat <<'MENU'
  1) وضعیت کلی
  2) لیست تونل‌های GRE
  3) ایجاد تونل جدید
  4) ویرایش تونل
  5) حذف تونل
  6) شروع/توقف/ری‌استارت سرویس تونل
  7) تست و عیب‌یابی تونل
  8) دستور راه‌اندازی سمت خارجی
  9) مدیریت پنل‌های X-UI
 10) مدیریت Tunnel Inbound
 11) مدیریت VLESS Inbound
 12) ساخت Outbound از لینک VLESS
 13) مدیریت Routing Rules
 14) مدیریت مپینگ سرویس‌ها
 15) عیب‌یابی X-UI / Xray
 16) پشتیبان‌گیری
 17) بازیابی پشتیبان
 18) لاگ‌ها
 19) تنظیمات
 20) مدیریت سرورها (ایران/خارج)
 21) تونل چندسروری
 22) توپولوژی شبکه
 23) مهاجرت داده‌ها به نسخه چندسروری
  0) خروج
MENU
        local choice
        read -r -p "انتخاب: " choice || exit 0
        case $choice in
            1) xui_status_all; pause ;;
            2) gre_list; pause ;;
            3) gre_create; pause ;;
            4) menu_edit_tunnel ;;
            5) menu_delete_tunnel ;;
            6) menu_service_tunnel ;;
            7) menu_test_tunnel ;;
            8) menu_remote_tunnel ;;
            9) menu_panel ;;
            10) menu_tunnel_inbound ;;
            11) menu_vless ;;
            12) menu_outbound ;;
            13) menu_route ;;
            14) menu_mapping ;;
            15) menu_xui_diag ;;
            16) menu_backup ;;
            17) menu_restore ;;
            18) menu_logs ;;
            19) menu_settings ;;
            20) menu_server ;;
            21) menu_mtunnel ;;
            22) topology_show; pause ;;
            23) migrate_run --yes; pause ;;
            0|q|exit) exit 0 ;;
            *) warn "گزینه نامعتبر."; sleep 1 ;;
        esac
    done
}

_menu_pick_tunnel() {
    local -a names=()
    mapfile -t names < <(tunnel_list)
    ((${#names[@]})) || { warn "هیچ تونلی وجود ندارد."; return 1; }
    if ((${#names[@]} == 1)); then
        PICK_VALUE=${names[0]}
        return 0
    fi
    pick "انتخاب تونل:" "${names[@]}"
}

_menu_pick_panel() {
    local -a names=()
    mapfile -t names < <(panel_list)
    ((${#names[@]})) || { warn "هیچ پنلی ثبت نشده است."; return 1; }
    if ((${#names[@]} == 1)); then
        PICK_VALUE=${names[0]}
        return 0
    fi
    pick "انتخاب پنل:" "${names[@]}"
}

menu_edit_tunnel() {
    _menu_pick_tunnel || { pause; return; }
    gre_edit "$PICK_VALUE"
    pause
}

menu_delete_tunnel() {
    _menu_pick_tunnel || { pause; return; }
    gre_delete "$PICK_VALUE"
    pause
}

menu_service_tunnel() {
    _menu_pick_tunnel || { pause; return; }
    local t=$PICK_VALUE
    pick "عملیات روی $t:" "شروع" "توقف" "ری‌استارت" "وضعیت سرویس"
    case $PICK_INDEX in
        1) gre_start "$t" ;;
        2) gre_stop "$t" ;;
        3) gre_restart "$t" ;;
        4) gre_systemd_status "$t" ;;
    esac
    pause
}

menu_test_tunnel() {
    pick "تست:" "همه تونل‌ها" "یک تونل مشخص" "گزارش سیستم"
    case $PICK_INDEX in
        1) gre_diag_all ;;
        2) _menu_pick_tunnel && gre_diag_tunnel "$PICK_VALUE" ;;
        3) gre_system_report ;;
    esac
    pause
}

menu_remote_tunnel() {
    _menu_pick_tunnel || { pause; return; }
    remote_print "$PICK_VALUE"
    pause
}

menu_panel() {
    pick "پنل‌های X-UI:" "لیست" "افزودن" "ویرایش" "حذف" "تست"
    case $PICK_INDEX in
        1) panel_show_list ;;
        2) panel_add ;;
        3) _menu_pick_panel && panel_edit "$PICK_VALUE" ;;
        4) _menu_pick_panel && panel_delete "$PICK_VALUE" ;;
        5) _menu_pick_panel && panel_test_cli "$PICK_VALUE" ;;
    esac
    pause
}

menu_tunnel_inbound() {
    pick "Tunnel Inbound:" "لیست" "ایجاد" "نمایش جزئیات" "ویرایش مقصد" "حذف"
    case $PICK_INDEX in
        1) xui_tunnel_list ;;
        2) xui_tunnel_add ;;
        3|4|5)
            local -a recs=()
            mapfile -t recs < <(inbound_list)
            ((${#recs[@]})) || { warn "رکوردی نیست."; pause; return; }
            pick "انتخاب:" "${recs[@]}"
            case $PICK_INDEX in
                3) xui_tunnel_show "$PICK_VALUE" ;;
                4) xui_tunnel_edit "$PICK_VALUE" ;;
                5) xui_tunnel_delete "$PICK_VALUE" ;;
            esac
            ;;
    esac
    pause
}

menu_vless() {
    pick "VLESS Inbound:" "لیست" "ایجاد" "نمایش لینک" "حذف"
    case $PICK_INDEX in
        1) xui_vless_list ;;
        2)
            local do_prepare=""
            ask_yes_no "اصلاح خودکار outbound برای مقصدهای private؟" y && do_prepare=1
            if [[ -n $do_prepare ]]; then
                xui_vless_add_prepare
            else
                xui_vless_add
            fi
            ;;
        3)
            local -a v=()
            mapfile -t v < <(for f in "$GM_INBOUND_DIR"/*.json; do [[ -e $f ]] || continue; [[ $(jq -r '.kind//"tunnel"' "$f") == vless ]] && jq -r .name "$f"; done)
            ((${#v[@]})) || { warn "VLESS ثبت نشده."; pause; return; }
            pick "انتخاب:" "${v[@]}"
            xui_vless_show "$PICK_VALUE"
            ;;
        4)
            local -a v=()
            mapfile -t v < <(for f in "$GM_INBOUND_DIR"/*.json; do [[ -e $f ]] || continue; [[ $(jq -r '.kind//"tunnel"' "$f") == vless ]] && jq -r .name "$f"; done)
            ((${#v[@]})) || { warn "VLESS ثبت نشده."; pause; return; }
            pick "انتخاب:" "${v[@]}"
            xui_vless_delete "$PICK_VALUE"
            ;;
    esac
    pause
}

xui_vless_add_prepare() {
    xui_vless_add --prepare "$@"
}

menu_outbound() {
    pick "VLESS Outbound:" "ساخت از لینک" "لیست" "تست" "حذف"
    case $PICK_INDEX in
        1) xui_outbound_add ;;
        2) xui_outbound_list ;;
        3)
            local -a o=(); mapfile -t o < <(outbound_list)
            ((${#o[@]})) || { warn "outbound نیست."; pause; return; }
            pick "انتخاب:" "${o[@]}"
            xui_outbound_test "$PICK_VALUE"
            ;;
        4)
            local -a o=(); mapfile -t o < <(outbound_list)
            ((${#o[@]})) || { warn "outbound نیست."; pause; return; }
            pick "انتخاب:" "${o[@]}"
            xui_outbound_delete "$PICK_VALUE"
            ;;
    esac
    pause
}

menu_route() {
    _menu_pick_panel || { pause; return; }
    local panel=$PICK_VALUE
    pick "Routing پنل $panel:" "لیست" "افزودن قاعده" "حذف قاعده" "تغییر مقصد" "بررسی سلامت"
    case $PICK_INDEX in
        1) xui_route_list "$panel" ;;
        2) xui_route_add --panel "$panel" ;;
        3)
            local rt
            ask "تگ قاعده (ruleTag)" ""
            rt=$REPLY
            xui_route_delete --panel "$panel" --rule-tag "$rt"
            ;;
        4)
            local rt
            ask "تگ قاعده (ruleTag)" ""
            rt=$REPLY
            xui_route_set_destination --panel "$panel" --rule-tag "$rt"
            ;;
        5) xui_route_check "$panel" ;;
    esac
    pause
}

menu_mapping() {
    pick "مپینگ سرویس:" "ایجاد" "لیست" "تست یک مپینگ" "تست همه" "حذف"
    case $PICK_INDEX in
        1) xui_mapping_add ;;
        2) xui_mapping_list ;;
        3)
            local -a m=(); mapfile -t m < <(mapping_list)
            ((${#m[@]})) || { warn "مپینگی نیست."; pause; return; }
            pick "انتخاب:" "${m[@]}"
            xui_mapping_test "$PICK_VALUE"
            ;;
        4) xui_mapping_all_test ;;
        5)
            local -a m=(); mapfile -t m < <(mapping_list)
            ((${#m[@]})) || { warn "مپینگی نیست."; pause; return; }
            pick "انتخاب:" "${m[@]}"
            xui_mapping_delete "$PICK_VALUE"
            ;;
    esac
    pause
}

menu_xui_diag() {
    _menu_pick_panel || { pause; return; }
    xui_diag "$PICK_VALUE"
    pause
}

menu_backup() {
    local f
    f=$(backup_create "manual")
    ok "پشتیبان ساخته شد: $f"
    backup_list
    pause
}

menu_restore() {
    backup_list
    local id
    ask "شناسه پشتیبان (بدون .tar.gz)" ""
    id=$REPLY
    [[ -n $id ]] && backup_restore "$id"
    pause
}

menu_logs() {
    pick "لاگ:" "نمایش ۵۰ خط آخر" "نمایش ۲۰۰ خط آخر" "پاک کردن"
    case $PICK_INDEX in
        1) log_show 50 ;;
        2) log_show 200 ;;
        3) log_clear ;;
    esac
    pause
}

menu_server() {
    while true; do
        menu_header
        cat <<'MENU'
  --- مدیریت سرورها ---
  1) فهرست سرورها
  2) افزودن سرور
  3) جزئیات سرور
  4) ویرایش سرور
  5) بررسی وضعیت سرور
  6) حذف سرور
  0) بازگشت
MENU
        local ch
        read -r -p "انتخاب: " ch || return 0
        case $ch in
            1) server_list_cmd; pause ;;
            2) server_add; pause ;;
            3) _menu_pick_server && { server_show_cmd "$PICK_VALUE"; pause; } ;;
            4) _menu_pick_server && { server_edit "$PICK_VALUE"; pause; } ;;
            5) _menu_pick_server && { server_probe "$PICK_VALUE"; pause; } ;;
            6) _menu_pick_server && { server_delete "$PICK_VALUE"; pause; } ;;
            0) return 0 ;;
            *) warn "گزینه نامعتبر."; sleep 1 ;;
        esac
    done
}

_menu_pick_server() {
    local -a ids=()
    mapfile -t ids < <(server_list)
    ((${#ids[@]})) || { warn "هیچ سروری ثبت نشده است."; return 1; }
    if ((${#ids[@]} == 1)); then
        PICK_VALUE=${ids[0]}
        return 0
    fi
    pick "انتخاب سرور:" "${ids[@]}"
}

menu_mtunnel() {
    while true; do
        menu_header
        cat <<'MENU'
  --- تونل چندسروری ---
  1) ساخت تونل بین دو سرور
  2) فهرست تونل‌ها
  3) وضعیت همه تونل‌ها
  4) تست/عیب‌یابی یک تونل
  5) شروع/توقف/ری‌استارت یک تونل
  6) حذف تونل
  7) اجرای سمت خارجی روی سرور خارجی (SSH)
  0) بازگشت
MENU
        local ch
        read -r -p "انتخاب: " ch || return 0
        case $ch in
            1) mtunnel_create; pause ;;
            2) mtunnel_list; pause ;;
            3) mtunnel_status; pause ;;
            4) _menu_pick_tunnel && { mtunnel_test "$PICK_VALUE"; pause; } ;;
            5) menu_service_tunnel ;;
            6) _menu_pick_tunnel && { mtunnel_delete "$PICK_VALUE"; pause; } ;;
            7) _menu_pick_tunnel && { mtunnel_deploy "$PICK_VALUE"; pause; } ;;
            0) return 0 ;;
            *) warn "گزینه نامعتبر."; sleep 1 ;;
        esac
    done
}

menu_settings() {
    settings_show
    pick "تنظیمات:" "تغییر MTU پیش‌فرض" "تغییر TTL پیش‌فرض" "تغییر بازه زیرشبکه" "تعداد پینگ" "نگهداری پشتیبان" "مدیریت خودکار فایروال" "آدرس منبع نصب" "پروتکل Tunnel" "بازگشت"
    case $PICK_INDEX in
        1) settings_set_mtu ;;
        2) settings_set_ttl ;;
        3) settings_set_range ;;
        4) settings_set_ping ;;
        5) settings_set_backup ;;
        6) settings_toggle_firewall ;;
        7) settings_set_source ;;
        8) settings_set_protocol ;;
        *) return ;;
    esac
    pause
}
