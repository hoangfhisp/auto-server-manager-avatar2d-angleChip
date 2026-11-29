const jreManager = require('../../../infrastructure/process/JreManager');
const ApiResponse = require('../../../application/dtos/common/ApiResponse');
const ErrorResponse = require('../../../application/dtos/common/ErrorResponse');
const SaveSystemConfigRequestDto = require('../../../application/dtos/system/SaveSystemConfigRequestDto');
const { BadRequestException, UnauthorizedException } = require('../../../domain/errors');
const { sendErrorResponse } = require('../helpers/errorHandler');
const { defaultJwtService } = require('../../../infrastructure/security/JwtService');

const { sanitizePayosConfig } = require('../../../application/services/RentalAllocationConfigValidator');

/**
 * SystemController (Interface Layer)
 * Handles global configuration, JRE downloads, and system maintenance.
 * Powered 100% by MySQL System Settings (Database-Driven, zero config.json dependency).
 */
class SystemController {
  constructor(settingRepo, sseEventBus = null, auditLogService = null) {
    this.settingRepo = settingRepo;
    this.sseEventBus = sseEventBus;
    this.auditLogService = auditLogService;
  }

  _sendError(res, sendJson, err) {
    return sendErrorResponse(res, sendJson, err);
  }

  async getConfig(req, res, sendJson) {
    try {
      const cfg = await this.settingRepo.getCompleteConfig();
      const safeConfig = {
        ...cfg,
        password: cfg.password ? '******' : ''
      };
      for (const secretKey of ['jwt_secret', 'payos_client_id', 'payos_api_key', 'payos_checksum_key', 'proxy_vn_api_key']) {
        if (safeConfig[secretKey] !== undefined) {
          safeConfig[secretKey] = safeConfig[secretKey] ? '******' : '';
        }
      }
      if (typeof safeConfig.rental_allocation_rules === 'string') {
        try {
          const parsed = JSON.parse(safeConfig.rental_allocation_rules);
          if (parsed && typeof parsed === 'object') {
            safeConfig.rental_allocation_rules = parsed;
          }
        } catch (e) {}
      }
      if (safeConfig.rental_allocation_rules && typeof safeConfig.rental_allocation_rules === 'object' && safeConfig.rental_allocation_rules.payosConfig) {
        safeConfig.rental_allocation_rules = {
          ...safeConfig.rental_allocation_rules,
          payosConfig: sanitizePayosConfig(safeConfig.rental_allocation_rules.payosConfig)
        };
      }
      const resp = ApiResponse.success(safeConfig, 'Lấy cấu hình thành công!');
      resp.config = safeConfig; // Backward compatibility
      return sendJson(res, 200, resp);
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async saveConfig(req, res, sendJson, parseJsonBody) {
    try {
      const body = await parseJsonBody(req);
      const dto = new SaveSystemConfigRequestDto(body);
      dto.validate(); // Chặn lỗi ngay tầng đầu tiên

      const updates = {
        appId: dto.appId,
        port: dto.port,
        rmsMode: dto.rmsMode,
        maxMemoryMb: dto.maxMemoryMb,
        maxUploadJarSizeMb: dto.maxUploadJarSizeMb,
        autoRestart: dto.autoRestart,
        autoStart: dto.autoStart
      };

      if (body.password !== undefined && body.password !== '******' && body.password !== '') {
        updates.password = dto.password;
      }
      if (dto.javaPath) updates.javaPath = dto.javaPath;
      if (dto.emulatorJar) updates.emulatorJar = dto.emulatorJar;
      if (dto.gameJar) updates.gameJar = dto.gameJar;

      await this.settingRepo.setMany(updates);

      if (this.auditLogService && typeof this.auditLogService.log === 'function') {
        try {
          await this.auditLogService.log({
            actorId: req.user?.sub || null,
            actorEmail: req.user?.email || null,
            actorRole: req.user?.role || null,
            action: 'SYSTEM_CONFIG_UPDATED',
            targetType: 'SYSTEM_SETTING',
            targetId: 'system_config',
            afterState: { ...updates, ...(updates.password ? { password: '[REDACTED]' } : {}) },
            metadata: { updatedKeys: Object.keys(updates) },
            ipAddress: req.socket?.remoteAddress || null
          });
        } catch (e) {}
      }

      return sendJson(res, 200, ApiResponse.success(null, 'Đã lưu cấu hình thành công!'));
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async installJre(req, res, sendJson) {
    if (jreManager.isInstalling) {
      throw new BadRequestException('Đang trong quá trình tải và cài đặt JRE...');
    }

    // Start background installation with real-time SSE progress broadcast
    jreManager.downloadAndInstallJRE((progress) => {
      if (this.sseEventBus) {
        this.sseEventBus.broadcast('jre_progress', { ...progress, adminOnly: true });
      }
    }, this.settingRepo).then(async (result) => {
      console.log('✅ JRE Install completed successfully:', result);
      if (result && result.javaPath) {
        await this.settingRepo.set('javaPath', result.javaPath);
      }
      if (this.sseEventBus) {
        this.sseEventBus.broadcast('jre_progress', { percent: 100, message: 'Đã hoàn tất cài đặt JRE!', ready: true, adminOnly: true });
      }
    }).catch(err => {
      console.error('❌ JRE Install error:', err.message);
      if (this.sseEventBus) {
        this.sseEventBus.broadcast('jre_progress', { percent: 0, message: `Lỗi: ${err.message}`, ready: false, adminOnly: true });
      }
    });

    return sendJson(res, 200, {
      success: true,
      message: 'Đã bắt đầu quá trình tải Portable OpenJDK 17. Vui lòng theo dõi tiến trình.'
    });
  }

  async getJreProgress(req, res, sendJson) {
    return sendJson(res, 200, {
      success: true,
      ...jreManager.progress
    });
  }

  async issueSseTicket(req, res, sendJson) {
    try {
      const userId = req.user?.sub;
      if (!userId) {
        throw new UnauthorizedException('Vui lòng đăng nhập để nhận SSE ticket!');
      }
      const ttlSeconds = 60;
      const ticket = defaultJwtService.generateSseTicket({
        userId,
        role: req.user?.role || 'USER',
        ttlSeconds
      });
      const resp = ApiResponse.success({ ticket, expiresIn: ttlSeconds }, 'Cấp SSE ticket thành công!');
      resp.ticket = ticket;
      resp.expiresIn = ttlSeconds;
      return sendJson(res, 200, resp);
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }
}

module.exports = SystemController;
