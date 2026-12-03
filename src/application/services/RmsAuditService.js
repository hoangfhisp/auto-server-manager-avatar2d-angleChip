const fs = require('fs');
const path = require('path');
const RmsWriter = require('../../infrastructure/storage/RmsWriter');

/**
 * RmsAuditService
 * Tự động kiểm tra, so sánh dữ liệu Web Settings và Binary RecordStore (.rs),
 * và tự động lưu lại lịch sử lỗi vào logs/rms-audit-errors.json để phân tích và khắc phục.
 * Powered 100% by MySQL Repositories (Database-Driven, zero config.json dependency).
 */
class RmsAuditService {
  constructor(settingRepo = null, fileRepo = null, accountRepo = null) {
    this.settingRepo = settingRepo;
    this.fileRepo = fileRepo;
    this.accountRepo = accountRepo;
    this.logsDir = path.resolve(process.cwd(), 'logs');
    this.errorLogPath = path.join(this.logsDir, 'rms-audit-errors.json');
    this.historyLogPath = path.join(this.logsDir, 'rms-audit-history.log');
    this.ensureLogDir();
  }

  ensureLogDir() {
    if (!fs.existsSync(this.logsDir)) {
      try {
        fs.mkdirSync(this.logsDir, { recursive: true });
      } catch (e) { }
    }
  }

  auditAccount(account, botFile = null) {
    const targetFileId = account?.fileId || botFile?.id || 'file_1';
    if (!account) {
      return {
        accountId: null,
        username: '',
        fileId: targetFileId,
        timestamp: new Date().toISOString(),
        isConsistent: true,
        rmsExists: false,
        totalMismatches: 0,
        mismatches: [],
        rawRms: { exists: false, files: [], decoded: null }
      };
    }

    const rmsInfo = RmsWriter.inspectRms(account, targetFileId, botFile);
    if (!rmsInfo || !rmsInfo.exists) {
      return {
        accountId: account.id,
        username: account.username,
        fileId: targetFileId,
        timestamp: new Date().toISOString(),
        isConsistent: true,
        rmsExists: false,
        totalMismatches: 0,
        mismatches: [],
        rawRms: rmsInfo
      };
    }

    const decoded = rmsInfo.decoded || {};
    const mismatches = [];

    const checkField = (category, fieldName, label, webVal, rmsVal) => {
      if (webVal === undefined || webVal === null) return;
      const strWeb = String(webVal).trim();
      const strRms = String(rmsVal ?? '').trim();

      if (strWeb !== strRms) {
        mismatches.push({
          category,
          field: fieldName,
          label,
          webValue: webVal,
          rmsValue: rmsVal ?? null,
          severity: 'error'
        });
      }
    };

    // 1. Kiểm tra Up Thue (.c / chip_<user>Data.rs)
    if (decoded.upThue || decoded.targetCoins !== undefined || decoded.upDays !== undefined) {
      const rmsTargetCoins = decoded.upThue ? decoded.upThue.targetCoins : decoded.targetCoins;
      const rmsUpDays = decoded.upThue ? decoded.upThue.upDays : decoded.upDays;
      if (account.targetCoins !== undefined) {
        checkField('Up Thuê', 'targetCoins', 'Mục tiêu Xu', account.targetCoins, rmsTargetCoins);
      }
      if (account.upDays !== undefined) {
        checkField('Up Thuê', 'upDays', 'Số ngày Up', account.upDays, rmsUpDays);
      }
    }

    // 2. Kiểm tra Farm (.f / chipFarmSettings.rs)
    if (decoded.farm && account.farmSettings) {
      const f = account.farmSettings;
      checkField('Farm', 'mode', 'Chế độ Farm', f.mode, decoded.farm.mode);
      checkField('Farm', 'fish', 'Chăm Cá', f.fish, decoded.farm.fish);
      checkField('Farm', 'animal', 'Chăm Pet/Gia súc', f.animal, decoded.farm.animal);
      checkField('Farm', 'harvestHearts', 'Thu hoạch Tim', f.harvestHearts, decoded.farm.harvestHearts);
      checkField('Farm', 'dailyAttendance', 'Điểm danh hằng ngày', f.dailyAttendance, decoded.farm.dailyAttendance);
      checkField('Farm', 'deliverOrders', 'Giao Đơn Hàng', f.deliverOrders, decoded.farm.deliverOrders);
      checkField('Farm', 'hatchDragon', 'Nuôi Rồng', f.hatchDragon, decoded.farm.hatchDragon);
      checkField('Farm', 'trainDragon', 'Luyện Rồng', f.trainDragon, decoded.farm.trainDragon);
      checkField('Farm', 'noBuyWithGold', 'Không mua hạt bằng Lượng', f.noBuyWithGold, decoded.farm.noBuyWithGold);
      checkField('Farm', 'upgradeStarfruit', 'Nâng cấp Khế', f.upgradeStarfruit, decoded.farm.upgradeStarfruit);
      checkField('Farm', 'maxStarfruitLevel', 'Cấp Khế tối đa', f.maxStarfruitLevel, decoded.farm.maxStarfruitLevel);
      checkField('Farm', 'sellProducts', 'Bán nông sản ID', f.sellProducts, decoded.farm.sellProducts);
      checkField('Farm', 'sellThreshold', 'Ngưỡng bán nông sản', f.sellThreshold, decoded.farm.sellThreshold);
      checkField('Farm', 'sellQuantity', 'Số lượng bán', f.sellQuantity, decoded.farm.sellQuantity);
      checkField('Farm', 'backupSeeds', 'Hạt giống dự phòng', f.backupSeeds, decoded.farm.backupSeeds);
      checkField('Farm', 'replaceSeedThreshold', 'Ngưỡng đổi hạt', f.replaceSeedThreshold, decoded.farm.replaceSeedThreshold);
      checkField('Farm', 'backupDishes', 'Món ăn nấu dự phòng', f.backupDishes, decoded.farm.backupDishes);
    }

    // 3. Kiểm tra Diamond (.d / chipDiamondSettings.rs)
    if (decoded.diamond && account.diamondSettings) {
      const d = account.diamondSettings;
      checkField('Kim Cương', 'sellOreOnFull', 'Bán đá khi đầy rương', d.sellOreOnFull, decoded.diamond.sellOreOnFull);
      checkField('Kim Cương', 'autoDropKcx', 'Tự vứt KCX', d.autoDropKcx, decoded.diamond.autoDropKcx);
      checkField('Kim Cương', 'autoDropNhb', 'Tự vứt NHB', d.autoDropNhb, decoded.diamond.autoDropNhb);
      checkField('Kim Cương', 'autoFarm', 'Tự động về Farm', d.autoFarm, decoded.diamond.autoFarm);
      checkField('Kim Cương', 'farmIntervalMinutes', 'Chu kỳ về Farm (phút)', d.farmIntervalMinutes, decoded.diamond.farmIntervalMinutes);
      checkField('Kim Cương', 'harvestOnTime', 'Thu hoạch đúng giờ', d.harvestOnTime, decoded.diamond.harvestOnTime);
      checkField('Kim Cương', 'priorityOrder', 'Thứ tự ưu tiên đào', d.priorityOrder, decoded.diamond.priorityOrder);
    }

    // 4. Kiểm tra Fish (.s / chip_fish_settings.rs)
    if (decoded.fish && account.fishSettings) {
      const s = account.fishSettings;
      checkField('Câu Cá', 'mapType', 'Khu vực câu', s.mapType, decoded.fish.mapType);
      checkField('Câu Cá', 'sellFishType', 'Chế độ bán cá', s.sellFishType, decoded.fish.sellFishType);
      checkField('Câu Cá', 'autoBuyTicket', 'Tự mua vé câu', s.autoBuyTicket, decoded.fish.autoBuyTicket);
      checkField('Câu Cá', 'sellKcx', 'Bán KCX', s.sellKcx, decoded.fish.sellKcx);
      checkField('Câu Cá', 'excludeFish', 'Cá loại trừ', s.excludeFish, decoded.fish.excludeFish);
      checkField('Câu Cá', 'rodType', 'Loại cần câu', s.rodType, decoded.fish.rodType);
      checkField('Câu Cá', 'backToFarm', 'Về Farm định kỳ', s.backToFarm, decoded.fish.backToFarm);
      checkField('Câu Cá', 'farmIntervalMinutes', 'Chu kỳ về Farm (phút)', s.farmIntervalMinutes, decoded.fish.farmIntervalMinutes);
      checkField('Câu Cá', 'sellKcxThreshold', 'Ngưỡng bán KCX', s.sellKcxThreshold, decoded.fish.sellKcxThreshold);
      checkField('Câu Cá', 'harvestOnTime', 'Thu hoạch đúng giờ', s.harvestOnTime, decoded.fish.harvestOnTime);
    }

    // 5. Kiểm tra Sell Ore (.o / JewelSettings.rs)
    if (decoded.sellOre && account.sellOreSettings) {
      const o = account.sellOreSettings;
      checkField('Bán Đá', 'sellIntervalMinutes', 'Chu kỳ bán đá (phút)', o.sellIntervalMinutes, decoded.sellOre.sellIntervalMinutes);
      checkField('Bán Đá', 'delayMs', 'Độ trễ bán đá (ms)', o.delayMs, decoded.sellOre.delayMs);
      checkField('Bán Đá', 'zoneFrom', 'Khu bắt đầu', o.zoneFrom, decoded.sellOre.zoneFrom);
      checkField('Bán Đá', 'zoneTo', 'Khu kết thúc', o.zoneTo, decoded.sellOre.zoneTo);
      checkField('Bán Đá', 'resetTimeOnNhb', 'Reset thời gian khi có NHB', o.resetTimeOnNhb, decoded.sellOre.resetTimeOnNhb);
      checkField('Bán Đá', 'resetTimeOnKcx', 'Reset thời gian khi có KCX', o.resetTimeOnKcx, decoded.sellOre.resetTimeOnKcx);
      checkField('Bán Đá', 'dropNhbIfFailed', 'Vứt NHB nếu bán lỗi', o.dropNhbIfFailed, decoded.sellOre.dropNhbIfFailed);
      checkField('Bán Đá', 'dropKcxIfFailed', 'Vứt KCX nếu bán lỗi', o.dropKcxIfFailed, decoded.sellOre.dropKcxIfFailed);
    }

    const report = {
      accountId: account.id,
      username: account.username,
      fileId: targetFileId,
      timestamp: new Date().toISOString(),
      isConsistent: mismatches.length === 0,
      isSynced: mismatches.length === 0,
      rmsExists: true,
      totalMismatches: mismatches.length,
      mismatchCount: mismatches.length,
      mismatches,
      decoded: rmsInfo.decoded || {},
      rawRms: rmsInfo
    };

    if (mismatches.length > 0) {
      this.logAuditError(report);
    }

    return report;
  }

  async auditAllAccounts(accountsInput = null) {
    let accounts = Array.isArray(accountsInput)
      ? accountsInput
      : (this.accountRepo && typeof this.accountRepo.findAll === 'function'
        ? await this.accountRepo.findAll()
        : []);

    if (!Array.isArray(accounts)) accounts = [];

    const activeAccounts = accounts.filter((a) => {
      if (!a || a.deletedAt) return false;
      if (typeof a.isDeleted === 'function' && a.isDeleted()) return false;
      return Boolean(a.username && String(a.username).trim() !== '');
    });

    let auditedWithRmsCount = 0;
    let skippedNoRmsCount = 0;
    let consistentCount = 0;
    let inconsistentCount = 0;
    let totalMismatches = 0;
    const inconsistentAccounts = [];

    let fileMap = new Map();
    if (this.fileRepo && typeof this.fileRepo.findAll === 'function') {
      try {
        const files = await this.fileRepo.findAll();
        if (Array.isArray(files)) {
          for (const f of files) fileMap.set(f.id, f);
        }
      } catch (_) { }
    }

    for (const acc of activeAccounts) {
      try {
        const botFile = acc.fileId ? (fileMap.get(acc.fileId) || null) : null;
        const res = this.auditAccount(acc, botFile);
        if (!res.rmsExists) {
          skippedNoRmsCount++;
          consistentCount++;
        } else {
          auditedWithRmsCount++;
          if (res.isConsistent) {
            consistentCount++;
          } else {
            inconsistentCount++;
            totalMismatches += res.totalMismatches;
            inconsistentAccounts.push({
              accountId: res.accountId,
              username: res.username,
              fileId: res.fileId,
              totalMismatches: res.totalMismatches,
              mismatches: res.mismatches
            });
          }
        }
      } catch (err) {
        console.warn(`[RmsAuditService] Bỏ qua lỗi kiểm tra tài khoản [${acc?.username || acc?.id}]:`, err.message);
      }
    }

    return {
      checkedAt: new Date().toISOString(),
      totalAccounts: activeAccounts.length,
      auditedWithRmsCount,
      skippedNoRmsCount,
      consistentCount,
      inconsistentCount,
      totalMismatches,
      inconsistentAccounts,
      recentErrors: this.getAuditErrors(20)
    };
  }

  logAuditError(report) {
    try {
      let existingErrors = [];
      if (fs.existsSync(this.errorLogPath)) {
        try {
          existingErrors = JSON.parse(fs.readFileSync(this.errorLogPath, 'utf8'));
          if (!Array.isArray(existingErrors)) existingErrors = [];
        } catch (e) {
          existingErrors = [];
        }
      }

      const cleanMismatches = report.mismatches.map(m => ({
        category: m.category,
        field: m.field,
        label: m.label,
        webValue: m.webValue,
        rmsValue: m.rmsValue
      }));

      const errorEntry = {
        timestamp: report.timestamp,
        accountId: report.accountId,
        username: report.username,
        fileId: report.fileId,
        mismatchesCount: report.totalMismatches,
        mismatches: cleanMismatches
      };

      existingErrors.unshift(errorEntry);
      if (existingErrors.length > 100) {
        existingErrors = existingErrors.slice(0, 100);
      }

      fs.writeFileSync(this.errorLogPath, JSON.stringify(existingErrors, null, 2), 'utf8');

      const line = `[${report.timestamp}] [${report.username}] (File: ${report.fileId}) => Phát hiện ${report.totalMismatches} lỗi sai lệch: ` +
        cleanMismatches.map(m => `${m.label} (Web: ${m.webValue} != RMS: ${m.rmsValue})`).join(', ') + '\n';
      fs.appendFileSync(this.historyLogPath, line, 'utf8');
    } catch (err) {
      console.error('[RmsAuditService] Lỗi khi ghi log lỗi RMS:', err.message);
    }
  }

  getAuditErrors(limit = 50) {
    if (!fs.existsSync(this.errorLogPath)) return [];
    try {
      const data = JSON.parse(fs.readFileSync(this.errorLogPath, 'utf8'));
      return Array.isArray(data) ? data.slice(0, limit) : [];
    } catch (e) {
      return [];
    }
  }

  clearAuditErrors() {
    try {
      if (fs.existsSync(this.errorLogPath)) fs.unlinkSync(this.errorLogPath);
      return true;
    } catch (e) {
      return false;
    }
  }

  randomTestAccount(account, rounds = 1, botFile = null) {
    const targetFileId = account?.fileId || botFile?.id || 'file_1';
    const totalRounds = Math.max(1, Math.min(10, parseInt(rounds, 10) || 1));

    let lastReport = null;
    let accumulatedMismatches = [];
    let lastRandomValues = null;

    for (let round = 1; round <= totalRounds; round++) {
      const randomFarm = {
        mode: Math.random() > 0.5 ? 1 : 0,
        backupDishes: String(Math.floor(Math.random() * 50) + 1),
        backupSeeds: String(Math.floor(Math.random() * 50) + 1),
        replaceSeedThreshold: Math.floor(Math.random() * 10),
        fish: Math.floor(Math.random() * 4),
        animal: Math.floor(Math.random() * 4),
        sellProducts: String(Math.floor(Math.random() * 50) + 1),
        sellThreshold: Math.floor(Math.random() * 200) + 5,
        sellQuantity: Math.floor(Math.random() * 80) + 10,
        maxStarfruitLevel: Math.floor(Math.random() * 15) + 1,
        dailyAttendance: Math.random() > 0.5,
        upgradeStarfruit: Math.random() > 0.5,
        harvestHearts: Math.random() > 0.5,
        feedBaby: Math.random() > 0.5,
        buyMilkWithGold: Math.random() > 0.5,
        upgradeBaby: Math.random() > 0.5,
        hatchDragon: Math.random() > 0.5,
        trainDragon: Math.random() > 0.5,
        deliverOrders: Math.random() > 0.5,
        noBuyWithGold: Math.random() > 0.5
      };

      const randomDiamond = {
        sellOreOnFull: Math.random() > 0.5,
        autoDropKcx: Math.random() > 0.5,
        autoDropNhb: Math.random() > 0.5,
        autoFarm: Math.random() > 0.5,
        farmIntervalMinutes: Math.floor(Math.random() * 90) + 10,
        harvestOnTime: Math.random() > 0.5,
        priorityOrder: Math.floor(Math.random() * 6) + 1
      };

      const randomSellOre = {
        sellIntervalMinutes: Math.floor(Math.random() * 50) + 5,
        delayMs: Math.floor(Math.random() * 400) + 50,
        zoneFrom: Math.floor(Math.random() * 20) + 1,
        zoneTo: Math.floor(Math.random() * 50) + 30,
        resetTimeOnNhb: Math.random() > 0.5,
        resetTimeOnKcx: Math.random() > 0.5,
        dropNhbIfFailed: Math.random() > 0.5,
        dropKcxIfFailed: Math.random() > 0.5
      };

      const randomFish = {
        mapType: Math.floor(Math.random() * 3),
        sellFishType: Math.floor(Math.random() * 3),
        autoBuyTicket: Math.random() > 0.5,
        sellKcx: Math.random() > 0.5,
        excludeFish: String(Math.floor(Math.random() * 50) + 1),
        rodType: Math.floor(Math.random() * 4),
        backToFarm: Math.random() > 0.5,
        farmIntervalMinutes: Math.floor(Math.random() * 60) + 10,
        sellKcxThreshold: Math.floor(Math.random() * 20) + 1,
        harvestOnTime: Math.random() > 0.5
      };

      RmsWriter.writeFarmRms(account, randomFarm, targetFileId);
      RmsWriter.writeDiamondRms(account, randomDiamond, targetFileId);
      RmsWriter.writeSellOreRms(account, randomSellOre, targetFileId, botFile);
      RmsWriter.writeFishRms(account, randomFish, targetFileId);

      const virtualAcc = {
        ...account,
        fileId: targetFileId,
        farmSettings: randomFarm,
        diamondSettings: randomDiamond,
        sellOreSettings: randomSellOre,
        fishSettings: randomFish
      };

      lastReport = this.auditAccount(virtualAcc, botFile);
      lastRandomValues = { farm: randomFarm, diamond: randomDiamond, sellOre: randomSellOre, fish: randomFish };
      if (lastReport.mismatches && lastReport.mismatches.length > 0) {
        accumulatedMismatches = accumulatedMismatches.concat(
          lastReport.mismatches.map((m) => ({ ...m, round }))
        );
      }
    }

    const isSynced = accumulatedMismatches.length === 0;
    return {
      success: true,
      rounds: totalRounds,
      isSynced,
      isConsistent: isSynced,
      totalMismatches: accumulatedMismatches.length,
      mismatches: accumulatedMismatches,
      randomValues: lastRandomValues,
      decoded: lastReport?.decoded || {},
      rawRms: lastReport?.rawRms || null,
      message: isSynced
        ? `Kiểm thử ngẫu nhiên ${totalRounds} vòng hoàn tất: 100% trường dữ liệu khớp chuẩn xác!`
        : `Phát hiện ${accumulatedMismatches.length} sai lệch sau ${totalRounds} vòng kiểm thử ngẫu nhiên!`
    };
  }

  restoreOriginalAccount(account, botFile = null) {
    const targetFileId = account?.fileId || botFile?.id || 'file_1';

    if (account.farmSettings) RmsWriter.writeFarmRms(account, account.farmSettings, targetFileId);
    if (account.diamondSettings) RmsWriter.writeDiamondRms(account, account.diamondSettings, targetFileId);
    if (account.fishSettings) RmsWriter.writeFishRms(account, account.fishSettings, targetFileId);
    if (account.sellOreSettings) RmsWriter.writeSellOreRms(account, account.sellOreSettings, targetFileId, botFile);
    RmsWriter.writeUpThueRms(account, { targetCoins: account.targetCoins, upDays: account.upDays }, targetFileId);

    const report = this.auditAccount(account, botFile);
    return {
      success: true,
      message: `Đã nạp lại thành công RMS gốc từ Cài Đặt Web cho nick [${account.username}]!`,
      ...report
    };
  }
}

module.exports = RmsAuditService;
