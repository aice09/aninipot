#!/usr/bin/env bash
# Manage who may use the relay: ./allow.sh add <github-name> | remove <github-name> | list | sync
# The list lives in a local file (one "<id>  # <name>" per line) because Cloudflare cannot
# show a secret back; every change sends the whole list as ALLOWED_OWNER_IDS.
set -euo pipefail
umask 077  # the list names people: keep it private
cd "$(dirname "$0")"

FILE="${ALLOW_FILE:-$HOME/.config/aninipot/allowed-owners.txt}"
usage() { echo "usage: $0 add <github-name> | remove <github-name> | list | sync" >&2; exit 2; }

valid_name() { [[ "$1" =~ ^[A-Za-z0-9]([A-Za-z0-9-]{0,38})$ ]] || { echo "not a GitHub name: $1" >&2; exit 2; }; }

ensure_file() {
  [[ -f "$FILE" ]] && return
  mkdir -p "$(dirname "$FILE")"
  local me; me=$(gh api user --jq '"\(.id)  # \(.login)"')
  printf '%s\n' "$me" > "$FILE"
  echo "created $FILE with you: $me"
}

push() {
  local ids; ids=$(grep -oE '^[0-9]+' "$FILE" | sort -un | paste -sd, -)
  [[ -n "$ids" ]] || { echo "refusing to send an empty list" >&2; exit 1; }
  if [[ -n "${ALLOW_DRY_RUN:-}" ]]; then echo "would send: $ids"; return; fi
  printf '%s' "$ids" | npx wrangler secret put ALLOWED_OWNER_IDS
  echo "relay now allows $(tr ',' '\n' <<<"$ids" | wc -l) account(s)"
}

[[ $# -ge 1 ]] || usage
case "$1" in
  list)
    [[ $# -eq 1 ]] || usage
    ensure_file; cat "$FILE" ;;
  sync)  # resend the file as it is, e.g. after a failed push
    [[ $# -eq 1 ]] || usage
    ensure_file; push ;;
  add)
    [[ $# -eq 2 ]] || usage
    valid_name "$2"; ensure_file
    id=$(gh api "users/$2" --jq .id)  # works for organizations too
    if grep -qE "^$id( |$)" "$FILE"; then echo "$2 ($id) is already allowed"; exit 0; fi
    printf '%s  # %s\n' "$id" "$2" >> "$FILE"
    push ;;
  remove)
    [[ $# -eq 2 ]] || usage
    valid_name "$2"; ensure_file
    # by ID, so a renamed account is still found; falls back to the name in the file
    id=$(gh api "users/$2" --jq .id 2>/dev/null || grep -iE "# $2\$" "$FILE" | grep -oE '^[0-9]+' || true)
    [[ -n "$id" ]] && grep -qE "^$id( |$)" "$FILE" || { echo "$2 is not in the list"; exit 1; }
    tmp=$(mktemp "$FILE.XXXXXX"); trap 'rm -f "$tmp"' EXIT
    grep -vE "^$id( |$)" "$FILE" > "$tmp" || true
    grep -qE '^[0-9]+' "$tmp" || { echo "refusing to remove the last account" >&2; exit 1; }
    mv "$tmp" "$FILE"
    push ;;
  *) usage ;;
esac
