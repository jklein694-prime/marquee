#!/bin/bash
# PreToolUse hook (Edit|Write|MultiEdit): refuse direct edits to files that
# should only change through tooling or never be committed.
# Exit 2 blocks the call and sends stderr back to Claude.
set -euo pipefail

path="$(jq -r '.tool_input.file_path // empty')"
[ -n "$path" ] || exit 0

base="$(basename "$path")"

case "$base" in
  package-lock.json)
    echo "Blocked: $base is generated. Change package.json and run npm install instead." >&2
    exit 2
    ;;
  .env.example)
    exit 0
    ;;
  .env|.env.*)
    echo "Blocked: $base can hold real secrets. Edit .env.example for documented defaults, and ask the user to set real values." >&2
    exit 2
    ;;
esac
exit 0
