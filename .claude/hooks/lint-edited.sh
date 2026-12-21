#!/bin/bash
# PostToolUse hook (Edit|Write|MultiEdit): lint only the file just changed.
# Full typecheck is deliberately not run here (too slow per edit); use the
# /check skill for that. Exit 2 feeds lint errors back to Claude.
set -uo pipefail

path="$(jq -r '.tool_input.file_path // empty')"
[ -n "$path" ] || exit 0

case "$path" in
  *.ts|*.tsx|*.js|*.jsx|*.mjs) ;;
  *) exit 0 ;;
esac

# Files under jetson/ and generated output are not part of the app's lint scope.
case "$path" in
  */jetson/*|*/node_modules/*|*/.next/*) exit 0 ;;
esac

cd "${CLAUDE_PROJECT_DIR:-.}"
[ -x node_modules/.bin/eslint ] || exit 0   # deps not installed yet: skip quietly
[ -f "$path" ] || exit 0

if ! out="$(node_modules/.bin/eslint --no-warn-ignored "$path" 2>&1)"; then
  printf 'eslint found problems in %s:\n%s\n' "$path" "$out" >&2
  exit 2
fi
exit 0
