/**
 * Chat realtime (2.5.2) — WebSocket minimal (RFC 6455) tanpa modul tambahan,
 * di atas server HTTP Express: GET /chat/ws?token=<access token>.
 *
 * - Pesan dikirim lewat REST (POST); WebSocket hanya mendorong kejadian ke klien:
 *   { t: 'msg' | 'del' | 'pin' | 'read' | 'room', roomId, ... }.
 * - Klien mengirim { t: 'open', roomId } saat membuka ruang (push untuk ruang itu
 *   tidak dikirim) dan { t: 'close' } saat menutupnya; { t: 'ping' } → { t: 'pong' }.
 * - Satu proses (PM2 fork, instances: 1) → daftar koneksi di memori.
 * - Nginx: location /chat/ws butuh header Upgrade (lihat docs deploy).
 */
import crypto from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { verifyAccessToken } from '@ecc/auth';
import { logger } from './logger.js';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME = 64 * 1024;

type Conn = { socket: Duplex; jemaatId: string; openRoom: string | null; alive: boolean; buf: Buffer };
const byJemaat = new Map<string, Set<Conn>>();
let enabledCheck: () => Promise<boolean> = async () => true;

export function setChatEnabledCheck(fn: () => Promise<boolean>) {
  enabledCheck = fn;
}

function frame(text: string, opcode = 0x1): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

/** Urai frame dari klien (selalu bermasker). Mengembalikan frame lengkap & sisa buffer. */
export function parseFrames(buf: Buffer): { frames: { opcode: number; payload: Buffer }[]; rest: Buffer; error?: string } {
  const frames: { opcode: number; payload: Buffer }[] = [];
  let off = 0;
  while (buf.length - off >= 2) {
    const b0 = buf[off]!;
    const b1 = buf[off + 1]!;
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let p = off + 2;
    if (len === 126) {
      if (buf.length < p + 2) break;
      len = buf.readUInt16BE(p);
      p += 2;
    } else if (len === 127) {
      if (buf.length < p + 8) break;
      const big = buf.readBigUInt64BE(p);
      if (big > BigInt(MAX_FRAME)) return { frames, rest: Buffer.alloc(0), error: 'frame terlalu besar' };
      len = Number(big);
      p += 8;
    }
    if (len > MAX_FRAME) return { frames, rest: Buffer.alloc(0), error: 'frame terlalu besar' };
    if (!masked) return { frames, rest: Buffer.alloc(0), error: 'frame klien tanpa masker' };
    if (buf.length < p + 4 + len) break;
    const mask = buf.subarray(p, p + 4);
    p += 4;
    const payload = Buffer.alloc(len);
    for (let i = 0; i < len; i++) payload[i] = buf[p + i]! ^ mask[i % 4]!;
    if (!fin) return { frames, rest: Buffer.alloc(0), error: 'frame terpecah tidak didukung' };
    frames.push({ opcode, payload });
    off = p + len;
  }
  return { frames, rest: buf.subarray(off) };
}

function send(c: Conn, obj: unknown) {
  try {
    c.socket.write(frame(JSON.stringify(obj)));
  } catch {
    /* koneksi sudah putus */
  }
}

function drop(c: Conn) {
  const set = byJemaat.get(c.jemaatId);
  set?.delete(c);
  if (set && !set.size) byJemaat.delete(c.jemaatId);
  try {
    c.socket.destroy();
  } catch {
    /* */
  }
}

function onData(c: Conn, chunk: Buffer) {
  c.buf = c.buf.length ? Buffer.concat([c.buf, chunk]) : chunk;
  if (c.buf.length > MAX_FRAME * 2) return drop(c);
  const r = parseFrames(c.buf);
  c.buf = Buffer.from(r.rest);
  if (r.error) return drop(c);
  for (const f of r.frames) {
    if (f.opcode === 0x8) {
      try {
        c.socket.end(frame('', 0x8));
      } catch {
        /* */
      }
      return drop(c);
    }
    if (f.opcode === 0x9) {
      c.socket.write(Buffer.concat([Buffer.from([0x8a, f.payload.length]), f.payload]));
      continue;
    }
    if (f.opcode === 0xa) {
      c.alive = true;
      continue;
    }
    if (f.opcode !== 0x1) continue;
    c.alive = true;
    let msg: { t?: string; roomId?: unknown };
    try {
      msg = JSON.parse(f.payload.toString('utf8')) as typeof msg;
    } catch {
      continue;
    }
    if (msg.t === 'ping') send(c, { t: 'pong' });
    else if (msg.t === 'open' && typeof msg.roomId === 'string' && /^[0-9a-f-]{36}$/i.test(msg.roomId)) c.openRoom = msg.roomId;
    else if (msg.t === 'close') c.openRoom = null;
  }
}

function reject(socket: Duplex, code: number, text: string) {
  try {
    socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {
    /* */
  }
  socket.destroy();
}

async function handleUpgrade(req: IncomingMessage, socket: Duplex) {
  const url = new URL(req.url ?? '/', 'http://x');
  const key = req.headers['sec-websocket-key'];
  if (typeof key !== 'string' || (req.headers.upgrade ?? '').toLowerCase() !== 'websocket') return reject(socket, 400, 'Bad Request');
  let jemaatId: string;
  try {
    const p = verifyAccessToken(url.searchParams.get('token') ?? '');
    if (p.sim) return reject(socket, 403, 'Forbidden'); // mode Simulasi tidak membuka chat
    jemaatId = p.jemaatId;
  } catch {
    return reject(socket, 401, 'Unauthorized');
  }
  if (!(await enabledCheck())) return reject(socket, 503, 'Service Unavailable');
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${accept}`, '', ''].join('\r\n'));
  const c: Conn = { socket, jemaatId, openRoom: null, alive: true, buf: Buffer.alloc(0) };
  let set = byJemaat.get(jemaatId);
  if (!set) byJemaat.set(jemaatId, (set = new Set()));
  set.add(c);
  socket.on('data', (d: Buffer) => onData(c, d));
  socket.on('close', () => drop(c));
  socket.on('error', () => drop(c));
  send(c, { t: 'hello' });
}

let heartbeat: NodeJS.Timeout | null = null;

export function attachChatWs(server: Server) {
  server.on('upgrade', (req, socket) => {
    const path = (req.url ?? '').split('?')[0];
    if (path !== '/chat/ws') return; // upgrade lain (bila ada) tidak disentuh
    void handleUpgrade(req, socket).catch((err) => {
      logger.warn({ err: (err as Error).message }, '[chat-ws] upgrade gagal');
      reject(socket, 500, 'Internal Server Error');
    });
  });
  heartbeat = setInterval(() => {
    for (const set of byJemaat.values()) {
      for (const c of set) {
        if (!c.alive) {
          drop(c);
          continue;
        }
        c.alive = false;
        try {
          c.socket.write(Buffer.from([0x89, 0]));
        } catch {
          drop(c);
        }
      }
    }
  }, 30_000);
  heartbeat.unref?.();
  logger.info('💬 Chat WebSocket aktif di /chat/ws');
}

/** Kirim kejadian ke semua koneksi para jemaat ini. */
export function emitTo(jemaatIds: Iterable<string>, payload: unknown) {
  const data = JSON.stringify(payload);
  const f = frame(data);
  for (const id of new Set(jemaatIds)) {
    for (const c of byJemaat.get(id) ?? []) {
      try {
        c.socket.write(f);
      } catch {
        drop(c);
      }
    }
  }
}

/** Jemaat sedang membuka ruang ini di salah satu perangkatnya (push tidak perlu). */
export function isViewing(jemaatId: string, roomId: string): boolean {
  for (const c of byJemaat.get(jemaatId) ?? []) if (c.openRoom === roomId) return true;
  return false;
}

/** Putuskan semua koneksi (saklar darurat dimatikan). */
export function closeAllChatSockets() {
  for (const set of byJemaat.values()) for (const c of [...set]) drop(c);
}

export const chatOnlineCount = () => byJemaat.size;
