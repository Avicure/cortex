#!/data/data/com.termux/files/usr/bin/bash
# (Re-)enter the Telegram bot token and Gemini key. Checks each one before saving. Safe to re-run.
ENVF=~/.cortex.env
[ -f "$ENVF" ] && . "$ENVF"
check() { # $1=kind
  node -e '
const k=process.argv[1];
const u=k==="tg"?"https://api.telegram.org/bot"+process.env.V.trim()+"/getMe":"https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key="+process.env.V.trim();
fetch(u).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(2));' "$1"
}
ask() { # $1=kind $2=label
  while true; do
    read -r -s -p "$2: " V; echo
    V=$(printf %s "$V" | tr -d ' \r\n\t')
    export V
    check "$1"; rc=$?
    if [ $rc -eq 0 ]; then echo "  OK, accepted."; RESULT="$V"; return; fi
    if [ $rc -eq 2 ]; then echo "  No internet to check it. Try again."; else echo "  That one was rejected. Copy it again and paste."; fi
  done
}
echo "Paste each value, then press Enter. Nothing shows on screen; that is normal."
ask tg "Telegram bot token"; TG="$RESULT"
ask gm "Gemini API key"; GK="$RESULT"
CODE=${OWNER_CLAIM_CODE:-$(node -e 'console.log(require("crypto").randomBytes(4).toString("hex"))')}
mkdir -p ~/cortex-data; umask 077
{ echo "TELEGRAM_BOT_TOKEN=$TG"; echo "GEMINI_API_KEY=$GK"; echo "OWNER_CLAIM_CODE=$CODE"; echo "PORT=8080"; echo "DB_PATH=$HOME/cortex-data/cortex.db"; } > "$ENVF"
echo "Saved. Your owner code is: $CODE  (send to the bot as: /start $CODE)"
