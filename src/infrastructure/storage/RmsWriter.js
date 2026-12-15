const fs = require('fs');
const path = require('path');

/**
 * RmsWriter
 * Directly creates and updates MicroEmulator RecordStore (.rs) binary files
 * for Up Thue Settings, Farm Settings, Diamond (KC) Settings, etc.
 * Formatted strictly according to MicroEmulator FileSystemRecordStore binary structure.
 */
class RmsWriter {
  /**
   * Builds valid MicroEmulator binary RecordStore file (.rs) containing 1 record
   */
  static buildRecordStore(recordStoreName, payload) {
    const nameBuf = Buffer.from(recordStoreName, 'utf-8');
    const headerLen = 2 + nameBuf.length + 4 + 8 + 4 + 4 + 4;
    const header = Buffer.alloc(headerLen);
    let off = 0;

    header.writeUInt16BE(nameBuf.length, off); off += 2;
    nameBuf.copy(header, off); off += nameBuf.length;
    header.writeInt32BE(1, off); off += 4; // version = 1
    header.writeBigInt64BE(BigInt(Date.now()), off); off += 8; // lastModified timestamp
    header.writeInt32BE(2, off); off += 4; // nextRecordId = 2
    header.writeInt32BE(1, off); off += 4; // numRecords = 1
    header.writeInt32BE(payload.length, off); off += 4; // record 1 size

    return Buffer.concat([header, payload]);
  }

  static getModType(account, fileId = 'file_1', botFile = null) {
    try {
      if (botFile && botFile.modType) return String(botFile.modType).toLowerCase();
      if (botFile && botFile.gameJar) {
        const fj = String(botFile.gameJar).toLowerCase();
        if (fj.includes('chipmix')) return 'chipmix';
        if (fj.includes('fish')) return 'fish';
        if (fj.includes('upxu')) return 'upxu';
      }
      if (account && account.modType) return String(account.modType).toLowerCase();
      if (account && account.gameJar) {
        const j = String(account.gameJar).toLowerCase();
        if (j.includes('chipmix')) return 'chipmix';
        if (j.includes('fish')) return 'fish';
        if (j.includes('upxu')) return 'upxu';
      }
    } catch (e) {}
    return 'upxu';
  }

  static _sanitizeName(raw) {
    return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  }

  static _assertInsideDir(dir, targetPath) {
    const resolvedDir = path.resolve(dir) + path.sep;
    const resolvedTarget = path.resolve(targetPath);
    if (!resolvedTarget.startsWith(resolvedDir)) {
      throw new Error(`Path traversal blocked: ${targetPath}`);
    }
    return resolvedTarget;
  }

  static isLegacyAppId(account) {
    return Boolean(account && account.appId && String(account.appId).startsWith('avatar_'));
  }

  static getSuiteDirs(account, fileId = 'file_1') {
    const fId = account.fileId || fileId || 'file_1';
    const rawId = account.appId || account.id;
    const safeId = rawId ? String(rawId).replace(/[^a-zA-Z0-9_-]/g, '_') : '';
    const dirs = new Set();

    if (safeId) {
      dirs.add(path.join(process.cwd(), '.microemulator', `suite-${safeId}`));
    }
    if (this.isLegacyAppId(account) && account.username) {
      const cleanUser = String(account.username).replace(/[^a-zA-Z0-9_-]/g, '_');
      const legacyDir1 = path.join(process.cwd(), '.microemulator', `suite-avatar_${cleanUser}_${fId}`);
      const legacyDir2 = path.join(process.cwd(), '.microemulator', `suite-avatar_${cleanUser}`);
      if (fs.existsSync(legacyDir1)) dirs.add(legacyDir1);
      if (fs.existsSync(legacyDir2)) dirs.add(legacyDir2);
    }
    return Array.from(dirs);
  }

  static migrateLegacySuiteIfNeeded(account, fileId = 'file_1', options = {}) {
    if (!account) return null;
    if (!this.isLegacyAppId(account) && !options.forceTargetId) {
      return null;
    }

    const fId = account.fileId || fileId || 'file_1';
    const rawTargetId = options.targetAppId || account.appId || account.id;
    if (!rawTargetId) return null;
    const safeTargetId = String(rawTargetId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const targetDir = path.join(process.cwd(), '.microemulator', `suite-${safeTargetId}`);

    const hasRsFiles = (dir) => {
      try {
        return fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith('.rs'));
      } catch (_) {
        return false;
      }
    };

    if (hasRsFiles(targetDir)) {
      return targetDir;
    }

    if (!account.username) return targetDir;
    const cleanUser = String(account.username).replace(/[^a-zA-Z0-9_-]/g, '_');
    const legacyCandidates = [
      path.join(process.cwd(), '.microemulator', `suite-avatar_${cleanUser}_${fId}`),
      path.join(process.cwd(), '.microemulator', `suite-avatar_${cleanUser}`)
    ];

    for (const legacyDir of legacyCandidates) {
      if (legacyDir === targetDir || !hasRsFiles(legacyDir)) continue;
      try {
        fs.mkdirSync(targetDir, { recursive: true });
        for (const file of fs.readdirSync(legacyDir)) {
          if (!file.endsWith('.rs')) continue;
          const dest = path.join(targetDir, file);
          if (!fs.existsSync(dest)) {
            fs.copyFileSync(path.join(legacyDir, file), dest);
          }
        }
        fs.rmSync(legacyDir, { recursive: true, force: true });
        return targetDir;
      } catch (err) {
        console.warn(`[RmsWriter] Lỗi di chuyển RMS cũ từ ${legacyDir} sang ${targetDir}:`, err.message);
      }
    }
    return targetDir;
  }

  /**
   * Cleans up all .microemulator RMS directories associated with a deleted account
   * @param {Object} account
   * @param {Array<Object>} [otherActiveAccounts]
   */
  static cleanAccountRmsDirs(account, otherActiveAccounts = []) {
    if (!account) return;
    const baseDir = path.join(process.cwd(), '.microemulator');
    if (!fs.existsSync(baseDir)) return;

    const rawId = account.appId || account.id;
    const safeId = rawId ? String(rawId).replace(/[^a-zA-Z0-9_-]/g, '_') : '';
    if (safeId && safeId !== '_' && safeId.toLowerCase() !== 'main' && safeId.toLowerCase() !== 'default') {
      const idDir = path.join(baseDir, `suite-${safeId}`);
      if (fs.existsSync(idDir)) {
        try {
          fs.rmSync(idDir, { recursive: true, force: true });
          console.log(`[RmsCleaner] Đã xóa triệt để thư mục RMS: ${idDir}`);
        } catch (err) {
          console.warn(`[RmsCleaner] Không thể xóa ${idDir}:`, err.message);
        }
      }
    }

    const rawUsername = account.username ? String(account.username).trim() : '';
    if (!rawUsername) return;
    const cleanUser = rawUsername.replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanUser || cleanUser === '_' || cleanUser.toLowerCase() === 'main') {
      return;
    }

    if (Array.isArray(otherActiveAccounts) && otherActiveAccounts.length > 0) {
      const isStillUsed = otherActiveAccounts.some(a =>
        a && a.id !== account.id &&
        (typeof a.isDeleted === 'function' ? !a.isDeleted() : !a.deletedAt) &&
        a.username &&
        a.username.trim().toLowerCase() === rawUsername.toLowerCase()
      );
      if (isStillUsed) {
        return;
      }
    }

    try {
      const entries = fs.readdirSync(baseDir, { withFileTypes: true });
      const targetPrefix = `suite-avatar_${cleanUser}`;
      for (const entry of entries) {
        if (entry.isDirectory() && (entry.name === targetPrefix || entry.name.startsWith(`${targetPrefix}_`))) {
          const dirPath = path.join(baseDir, entry.name);
          try {
            fs.rmSync(dirPath, { recursive: true, force: true });
            console.log(`[RmsCleaner] Đã xóa triệt để thư mục RMS: ${dirPath}`);
          } catch (err) {
            console.warn(`[RmsCleaner] Không thể xóa ${dirPath}:`, err.message);
          }
        }
      }
    } catch (e) {
      console.warn(`[RmsCleaner] Lỗi dọn dẹp RMS cho ${account.username}:`, e.message);
    }
  }

  /**
   * Cleans up orphan RMS suites for accounts that no longer exist in the database
   * @param {Array<Object>} existingAccounts
   */
  static cleanOrphanRmsDirs(existingAccounts = []) {
    const baseDir = path.join(process.cwd(), '.microemulator');
    if (!fs.existsSync(baseDir)) return;

    const validIds = new Set();
    const validUsernames = new Set();
    for (const a of (existingAccounts || [])) {
      if (!a) continue;
      if (a.id) validIds.add(String(a.id).replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase());
      if (a.appId) validIds.add(String(a.appId).replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase());
      if (a.username || a.id) validUsernames.add(String(a.username || a.id).replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase());
    }

    const uuidSuiteRegex = /^suite-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

    try {
      const entries = fs.readdirSync(baseDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const uuidMatch = entry.name.match(uuidSuiteRegex);
        if (uuidMatch) {
          if (!validIds.has(uuidMatch[1].toLowerCase())) {
            try {
              fs.rmSync(path.join(baseDir, entry.name), { recursive: true, force: true });
              console.log(`[RmsCleaner] Đã dọn dẹp thư mục mồ côi (Orphan RMS): ${entry.name}`);
            } catch (e) {}
          }
          continue;
        }
        if (entry.name.startsWith('suite-avatar_')) {
          const remainder = entry.name.replace(/^suite-avatar_/, '');
          const parts = remainder.split('_');
          const guessedUser = parts[0]?.toLowerCase();
          if (guessedUser === 'main') continue;

          let isAlive = false;
          for (const validUser of validUsernames) {
            if (remainder.toLowerCase().startsWith(validUser)) {
              isAlive = true;
              break;
            }
          }
          if (!isAlive) {
            try {
              fs.rmSync(path.join(baseDir, entry.name), { recursive: true, force: true });
              console.log(`[RmsCleaner] Đã dọn dẹp thư mục mồ côi (Orphan RMS): ${entry.name}`);
            } catch (e) {}
          }
        }
      }
    } catch (err) {
      console.warn('[RmsCleaner] Lỗi quét dọn thư mục mồ côi:', err.message);
    }
  }

  /**
   * Writes Up Thue data (chip_<user>Data.rs, chip_Data.rs)
   * 28-byte payload: xuBanDau(int32), startedTs(int64), upDays(int32), targetCoins(int32), lastUpdateTs(int64)
   */
  static writeUpThueRms(account, { targetCoins, upDays }, fileId = 'file_1') {
    try {
      const suiteDirs = this.getSuiteDirs(account, fileId);
      const cleanUser = this._sanitizeName(account.username || account.id);

      for (const suiteDir of suiteDirs) {
        if (!fs.existsSync(suiteDir)) {
          fs.mkdirSync(suiteDir, { recursive: true });
        }

        const dataFileUser = this._assertInsideDir(suiteDir, path.join(suiteDir, `chip_${cleanUser}Data.rs`));
        let xuBanDau = 0;
        let startedTs = BigInt(Date.now());
        let curUpDays = upDays !== undefined && upDays !== null ? parseInt(upDays, 10) : 0;
        let curTargetCoins = targetCoins !== undefined && targetCoins !== null ? parseInt(targetCoins, 10) : 0;
        let lastUpdateTs = BigInt(Date.now());

        // Preserve existing starting coins / timestamps if file already exists
        if (fs.existsSync(dataFileUser)) {
          try {
            const buf = fs.readFileSync(dataFileUser);
            // Parse existing payload
            if (buf.length >= 2) {
              const nLen = buf.readUInt16BE(0);
              const payloadOffset = 2 + nLen + 20 + 4;
              if (buf.length >= payloadOffset + 28) {
                xuBanDau = buf.readInt32BE(payloadOffset);
                const oldStartedTs = buf.readBigInt64BE(payloadOffset + 4);
                if (upDays === undefined) curUpDays = buf.readInt32BE(payloadOffset + 12);
                if (targetCoins === undefined) curTargetCoins = buf.readInt32BE(payloadOffset + 16);

                // Nếu chu kỳ ngày up cũ đã hết hạn trong quá khứ hoặc upDays thay đổi, reset startedTs về hiện tại
                const nowTs = BigInt(Date.now());
                if (curUpDays > 0) {
                  const expireTs = oldStartedTs + BigInt(curUpDays) * 86400000n;
                  if (nowTs >= expireTs) {
                    startedTs = nowTs;
                  } else {
                    startedTs = oldStartedTs;
                  }
                } else {
                  startedTs = oldStartedTs > 0n ? oldStartedTs : nowTs;
                }
              }
            }
          } catch (e) {}
        }

        const payload = Buffer.alloc(28);
        payload.writeInt32BE(xuBanDau, 0);
        payload.writeBigInt64BE(startedTs, 4);
        payload.writeInt32BE(curUpDays, 12);
        payload.writeInt32BE(curTargetCoins, 16);
        payload.writeBigInt64BE(lastUpdateTs, 20);

        // Write both user-specific and generic fallback RMS files
        const userBuf = this.buildRecordStore(`chip_${cleanUser}Data`, payload);
        fs.writeFileSync(dataFileUser, userBuf);

        const genericBuf = this.buildRecordStore('chip_Data', payload);
        fs.writeFileSync(path.join(suiteDir, 'chip_Data.rs'), genericBuf);
      }
    } catch (err) {
      console.error(`[RmsWriter] Lỗi ghi RMS Up Thuê cho ${account.username}:`, err.message);
    }
  }

  /**
   * Resets Up Thue stats (earned coins, collected hearts)
   * 8-byte payload: earnedCoins(int32) = 0, collectedHearts(int32) = 0
   */
  static resetUpThueRms(account, fileId = 'file_1') {
    try {
      const suiteDirs = this.getSuiteDirs(account, fileId);
      const cleanUser = this._sanitizeName(account.username || account.id);

      for (const suiteDir of suiteDirs) {
        if (!fs.existsSync(suiteDir)) {
          fs.mkdirSync(suiteDir, { recursive: true });
        }

        const coinPayload = Buffer.alloc(8);
        coinPayload.writeInt32BE(0, 0);
        coinPayload.writeInt32BE(0, 4);

        const userCoinBuf = this.buildRecordStore(`chip_${cleanUser}Coin`, coinPayload);
        fs.writeFileSync(this._assertInsideDir(suiteDir, path.join(suiteDir, `chip_${cleanUser}Coin.rs`)), userCoinBuf);

        const genericCoinBuf = this.buildRecordStore('chip_Coin', coinPayload);
        fs.writeFileSync(this._assertInsideDir(suiteDir, path.join(suiteDir, 'chip_Coin.rs')), genericCoinBuf);

        // Reset Data: đặt targetCoins = 0, upDays = 0, reset timestamps về hiện tại
        const now = BigInt(Date.now());
        const dataPayload = Buffer.alloc(28);
        dataPayload.writeInt32BE(0, 0);          // xuBanDau = 0
        dataPayload.writeBigInt64BE(now, 4);      // startedTs = now
        dataPayload.writeInt32BE(0, 12);         // upDays = 0
        dataPayload.writeInt32BE(0, 16);         // targetCoins = 0
        dataPayload.writeBigInt64BE(now, 20);     // lastUpdateTs = now

        const userDataBuf = this.buildRecordStore(`chip_${cleanUser}Data`, dataPayload);
        fs.writeFileSync(this._assertInsideDir(suiteDir, path.join(suiteDir, `chip_${cleanUser}Data.rs`)), userDataBuf);

        const genericDataBuf = this.buildRecordStore('chip_Data', dataPayload);
        fs.writeFileSync(path.join(suiteDir, 'chip_Data.rs'), genericDataBuf);
      }
    } catch (err) {
      console.error(`[RmsWriter] Lỗi reset RMS Up Thuê cho ${account.username}:`, err.message);
    }
  }

  /**
   * Writes Diamond Settings RMS
   */
  static writeDiamondRms(account, diamondSettings, fileId = 'file_1') {
    if (!diamondSettings) return;
    try {
      const suiteDirs = this.getSuiteDirs(account, fileId);
      for (const suiteDir of suiteDirs) {
        if (!fs.existsSync(suiteDir)) {
          fs.mkdirSync(suiteDir, { recursive: true });
        }

        const payload = Buffer.alloc(10);
        let offset = 0;
        payload.writeInt8(diamondSettings.sellOreOnFull !== false ? 1 : 0, offset++);
        payload.writeInt8(diamondSettings.autoDropKcx ? 1 : 0, offset++);
        payload.writeInt8(diamondSettings.autoDropNhb ? 1 : 0, offset++);
        const autoFarm = diamondSettings.autoFarm !== false ? 1 : 0;
        payload.writeInt8(autoFarm, offset++);
        payload.writeInt32BE(Math.max(1, parseInt(diamondSettings.farmIntervalMinutes, 10) || 60), offset);
        offset += 4;
        payload.writeInt8(diamondSettings.harvestOnTime !== false ? 1 : 0, offset++);
        payload.writeInt8(parseInt(diamondSettings.priorityOrder, 10) >= 0 ? parseInt(diamondSettings.priorityOrder, 10) : 6, offset++);

        const dBuf1 = this.buildRecordStore('DiamondSettings', payload);
        const dBuf2 = this.buildRecordStore('chip_DiamondSettings', payload);
        const dBuf3 = this.buildRecordStore('chipDiamondSettings', payload);

        fs.writeFileSync(path.join(suiteDir, 'DiamondSettings.rs'), dBuf1);
        fs.writeFileSync(path.join(suiteDir, 'chip_DiamondSettings.rs'), dBuf2);
        fs.writeFileSync(path.join(suiteDir, 'chipDiamondSettings.rs'), dBuf3);
      }
    } catch (err) {
      console.error(`[RmsWriter] Lỗi ghi RMS Kim Cương cho ${account.username}:`, err.message);
    }
  }

  /**
   * Writes Farm Settings RMS
   */
  static writeFarmRms(account, farmSettings, fileId = 'file_1') {
    if (!farmSettings) return;
    try {
      const suiteDirs = this.getSuiteDirs(account, fileId);

      const mode = parseInt(farmSettings.mode, 10) || 0;
      const backupDishes = String(farmSettings.backupDishes || '');
      const backupSeeds = String(farmSettings.backupSeeds || '');
      const replaceSeedThreshold = parseInt(farmSettings.replaceSeedThreshold, 10) || 0;
      const fish = parseInt(farmSettings.fish, 10) !== undefined ? parseInt(farmSettings.fish, 10) : 2;
      const animal = parseInt(farmSettings.animal, 10) !== undefined ? parseInt(farmSettings.animal, 10) : 3;
      const dailyAttendance = farmSettings.dailyAttendance !== false ? 1 : 0;
      const harvestHearts = farmSettings.harvestHearts !== false ? 1 : 0;
      const sellProducts = String(farmSettings.sellProducts || '');
      const sellThreshold = parseInt(farmSettings.sellThreshold, 10) || 0;
      const upgradeStarfruit = farmSettings.upgradeStarfruit ? 1 : 0;
      const maxStarfruitLevel = parseInt(farmSettings.maxStarfruitLevel, 10) || 12;
      const sellQuantity = parseInt(farmSettings.sellQuantity, 10) || 0;
      const feedBaby = farmSettings.feedBaby ? 1 : 0;
      const buyMilkWithGold = farmSettings.buyMilkWithGold ? 1 : 0;
      const upgradeBaby = farmSettings.upgradeBaby ? 1 : 0;
      const hatchDragon = farmSettings.hatchDragon ? 1 : 0;
      const trainDragon = farmSettings.trainDragon ? 1 : 0;
      const deliverOrders = farmSettings.deliverOrders ? 1 : 0;
      const noBuyWithGold = farmSettings.noBuyWithGold !== false ? 1 : 0;

      const encUtf = (str) => {
        const b = Buffer.from(str, 'utf-8');
        const res = Buffer.alloc(2 + b.length);
        res.writeUInt16BE(b.length, 0);
        b.copy(res, 2);
        return res;
      };

      const bDishes = encUtf(backupDishes);
      const bSeeds = encUtf(backupSeeds);
      const sProds = encUtf(sellProducts);

      const payloadParts = [];
      const b1 = Buffer.alloc(1); b1.writeInt8(mode, 0); payloadParts.push(b1);
      payloadParts.push(bDishes);
      payloadParts.push(bSeeds);
      const b2 = Buffer.alloc(4); b2.writeInt32BE(replaceSeedThreshold, 0); payloadParts.push(b2);
      const b3 = Buffer.alloc(4);
      b3.writeInt8(fish, 0);
      b3.writeInt8(animal, 1);
      b3.writeInt8(dailyAttendance, 2);
      b3.writeInt8(harvestHearts, 3);
      payloadParts.push(b3);
      payloadParts.push(sProds);
      const b4 = Buffer.alloc(13);
      b4.writeInt32BE(sellThreshold, 0);
      b4.writeInt8(upgradeStarfruit, 4);
      b4.writeInt32BE(maxStarfruitLevel, 5);
      b4.writeInt32BE(sellQuantity, 9);
      payloadParts.push(b4);
      const b5 = Buffer.alloc(7);
      b5.writeInt8(feedBaby, 0);
      b5.writeInt8(buyMilkWithGold, 1);
      b5.writeInt8(upgradeBaby, 2);
      b5.writeInt8(hatchDragon, 3);
      b5.writeInt8(trainDragon, 4);
      b5.writeInt8(deliverOrders, 5);
      b5.writeInt8(noBuyWithGold, 6);
      payloadParts.push(b5);

      const payload = Buffer.concat(payloadParts);

      for (const suiteDir of suiteDirs) {
        if (!fs.existsSync(suiteDir)) {
          fs.mkdirSync(suiteDir, { recursive: true });
        }
        const farmBuf1 = this.buildRecordStore('chipFarmSettings', payload);
        const farmBuf2 = this.buildRecordStore('chip_chipFarmSettings', payload);
        fs.writeFileSync(path.join(suiteDir, 'chipFarmSettings.rs'), farmBuf1);
        fs.writeFileSync(path.join(suiteDir, 'chip_chipFarmSettings.rs'), farmBuf2);
      }
    } catch (err) {
      console.error(`[RmsWriter] Lỗi ghi RMS Farm cho ${account.username}:`, err.message);
    }
  }

  /**
   * Writes Fish Settings RMS (_fish_settings.rs & chip__fish_settings.rs)
   * Exact structure from AutoCauCa.java (cfr_renamed_6):
   * 1. mapType (byte)
   * 2. sellFishType (byte) (0: Bán tại chỗ, 1: Bán KST, 2: Bỏ cá)
   * 3. autoBuyTicket (bool)
   * 4. sellKcx (bool)
   * 5. excludeFish (UTF)
   * 6. rodType (byte) (0: Không mua, 1: VIP, 2: Sắt, 3: Tre)
   * 7. backToFarm (bool)
   * 8. farmIntervalMinutes (int32)
   * 9. sellKcxThreshold (int32)
   * 10. harvestOnTime (bool)
   */
  static writeFishRms(account, fishSettings, fileId = 'file_1') {
    if (!fishSettings) return;
    try {
      const suiteDirs = this.getSuiteDirs(account, fileId);

      const mapType = parseInt(fishSettings.mapType, 10) || 0;
      const sellFishType = parseInt(fishSettings.sellFishType !== undefined ? fishSettings.sellFishType : (fishSettings.sellType || 0), 10) || 0;
      const autoBuyTicket = fishSettings.autoBuyTicket !== false ? 1 : 0;
      const sellKcx = fishSettings.sellKcx ? 1 : 0;
      const excludeFish = String(fishSettings.excludeFish || '');
      const rodType = parseInt(fishSettings.rodType, 10) || 0;
      const backToFarm = fishSettings.backToFarm !== false ? 1 : 0;
      const farmIntervalMinutes = Math.max(1, parseInt(fishSettings.farmIntervalMinutes, 10) || 30);
      const sellKcxThreshold = Math.max(1, parseInt(fishSettings.sellKcxThreshold, 10) || 5);
      const harvestOnTime = fishSettings.harvestOnTime !== false ? 1 : 0;

      const encUtf = (str) => {
        const b = Buffer.from(str, 'utf-8');
        const res = Buffer.alloc(2 + b.length);
        res.writeUInt16BE(b.length, 0);
        b.copy(res, 2);
        return res;
      };

      const bExclude = encUtf(excludeFish);

      const payloadParts = [];
      const b1 = Buffer.alloc(4);
      b1.writeInt8(mapType, 0);
      b1.writeInt8(sellFishType, 1);
      b1.writeInt8(autoBuyTicket, 2);
      b1.writeInt8(sellKcx, 3);
      payloadParts.push(b1);

      payloadParts.push(bExclude);

      const b2 = Buffer.alloc(11);
      b2.writeInt8(rodType, 0);
      b2.writeInt8(backToFarm, 1);
      b2.writeInt32BE(farmIntervalMinutes, 2);
      b2.writeInt32BE(sellKcxThreshold, 6);
      b2.writeInt8(harvestOnTime, 10);
      payloadParts.push(b2);

      const payload = Buffer.concat(payloadParts);

      for (const suiteDir of suiteDirs) {
        if (!fs.existsSync(suiteDir)) {
          fs.mkdirSync(suiteDir, { recursive: true });
        }
        const fBuf1 = this.buildRecordStore('_fish_settings', payload);
        const fBuf2 = this.buildRecordStore('chip__fish_settings', payload);
        const fBuf3 = this.buildRecordStore('chip_fish_settings', payload);
        const fBuf4 = this.buildRecordStore('Fish', payload);
        const fBuf5 = this.buildRecordStore('chip_Fish', payload);
        const fBuf6 = this.buildRecordStore('chipFish', payload);
        fs.writeFileSync(path.join(suiteDir, '_fish_settings.rs'), fBuf1);
        fs.writeFileSync(path.join(suiteDir, 'chip__fish_settings.rs'), fBuf2);
        fs.writeFileSync(path.join(suiteDir, 'chip_fish_settings.rs'), fBuf3);
        fs.writeFileSync(path.join(suiteDir, 'Fish.rs'), fBuf4);
        fs.writeFileSync(path.join(suiteDir, 'chip_Fish.rs'), fBuf5);
        fs.writeFileSync(path.join(suiteDir, 'chipFish.rs'), fBuf6);
      }
    } catch (err) {
      console.error(`[RmsWriter] Lỗi ghi RMS Fish cho ${account.username}:`, err.message);
    }
  }

  /**
   * Writes Sell Ore (Jewel) Settings RMS (JewelSettings.rs & chip_JewelSettings.rs)
   */
  static writeSellOreRms(account, sellOreSettings, fileId = 'file_1', botFile = null) {
    if (!sellOreSettings) return;
    try {
      const suiteDirs = this.getSuiteDirs(account, fileId);

      const sellIntervalMinutes = Math.max(1, parseInt(sellOreSettings.sellIntervalMinutes, 10) || 15);
      const delayMs = Math.max(1, parseInt(sellOreSettings.delayMs, 10) || 100);
      const zoneFrom = Math.max(0, parseInt(sellOreSettings.zoneFrom, 10) || 20);
      const zoneTo = Math.max(zoneFrom, parseInt(sellOreSettings.zoneTo, 10) || 79);
      const dropKcxIfFailed = sellOreSettings.dropKcxIfFailed !== false ? 1 : 0;
      const dropNhbIfFailed = sellOreSettings.dropNhbIfFailed !== false ? 1 : 0;
      const resetTimeOnKcx = sellOreSettings.resetTimeOnKcx ? 1 : 0;
      const resetTimeOnNhb = sellOreSettings.resetTimeOnNhb !== false ? 1 : 0;

      const modType = this.getModType(account, fileId, botFile);

      const payload = Buffer.alloc(20);
      let off = 0;
      payload.writeInt32BE(sellIntervalMinutes, off); off += 4;
      payload.writeInt32BE(delayMs, off); off += 4;
      payload.writeInt32BE(zoneFrom, off); off += 4;
      payload.writeInt32BE(zoneTo, off); off += 4;

      if (modType === 'chipmix') {
        // Bản ChipMix build 13 (class d): thứ tự byte [dropKcx, dropNhb, resetKcx, resetNhb]
        payload.writeInt8(dropKcxIfFailed, off++);
        payload.writeInt8(dropNhbIfFailed, off++);
        payload.writeInt8(resetTimeOnKcx, off++);
        payload.writeInt8(resetTimeOnNhb, off++);
      } else {
        // Bản Up Xu build 34 (class al) & Fish: thứ tự byte [resetKcx, resetNhb, dropKcx, dropNhb]
        payload.writeInt8(resetTimeOnKcx, off++);
        payload.writeInt8(resetTimeOnNhb, off++);
        payload.writeInt8(dropKcxIfFailed, off++);
        payload.writeInt8(dropNhbIfFailed, off++);
      }

      for (const suiteDir of suiteDirs) {
        if (!fs.existsSync(suiteDir)) {
          fs.mkdirSync(suiteDir, { recursive: true });
        }
        const sBuf1 = this.buildRecordStore('JewelSettings', payload);
        const sBuf2 = this.buildRecordStore('chip_JewelSettings', payload);
        const sBuf3 = this.buildRecordStore('chipJewelSettings', payload);
        fs.writeFileSync(path.join(suiteDir, 'JewelSettings.rs'), sBuf1);
        fs.writeFileSync(path.join(suiteDir, 'chip_JewelSettings.rs'), sBuf2);
        fs.writeFileSync(path.join(suiteDir, 'chipJewelSettings.rs'), sBuf3);
      }
    } catch (err) {
      console.error(`[RmsWriter] Lỗi ghi RMS Bán Đá cho ${account.username}:`, err.message);
    }
  }

  /**
   * Inspects and decodes raw binary RMS files on disk for a given account
   */
  static inspectRms(account, fileId = 'file_1', botFile = null) {
    const fId = account.fileId || fileId || 'file_1';
    const cleanUser = String(account.username || account.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    const rawId = account.appId || account.id;
    const safeAppId = rawId ? String(rawId).replace(/[^a-zA-Z0-9_-]/g, '_') : '';
    const candidateDirs = this.getSuiteDirs(account, fId);
    const primaryDir = candidateDirs[0] || path.join(process.cwd(), '.microemulator', `suite-${safeAppId}`);

    let targetDir = null;
    for (const dir of candidateDirs) {
      if (fs.existsSync(dir)) {
        targetDir = dir;
        break;
      }
    }

    if (!targetDir) {
      return {
        exists: false,
        dirPath: primaryDir,
        safeAppId,
        files: [],
        decoded: null,
        message: 'Chưa tìm thấy thư mục lưu trữ RMS trên ổ cứng (.microemulator)'
      };
    }

    const files = [];
    try {
      const fileNames = fs.readdirSync(targetDir);
      for (const fn of fileNames) {
        if (fn.endsWith('.rs')) {
          const fp = path.join(targetDir, fn);
          const st = fs.statSync(fp);
          files.push({
            name: fn,
            size: st.size,
            updatedAt: st.mtime.toISOString(),
            updatedAtFormatted: new Date(st.mtime).toLocaleString('vi-VN')
          });
        }
      }
    } catch (e) {}

    const parsePayload = (fileName) => {
      const p = path.join(targetDir, fileName);
      if (!fs.existsSync(p)) return null;
      try {
        const buf = fs.readFileSync(p);
        if (buf.length < 26) return null;
        const nameLen = buf.readUInt16BE(0);
        const payloadOffset = 2 + nameLen + 4 + 8 + 4 + 4 + 4;
        if (buf.length < payloadOffset) return null;
        return { buf, offset: payloadOffset };
      } catch (e) {
        return null;
      }
    };

    // 1. Decode Farm Settings
    let farm = null;
    const farmRaw = parsePayload('chipFarmSettings.rs') || parsePayload('chip_chipFarmSettings.rs');
    if (farmRaw) {
      try {
        const { buf } = farmRaw;
        let off = farmRaw.offset;
        const mode = buf.readInt8(off++);
        const dishLen = buf.readUInt16BE(off); off += 2;
        const dishes = buf.toString('utf8', off, off + dishLen); off += dishLen;
        const seedLen = buf.readUInt16BE(off); off += 2;
        const seeds = buf.toString('utf8', off, off + seedLen); off += seedLen;
        const replaceSeedThreshold = buf.readInt32BE(off); off += 4;
        const fish = buf.readInt8(off++);
        const animal = buf.readInt8(off++);
        const dailyAttendance = Boolean(buf.readInt8(off++));
        const harvestHearts = Boolean(buf.readInt8(off++));
        const prodLen = buf.readUInt16BE(off); off += 2;
        const sellProducts = buf.toString('utf8', off, off + prodLen); off += prodLen;
        const sellThreshold = buf.readInt32BE(off); off += 4;
        const upgradeStarfruit = Boolean(buf.readInt8(off++));
        const maxStarfruitLevel = buf.readInt32BE(off); off += 4;
        const sellQuantity = buf.readInt32BE(off); off += 4;

        let feedBaby = false;
        let buyMilkWithGold = false;
        let upgradeBaby = false;
        let hatchDragon = false;
        let trainDragon = false;
        let deliverOrders = false;
        let noBuyWithGold = true;
        if (off + 7 <= buf.length) {
          feedBaby = Boolean(buf.readInt8(off++));
          buyMilkWithGold = Boolean(buf.readInt8(off++));
          upgradeBaby = Boolean(buf.readInt8(off++));
          hatchDragon = Boolean(buf.readInt8(off++));
          trainDragon = Boolean(buf.readInt8(off++));
          deliverOrders = Boolean(buf.readInt8(off++));
          noBuyWithGold = Boolean(buf.readInt8(off++));
        }

        farm = {
          mode,
          backupDishes: dishes,
          backupSeeds: seeds,
          replaceSeedThreshold,
          fish,
          animal,
          dailyAttendance,
          harvestHearts,
          sellProducts,
          sellThreshold,
          upgradeStarfruit,
          maxStarfruitLevel,
          sellQuantity,
          feedBaby,
          buyMilkWithGold,
          upgradeBaby,
          hatchDragon,
          trainDragon,
          deliverOrders,
          noBuyWithGold
        };
      } catch (e) {}
    }

    // 2. Decode Diamond Settings
    let diamond = null;
    const diamRaw = parsePayload('chipDiamondSettings.rs') || parsePayload('DiamondSettings.rs') || parsePayload('chip_DiamondSettings.rs');
    if (diamRaw) {
      try {
        const { buf } = diamRaw;
        let off = diamRaw.offset;
        const sellOreOnFull = Boolean(buf.readInt8(off++));
        const autoDropKcx = Boolean(buf.readInt8(off++));
        const autoDropNhb = Boolean(buf.readInt8(off++));
        const autoFarm = Boolean(buf.readInt8(off++));
        const farmIntervalMinutes = buf.readInt32BE(off); off += 4;
        const harvestOnTime = Boolean(buf.readInt8(off++));
        const priorityOrder = buf.readInt8(off++);

        diamond = {
          sellOreOnFull,
          autoDropKcx,
          autoDropNhb,
          autoFarm,
          farmIntervalMinutes,
          harvestOnTime,
          priorityOrder
        };
      } catch (e) {}
    }

    // 3. Decode Fish Settings
    let fish = null;
    const fishRaw = parsePayload('chip_fish_settings.rs') || parsePayload('_fish_settings.rs') || parsePayload('chip__fish_settings.rs') || parsePayload('chipFish.rs') || parsePayload('Fish.rs');
    if (fishRaw) {
      try {
        const { buf } = fishRaw;
        let off = fishRaw.offset;
        const mapType = buf.readInt8(off++);
        const sellFishType = buf.readInt8(off++);
        const autoBuyTicket = Boolean(buf.readInt8(off++));
        const sellKcx = Boolean(buf.readInt8(off++));
        const excLen = buf.readUInt16BE(off); off += 2;
        const excludeFish = buf.toString('utf8', off, off + excLen); off += excLen;
        const rodType = buf.readInt8(off++);
        const backToFarm = Boolean(buf.readInt8(off++));
        const farmIntervalMinutes = buf.readInt32BE(off); off += 4;
        const sellKcxThreshold = buf.readInt32BE(off); off += 4;
        const harvestOnTime = Boolean(buf.readInt8(off++));

        fish = {
          mapType,
          sellFishType,
          autoBuyTicket,
          sellKcx,
          excludeFish,
          rodType,
          backToFarm,
          farmIntervalMinutes,
          sellKcxThreshold,
          harvestOnTime
        };
      } catch (e) {}
    }

    // 4. Decode Sell Ore Settings
    let sellOre = null;
    const modType = this.getModType(account, fId, botFile);
    const oreRaw = parsePayload('JewelSettings.rs') || parsePayload('chip_JewelSettings.rs') || parsePayload('chipJewelSettings.rs');
    if (oreRaw) {
      try {
        const { buf } = oreRaw;
        let off = oreRaw.offset;
        const sellIntervalMinutes = buf.readInt32BE(off); off += 4;
        const delayMs = buf.readInt32BE(off); off += 4;
        const zoneFrom = buf.readInt32BE(off); off += 4;
        const zoneTo = buf.readInt32BE(off); off += 4;

        let resetTimeOnKcx = false;
        let resetTimeOnNhb = false;
        let dropKcxIfFailed = false;
        let dropNhbIfFailed = false;

        if (modType === 'chipmix') {
          // ChipMix: [dropKcx, dropNhb, resetKcx, resetNhb]
          dropKcxIfFailed = Boolean(buf.readInt8(off++));
          dropNhbIfFailed = Boolean(buf.readInt8(off++));
          resetTimeOnKcx = Boolean(buf.readInt8(off++));
          resetTimeOnNhb = Boolean(buf.readInt8(off++));
        } else {
          // Up Xu & Fish: [resetKcx, resetNhb, dropKcx, dropNhb]
          resetTimeOnKcx = Boolean(buf.readInt8(off++));
          resetTimeOnNhb = Boolean(buf.readInt8(off++));
          dropKcxIfFailed = Boolean(buf.readInt8(off++));
          dropNhbIfFailed = Boolean(buf.readInt8(off++));
        }

        sellOre = {
          sellIntervalMinutes,
          delayMs,
          zoneFrom,
          zoneTo,
          resetTimeOnNhb,
          resetTimeOnKcx,
          dropNhbIfFailed,
          dropKcxIfFailed
        };
      } catch (e) {}
    }

    // 5. Decode Up Thue Data
    let upThue = null;
    const upThueRaw = parsePayload(`chip_${cleanUser}Data.rs`) || parsePayload('chip_Data.rs');
    if (upThueRaw) {
      try {
        const { buf } = upThueRaw;
        let off = upThueRaw.offset;
        const xuBanDau = buf.readInt32BE(off); off += 4;
        const startedTs = Number(buf.readBigInt64BE(off)); off += 8;
        const upDays = buf.readInt32BE(off); off += 4;
        const targetCoins = buf.readInt32BE(off); off += 4;
        const lastUpdateTs = Number(buf.readBigInt64BE(off)); off += 8;

        upThue = {
          xuBanDau,
          startedTs,
          startedDate: new Date(startedTs).toLocaleString('vi-VN'),
          upDays,
          targetCoins,
          lastUpdateTs
        };
      } catch (e) {}
    }

    const hasLoginRms = fs.existsSync(path.join(targetDir, '2.5.8avlogin.rs'));

    return {
      exists: true,
      dirPath: targetDir,
      safeAppId,
      hasLoginRms,
      files,
      decoded: {
        farm,
        diamond,
        fish,
        sellOre,
        upThue
      }
    };
  }
}

module.exports = RmsWriter;
