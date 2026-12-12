#!/usr/bin/env bash
# GRE Tunnel Manager - لایه داده (JSON روی فایل)

db_require_json() {
    local f=$1
    [[ -f $f ]] || die "فایل داده یافت نشد: $f"
    jq -e . "$f" >/dev/null 2>&1 || die "فایل داده معتبر نیست (JSON خراب): $f"
}

db_get() {
    local f=$1 path=$2 default=${3-}
    local v
    v=$(jq -r --arg p "$path" 'getpath($p | split(".")) // empty' "$f" 2>/dev/null) || v=""
    [[ -z $v ]] && printf '%s' "$default" || printf '%s' "$v"
}

db_set_string() {
    local f=$1 key=$2 value=$3
    local tmp; tmp=$(mktemp "$(dirname "$f")/.db.XXXXXX")
    jq --arg k "$key" --arg v "$value" '.[$k] = $v' "$f" >"$tmp" || { rm -f "$tmp"; return 1; }
    chmod 600 "$tmp"; mv -f "$tmp" "$f"
}

db_set_json() {
    local f=$1 key=$2 value=$3
    local tmp; tmp=$(mktemp "$(dirname "$f")/.db.XXXXXX")
    jq --arg k "$key" --argjson v "$value" '.[$k] = $v' "$f" >"$tmp" || { rm -f "$tmp"; return 1; }
    chmod 600 "$tmp"; mv -f "$tmp" "$f"
}

# ---------- تونل‌ها ----------
tunnel_path() { printf '%s/%s.json' "$GM_TUNNEL_DIR" "$1"; }
tunnel_exists() { [[ -f $(tunnel_path "$1") ]]; }
tunnel_load() { db_require_json "$(tunnel_path "$1")"; jq . "$(tunnel_path "$1")"; }
tunnel_field() { db_get "$(tunnel_path "$1")" "$2" "${3-}"; }

tunnel_resolve() {
    local name=${1-}
    [[ -n $name ]] || die "نام تونل لازم است."
    tunnel_exists "$name" || die "تونل $name یافت نشد."
    printf '%s' "$name"
}
tunnel_save() {
    local name=$1
    v_name "$name" || return 1
    save_stdin_to "$(tunnel_path "$name")" 600
}

tunnel_delete_file() { rm -f "$(tunnel_path "$1")"; }

tunnel_list() {
    local f
    for f in "$GM_TUNNEL_DIR"/*.json; do
        [[ -e $f ]] || continue
        basename "$f" .json
    done | sort
}

tunnel_count() {
    local n=0 f
    for f in "$GM_TUNNEL_DIR"/*.json; do [[ -e $f ]] && ((n++)); done
    echo "$n"
}

# بر اساس نام interface
tunnel_by_iface() {
    local want=$1 f
    for f in "$GM_TUNNEL_DIR"/*.json; do
        [[ -e $f ]] || continue
        if [[ $(jq -r .interface "$f") == "$want" ]]; then basename "$f" .json; return 0; fi
    done
    return 1
}

tunnel_by_remote_ip() {
    local ip=$1 f
    for f in "$GM_TUNNEL_DIR"/*.json; do
        [[ -e $f ]] || continue
        if [[ $(jq -r .remote_public_ip "$f") == "$ip" ]]; then basename "$f" .json; return 0; fi
    done
    return 1
}

# ---------- پنل‌ها ----------
panel_path() { printf '%s/%s.json' "$GM_PANEL_DIR" "$1"; }
panel_exists() { [[ -f $(panel_path "$1") ]]; }
panel_load() { db_require_json "$(panel_path "$1")"; jq . "$(panel_path "$1")"; }
panel_field() { db_get "$(panel_path "$1")" "$2" "${3-}"; }
panel_save() {
    local name=$1
    v_name "$name" || return 1
    save_stdin_to "$(panel_path "$name")" 600
}
panel_delete_file() { rm -f "$(panel_path "$1")" "$GM_COOKIE_DIR/$1.jar" "$GM_XUI_DIR/cookies/$1.csrf"; }
panel_list() {
    local f
    for f in "$GM_PANEL_DIR"/*.json; do
        [[ -e $f ]] || continue
        basename "$f" .json
    done | sort
}
panel_count() { local n=0 f; for f in "$GM_PANEL_DIR"/*.json; do [[ -e $f ]] && ((n++)); done; echo "$n"; }

panel_by_role() {
    local role=$1 f
    for f in "$GM_PANEL_DIR"/*.json; do
        [[ -e $f ]] || continue
        if [[ $(jq -r .role "$f") == "$role" ]]; then basename "$f" .json; return 0; fi
    done
    return 1
}

# ---------- Inbound / Outbound / Mapping ----------
inbound_path() { printf '%s/%s.json' "$GM_INBOUND_DIR" "$1"; }
inbound_load() { db_require_json "$(inbound_path "$1")"; jq . "$(inbound_path "$1")"; }
inbound_save() { save_stdin_to "$(inbound_path "$1")" 600; }
inbound_delete_file() { rm -f "$(inbound_path "$1")"; }
inbound_list() {
    local f
    for f in "$GM_INBOUND_DIR"/*.json; do
        [[ -e $f ]] || continue
        basename "$f" .json
    done | sort
}
inbound_list_by_panel() {
    local panel=$1 f
    for f in "$GM_INBOUND_DIR"/*.json; do
        [[ -e $f ]] || continue
        [[ $(jq -r .panel "$f") == "$panel" ]] && basename "$f" .json
    done
}

outbound_path() { printf '%s/%s.json' "$GM_OUTBOUND_DIR" "$1"; }
outbound_load() { db_require_json "$(outbound_path "$1")"; jq . "$(outbound_path "$1")"; }
outbound_save() { save_stdin_to "$(outbound_path "$1")" 600; }
outbound_delete_file() { rm -f "$(outbound_path "$1")"; }
outbound_list() {
    local f
    for f in "$GM_OUTBOUND_DIR"/*.json; do
        [[ -e $f ]] || continue
        basename "$f" .json
    done | sort
}
outbound_list_by_panel() {
    local panel=$1 f
    for f in "$GM_OUTBOUND_DIR"/*.json; do
        [[ -e $f ]] || continue
        [[ $(jq -r .panel "$f") == "$panel" ]] && basename "$f" .json
    done
}

mapping_path() { printf '%s/%s.json' "$GM_MAPPING_DIR" "$1"; }
mapping_exists() { [[ -f $(mapping_path "$1") ]]; }
mapping_load() { db_require_json "$(mapping_path "$1")"; jq . "$(mapping_path "$1")"; }
mapping_field() { db_get "$(mapping_path "$1")" "$2" "${3-}"; }
mapping_save() {
    local name=$1
    v_name "$name" || return 1
    save_stdin_to "$(mapping_path "$name")" 600
}
mapping_delete_file() { rm -f "$(mapping_path "$1")"; }
mapping_list() {
    local f
    for f in "$GM_MAPPING_DIR"/*.json; do
        [[ -e $f ]] || continue
        basename "$f" .json
    done | sort
}
mappings_for_tunnel() {
    local tunnel=$1 f
    for f in "$GM_MAPPING_DIR"/*.json; do
        [[ -e $f ]] || continue
        [[ $(jq -r .gre_tunnel "$f") == "$tunnel" ]] && basename "$f" .json
    done
}
