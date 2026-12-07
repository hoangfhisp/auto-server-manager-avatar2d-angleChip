const crypto = require('crypto');
const config = require('../../../config');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_FRAME_BYTES = 16 * 1024;
const MAX_WS_BUFFER_BYTES = 32 * 1024;

/**
 * WsUpgradeHelper (Infrastructure Layer)
 * Zero-dependency RFC 6455 WebSocket upgrade & framing helper.
 * Bypasses reverse-proxy HTTP chunk buffering (e.g. Cloudflare Quick Tunnel)
 * while reusing the same CORS & HMAC-SHA256 ticket security as SSE.
 */
class WsUpgradeHelper {
  static isOriginAllowed(req) {
    const requestOrigin = req?.headers?.origin;
    if (!requestOrigin) return true;

    const testCorsOverride = process.env.NODE_ENV === 'test' && process.env.CORS_ALLOWED_ORIGINS
      ? process.env.CORS_ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
      : null;
    const rawAllowedOrigins = testCorsOverride || config?.cors?.allowedOrigins || ['*'];
    const allowedOrigins = rawAllowedOrigins.map(o => (o === '*' ? '*' : String(o).trim().replace(/\/+$/, '')));

    const normalizedRequestOrigin = String(requestOrigin).trim().replace(/\/+$/, '');
    let isSameHost = false;
    try {
      const reqHostHeader = (req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim().toLowerCase();
      const originHost = new URL(requestOrigin).host.toLowerCase();
      if (reqHostHeader && originHost === reqHostHeader) {
        isSameHost = true;
      }
    } catch (e) {}

    return (
      isSameHost ||
      allowedOrigins.includes(normalizedRequestOrigin) ||
      allowedOrigins.includes('*') ||
      /^https?:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?$/.test(requestOrigin)
    );
  }

  static encodeFrame(payloadBuf, opcode = 0x1) {
    const buf = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf || ''), 'utf8');
    const len = buf.length;
    let header;
    if (len < 126) {
      header = Buffer.allocUnsafe(2);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.allocUnsafe(4);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.allocUnsafe(10);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = 127;
      header.writeUInt32BE(0, 2);
      header.writeUInt32BE(len, 6);
    }
    return Buffer.concat([header, buf]);
  }

  static rejectSocket(socket, statusCode, message) {
    try {
      const body = JSON.stringify({ success: false, message });
      socket.write(
        `HTTP/1.1 ${statusCode} ${statusCode === 401 ? 'Unauthorized' : statusCode === 403 ? 'Forbidden' : 'Bad Request'}\r\n` +
        'Content-Type: application/json; charset=utf-8\r\n' +
        `Content-Length: ${Buffer.byteLength(body)}\r\n` +
        'Connection: close\r\n\r\n' +
        body
      );
    } catch (e) {}
    try {
      socket.destroy();
    } catch (e) {}
  }

  static upgradeSocket(req, socket, clientMeta = {}, onClose = null) {
    const wsKey = req?.headers?.['sec-websocket-key'];
    if (!wsKey || typeof wsKey !== 'string') {
      WsUpgradeHelper.rejectSocket(socket, 400, 'Missing Sec-WebSocket-Key');
      return null;
    }

    const acceptKey = crypto
      .createHash('sha1')
      .update(wsKey.trim() + WS_GUID)
      .digest('base64');

    try {
      if (typeof socket.setNoDelay === 'function') socket.setNoDelay(true);
      if (typeof socket.setTimeout === 'function') socket.setTimeout(0);
      if (typeof socket.setKeepAlive === 'function') socket.setKeepAlive(true, 15000);
    } catch (e) {}

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${acceptKey}\r\n\r\n`
    );

    let closed = false;
    let rxBuf = Buffer.alloc(0);
    const cleanup = () => {
      if (closed) return;
      closed = true;
      rxBuf = Buffer.alloc(0);
      if (typeof onClose === 'function') {
        try { onClose(); } catch (e) {}
      }
    };

    const abortWithClose = (code = 1009) => {
      if (!closed && !socket.destroyed) {
        const closePayload = Buffer.allocUnsafe(2);
        closePayload.writeUInt16BE(code, 0);
        try { socket.write(WsUpgradeHelper.encodeFrame(closePayload, 0x8)); } catch (e) {}
        try { socket.destroy(); } catch (e) {}
      }
      cleanup();
    };

    socket.on('data', (chunk) => {
      if (closed) return;
      if (rxBuf.length + chunk.length > MAX_WS_BUFFER_BYTES) {
        abortWithClose(1009);
        return;
      }
      rxBuf = rxBuf.length === 0 ? chunk : Buffer.concat([rxBuf, chunk]);
      while (rxBuf.length >= 2) {
        const b0 = rxBuf[0];
        const b1 = rxBuf[1];
        const opcode = b0 & 0x0f;
        const masked = Boolean(b1 & 0x80);
        let payloadLen = b1 & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (rxBuf.length < 4) return;
          payloadLen = rxBuf.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (rxBuf.length < 10) return;
          const high32 = rxBuf.readUInt32BE(2);
          if (high32 !== 0) {
            abortWithClose(1009);
            return;
          }
          payloadLen = rxBuf.readUInt32BE(6);
          offset = 10;
        }

        if ((opcode === 0x8 || opcode === 0x9 || opcode === 0xA) && payloadLen > 125) {
          abortWithClose(1002);
          return;
        }
        if (payloadLen > MAX_WS_FRAME_BYTES) {
          abortWithClose(1009);
          return;
        }

        const maskLen = masked ? 4 : 0;
        if (rxBuf.length < offset + maskLen + payloadLen) return;

        let payload = rxBuf.subarray(offset + maskLen, offset + maskLen + payloadLen);
        if (masked) {
          const mask = rxBuf.subarray(offset, offset + 4);
          const unmasked = Buffer.allocUnsafe(payloadLen);
          for (let i = 0; i < payloadLen; i++) {
            unmasked[i] = payload[i] ^ mask[i % 4];
          }
          payload = unmasked;
        }
        rxBuf = rxBuf.subarray(offset + maskLen + payloadLen);

        if (opcode === 0x8) {
          try { socket.write(WsUpgradeHelper.encodeFrame(Buffer.alloc(0), 0x8)); } catch (e) {}
          try { socket.end(); } catch (e) {}
          cleanup();
          return;
        }
        if (opcode === 0x9) {
          try { socket.write(WsUpgradeHelper.encodeFrame(payload, 0xA)); } catch (e) {}
        }
      }
    });

    socket.on('close', cleanup);
    socket.on('end', cleanup);
    socket.on('error', cleanup);

    return {
      transport: 'ws',
      userId: clientMeta?.userId ? String(clientMeta.userId) : null,
      role: String(clientMeta?.role || 'USER').toUpperCase(),
      sendJson(eventType, data) {
        if (closed || socket.destroyed) return false;
        const frame = WsUpgradeHelper.encodeFrame(JSON.stringify({ event: eventType, data }), 0x1);
        socket.write(frame);
        return true;
      },
      sendPing() {
        if (closed || socket.destroyed) return false;
        socket.write(WsUpgradeHelper.encodeFrame(Buffer.alloc(0), 0x9));
        return true;
      },
      close() {
        if (!closed) {
          try { socket.write(WsUpgradeHelper.encodeFrame(Buffer.alloc(0), 0x8)); } catch (e) {}
          try { socket.end(); } catch (e) {}
          cleanup();
        }
      }
    };
  }
}

WsUpgradeHelper.MAX_WS_FRAME_BYTES = MAX_WS_FRAME_BYTES;
WsUpgradeHelper.MAX_WS_BUFFER_BYTES = MAX_WS_BUFFER_BYTES;

module.exports = WsUpgradeHelper;
