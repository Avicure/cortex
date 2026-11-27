#!/bin/bash
# GCP VM startup script (Debian 12). Reads settings from VM metadata, installs everything, keeps Cortex running.
# Metadata keys (set by the owner in the console): TELEGRAM_BOT_TOKEN, GEMINI_API_KEY, OWNER_CLAIM_CODE, DOMAIN, REPO_URL
set -euo pipefail
md() { curl -fs -H 'Metadata-Flavor: Google' "http://metadata.google.internal/computeMetadata/v1/instance/attributes/$1" || true; }
TELEGRAM_BOT_TOKEN=$(md TELEGRAM_BOT_TOKEN); GEMINI_API_KEY=$(md GEMINI_API_KEY)
OWNER_CLAIM_CODE=$(md OWNER_CLAIM_CODE); DOMAIN=$(md DOMAIN); REPO_URL=$(md REPO_URL)

if ! command -v node >/dev/null; then
  apt-get update -y && apt-get install -y curl git debian-keyring debian-archive-keyring apt-transport-https gnupg
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy.list
  apt-get update -y && apt-get install -y caddy
  # 1 GB RAM box: add swap
  [ -f /swapfile ] || { fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; }
fi
id cortex >/dev/null 2>&1 || useradd -m -s /usr/sbin/nologin cortex
if [ -d /opt/cortex/.git ]; then git -C /opt/cortex pull -q; else git clone -q "$REPO_URL" /opt/cortex; fi
(cd /opt/cortex/backend && npm ci --omit=dev)
mkdir -p /var/lib/cortex && chown -R cortex:cortex /var/lib/cortex /opt/cortex
umask 077
cat > /etc/cortex.env <<ENV
TELEGRAM_BOT_TOKEN=$TELEGRAM_BOT_TOKEN
GEMINI_API_KEY=$GEMINI_API_KEY
OWNER_CLAIM_CODE=$OWNER_CLAIM_CODE
DB_PATH=/var/lib/cortex/cortex.db
PORT=8080
ENV
cat > /etc/systemd/system/cortex.service <<'UNIT'
[Unit]
Description=Cortex brain
After=network-online.target
[Service]
User=cortex
WorkingDirectory=/opt/cortex/backend
EnvironmentFile=/etc/cortex.env
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning src/server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
[Install]
WantedBy=multi-user.target
UNIT
if [ -n "$DOMAIN" ]; then
  printf '%s {\n  reverse_proxy 127.0.0.1:8080\n}\n' "$DOMAIN" > /etc/caddy/Caddyfile
  systemctl restart caddy
fi
systemctl daemon-reload && systemctl enable cortex && systemctl restart cortex
