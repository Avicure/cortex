#!/data/data/com.termux/files/usr/bin/bash
# Cortex one-time setup inside Termux. Safe to re-run.
set -e
echo "== Installing tools (a few minutes) =="
pkg update -y
pkg install -y nodejs-lts git cloudflared termux-api
node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(a<22||(a===22&&b<13)){console.log("Node too old: "+process.version);process.exit(1)}' \
  || { echo "Your Node is older than 22.13. Tell Cortex support the version above."; exit 1; }
cd ~
[ -d cortex ] || git clone https://github.com/Avicure/cortex.git
cd cortex && git pull --ff-only || true
cd backend && npm ci --omit=dev
ENVF=~/.cortex.env
if [ ! -f "$ENVF" ]; then
  echo
  echo "Paste the values when asked. Nothing is shown on screen while you paste; that is normal. Press Enter after each."
  read -r -s -p "Telegram bot token: " TG; echo
  read -r -s -p "Gemini API key: " GK; echo
  CODE=$(node -e 'console.log(require("crypto").randomBytes(4).toString("hex"))')
  umask 077
  { echo "TELEGRAM_BOT_TOKEN=$TG"; echo "GEMINI_API_KEY=$GK"; echo "OWNER_CLAIM_CODE=$CODE"; echo "PORT=8080"; echo "DB_PATH=$HOME/cortex-data/cortex.db"; } > "$ENVF"
  mkdir -p ~/cortex-data
  echo "Your owner code is: $CODE  (send this to the bot as: /start $CODE)"
fi
echo "Setup done. Start with:  bash ~/cortex/termux/start.sh"
