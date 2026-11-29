const { ValidationException } = require('../../../domain/errors');

/**
 * SwitchServerRequestDto (Application Layer - DTO)
 */
class SwitchServerRequestDto {
  constructor({ id = '', newServerId, serverId } = {}) {
    this.id = (id || '').trim();
    const rawServer = newServerId !== undefined ? newServerId : serverId;
    this.newServerId = rawServer !== undefined && rawServer !== null ? parseInt(rawServer, 10) : undefined;
  }

  validate() {
    const errors = {};
    if (!this.id) {
      errors.id = 'Thiếu ID tài khoản cần chuyển server!';
    }
    if (this.newServerId !== undefined && this.newServerId !== 0 && this.newServerId !== 1) {
      errors.newServerId = 'Server mới không hợp lệ (0: Hoàn Mỹ, 1: Diệu Kỳ)!';
    }
    if (Object.keys(errors).length > 0) {
      throw new ValidationException(errors, 'Không hợp lệ');
    }
  }
}

module.exports = SwitchServerRequestDto;
