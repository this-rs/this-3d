// The server side of a WebSocket (RFC 6455), as much of it as a test on the
// loopback needs: whole binary messages, no extension, no subprotocol.
import {createHash} from 'node:crypto';

const LONGEST = 1 << 22;
/** Answers the upgrade of `req` on `socket`; `heard(bytes)` gets each message. */
export function acceptSocket(req, socket, {heard, closed = () => {}}) {
  const key = req.headers['sec-websocket-key'];
  if (req.headers.upgrade?.toLowerCase() !== 'websocket' || !key || req.headers['sec-websocket-version'] !== '13') { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return undefined; }
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  let buffer = Buffer.alloc(0), parts = [];
  const frame = (opcode, bytes) => {
    const head = bytes.length < 126 ? Buffer.from([0x80 | opcode, bytes.length]) : bytes.length < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
    if (head.length === 4) { head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(bytes.length, 2); }
    if (head.length === 10) { head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(bytes.length), 2); }
    socket.write(Buffer.concat([head, bytes]));
  };
  const leave = () => { socket.destroy(); };
  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      if (buffer.length < 2) return;
      const [first, second] = buffer, short = second & 127, at = short === 126 ? 4 : short === 127 ? 10 : 2;
      if (buffer.length < at + 4) return;
      const size = short === 126 ? buffer.readUInt16BE(2) : short === 127 ? Number(buffer.readBigUInt64BE(2)) : short;
      // A client masks what it sends, and says nothing in the reserved bits.
      if (!(second & 128) || first & 0x70 || size > LONGEST) return leave();
      if (buffer.length < at + 4 + size) return;
      const mask = buffer.subarray(at, at + 4), bytes = Uint8Array.from(buffer.subarray(at + 4, at + 4 + size), (byte, k) => byte ^ mask[k & 3]);
      buffer = buffer.subarray(at + 4 + size);
      const opcode = first & 15;
      if (opcode === 8) { frame(8, Buffer.from(bytes)); socket.end(); return; }
      if (opcode === 9) { frame(10, Buffer.from(bytes)); continue; }
      if (opcode === 10) continue;
      if (opcode === 1) return leave();
      parts.push(bytes);
      if (first & 128) { const whole = Buffer.concat(parts.splice(0)); heard(new Uint8Array(whole)); }
    }
  });
  socket.on('error', () => {});
  socket.on('close', closed);
  return {send: bytes => frame(2, Buffer.from(bytes)), close: leave};
}
