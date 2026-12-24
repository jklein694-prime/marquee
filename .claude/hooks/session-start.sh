#!/bin/bash
# SessionStart hook: make typecheck, lint and tests runnable in cloud sessions,
# and put node_modules/next/dist/docs on disk (AGENTS.md requires reading it).
set -euo pipefail

# Cloud sessions only. Local machines manage their own dependencies.
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-.}"

# Optional tool: jetson/ci/shellcheck.sh hard-fails without it. Never block
# session start on it.
if ! command -v shellcheck >/dev/null 2>&1; then
  (apt-get update -qq && apt-get install -y -qq shellcheck) >/dev/null 2>&1 \
    || echo "session-start: shellcheck not installed (optional)" >&2
fi

# Run the install only if a listed file changed since the last successful one.
# The hash file lives in node_modules, so it disappears with the packages.
hashes=node_modules/.session-start.sha256
if ! sha256sum --check --status "$hashes" 2>/dev/null; then
  # Remove old hashes first so a failed install runs again next time.
  rm -f "$hashes"

  # Playwright browsers are pre-installed in cloud containers; don't fetch another copy.
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --no-audit --no-fund

  sha256sum .claude/hooks/session-start.sh package.json package-lock.json > "$hashes" \
    || rm -f "$hashes"
fi
