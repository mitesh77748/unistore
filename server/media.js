// Local-only intake for product photos made in Muse (muse.ai).
// Muse's page may open WebSocket connections but not HTTP requests to localhost, so photos arrive over a tiny
// WebSocket at /api/media/ws. Off unless MEDIA_UPLOAD_TOKEN is set in .env; only accepts connections from this
// computer that carry the token. Each message: JSON {name:"p/<slug>.webp", data:"<base64>"} → saved under public/img.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'public', 'img');
const LOCAL = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];

function save(name, buf) {
  const m = String(name || '').match(/^(p|cat|banner)\/([a-z0-9-]+)\.(jpg|png|webp)$/);
  if (!m || !buf || buf.length < 1000) throw new Error('Bad name or empty image');
  fs.mkdirSync(path.join(DIR, m[1]), { recursive: true });
  fs.writeFileSync(path.join(DIR, m[1], `${m[2]}.${m[3]}`), buf);
  return { path: `/img/${name}`, bytes: buf.length };
}

function frame(text) { // server → client text frame (unmasked)
  const p = Buffer.from(text); const n = p.length;
  const h = n < 126 ? Buffer.from([0x81, n]) : Buffer.from([0x81, 126, n >> 8, n & 255]);
  return Buffer.concat([h, p]);
}

function attach(server) {
  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://x');
    const token = process.env.MEDIA_UPLOAD_TOKEN;
    if (url.pathname !== '/api/media/ws') return; // not ours
    if (!token || url.searchParams.get('t') !== token || !LOCAL.includes(socket.remoteAddress) || req.headers.origin !== 'https://muse.ai') {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return;
    }
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let buf = Buffer.alloc(0), parts = [];
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        if (buf.length < 2) return;
        const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80;
        let len = buf[1] & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (len > 20e6) return socket.destroy();
        const need = off + (masked ? 4 : 0) + len;
        if (buf.length < need) return;
        let payload = buf.subarray(off + (masked ? 4 : 0), need);
        if (masked) { const k = buf.subarray(off, off + 4); payload = Buffer.from(payload.map((b, i) => b ^ k[i % 4])); }
        buf = buf.subarray(need);
        if (op === 8) return socket.end();
        if (op === 9) { socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); continue; }
        if (op === 1 || op === 0) {
          parts.push(payload);
          if (!fin) continue;
          const text = Buffer.concat(parts).toString('utf8'); parts = [];
          let reply;
          try { const msg = JSON.parse(text); reply = { ok: true, name: msg.name, ...save(msg.name, Buffer.from(msg.data, 'base64')) }; }
          catch (e) { reply = { ok: false, error: e.message }; }
          socket.write(frame(JSON.stringify(reply)));
        }
      }
    });
    socket.on('error', () => {});
  });
}

module.exports = { attach };
