#!/data/data/com.termux/files/usr/bin/bash
# Only needed for OTHER people's phones. Prints a temporary https address; it changes on every restart.
cloudflared tunnel --url http://localhost:8080
