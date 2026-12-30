# Warlords Battlecry III — Online Room Relay

Lightweight WebSocket (`wss://` on port 443) room multiplexer for playing **Warlords Battlecry III** over mobile data (4G/5G CGNAT) and separate Wi-Fi networks with short 6-character Room Codes (e.g. `WB-4829`).

## Features
- **Zero persistent storage**: All room state lives strictly on active WebSocket connections; Cloudflare auto-evicts each Durable Object the instant all sockets disconnect.
- **Up to 6 players per room**: Strictly enforces WBC3's 6-player engine limit (`ERR_ROOM_FULL` on 7th joiner).
- **Automatic cleanup**:
  - Instant teardown when the Host disconnects (`Host left`).
  - Automatic **15-minute** inactivity timeout via Durable Object `alarm()`.
  - **60-second** dead-socket pruning (20 s ping/pong keepalive).
- **Wrong/expired room protection**: Clients never create phantom rooms (`ERR_NOT_FOUND`).

---

## Option 1: Deploy Free on Cloudflare Workers + Durable Objects (Recommended)

```bash
cd relay/cloudflare-worker
wrangler login        # once
wrangler deploy
```

Cloudflare prints your Worker URL, e.g.:
```
https://wbc3-relay.<your-subdomain>.workers.dev
```

In **Warlords Battlecry III** (Android):
1. Open **Launcher → Settings → Online Relay Server** (or in-game **Quick Menu `‹` → Online Relay**).
2. Paste `wss://wbc3-relay.<your-subdomain>.workers.dev` and save.
3. Host creates a room under **Multiplayer → Online** → shares **`WB-4829`** → Friends enter **`WB-4829`** in **Join Game**!

---

## Option 2: Local / Self-Hosted Python Relay

Zero external dependencies (Python 3.10+):
```bash
python3 relay/wbc3_relay.py 0.0.0.0 8787
```
Place behind Nginx/Caddy with TLS for `wss://`, or use `ws://<host>:8787` for local testing.
