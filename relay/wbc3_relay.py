#!/usr/bin/env python3
"""
Zero-dependency Python 3 WebSocket Relay for Warlords Battlecry III (WBC3-RELAY-v1).
Implements the exact same binary protocol & room lifecycle as relay/cloudflare-worker/src/worker.js.
Used for automated CTest end-to-end verification and optional self-hosting.
"""

import asyncio
import base64
import hashlib
import os
import secrets
import struct
import sys
import time
import urllib.parse

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

RLY_MSG_ROOM_ASSIGNED = 0x01
RLY_MSG_PEER_JOIN     = 0x02
RLY_MSG_PEER_LEFT     = 0x03
RLY_MSG_DATA          = 0x04
RLY_MSG_ERROR         = 0x05
RLY_MSG_JOIN_OK       = 0x06
RLY_MSG_PING          = 0x07
RLY_MSG_PONG          = 0x08

ERR_NOT_FOUND = 1
ERR_ROOM_FULL = 2
ERR_HOST_LEFT = 3
ERR_BAD_REQ   = 4

ROOM_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
MAX_FRAME_BYTES = 262144
IDLE_ROOM_SECS = 15 * 60


def gen_room_code(existing):
    for _ in range(100):
        code = "WB-" + "".join(secrets.choice(ROOM_ALPHABET) for _ in range(4))
        if code not in existing:
            return code
    return "WB-9999"


def norm_room_code(raw):
    s = "".join(ch for ch in raw.upper() if ch.isalnum() or ch == "-")
    if s == "NEW":
        return "NEW"
    if len(s) == 4 and "-" not in s:
        return "WB-" + s
    if len(s) == 6 and s.startswith("WB") and "-" not in s:
        return "WB-" + s[2:]
    return s if 4 <= len(s) <= 10 else ""


def encode_ws_frame(payload: bytes, opcode: int = 0x02) -> bytes:
    n = len(payload)
    hdr = bytearray([0x80 | (opcode & 0x0F)])
    if n < 126:
        hdr.append(n)
    elif n < 65536:
        hdr.append(126)
        hdr.extend(struct.pack("!H", n))
    else:
        hdr.append(127)
        hdr.extend(struct.pack("!Q", n))
    return bytes(hdr) + payload


async def read_ws_frame(reader: asyncio.StreamReader):
    hdr = await reader.readexactly(2)
    opcode = hdr[0] & 0x0F
    masked = (hdr[1] & 0x80) != 0
    length = hdr[1] & 0x7F
    if length == 126:
        length = struct.unpack("!H", await reader.readexactly(2))[0]
    elif length == 127:
        length = struct.unpack("!Q", await reader.readexactly(8))[0]
    if length > MAX_FRAME_BYTES:
        raise ValueError("Frame too large")
    mask = await reader.readexactly(4) if masked else None
    data = bytearray(await reader.readexactly(length))
    if mask:
        for i in range(length):
            data[i] ^= mask[i & 3]
    return opcode, bytes(data)


def make_error(code: int, text: str) -> bytes:
    raw = text.encode("utf-8")[:200]
    return bytes([RLY_MSG_ERROR, code & 0xFF, len(raw)]) + raw


class Room:
    def __init__(self, code: str, host_writer: asyncio.StreamWriter, max_players: int):
        self.code = code
        self.host_writer = host_writer
        self.max_players = max(2, min(6, max_players))
        self.clients = {}  # conn_id -> StreamWriter
        self.next_id = 1
        self.last_activity = time.monotonic()


rooms: dict[str, Room] = {}


async def safe_send(writer: asyncio.StreamWriter, payload: bytes, opcode: int = 0x02):
    try:
        writer.write(encode_ws_frame(payload, opcode))
        await writer.drain()
    except Exception:
        pass


async def handle_ws(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
    role = None
    room = None
    conn_id = 0
    try:
        raw_req = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=10.0)
        lines = raw_req.decode("latin1").split("\r\n")
        req_parts = lines[0].split(" ")
        if len(req_parts) < 2:
            writer.close()
            return
        parsed = urllib.parse.urlparse(req_parts[1])
        headers = {}
        for ln in lines[1:]:
            if ":" in ln:
                k, v = ln.split(":", 1)
                headers[k.strip().lower()] = v.strip()

        ws_key = headers.get("sec-websocket-key", "")
        if not ws_key:
            writer.write(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 2\r\n\r\nok")
            await writer.drain()
            writer.close()
            return

        accept = base64.b64encode(hashlib.sha1((ws_key + WS_GUID).encode("ascii")).digest()).decode("ascii")
        writer.write(
            (
                "HTTP/1.1 101 Switching Protocols\r\n"
                "Upgrade: websocket\r\n"
                "Connection: Upgrade\r\n"
                f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
            ).encode("ascii")
        )
        await writer.drain()

        if not parsed.path.startswith("/room/"):
            await safe_send(writer, make_error(ERR_BAD_REQ, "Invalid path"))
            writer.close()
            return

        qs = urllib.parse.parse_qs(parsed.query)
        role = (qs.get("role", ["client"])[0]).lower()
        code = norm_room_code(urllib.parse.unquote(parsed.path[len("/room/"):]))
        if not code:
            await safe_send(writer, make_error(ERR_BAD_REQ, "Invalid room code"))
            writer.close()
            return

        if role == "host":
            if code == "NEW":
                code = gen_room_code(rooms)
            elif code in rooms:
                await safe_send(writer, make_error(ERR_BAD_REQ, "Room already hosted"))
                writer.close()
                return
            max_p = int(qs.get("max", ["6"])[0])
            room = Room(code, writer, max_p)
            rooms[code] = room
            cbytes = code.encode("utf-8")
            await safe_send(writer, bytes([RLY_MSG_ROOM_ASSIGNED, len(cbytes)]) + cbytes)
        else:
            room = rooms.get(code)
            if not room:
                await safe_send(writer, make_error(ERR_NOT_FOUND, f"Room {code} not found or closed"))
                writer.close()
                return
            if len(room.clients) + 1 >= room.max_players:
                await safe_send(
                    writer,
                    make_error(ERR_ROOM_FULL, f"Room {code} is full ({room.max_players}/{room.max_players} players)"),
                )
                writer.close()
                return
            conn_id = room.next_id
            room.next_id = 1 if room.next_id >= 65000 else room.next_id + 1
            room.clients[conn_id] = writer
            room.last_activity = time.monotonic()
            await safe_send(writer, struct.pack("<BH", RLY_MSG_JOIN_OK, conn_id))
            await safe_send(room.host_writer, struct.pack("<BH", RLY_MSG_PEER_JOIN, conn_id))

        while True:
            opcode, data = await read_ws_frame(reader)
            if opcode == 0x08:
                break
            if opcode == 0x09:
                await safe_send(writer, data, opcode=0x0A)
                continue
            if not data:
                continue
            mtype = data[0]
            if mtype == RLY_MSG_PING:
                await safe_send(writer, bytes([RLY_MSG_PONG]))
                continue
            if mtype != RLY_MSG_DATA or len(data) < 4:
                continue

            room.last_activity = time.monotonic()
            if role == "host":
                target_id = struct.unpack_from("<H", data, 1)[0]
                cw = room.clients.get(target_id)
                if cw:
                    await safe_send(cw, data)
            else:
                fwd = bytearray(data)
                struct.pack_into("<H", fwd, 1, conn_id)
                await safe_send(room.host_writer, bytes(fwd))
    except Exception:
        pass
    finally:
        if room is not None:
            if role == "host":
                if rooms.get(room.code) is room:
                    del rooms[room.code]
                err = make_error(ERR_HOST_LEFT, "Host left the room")
                for cw in list(room.clients.values()):
                    await safe_send(cw, err)
                    try:
                        cw.close()
                    except Exception:
                        pass
                room.clients.clear()
            elif role == "client" and conn_id in room.clients:
                del room.clients[conn_id]
                await safe_send(room.host_writer, struct.pack("<BH", RLY_MSG_PEER_LEFT, conn_id))
        try:
            writer.close()
        except Exception:
            pass


async def idle_reaper():
    while True:
        await asyncio.sleep(30)
        now = time.monotonic()
        for code, r in list(rooms.items()):
            if now - r.last_activity > IDLE_ROOM_SECS:
                del rooms[code]
                err = make_error(ERR_HOST_LEFT, "Room closed due to 15m inactivity")
                for cw in list(r.clients.values()):
                    await safe_send(cw, err)
                    try:
                        cw.close()
                    except Exception:
                        pass
                try:
                    r.host_writer.close()
                except Exception:
                    pass


async def main():
    host = sys.argv[1] if len(sys.argv) > 1 else "127.0.0.1"
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 8787
    server = await asyncio.start_server(handle_ws, host, port)
    actual_port = server.sockets[0].getsockname()[1]
    print(f"WBC3_RELAY_READY {host}:{actual_port}", flush=True)
    asyncio.create_task(idle_reaper())
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
