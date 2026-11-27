# Cortex V1

Telegram bot (the face) + cloud brain (Node.js) + headless Android app (the hands).

- `backend/`  cloud brain: Telegram bot, WebSocket bridge, SQLite, PII redaction, Gemini decision engine, safety limits, adapters (`src/adapters/instamart.js`)
- `android/`  headless Kotlin app: AccessibilityService + WebSocket client + foreground service

## Safety rules (enforced in code)
- Cortex never types a UPI PIN and never acts inside a payment app (blocklist in the Android app).
- Rs 1,500 per order, Rs 3,000 per day; approvals are tied to the exact cart and expire.
- /stop is a kill switch: cancels runs, tells the phone to stop, blocks new commands until /resume.
- PII is redacted before anything goes to Gemini.
- Every command to the phone is HMAC-signed and expires after 60 seconds.

## Run the tests
    cd backend && npm install && npm test

## Status
Backend logic is covered by automated tests with a simulated phone. The Android app compiles but has not
been run on a real device. Swiggy screen selectors (`adapters/instamart.js`) are unverified guesses and
must be tuned from real device logs.
