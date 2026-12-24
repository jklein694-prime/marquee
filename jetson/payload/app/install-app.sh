#!/usr/bin/env bash
# install-app.sh — host the Marquee web app (graph view, wiki browser, chat)
# ON the Nano at http://<nano-ip>:3000, reading the SAME vault the gardener
# tends. Run on the Nano during an ONLINE window:
#
#   sudo bash /opt/wikigardener/app/install-app.sh https://github.com/<you>/marquee.git
#
# HOW: the app is Next.js 16 / Node 20, which cannot run on JetPack 4.6's old
# glibc — so it runs inside a Docker container (containers bring their own
# libc). JetPack ships Docker.
#
# NOTES:
#   - The chat calls the Claude API (key from /etc/wikigardener/anthropic.key;
#     a subscription token in claude-oauth.token works too, on the slower
#     Agent SDK engine); graph/wiki browsing is fully offline.
#   - Memory: with the on-device AI retired (host-mode.sh) the app gets 2GB;
#     while llama-server is still installed it stays capped at 700MB.
#     Override with APP_MEMORY=<docker -m value>.
# FALLBACK: run the app on your laptop against a synced clone of the vault
#   (git sync keeps it fresh):  VAULT_PATH=~/vault npm run dev
set -euo pipefail

REPO_URL="${1:-}"
APP_DIR="${WG_APP_DIR:-/opt/wikigardener/app-src}"
ETC="${WG_ETC:-/etc/wikigardener}"
UNITS_DIR="${WG_UNITS_DIR:-/etc/systemd/system}"
VAULT=/var/lib/wikigardener/vault
IMAGE=node:20-bookworm-slim
if [ -z "${APP_MEMORY:-}" ]; then
  if [ -e "${WG_UNITS_DIR:-/etc/systemd/system}/llama-server.service" ]; then APP_MEMORY=700m; else APP_MEMORY=2g; fi
fi
# Node's heap: ~75% of the container limit, so V8 gives memory back before
# docker's OOM killer has to
case "$APP_MEMORY" in
  *[gG]) MEM_MB=$(( ${APP_MEMORY%[gG]} * 1024 )) ;;
  *[mM]) MEM_MB=${APP_MEMORY%[mM]} ;;
  *) MEM_MB=2048 ;;
esac
HEAP_MB=$(( MEM_MB * 3 / 4 ))

[ "$(id -u)" = 0 ] || { echo "run as root: sudo bash install-app.sh <repo-url>" >&2; exit 1; }
[ -n "$REPO_URL" ] || [ -d "$APP_DIR" ] || {
  echo "usage: install-app.sh <git-url-of-your-marquee-repo>" >&2; exit 2; }

if ! command -v docker >/dev/null; then
  cat >&2 <<'EOF'
Docker not found. One-time online fix:
  sudo apt update && sudo apt install -y docker.io
  sudo systemctl enable --now docker
then re-run this script.
EOF
  exit 1
fi

echo "== fetching the app"
if [ "${WG_SKIP_PULL:-}" = 1 ]; then
  echo "   (checkout already updated by wikigardener update)"
elif [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull --ff-only || {
    echo "FATAL: git pull failed — run 'sudo wikigardener update' instead," >&2
    echo "       which repairs a checkout with no origin/upstream." >&2
    exit 1; }
else
  git clone --depth 1 "$REPO_URL" "$APP_DIR"
fi

echo "== pulling $IMAGE (arm64)"
# best-effort: a flaky link must not kill the install when the image is
# already local; only die if it's neither pullable nor present
docker pull "$IMAGE" || docker image inspect "$IMAGE" >/dev/null 2>&1 \
  || { echo "FATAL: $IMAGE not present and pull failed" >&2; exit 1; }

echo "== npm ci + next build inside the container (slow on the Nano; one-time per update)"
# the build is the RAM-hungriest moment this device ever sees — pause the
# resident model server so the 4GB (plus swap) belongs to the compiler
LLAMA_WAS_ACTIVE=0
if systemctl is-active --quiet llama-server; then
  LLAMA_WAS_ACTIVE=1
  echo "   pausing llama-server for the build (restarted after)"
  systemctl stop llama-server
fi
BUILD_RC=0
docker run --rm -v "$APP_DIR":/app -w /app \
  -e NODE_OPTIONS=--max-old-space-size=2048 "$IMAGE" \
  sh -c "npm ci --no-audit --no-fund && npm run build" || BUILD_RC=$?
if [ "$LLAMA_WAS_ACTIVE" = 1 ]; then
  systemctl start llama-server
fi
if [ "$BUILD_RC" != 0 ]; then
  echo "FATAL: app build failed (rc=$BUILD_RC). The gardener is unaffected." >&2
  echo "Fallback: run the app on your laptop against the git-synced vault." >&2
  exit "$BUILD_RC"
fi

echo "== installing wikigardener-app.service"
# secrets reach the container through a root-only env file, never through the
# world-readable unit or `docker run` arguments
#  - CLAUDE_CODE_OAUTH_TOKEN: subscription auth for the chat agent, minted by
#    `claude setup-token` on any logged-in machine and copied to the Nano
#  - TMDB_API_KEY: movie search/posters; .env.local never travels via git
ENV_FILE="$ETC/app.env"
mkdir -p "$ETC"
install -m 600 /dev/null "$ENV_FILE"  # (re)create 0600 before anything secret lands
for pair in ANTHROPIC_API_KEY:anthropic.key \
            CLAUDE_CODE_OAUTH_TOKEN:claude-oauth.token \
            TMDB_API_KEY:tmdb.key; do
  src="$ETC/${pair#*:}"
  value=""
  if [ -f "$src" ]; then
    chmod 600 "$src"  # hand-made key files are often left world-readable
    value="$(tr -d '[:space:]' < "$src")"
  fi
  printf '%s=%s\n' "${pair%%:*}" "$value" >> "$ENV_FILE"
done
cat > "$UNITS_DIR/wikigardener-app.service" <<EOF
[Unit]
Description=Marquee wiki app (Dockerized Next.js) on :3000
After=docker.service
Requires=docker.service

[Service]
ExecStartPre=-/usr/bin/docker rm -f wikigardener-app
ExecStart=/usr/bin/docker run --name wikigardener-app --rm \\
  -p 3000:3000 -m $APP_MEMORY \\
  -e NODE_OPTIONS=--max-old-space-size=$HEAP_MB \\
  -v $APP_DIR:/app -w /app \\
  -v $VAULT:/vault \\
  -e VAULT_PATH=/vault \\
  -e IS_SANDBOX=1 \\
  --env-file $ENV_FILE \\
  $IMAGE npm start
ExecStop=/usr/bin/docker stop wikigardener-app
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
# enable --now is a no-op when the unit is already active, which left the OLD
# container serving a rebuilt .next (its manifest pointed at deleted CSS/JS
# chunks: an unstyled page). Always restart so the new build is what's served.
systemctl enable wikigardener-app.service
systemctl restart wikigardener-app.service

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
cat <<EOF

== app installed ==
  open:      http://${IP:-<nano-ip>}:3000     (graph view + wiki + chat)
  status:    systemctl status wikigardener-app
  update:    sudo wikigardener update   (pulls + rebuilds; safe to disconnect)
  NOTE: the vault is mounted read-write (chat writes pages directly via the
  page-writer subagent); the gardener also writes on its own timer. Both go
  through git, which serializes commits itself — a rare overlap fails one
  side's operation for that cycle, it doesn't corrupt anything. Chat needs an
  online window; browsing works offline.
EOF
