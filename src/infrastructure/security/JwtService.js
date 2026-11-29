const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../../../config');
const { UnauthorizedException } = require('../../domain/errors');
const { uuidv7 } = require('../../shared/utils/uuid');

/**
 * JwtService (Infrastructure Layer - Security)
 * Manages JWT generation and verification for authenticated users.
 */
class JwtService {
  constructor() {
    this.secret = config.security.jwtSecret;
    this.expiresIn = config.security.jwtExpiresIn || '24h';
    this.refreshExpiresIn = config.security.jwtRefreshExpiresIn || '7d';
  }

  /**
   * Generates a signed Access Token
   * @param {object} user - User entity or DTO with id, email, role
   * @returns {string}
   */
  generateAccessToken(user) {
    return jwt.sign(
      {
        sub: String(user.id),
        email: user.email,
        role: user.role || 'USER',
        tokenVersion: Number(user.tokenVersion ?? 1)
      },
      this.secret,
      {
        expiresIn: this.expiresIn
      }
    );
  }

  /**
   * Generates a short-lived HMAC-SHA256 signed ticket for SSE EventSource connections.
   * @param {{ userId: string, role?: string, ttlSeconds?: number }} params
   * @returns {string}
   */
  generateSseTicket({ userId, role = 'USER', ttlSeconds = 60 } = {}) {
    if (!userId) {
      throw new UnauthorizedException('Không xác định được người dùng để cấp SSE ticket!');
    }
    const ttl = Math.max(5, parseInt(ttlSeconds || 60, 10) || 60);
    const payload = {
      sub: String(userId),
      role: String(role || 'USER').toUpperCase(),
      exp: Date.now() + ttl * 1000,
      jti: uuidv7()
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', `sse-ticket:${this.secret}`)
      .update(payloadB64)
      .digest('base64url');
    return `${payloadB64}.${sig}`;
  }

  /**
   * Verifies a short-lived SSE ticket (timing-safe HMAC + expiry check).
   * @param {string} ticket
   * @returns {{ userId: string, role: string, exp: number, jti: string|null }}
   */
  verifySseTicket(ticket) {
    if (!ticket || typeof ticket !== 'string') {
      throw new UnauthorizedException('Thiếu SSE ticket xác thực!');
    }
    const parts = ticket.trim().split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new UnauthorizedException('SSE ticket không hợp lệ!');
    }
    const [payloadB64, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', `sse-ticket:${this.secret}`)
      .update(payloadB64)
      .digest('base64url');

    const sigBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      throw new UnauthorizedException('Chữ ký SSE ticket không hợp lệ!');
    }

    let payload;
    try {
      payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    } catch (e) {
      throw new UnauthorizedException('Dữ liệu SSE ticket không hợp lệ!');
    }

    if (!payload || !payload.sub || typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
      throw new UnauthorizedException('SSE ticket đã hết hạn hoặc không hợp lệ!');
    }

    return {
      userId: String(payload.sub),
      role: String(payload.role || 'USER').toUpperCase(),
      exp: payload.exp,
      jti: payload.jti || null
    };
  }

  /**
   * Generates a signed Refresh Token
   * @param {object} user
   * @returns {string}
   */
  generateRefreshToken(user) {
    return jwt.sign(
      {
        sub: String(user.id),
        type: 'refresh'
      },
      this.secret,
      {
        expiresIn: this.refreshExpiresIn
      }
    );
  }

  /**
   * Verifies an Access Token
   * @param {string} token
   * @returns {object} Decoded token payload
   */
  verifyAccessToken(token) {
    try {
      return jwt.verify(token, this.secret);
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        throw new UnauthorizedException('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại!');
      }
      throw new UnauthorizedException('Token xác thực không hợp lệ!');
    }
  }

  /**
   * Verifies a Refresh Token
   * @param {string} token
   * @returns {object} Decoded token payload
   */
  verifyRefreshToken(token) {
    try {
      const decoded = jwt.verify(token, this.secret);
      if (decoded.type !== 'refresh') {
        throw new UnauthorizedException('Token làm mới không hợp lệ!');
      }
      return decoded;
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        throw new UnauthorizedException('Phiên làm mới đã hết hạn, vui lòng đăng nhập lại!');
      }
      throw new UnauthorizedException('Token làm mới không hợp lệ!');
    }
  }
}

const defaultJwtService = new JwtService();

module.exports = {
  JwtService,
  defaultJwtService
};
