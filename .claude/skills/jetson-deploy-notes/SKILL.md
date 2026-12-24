---
name: jetson-deploy-notes
description: Background on installing, updating, and reaching the wikigardener Jetson Nano that hosts Marquee: SSH and Termius access, Tailscale HTTPS, host-mode, update flow, and common failures. Use when the question involves the Nano, wikigardener, Tailscale, Termius, or the iPhone home-screen install.
user-invocable: false
---

# wikigardener (Jetson Nano) operating notes

Sources of truth: `jetson/README.md` (reference), `jetson/QUICKSTART.md` (flash and
first boot), `jetson/payload/host-mode.sh` (HTTPS), `jetson/payload/update.sh`.
Re-read them when details matter; this is the map.

## Reaching the Nano
- Login user is `gardener`. Hostname is `wikigardener` once `wikigardener setup` has run.
- Over the USB cable the Nano is always `192.168.55.1`.
- `wikigardener.local` is mDNS. It works from a Mac but often fails on iPhones and in
  Termius, so use the IP (`hostname -I` on the Nano) or the Tailscale address.
- No Wi-Fi on the original Nano. A USB Wi-Fi dongle must have a driver in JetPack's kernel.

## Tailscale and HTTPS (iPhone install and push need HTTPS)
- Nothing in the repo installs Tailscale. Install by hand, then `sudo tailscale up`.
- In the Tailscale admin console DNS page, enable both MagicDNS and HTTPS Certificates.
- `sudo bash /opt/wikigardener/host-mode.sh` publishes port 3000 with `tailscale serve`.
  It exits quietly (code 0) if Tailscale is missing or logged out, so check its output.
- Every `sudo wikigardener update` runs host-mode.sh again.
- App URL: `https://<nano-name>.<tailnet>.ts.net`. Termius can use `tailscale ip -4`
  (a 100.x address) on port 22 from any network.

## Common commands
- `sudo wikigardener update` pulls main, retires local AI, publishes HTTPS, rebuilds.
  `sudo wikigardener update log` reattaches to a running update.
- First app install: `sudo bash /opt/wikigardener/app/install-app.sh <git-url>`.
- Dashboard `http://<nano-ip>:8088`, password in `/etc/wikigardener/dashboard.token`.
- App runs in a Docker Node 20 container (the Nano's glibc is too old for Node 20),
  capped at 2GB once on-device AI is retired.

## Constraints when changing jetson/ code
- Python 3.6.9 only, GCC 7 only. See `jetson/ci/py36-compat-check.sh`.
- Scripts run as root, headless. Keep them idempotent and make optional steps degrade
  without aborting the update.
- `jetson/wikigardener-payload/` is gitignored build output (`build-payload.sh`) yet some
  files in it are tracked. Confirm with the user before editing it by hand.
