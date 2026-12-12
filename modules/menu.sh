#!/usr/bin/env bash
# GRE Tunnel Manager - menu entry points (English UI)

menu_header() {
    clear 2>/dev/null || true
    printf '%s' "$C_CYAN$C_BOLD"
    cat <<'EOF'
   ____ ____  _____   _____ _   _ _   _ _   _ _____
  / ___|  _ \| ____| |_   _| | | | \ | | \ | | ____|
 | |  _| |_) |  _|     | | | | | |  \| |  \| |  _|
 | |_| |  _ <| |___    | | | |_| | |\  | |\  | |___
  \____|_| \_\_____|   |_|  \___/|_| \_|_| \_|_____|
EOF
    printf '%s' "$C_RESET"
    printf '  %sGRE Tunnel + X-UI Manager%s  %sv%s%s\n' \
        "$C_BOLD$C_WHITE" "$C_RESET" "$C_DIM" "$GM_VERSION" "$C_RESET"
    printf '  %sTunnels:%s %s   %sPanels:%s %s   %sMappings:%s %s   %sWeb:%s %s\n' \
        "$C_DIM" "$C_RESET" "$(tunnel_count)" \
        "$C_DIM" "$C_RESET" "$(panel_count)" \
        "$C_DIM" "$C_RESET" "$(mapping_list | grep -c . || true)" \
        "$C_DIM" "$C_RESET" "$(_menu_web_state)"
    printf '%s\n' "============================================================"
}

_menu_web_state() {
    if have_cmd "$GM_BIN_DIR/gre-manager"; then
        if [[ -f "$GM_ETC/web/auth.json" ]]; then
            printf '%sconfigured%s' "$C_GREEN" "$C_RESET"
        else
            printf '%snot configured%s' "$C_DIM" "$C_RESET"
        fi
    else
        printf '%s%s%s' "$C_DIM" "n/a" "$C_RESET"
    fi
}

menu_main() {
    while true; do
        menu_header
        cat <<MENU
  ${C_BOLD}${C_MAGENTA}STATUS${C_RESET}
   ${C_CYAN} 1)${C_RESET} Overall status
   ${C_CYAN} 2)${C_RESET} List GRE tunnels
   ${C_CYAN} 3)${C_RESET} Create tunnel
   ${C_CYAN} 4)${C_RESET} Edit tunnel
   ${C_CYAN} 5)${C_RESET} Delete tunnel
   ${C_CYAN} 6)${C_RESET} Start / stop / restart tunnel
   ${C_CYAN} 7)${C_RESET} Test & diagnose
   ${C_CYAN} 8)${C_RESET} Remote-side setup command
  ${C_BOLD}${C_MAGENTA}X-UI / XRAY${C_RESET}
   ${C_CYAN} 9)${C_RESET} X-UI panels
   ${C_CYAN}10)${C_RESET} Tunnel inbounds
   ${C_CYAN}11)${C_RESET} VLESS inbounds
   ${C_CYAN}12)${C_RESET} VLESS outbound from link
   ${C_CYAN}13)${C_RESET} Routing rules
   ${C_CYAN}14)${C_RESET} Service mappings
   ${C_CYAN}15)${C_RESET} X-UI / Xray diagnostics
  ${C_BOLD}${C_MAGENTA}SYSTEM${C_RESET}
   ${C_CYAN}16)${C_RESET} Backup
   ${C_CYAN}17)${C_RESET} Restore backup
   ${C_CYAN}18)${C_RESET} Logs
   ${C_CYAN}19)${C_RESET} Settings
   ${C_CYAN}20)${C_RESET} Servers (Iran / foreign)
   ${C_CYAN}21)${C_RESET} Multi-server tunnels
   ${C_CYAN}22)${C_RESET} Network topology
   ${C_CYAN}23)${C_RESET} Migrate data to multi-server schema
  ${C_BOLD}${C_MAGENTA}MAINTENANCE${C_RESET}
   ${C_GREEN}24)${C_RESET} Web panel  ${C_DIM}(address, user, password)${C_RESET}
   ${C_GREEN}25)${C_RESET} Update  ${C_DIM}(pull latest version)${C_RESET}
   ${C_YELLOW}26)${C_RESET} Patch web panel  ${C_DIM}(apply a fix, data kept)${C_RESET}
   ${C_RED}27)${C_RESET} Remove everything  ${C_DIM}(full wipe and uninstall)${C_RESET}
   ${C_CYAN} 0)${C_RESET} Exit
MENU
        local choice
        read -r -p "$(printf '%sSelect%s: ' "$C_GREEN$C_BOLD" "$C_RESET")" choice || exit 0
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
            24) menu_web ;;
            25) menu_update; pause ;;
            26) menu_patch ;;
            27) menu_wipe ;;
            0|q|exit) exit 0 ;;
            *) warn "Invalid option."; sleep 1 ;;
        esac
    done
}

menu_update() {
    title "Update"
    local cur new
    cur=$("$GM_HOME/gre-manager" version 2>/dev/null || echo "unknown")
    kv "Installed" "$cur"
    if [[ -r "$GM_HOME/update.sh" ]]; then
        bash "$GM_HOME/update.sh" --check || true
    else
        kv "Source" "$GM_HOME"
    fi
    hr
    if ! ask_yes_no "Update everything now (data is kept)?" y; then
        info "Cancelled."
        return 0
    fi
    if [[ ! -r "$GM_HOME/update.sh" ]]; then
        err "update.sh not found in $GM_HOME"
        return 1
    fi
    if ! bash "$GM_HOME/update.sh"; then
        err "Update failed; the previous version is still installed. See the log above."
        return 1
    fi
    new=$("$GM_HOME/gre-manager" version 2>/dev/null || echo "unknown")
    hr
    ok "Update verified: $cur -> $new"
    hint "Existing tunnels keep running; restart one with: gre-manager restart <name>"
}

menu_patch() {
    title "Patch web panel"
    web_summary 2>/dev/null || warn "The web panel does not look installed yet."
    hr
    info "Re-applies the panel from $GM_HOME/web and rebuilds it."
    info "Data, settings, admin password and links are kept."
    if ! ask_yes_no "Patch the web panel now?" y; then
        info "Cancelled."
        return 0
    fi
    web_dispatch patch
    pause
}

menu_wipe() {
    title "Remove everything"
    warn "This removes the CLI, all tunnels, the web panel, Nginx site, backups and data."
    hr
    kv "Installed at" "${GM_HOME:-/usr/local/lib/gre-manager}"
    kv "Data and config" "${GM_ETC:-/etc/gre-manager}"
    kv "Service" "gre-manager-web (if installed)"
    hr
    if ! ask_yes_no "Remove ALL installed files and data?" n; then
        info "Cancelled."
        return 0
    fi
    if ! ask_yes_no "Are you sure? This cannot be undone." n; then
        info "Cancelled."
        return 0
    fi
    local saved_backup=""
    if [[ -d ${GM_BACKUP_DIR:-} ]]; then
        saved_backup=$(mktemp -d /tmp/gre-manager-last-XXXXXX 2>/dev/null || true)
        if [[ -n $saved_backup ]]; then
            cp -a "$GM_BACKUP_DIR/." "$saved_backup/" 2>/dev/null || true
            ok "A last copy of the backups is in $saved_backup"
        fi
    fi
    info "Removing the web panel..."
    web_dispatch uninstall --purge || warn "Web panel removal reported an error."
    hr
    info "Removing the CLI..."
    if [[ -r $GM_HOME/uninstall.sh ]]; then
        bash "$GM_HOME/uninstall.sh" --purge
    else
        err "uninstall.sh not found in $GM_HOME"
        return 1
    fi
    exit 0
}

menu_web() {
    while true; do
        menu_header
        box "Web panel"
        web_summary
        cat <<MENU

   ${C_CYAN}1)${C_RESET} Start panel
   ${C_CYAN}2)${C_RESET} Stop panel
   ${C_CYAN}3)${C_RESET} Restart panel
   ${C_CYAN}4)${C_RESET} Show login (address / user / password)
   ${C_CYAN}5)${C_RESET} New random password
   ${C_CYAN}6)${C_RESET} Install / enable panel
   ${C_CYAN}7)${C_RESET} Enable Nginx + HTTPS
   ${C_CYAN}8)${C_RESET} Panel logs
   ${C_CYAN}0)${C_RESET} Back
MENU
        local ch
        read -r -p "$(printf '%sSelect%s: ' "$C_GREEN$C_BOLD" "$C_RESET")" ch || return 0
        case $ch in
            1) web_start; pause ;;
            2) web_stop; pause ;;
            3) web_stop; web_start; pause ;;
            4) web_info; pause ;;
            5) web_reset_password; pause ;;
            6) web_install_cli; pause ;;
            7) web_nginx; pause ;;
            8) web_logs; pause ;;
            0) return 0 ;;
            *) warn "Invalid option."; sleep 1 ;;
        esac
    done
}

_menu_pick_tunnel() {
    local -a names=()
    mapfile -t names < <(tunnel_list)
    ((${#names[@]})) || { warn "No tunnels yet."; return 1; }
    if ((${#names[@]} == 1)); then
        PICK_VALUE=${names[0]}
        return 0
    fi
    pick "Select tunnel:" "${names[@]}"
}

_menu_pick_panel() {
    local -a names=()
    mapfile -t names < <(panel_list)
    ((${#names[@]})) || { warn "No panels registered."; return 1; }
    if ((${#names[@]} == 1)); then
        PICK_VALUE=${names[0]}
        return 0
    fi
    pick "Select panel:" "${names[@]}"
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
    pick "Action on $t:" "Start" "Stop" "Restart" "Service status"
    case $PICK_INDEX in
        1) gre_start "$t" ;;
        2) gre_stop "$t" ;;
        3) gre_restart "$t" ;;
        4) gre_systemd_status "$t" ;;
    esac
    pause
}

menu_test_tunnel() {
    pick "Test:" "All tunnels" "One tunnel" "System report"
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
    pick "X-UI panels:" "List" "Add" "Edit" "Delete" "Test"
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
    pick "Tunnel inbound:" "List" "Create" "Show details" "Edit destination" "Delete"
    case $PICK_INDEX in
        1) xui_tunnel_list ;;
        2) xui_tunnel_add ;;
        3|4|5)
            local -a recs=()
            mapfile -t recs < <(inbound_list)
            ((${#recs[@]})) || { warn "No records."; pause; return; }
            pick "Select:" "${recs[@]}"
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
    pick "VLESS inbound:" "List" "Create" "Show link" "Delete"
    case $PICK_INDEX in
        1) xui_vless_list ;;
        2)
            local do_prepare=""
            ask_yes_no "Auto-fix the outbound for private destinations?" y && do_prepare=1
            if [[ -n $do_prepare ]]; then
                xui_vless_add_prepare
            else
                xui_vless_add
            fi
            ;;
        3)
            local -a v=()
            mapfile -t v < <(for f in "$GM_INBOUND_DIR"/*.json; do [[ -e $f ]] || continue; [[ $(jq -r '.kind//"tunnel"' "$f") == vless ]] && jq -r .name "$f"; done)
            ((${#v[@]})) || { warn "No VLESS inbounds yet."; pause; return; }
            pick "Select:" "${v[@]}"
            xui_vless_show "$PICK_VALUE"
            ;;
        4)
            local -a v=()
            mapfile -t v < <(for f in "$GM_INBOUND_DIR"/*.json; do [[ -e $f ]] || continue; [[ $(jq -r '.kind//"tunnel"' "$f") == vless ]] && jq -r .name "$f"; done)
            ((${#v[@]})) || { warn "No VLESS inbounds yet."; pause; return; }
            pick "Select:" "${v[@]}"
            xui_vless_delete "$PICK_VALUE"
            ;;
    esac
    pause
}

xui_vless_add_prepare() {
    xui_vless_add --prepare "$@"
}

menu_outbound() {
    pick "VLESS outbound:" "Create from link" "List" "Test" "Delete"
    case $PICK_INDEX in
        1) xui_outbound_add ;;
        2) xui_outbound_list ;;
        3)
            local -a o=(); mapfile -t o < <(outbound_list)
            ((${#o[@]})) || { warn "No outbounds yet."; pause; return; }
            pick "Select:" "${o[@]}"
            xui_outbound_test "$PICK_VALUE"
            ;;
        4)
            local -a o=(); mapfile -t o < <(outbound_list)
            ((${#o[@]})) || { warn "No outbounds yet."; pause; return; }
            pick "Select:" "${o[@]}"
            xui_outbound_delete "$PICK_VALUE"
            ;;
    esac
    pause
}

menu_route() {
    _menu_pick_panel || { pause; return; }
    local panel=$PICK_VALUE
    pick "Routing rules of panel $panel:" "List" "Add rule" "Delete rule" "Change destination" "Health check"
    case $PICK_INDEX in
        1) xui_route_list "$panel" ;;
        2) xui_route_add --panel "$panel" ;;
        3)
            local rt
            ask "Rule tag (ruleTag)" ""
            rt=$REPLY
            xui_route_delete --panel "$panel" --rule-tag "$rt"
            ;;
        4)
            local rt
            ask "Rule tag (ruleTag)" ""
            rt=$REPLY
            xui_route_set_destination --panel "$panel" --rule-tag "$rt"
            ;;
        5) xui_route_check "$panel" ;;
    esac
    pause
}

menu_mapping() {
    pick "Service mapping:" "Create" "List" "Test one" "Test all" "Delete"
    case $PICK_INDEX in
        1) xui_mapping_add ;;
        2) xui_mapping_list ;;
        3)
            local -a m=(); mapfile -t m < <(mapping_list)
            ((${#m[@]})) || { warn "No mappings yet."; pause; return; }
            pick "Select:" "${m[@]}"
            xui_mapping_test "$PICK_VALUE"
            ;;
        4) xui_mapping_all_test ;;
        5)
            local -a m=(); mapfile -t m < <(mapping_list)
            ((${#m[@]})) || { warn "No mappings yet."; pause; return; }
            pick "Select:" "${m[@]}"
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
    ok "Backup created: $f"
    backup_list
    pause
}

menu_restore() {
    backup_list
    local id
    ask "Backup id (without .tar.gz)" ""
    id=$REPLY
    [[ -n $id ]] && backup_restore "$id"
    pause
}

menu_logs() {
    pick "Logs:" "Last 50 lines" "Last 200 lines" "Clear log"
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
        box "Servers"
        cat <<MENU
   ${C_CYAN}1)${C_RESET} List servers
   ${C_CYAN}2)${C_RESET} Add server
   ${C_CYAN}3)${C_RESET} Server details
   ${C_CYAN}4)${C_RESET} Edit server
   ${C_CYAN}5)${C_RESET} Probe server
   ${C_CYAN}6)${C_RESET} Delete server
   ${C_CYAN}0)${C_RESET} Back
MENU
        local ch
        read -r -p "$(printf '%sSelect%s: ' "$C_GREEN$C_BOLD" "$C_RESET")" ch || return 0
        case $ch in
            1) server_list_cmd; pause ;;
            2) server_add; pause ;;
            3) _menu_pick_server && { server_show_cmd "$PICK_VALUE"; pause; } ;;
            4) _menu_pick_server && { server_edit "$PICK_VALUE"; pause; } ;;
            5) _menu_pick_server && { server_probe "$PICK_VALUE"; pause; } ;;
            6) _menu_pick_server && { server_delete "$PICK_VALUE"; pause; } ;;
            0) return 0 ;;
            *) warn "Invalid option."; sleep 1 ;;
        esac
    done
}

_menu_pick_server() {
    local -a ids=()
    mapfile -t ids < <(server_list)
    ((${#ids[@]})) || { warn "No servers registered."; return 1; }
    if ((${#ids[@]} == 1)); then
        PICK_VALUE=${ids[0]}
        return 0
    fi
    pick "Select server:" "${ids[@]}"
}

menu_mtunnel() {
    while true; do
        menu_header
        box "Multi-server tunnels"
        cat <<MENU
   ${C_CYAN}1)${C_RESET} Create tunnel between two servers
   ${C_CYAN}2)${C_RESET} List tunnels
   ${C_CYAN}3)${C_RESET} Status of all tunnels
   ${C_CYAN}4)${C_RESET} Test / diagnose one tunnel
   ${C_CYAN}5)${C_RESET} Start / stop / restart one tunnel
   ${C_CYAN}6)${C_RESET} Delete tunnel
   ${C_CYAN}7)${C_RESET} Deploy foreign side over SSH
   ${C_CYAN}0)${C_RESET} Back
MENU
        local ch
        read -r -p "$(printf '%sSelect%s: ' "$C_GREEN$C_BOLD" "$C_RESET")" ch || return 0
        case $ch in
            1) mtunnel_create; pause ;;
            2) mtunnel_list; pause ;;
            3) mtunnel_status; pause ;;
            4) _menu_pick_tunnel && { mtunnel_test "$PICK_VALUE"; pause; } ;;
            5) menu_service_tunnel ;;
            6) _menu_pick_tunnel && { mtunnel_delete "$PICK_VALUE"; pause; } ;;
            7) _menu_pick_tunnel && { mtunnel_deploy "$PICK_VALUE"; pause; } ;;
            0) return 0 ;;
            *) warn "Invalid option."; sleep 1 ;;
        esac
    done
}

menu_settings() {
    settings_show
    pick "Settings:" "Default MTU" "Default TTL" "Subnet range" "Ping count" "Backup retention" "Automatic firewall" "Install source" "Tunnel protocol" "Back"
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
