const ApiResponse = require('../../../application/dtos/common/ApiResponse');
const { sendErrorResponse } = require('../helpers/errorHandler');

/**
 * AdminBiController (Interface Layer)
 * Exposes BI analytics, subsystem health probes, and streaming CSV exports for Admins.
 */
class AdminBiController {
  constructor({ getBiOverviewUseCase, getBiAnalyticsUseCase, exportReportUseCase }) {
    this.getBiOverviewUseCase = getBiOverviewUseCase;
    this.getBiAnalyticsUseCase = getBiAnalyticsUseCase;
    this.exportReportUseCase = exportReportUseCase;
  }

  _sendError(res, sendJson, err) {
    return sendErrorResponse(res, sendJson, err);
  }

  _sendOk(res, sendJson, data, message) {
    const resp = ApiResponse.success(data, message);
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      Object.assign(resp, data);
    }
    return sendJson(res, 200, resp);
  }

  async getOverview(req, res, sendJson) {
    try {
      const data = await this.getBiOverviewUseCase.execute(req.query || {});
      return this._sendOk(res, sendJson, data, 'Lấy tổng quan BI thành công!');
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async getDashboard(req, res, sendJson) {
    try {
      const q = req.query || {};
      const [overview, revenue, rentals, users, proxies, bots, vouchers] = await Promise.all([
        this.getBiOverviewUseCase.execute(q),
        this.getBiAnalyticsUseCase.getRevenue(q),
        this.getBiAnalyticsUseCase.getRentals(q),
        this.getBiAnalyticsUseCase.getUsers(q),
        this.getBiAnalyticsUseCase.getProxies(q),
        this.getBiAnalyticsUseCase.getBots(q),
        this.getBiAnalyticsUseCase.getVouchers(q)
      ]);
      return this._sendOk(
        res,
        sendJson,
        { overview, revenue, rentals, users, proxies, bots, vouchers },
        'Lấy dữ liệu dashboard BI thành công!'
      );
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async getRevenue(req, res, sendJson) {
    try {
      const data = await this.getBiAnalyticsUseCase.getRevenue(req.query || {});
      return this._sendOk(res, sendJson, data, 'Lấy chuỗi doanh thu BI thành công!');
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async getRentals(req, res, sendJson) {
    try {
      const data = await this.getBiAnalyticsUseCase.getRentals(req.query || {});
      return this._sendOk(res, sendJson, data, 'Lấy phân tích thuê bot thành công!');
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async getProxies(req, res, sendJson) {
    try {
      const data = await this.getBiAnalyticsUseCase.getProxies(req.query || {});
      return this._sendOk(res, sendJson, data, 'Lấy phân tích Proxy thành công!');
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async getUsers(req, res, sendJson) {
    try {
      const data = await this.getBiAnalyticsUseCase.getUsers(req.query || {});
      return this._sendOk(res, sendJson, data, 'Lấy phân tích người dùng thành công!');
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async getVouchers(req, res, sendJson) {
    try {
      const data = await this.getBiAnalyticsUseCase.getVouchers(req.query || {});
      return this._sendOk(res, sendJson, data, 'Lấy phân tích Voucher thành công!');
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async getBots(req, res, sendJson) {
    try {
      const data = await this.getBiAnalyticsUseCase.getBots(req.query || {});
      return this._sendOk(res, sendJson, data, 'Lấy phân tích Bot Engine thành công!');
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async getIntegrationsHealth(req, res, sendJson) {
    try {
      const data = await this.getBiAnalyticsUseCase.getIntegrationsHealth();
      return this._sendOk(res, sendJson, data, 'Kiểm tra sức khỏe tích hợp thành công!');
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }
  }

  async exportReport(req, res, sendJson) {
    let prepared;
    try {
      const q = req.query || {};
      const dataset = req.params?.dataset || q.dataset || '';
      prepared = await this.exportReportUseCase.prepareExport({
        dataset,
        format: q.format || 'csv',
        from: q.from,
        to: q.to,
        type: q.type,
        search: q.search,
        granularity: q.granularity
      });
    } catch (err) {
      return this._sendError(res, sendJson, err);
    }

    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${prepared.filename}"`,
      'Cache-Control': 'no-store'
    });

    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      prepared.stream.on('error', () => {
        if (!res.writableEnded) {
          res.end();
        }
        done();
      });
      res.on('finish', done);
      res.on('close', done);
      prepared.stream.pipe(res);
    });
  }
}

module.exports = AdminBiController;
