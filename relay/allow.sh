#!/usr/bin/env bash
# Manage who may use the relay:
#   ./allow.sh add|remove <github-name> | list | sync          the allowlist (ALLOWED_OWNER_IDS), for SIGNUP=allowlist
#   ./allow.sh block|unblock <github-name> | blocked           the blocklist (BLOCKED_OWNER_IDS), for every mode
# Each list lives in a local file (one "<id>  # <name>" per line) because Cloudflare cannot
# show a secret back; every change sends the whole list as the secret.
set -euo pipefail
umask 077  # the lists name people: keep them private
cd "$(dirname "$0")"

usage() { echo "usage: $0 add|remove|block|unblock <github-name> | list | blocked | sync" >&2; exit 2; }
[[ $# -ge 1 ]] || usage
case "$1" in
  block|unblock|blocked) FILE="${BLOCK_FILE:-$HOME/.config/aninipot/blocked-owners.txt}"; SECRET=BLOCKED_OWNER_IDS ;;
  *) FILE="${ALLOW_FILE:-$HOME/.config/aninipot/allowed-owners.txt}"; SECRET=ALLOWED_OWNER_IDS ;;
esac

valid_name() { [[ "$1" =~ ^[A-Za-z0-9]([A-Za-z0-9-]{0,38})$ ]] || { echo "not a GitHub name: $1" >&2; exit 2; }; }

ensure_file() {
  [[ -f "$FILE" ]] && return
  mkdir -p "$(dirname "$FILE")"
  if [[ $SECRET == BLOCKED_OWNER_IDS ]]; then : > "$FILE"; return; fi
  local me; me=$(gh api user --jq '"\(.id)  # \(.login)"')
  printf '%s\n' "$me" > "$FILE"
  echo "created $FILE with you: $me"
}

push() {
  local ids; ids=$(grep -oE '^[0-9]+' "$FILE" | sort -un | paste -sd, - || true)
  if [[ -z "$ids" ]]; then
    [[ $SECRET == BLOCKED_OWNER_IDS ]] || { echo "refusing to send an empty list" >&2; exit 1; }
    ids=none  # an empty blocklist; Wrangler does not take an empty secret
  fi
  if [[ -n "${ALLOW_DRY_RUN:-}" ]]; then echo "would send $SECRET: $ids"; return; fi
  printf '%s' "$ids" | npx wrangler secret put "$SECRET"
  echo "$SECRET now has $(grep -cE '^[0-9]+' "$FILE" || true) account(s)"
}

lookup() { gh api "users/$1" --jq .id; }  # works for organizations too

add_to() {
  valid_name "$1"; ensure_file
  local id; id=$(lookup "$1")
  if grep -qE "^$id( |$)" "$FILE"; then echo "$1 ($id) is already in $FILE"; exit 0; fi
  printf '%s  # %s\n' "$id" "$1" >> "$FILE"
  push
}

remove_from() {
  valid_name "$1"; ensure_file
  # by ID, so a renamed account is still found; falls back to the name in the file
  local id; id=$(lookup "$1" 2>/dev/null || grep -iE "# $1\$" "$FILE" | grep -oE '^[0-9]+' || true)
  [[ -n "$id" ]] && grep -qE "^$id( |$)" "$FILE" || { echo "$1 is not in $FILE"; exit 1; }
  tmp=$(mktemp "$FILE.XXXXXX"); trap 'rm -f "$tmp"' EXIT
  grep -vE "^$id( |$)" "$FILE" > "$tmp" || true
  if [[ $SECRET == ALLOWED_OWNER_IDS ]]; then grep -qE '^[0-9]+' "$tmp" || { echo "refusing to remove the last account" >&2; exit 1; }; fi
  mv "$tmp" "$FILE"
  push
}

case "$1" in
  list|blocked) [[ $# -eq 1 ]] || usage; ensure_file; cat "$FILE" ;;
  sync) [[ $# -eq 1 ]] || usage; ensure_file; push ;;  # resend the allowlist as it is, e.g. after a failed push
  add|block) [[ $# -eq 2 ]] || usage; add_to "$2" ;;
  remove|unblock) [[ $# -eq 2 ]] || usage; remove_from "$2" ;;
  *) usage ;;
esac
