#!/data/data/com.termux/files/usr/bin/bash
# Starts Cortex and restarts it if it crashes. Keep Termux open (see notification).
command -v termux-wake-lock >/dev/null && termux-wake-lock
set -a; . ~/.cortex.env; set +a
cd ~/cortex/backend
while true; do
  node --disable-warning=ExperimentalWarning src/server.js
  echo "Cortex stopped; restarting in 5s (Ctrl+C to quit)"; sleep 5
done
