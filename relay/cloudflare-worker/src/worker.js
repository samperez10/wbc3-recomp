/**
 * Warlords Battlecry III — Zero-Storage Cloudflare Worker + Durable Object Room Relay
 *
 * Binary Relay Protocol (WBC3-RELAY-v1) over RFC 6455 binary WebSocket frames:
 *   0x01 RLY_MSG_ROOM_ASSIGNED : [0x01][code_len:u8][UTF-8 "WB-XXXX"]       (Server -> Host)
 *   0x02 RLY_MSG_PEER_JOIN     : [0x02][conn_id:u16le]                      (Server -> Host)
 *   0x03 RLY_MSG_PEER_LEFT     : [0x03][conn_id:u16le]                      (Server -> Host)
 *   0x04 RLY_MSG_DATA          : [0x04][conn_id:u16le][dp8_frame...]        (Bidirectional)
 *   0x05 RLY_MSG_ERROR         : [0x05][err_code:u8][len:u8][UTF-8 msg]     (Server -> Peer)
 *   0x06 RLY_MSG_JOIN_OK       : [0x06][conn_id:u16le]                      (Server -> Client)
 *   0x07 RLY_MSG_PING          : [0x07]                                     (Peer -> Server)
 *   0x08 RLY_MSG_PONG          : [0x08]                                     (Server -> Peer)
 *
 * Error codes (0x05):
 *   1 = ERR_NOT_FOUND (wrong / expired room code)
 *   2 = ERR_ROOM_FULL (max 6 players reached)
 *   3 = ERR_HOST_LEFT (host closed or dropped)
 *   4 = ERR_BAD_REQ   (malformed request / room already hosted)
 *
 * Automatic Room Lifecycle (Zero Persistent Storage):
 *   - All state lives purely on active WebSocket attachments (0 bytes in DO storage/KV).
 *   - Host disconnect immediately notifies & closes all clients -> DO auto-evicts.
 *   - Durable Object alarm() prunes dead sockets after 60s silence and auto-closes
 *     abandoned/idle rooms after 15 minutes of inactivity.
 */

const RLY_MSG_ROOM_ASSIGNED = 0x01;
const RLY_MSG_PEER_JOIN     = 0x02;
const RLY_MSG_PEER_LEFT     = 0x03;
const RLY_MSG_DATA          = 0x04;
const RLY_MSG_ERROR         = 0x05;
const RLY_MSG_JOIN_OK       = 0x06;
const RLY_MSG_PING          = 0x07;
const RLY_MSG_PONG          = 0x08;

const ERR_NOT_FOUND = 1;
const ERR_ROOM_FULL = 2;
const ERR_HOST_LEFT = 3;
const ERR_BAD_REQ   = 4;

const MAX_FRAME_BYTES     = 262144;         // 256 KB safety cap
const IDLE_ROOM_MS        = 15 * 60 * 1000; // 15 minutes idle auto-remove
const DEAD_SOCKET_MS      = 60 * 1000;      // 60 seconds dead-socket timeout
const ALARM_INTERVAL_MS   = 30 * 1000;      // Check every 30s while active
const ROOM_ALPHABET       = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // No 0/O/1/I

function generateRoomCode() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let suffix = "";
  for (let i = 0; i < 4; i++) {
    suffix += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return `WB-${suffix}`;
}

function normalizeRoomCode(raw) {
  if (!raw) return "";
  let s = raw.toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (s === "NEW") return "NEW";
  if (s.length === 4 && !s.includes("-")) return `WB-${s}`;
  if (s.length === 6 && s.startsWith("WB") && !s.includes("-")) {
    return `WB-${s.slice(2)}`;
  }
  if (!/^[A-Z0-9-]{4,10}$/.test(s)) return "";
  return s;
}

function makeErrorFrame(errCode, text) {
  const enc = new TextEncoder().encode(text || "Relay error");
  const n = Math.min(enc.length, 200);
  const out = new Uint8Array(3 + n);
  out[0] = RLY_MSG_ERROR;
  out[1] = errCode & 0xff;
  out[2] = n & 0xff;
  out.set(enc.subarray(0, n), 3);
  return out;
}

function makeRoomAssignedFrame(code) {
  const enc = new TextEncoder().encode(code);
  const out = new Uint8Array(2 + enc.length);
  out[0] = RLY_MSG_ROOM_ASSIGNED;
  out[1] = enc.length & 0xff;
  out.set(enc, 2);
  return out;
}

function makeConnFrame(type, connId) {
  const out = new Uint8Array(3);
  out[0] = type;
  out[1] = connId & 0xff;
  out[2] = (connId >> 8) & 0xff;
  return out;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Health check endpoint
    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response(
        JSON.stringify({ service: "wbc3-relay", version: "1.5.0", status: "ok" }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    // WebSocket room route: /room/<CODE|NEW>?role=host|client&max=6
    const match = url.pathname.match(/^\/room\/([^/]+)$/);
    if (!match) {
      return new Response("Not Found", { status: 404 });
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket Upgrade", { status: 426 });
    }

    const role = (url.searchParams.get("role") || "client").toLowerCase();
    let code = normalizeRoomCode(decodeURIComponent(match[1]));
    if (!code) {
      return new Response("Invalid room code", { status: 400 });
    }
    if (code === "NEW") {
      if (role !== "host") {
        return new Response("Only host can allocate NEW room", { status: 400 });
      }
      code = generateRoomCode();
    }

    const id = env.WBC3_ROOMS.idFromName(code);
    const stub = env.WBC3_ROOMS.get(id);

    // Forward normalized room code & params to the room Durable Object
    const doUrl = new URL(request.url);
    doUrl.pathname = `/room/${code}`;
    return stub.fetch(new Request(doUrl.toString(), request));
  },
};

export class Wbc3RoomDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  getHostSocket() {
    const hosts = this.state.getWebSockets("host");
    return hosts.length > 0 ? hosts[0] : null;
  }

  getClientSockets() {
    return this.state.getWebSockets("client");
  }

  findClientById(connId) {
    for (const ws of this.getClientSockets()) {
      const att = ws.deserializeAttachment();
      if (att && att.connId === connId) return ws;
    }
    return null;
  }

  allocateConnId() {
    const used = new Set();
    for (const ws of this.getClientSockets()) {
      const att = ws.deserializeAttachment();
      if (att && att.connId) used.add(att.connId);
    }
    for (let id = 1; id <= 65000; id++) {
      if (!used.has(id)) return id;
    }
    return 0;
  }

  async scheduleCleanupAlarm() {
    const all = this.state.getWebSockets();
    if (all.length === 0) {
      await this.state.storage.deleteAlarm();
      return;
    }
    const existing = await this.state.storage.getAlarm();
    if (!existing) {
      await this.state.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const code = decodeURIComponent(url.pathname.replace(/^\/room\//, ""));
    const role = (url.searchParams.get("role") || "client").toLowerCase();
    const now = Date.now();

    const pair = new WebSocketPair();
    const [clientSide, serverSide] = Object.values(pair);

    if (role === "host") {
      // Reject if room already has a live host
      const existingHost = this.getHostSocket();
      if (existingHost) {
        this.state.acceptWebSocket(serverSide, ["reject"]);
        try {
          serverSide.send(makeErrorFrame(ERR_BAD_REQ, "Room code already in use"));
          serverSide.close(4003, "Room already hosted");
        } catch {}
        return new Response(null, { status: 101, webSocket: clientSide });
      }

      const rawMax = parseInt(url.searchParams.get("max") || "6", 10);
      const maxPlayers = Math.max(2, Math.min(6, Number.isFinite(rawMax) ? rawMax : 6));

      this.state.acceptWebSocket(serverSide, ["host"]);
      serverSide.serializeAttachment({
        role: "host",
        code,
        maxPlayers,
        lastSeenMs: now,
        lastActivityMs: now,
      });

      try {
        serverSide.send(makeRoomAssignedFrame(code));
      } catch {}
      await this.scheduleCleanupAlarm();
      return new Response(null, { status: 101, webSocket: clientSide });
    }

    // Client join path: never create a phantom room without an active host
    const hostWs = this.getHostSocket();
    if (!hostWs) {
      this.state.acceptWebSocket(serverSide, ["reject"]);
      try {
        serverSide.send(makeErrorFrame(ERR_NOT_FOUND, `Room ${code} not found or closed`));
        serverSide.close(4004, "Room not found");
      } catch {}
      return new Response(null, { status: 101, webSocket: clientSide });
    }

    const hostAtt = hostWs.deserializeAttachment() || { maxPlayers: 6 };
    const maxPlayers = Math.max(2, Math.min(6, hostAtt.maxPlayers || 6));
    const clients = this.getClientSockets();
    // Total players = 1 (host) + active clients
    if (clients.length + 1 >= maxPlayers) {
      this.state.acceptWebSocket(serverSide, ["reject"]);
      try {
        serverSide.send(
          makeErrorFrame(ERR_ROOM_FULL, `Room ${code} is full (${maxPlayers}/${maxPlayers} players)`)
        );
        serverSide.close(4002, "Room full");
      } catch {}
      return new Response(null, { status: 101, webSocket: clientSide });
    }

    const connId = this.allocateConnId();
    if (!connId) {
      this.state.acceptWebSocket(serverSide, ["reject"]);
      try {
        serverSide.send(makeErrorFrame(ERR_ROOM_FULL, "Room capacity exhausted"));
        serverSide.close(4002, "Room full");
      } catch {}
      return new Response(null, { status: 101, webSocket: clientSide });
    }

    this.state.acceptWebSocket(serverSide, ["client"]);
    serverSide.serializeAttachment({
      role: "client",
      code,
      connId,
      lastSeenMs: now,
    });

    // Bump host room activity timestamp
    hostAtt.lastActivityMs = now;
    hostWs.serializeAttachment(hostAtt);

    try {
      serverSide.send(makeConnFrame(RLY_MSG_JOIN_OK, connId));
      hostWs.send(makeConnFrame(RLY_MSG_PEER_JOIN, connId));
    } catch {}

    await this.scheduleCleanupAlarm();
    return new Response(null, { status: 101, webSocket: clientSide });
  }

  async webSocketMessage(ws, message) {
    const att = ws.deserializeAttachment();
    if (!att || att.role === "reject") return;

    const bytes = message instanceof ArrayBuffer
      ? new Uint8Array(message)
      : (typeof message === "string" ? new TextEncoder().encode(message) : null);
    if (!bytes || bytes.length === 0 || bytes.length > MAX_FRAME_BYTES) return;

    const now = Date.now();
    att.lastSeenMs = now;
    const type = bytes[0];

    if (type === RLY_MSG_PING) {
      ws.serializeAttachment(att);
      try { ws.send(new Uint8Array([RLY_MSG_PONG])); } catch {}
      return;
    }

    if (type !== RLY_MSG_DATA || bytes.length < 4) {
      ws.serializeAttachment(att);
      return;
    }

    if (att.role === "host") {
      att.lastActivityMs = now;
      ws.serializeAttachment(att);
      const targetId = bytes[1] | (bytes[2] << 8);
      const targetWs = this.findClientById(targetId);
      if (targetWs) {
        try {
          targetWs.send(bytes);
        } catch {
          this.handleClientGone(targetWs);
        }
      }
    } else if (att.role === "client") {
      ws.serializeAttachment(att);
      const hostWs = this.getHostSocket();
      if (!hostWs) {
        try {
          ws.send(makeErrorFrame(ERR_HOST_LEFT, "Host left the room"));
          ws.close(4001, "Host left");
        } catch {}
        return;
      }
      // Stamp verified client connId into bytes[1..2] before forwarding to Host
      const fwd = new Uint8Array(bytes.length);
      fwd.set(bytes);
      fwd[1] = att.connId & 0xff;
      fwd[2] = (att.connId >> 8) & 0xff;

      const hostAtt = hostWs.deserializeAttachment();
      if (hostAtt) {
        hostAtt.lastActivityMs = now;
        hostWs.serializeAttachment(hostAtt);
      }
      try {
        hostWs.send(fwd);
      } catch {
        this.teardownRoom("Host disconnected");
      }
    }
  }

  async webSocketClose(ws) {
    this.handleSocketGone(ws);
  }

  async webSocketError(ws) {
    this.handleSocketGone(ws);
  }

  handleSocketGone(ws) {
    const att = ws.deserializeAttachment();
    if (!att) return;
    if (att.role === "host") {
      this.teardownRoom("Host left the room");
    } else if (att.role === "client") {
      this.handleClientGone(ws);
    }
  }

  handleClientGone(clientWs) {
    const att = clientWs.deserializeAttachment();
    if (!att || att.notifiedGone) return;
    att.notifiedGone = true;
    try { clientWs.serializeAttachment(att); } catch {}
    const hostWs = this.getHostSocket();
    if (hostWs && att.connId) {
      try { hostWs.send(makeConnFrame(RLY_MSG_PEER_LEFT, att.connId)); } catch {}
    }
    try { clientWs.close(1000, "Disconnected"); } catch {}
  }

  teardownRoom(reason) {
    const errFrame = makeErrorFrame(ERR_HOST_LEFT, reason);
    for (const c of this.getClientSockets()) {
      try { c.send(errFrame); } catch {}
      try { c.close(4001, reason); } catch {}
    }
    for (const h of this.state.getWebSockets("host")) {
      try { h.close(1000, reason); } catch {}
    }
  }

  async alarm() {
    const now = Date.now();
    const hostWs = this.getHostSocket();

    // No host left -> clean up any stray clients immediately
    if (!hostWs) {
      this.teardownRoom("Room closed");
      await this.state.storage.deleteAlarm();
      return;
    }

    const hostAtt = hostWs.deserializeAttachment() || { lastSeenMs: now, lastActivityMs: now };
    if (now - (hostAtt.lastSeenMs || 0) > DEAD_SOCKET_MS) {
      this.teardownRoom("Host connection timed out");
      await this.state.storage.deleteAlarm();
      return;
    }
    if (now - (hostAtt.lastActivityMs || 0) > IDLE_ROOM_MS) {
      this.teardownRoom("Room closed due to 15m inactivity");
      await this.state.storage.deleteAlarm();
      return;
    }

    // Prune dead client sockets
    for (const c of this.getClientSockets()) {
      const att = c.deserializeAttachment();
      if (att && now - (att.lastSeenMs || 0) > DEAD_SOCKET_MS) {
        this.handleClientGone(c);
      }
    }

    if (this.state.getWebSockets().length > 0) {
      await this.state.storage.setAlarm(Date.now() + ALARM_INTERVAL_MS);
    } else {
      await this.state.storage.deleteAlarm();
    }
  }
}
