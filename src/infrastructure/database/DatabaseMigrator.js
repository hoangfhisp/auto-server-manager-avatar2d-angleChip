const { TABLES } = require('./CodeFirstSchema');
const { hashPassword, encrypt } = require('../security/EncryptionService');

/**
 * DatabaseMigrator (Infrastructure Layer - Database)
 * Native Code-First Schema Sync Engine (inspired by EF Core Code-First).
 * Automatically reflects models into MySQL:
 * - Creates missing tables
 * - Adds newly added columns via ALTER TABLE
 * - Adds newly added indexes
 * - Auto-seeds initial data from config.json or defaults
 */
class DatabaseMigrator {
  constructor(dbPool) {
    this.dbPool = dbPool;
  }

  async migrate() {
    console.log('🔄 [Code-First Migrator] Bắt đầu đồng bộ cấu trúc CSDL MySQL...');
    const pool = this.dbPool.getPool();
    const dbName = this.dbPool.config.database;

    try {
      // 1. Đồng bộ từng bảng theo thứ tự (users, bot_files, proxies trước; accounts, transactions, vouchers, refresh_tokens sau do có FK)
      const tableKeys = ['users', 'bot_files', 'proxies', 'accounts', 'transactions', 'vouchers', 'system_settings', 'refresh_tokens', 'proxy_migration_logs', 'audit_logs'];

      for (const key of tableKeys) {
        const schema = TABLES[key];
        await this.syncTable(pool, dbName, schema);
      }

      // Đảm bảo tuyệt đối cột deleted_at tồn tại trên accounts (Chuẩn MySQL 5.7 / 8.0)
      try {
        const [existingCols] = await pool.query(
          `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'accounts' AND COLUMN_NAME = 'deleted_at'`,
          [dbName]
        );
        if (existingCols.length === 0) {
          await pool.query(`ALTER TABLE \`accounts\` ADD COLUMN \`deleted_at\` DATETIME NULL;`);
          console.log('  + [Code-First Migrator] Đã thêm cột [deleted_at] vào bảng accounts.');
        }
      } catch (colErr) {
        if (colErr.code !== 'ER_DUP_FIELDNAME' && colErr.errno !== 1060) {
          console.warn('  ⚠️ [Code-First Migrator] Kiểm tra cột deleted_at:', colErr.message);
        }
      }

      // Đảm bảo cột rental_plan trên accounts cho phép NULL (cho account Admin tự thêm không thuộc gói thuê)
      try {
        const [rentalPlanCols] = await pool.query(
          `SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'accounts' AND COLUMN_NAME = 'rental_plan'`,
          [dbName]
        );
        if (rentalPlanCols.length > 0 && rentalPlanCols[0].IS_NULLABLE === 'NO') {
          await pool.query(`ALTER TABLE \`accounts\` MODIFY COLUMN \`rental_plan\` VARCHAR(50) NULL DEFAULT NULL;`);
          console.log('  + [Code-First Migrator] Đã cập nhật cột [rental_plan] cho phép NULL trên bảng accounts.');
        }
      } catch (colErr) {
        console.warn('  ⚠️ [Code-First Migrator] Kiểm tra cột rental_plan:', colErr.message);
      }

      console.log('✅ [Code-First Migrator] Đồng bộ Schema MySQL thành công!');
    } catch (err) {
      console.error('❌ [Code-First Migrator] Lỗi đồng bộ Schema MySQL:', err.message);
      throw err;
    }
  }

  async syncTable(pool, dbName, schema) {
    const { tableName, columns, indexes, foreignKeys = [] } = schema;

    // Kiểm tra bảng đã tồn tại chưa
    const [existingTables] = await pool.query(
      `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
      [dbName, tableName]
    );

    if (existingTables.length === 0) {
      // Tạo bảng mới hoàn toàn
      await this.createTable(pool, schema);
    } else {
      // Bảng đã có -> kiểm tra cột và index mới (ALTER TABLE)
      await this.alterExistingTable(pool, dbName, schema);
    }
  }

  async createTable(pool, schema) {
    const { tableName, columns, indexes = [], foreignKeys = [] } = schema;
    const colDefs = [];
    let pkDef = null;

    for (const [colName, col] of Object.entries(columns)) {
      let def = `\`${colName}\` ${col.type}`;
      if (col.notNull) def += ' NOT NULL';
      if (col.null) def += ' NULL';
      if (col.default !== undefined) def += ` DEFAULT ${col.default}`;
      if (col.autoIncrement) def += ' AUTO_INCREMENT';
      if (col.unique && !col.primaryKey) def += ' UNIQUE';
      if (col.primaryKey) pkDef = `PRIMARY KEY (\`${colName}\`)`;

      colDefs.push(def);
    }

    if (pkDef) colDefs.push(pkDef);

    // Thêm indexes
    for (const idx of indexes) {
      const cols = idx.columns.map(c => `\`${c}\``).join(', ');
      const idxKeyword = idx.unique ? 'UNIQUE INDEX' : 'INDEX';
      colDefs.push(`${idxKeyword} \`${idx.name}\` (${cols})`);
    }

    // Thêm foreign keys
    for (const fk of foreignKeys) {
      colDefs.push(
        `CONSTRAINT \`${fk.name}\` FOREIGN KEY (\`${fk.column}\`) REFERENCES \`${fk.refTable}\`(\`${fk.refColumn}\`) ON DELETE ${fk.onDelete || 'RESTRICT'}`
      );
    }

    const ddl = `CREATE TABLE IF NOT EXISTS \`${tableName}\` (\n  ${colDefs.join(',\n  ')}\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`;
    await pool.query(ddl);
    console.log(`  + Đã tạo bảng Code-First [${tableName}] thành công.`);
  }

  _normalizeColumnType(typeStr) {
    let t = String(typeStr || '').trim().toLowerCase();
    if (t === 'boolean' || t === 'bool') {
      return 'tinyint(1)';
    }
    if (t.startsWith('enum(')) {
      t = t.replace(/\s*,\s*/g, ',');
      return t;
    }
    // Strip MySQL display widths on integer types except tinyint(1)
    if (/^(int|bigint|smallint|mediumint)\(\d+\)$/.test(t)) {
      t = t.replace(/\(\d+\)$/, '');
    } else if (/^tinyint\(\d+\)$/.test(t) && t !== 'tinyint(1)') {
      t = 'tinyint';
    }
    return t;
  }

  _buildColumnDefinition(colName, col, includeUnique = false) {
    let def = `\`${colName}\` ${col.type}`;
    if (col.notNull) def += ' NOT NULL';
    if (col.null) def += ' NULL';
    if (col.default !== undefined) def += ` DEFAULT ${col.default}`;
    if (col.autoIncrement) def += ' AUTO_INCREMENT';
    if (includeUnique && col.unique && !col.primaryKey) def += ' UNIQUE';
    return def;
  }

  async alterExistingTable(pool, dbName, schema) {
    const { tableName, columns, indexes = [], foreignKeys = [] } = schema;

    // 1. Lấy metadata cột hiện tại trong DB
    const [existingCols] = await pool.query(
      `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
      [dbName, tableName]
    );
    const existingColMap = new Map(existingCols.map(c => [c.COLUMN_NAME, c]));

    // 2. Thêm các cột mới hoặc MODIFY các cột bị lệch type/nullability (idempotent)
    for (const [colName, col] of Object.entries(columns)) {
      const existing = existingColMap.get(colName);
      if (!existing) {
        const def = this._buildColumnDefinition(colName, col, true);
        const alterSql = `ALTER TABLE \`${tableName}\` ADD COLUMN ${def}`;
        await pool.query(alterSql);
        console.log(`  + [ALTER TABLE] Đã thêm cột [${colName}] vào bảng [${tableName}].`);
      } else {
        const expectedType = this._normalizeColumnType(col.type);
        const actualType = this._normalizeColumnType(existing.COLUMN_TYPE);
        const typeMismatch = expectedType !== actualType;
        const nullMismatch =
          (col.notNull === true && existing.IS_NULLABLE === 'YES') ||
          (col.null === true && existing.IS_NULLABLE === 'NO');

        if (typeMismatch || nullMismatch) {
          // Never include PRIMARY KEY or UNIQUE inside MODIFY COLUMN (prevents duplicate unique indexes in MySQL)
          const def = this._buildColumnDefinition(colName, col, false);
          const modifySql = `ALTER TABLE \`${tableName}\` MODIFY COLUMN ${def}`;
          await pool.query(modifySql);
          console.log(`  + [MODIFY COLUMN] Đã cập nhật cột [${colName}] trên bảng [${tableName}] (${actualType} -> ${expectedType}).`);
        }
      }
    }

    // 3. Kiểm tra và bổ sung UNIQUE constraint cho các cột có col.unique === true
    const [statRows] = await pool.query(
      `SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME, SEQ_IN_INDEX FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
      [dbName, tableName]
    );
    const existingIndexNames = new Set(statRows.map(i => i.INDEX_NAME));

    const uniqueIndexCols = new Map();
    for (const row of statRows) {
      if (Number(row.NON_UNIQUE) === 0) {
        if (!uniqueIndexCols.has(row.INDEX_NAME)) {
          uniqueIndexCols.set(row.INDEX_NAME, []);
        }
        uniqueIndexCols.get(row.INDEX_NAME).push(row.COLUMN_NAME);
      }
    }
    const singleColUniqueSet = new Set();
    for (const cols of uniqueIndexCols.values()) {
      if (cols.length === 1) {
        singleColUniqueSet.add(cols[0]);
      }
    }

    for (const [colName, col] of Object.entries(columns)) {
      if (col.unique && !col.primaryKey && !singleColUniqueSet.has(colName)) {
        const uidxName = `uidx_${tableName}_${colName}`;
        if (!existingIndexNames.has(uidxName)) {
          await pool.query(`ALTER TABLE \`${tableName}\` ADD UNIQUE INDEX \`${uidxName}\` (\`${colName}\`)`);
          existingIndexNames.add(uidxName);
          console.log(`  + [ADD UNIQUE] Đã tạo unique index [${uidxName}] trên bảng [${tableName}].`);
        }
      }
    }

    // 4. Kiểm tra và bổ sung indexes nếu thiếu (chạy trước FK để InnoDB tái sử dụng index)
    for (const idx of indexes) {
      if (!existingIndexNames.has(idx.name)) {
        const cols = idx.columns.map(c => `\`${c}\``).join(', ');
        const indexType = idx.unique ? 'CREATE UNIQUE INDEX' : 'CREATE INDEX';
        const addIdxSql = `${indexType} \`${idx.name}\` ON \`${tableName}\` (${cols})`;
        await pool.query(addIdxSql);
        existingIndexNames.add(idx.name);
        console.log(`  + [${indexType}] Đã tạo index [${idx.name}] trên bảng [${tableName}].`);
      }
    }

    // 5. Kiểm tra và đồng bộ FOREIGN KEY (idempotent, hỗ trợ đổi ON DELETE CASCADE -> RESTRICT)
    if (foreignKeys.length > 0) {
      const [fkRows] = await pool.query(
        `SELECT rc.CONSTRAINT_NAME, rc.DELETE_RULE, kcu.COLUMN_NAME, kcu.REFERENCED_TABLE_NAME, kcu.REFERENCED_COLUMN_NAME
         FROM information_schema.REFERENTIAL_CONSTRAINTS rc
         JOIN information_schema.KEY_COLUMN_USAGE kcu
           ON rc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA
          AND rc.TABLE_NAME = kcu.TABLE_NAME
          AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
         WHERE rc.CONSTRAINT_SCHEMA = ? AND rc.TABLE_NAME = ? AND kcu.REFERENCED_TABLE_NAME IS NOT NULL`,
        [dbName, tableName]
      );

      for (const fk of foreignKeys) {
        const desiredDeleteRule = String(fk.onDelete || 'RESTRICT').toUpperCase();
        const existingFk = fkRows.find(r => r.CONSTRAINT_NAME === fk.name)
          || fkRows.find(r => r.COLUMN_NAME === fk.column && r.REFERENCED_TABLE_NAME === fk.refTable);

        if (existingFk) {
          const matches =
            existingFk.CONSTRAINT_NAME === fk.name &&
            existingFk.REFERENCED_TABLE_NAME === fk.refTable &&
            existingFk.REFERENCED_COLUMN_NAME === fk.refColumn &&
            String(existingFk.DELETE_RULE || '').toUpperCase() === desiredDeleteRule;

          if (matches) {
            continue;
          }

          await pool.query(`ALTER TABLE \`${tableName}\` DROP FOREIGN KEY \`${existingFk.CONSTRAINT_NAME}\``);
          console.log(`  ~ [DROP FK] Đã gỡ FK cũ [${existingFk.CONSTRAINT_NAME}] (${existingFk.DELETE_RULE}) trên bảng [${tableName}].`);
        }

        await pool.query(
          `ALTER TABLE \`${tableName}\` ADD CONSTRAINT \`${fk.name}\` FOREIGN KEY (\`${fk.column}\`) REFERENCES \`${fk.refTable}\`(\`${fk.refColumn}\`) ON DELETE ${desiredDeleteRule}`
        );
        console.log(`  + [ADD FK] Đã đồng bộ FK [${fk.name}] ON DELETE ${desiredDeleteRule} trên bảng [${tableName}].`);
      }
    }
  }

  /**
   * Tự động nạp dữ liệu ban đầu từ config.json hoặc mặc định nếu MySQL chưa có dữ liệu
   */
  async seedInitialData(configRepo = null) {
    const pool = this.dbPool.getPool();

    try {
      // 1. Seed tài khoản Admin mặc định nếu bảng users trống
      const [userRows] = await pool.query('SELECT COUNT(*) as count FROM users');
      if (userRows[0].count === 0) {
        const defaultAdminPassword = hashPassword('Admin@123456');
        await pool.query(
          `INSERT INTO users (id, email, password, phone, role, status) VALUES (?, ?, ?, ?, ?, ?)`,
          ['usr_admin', 'admin@gmail.com', defaultAdminPassword, '0999999999', 'ADMIN', 'ACTIVE']
        );
        console.log('  🌱 [Seed] Đã tạo tài khoản Admin mặc định: admin@gmail.com / Admin@123456 (Role: admin)');
      }

      // Đọc config.json nếu có
      let config = null;
      if (configRepo && typeof configRepo.get === 'function') {
        config = configRepo.get();
      }

      // 2. Seed BotFiles nếu trống
      const [botFileRows] = await pool.query('SELECT COUNT(*) as count FROM bot_files');
      if (botFileRows[0].count === 0) {
        const defaultFiles = config && Array.isArray(config.botFiles) && config.botFiles.length > 0
          ? config.botFiles
          : [
            {
              id: 'file_1',
              name: 'Auto up kim cương - Mặc định (IP Server)',
              gameJar: 'avatar_upxu_build34.jar',
              modType: 'UPXU',
              appId: 'avatar_file_1',
              maxAccounts: 6,
              isDefault: true,
              proxy: {}
            },
            {
              id: 'file_2',
              name: 'Auto up câu cá - Mặc định (IP Server)',
              gameJar: 'avatar_fish_build40.jar',
              modType: 'FISH',
              appId: 'avatar_file_2',
              maxAccounts: 6,
              isDefault: false,
              proxy: {}
            }
          ];

        for (const file of defaultFiles) {
          const modTypeUpper = String(file.modType || 'UPXU').toUpperCase();
          await pool.query(
            `INSERT INTO bot_files (id, name, game_jar, mod_type, app_id, max_accounts, is_default, proxy_config)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              file.id,
              file.name,
              file.gameJar || 'avatar_fish_build40.jar',
              ['UPXU', 'FISH', 'CHIPMIX'].includes(modTypeUpper) ? modTypeUpper : 'UPXU',
              file.appId || `avatar_${file.id}`,
              file.maxAccounts || 6,
              file.isDefault ? 1 : 0,
              JSON.stringify(file.proxy || {})
            ]
          );
        }
        console.log(`  🌱 [Seed] Đã nạp ${defaultFiles.length} Profile/File bot mẫu vào MySQL.`);
      }

      // 3. Seed Proxies nếu trống
      const [proxyRows] = await pool.query('SELECT COUNT(*) as count FROM proxies');
      if (proxyRows[0].count === 0 && config && Array.isArray(config.proxies) && config.proxies.length > 0) {
        for (const p of config.proxies) {
          const typeUpper = String(p.type || 'SOCKS5').toUpperCase();
          await pool.query(
            `INSERT INTO proxies (id, name, host, port, username, password, type, is_active, is_expired)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              p.id,
              p.name || `${p.host}:${p.port}`,
              p.host,
              p.port,
              p.username || '',
              p.password || '',
              typeUpper === 'HTTP' ? 'HTTP' : 'SOCKS5',
              p.isActive !== false ? 1 : 0,
              p.isExpired ? 1 : 0
            ]
          );
        }
        console.log(`  🌱 [Seed] Đã di chuyển ${config.proxies.length} proxy từ config.json vào MySQL.`);
      }

      // 4. Seed Accounts nếu trống
      const [accRows] = await pool.query('SELECT COUNT(*) as count FROM accounts');
      if (accRows[0].count === 0 && config && Array.isArray(config.accounts) && config.accounts.length > 0) {
        for (const a of config.accounts) {
          await pool.query(
            `INSERT INTO accounts (id, username, password, server_id, server_name, file_id, proxy_id, note, ip_slot, app_id, target_coins, up_days, pending_reset, farm_settings, diamond_settings, fish_settings, sell_ore_settings)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              a.id,
              a.username,
              a.password || '',
              a.serverId !== undefined ? a.serverId : 0,
              a.serverName || (a.serverId === 1 ? 'Diệu Kỳ' : 'Hoàn Mỹ'),
              a.fileId || 'file_1',
              a.proxyId || null,
              a.note || '',
              a.ipSlot || 1,
              a.appId || a.id,
              a.targetCoins || 0,
              a.upDays || 0,
              a.pendingReset ? 1 : 0,
              JSON.stringify(a.farmSettings || {}),
              JSON.stringify(a.diamondSettings || {}),
              JSON.stringify(a.fishSettings || {}),
              JSON.stringify(a.sellOreSettings || {})
            ]
          );
        }
        console.log(`  🌱 [Seed] Đã di chuyển ${config.accounts.length} tài khoản từ config.json vào MySQL.`);
      }

      // 5. Seed System Settings nếu trống
      const [settingRows] = await pool.query('SELECT COUNT(*) as count FROM system_settings');
      if (settingRows[0].count === 0) {
        const initialSettings = {
          port: config?.port || 3001,
          javaPath: config?.javaPath || '',
          rmsMode: config?.rmsMode || 'file',
          appId: config?.appId || 'avatar_main',
          activeAccountId: config?.activeAccountId || null,
          activeFileId: config?.activeFileId || 'file_1',
          autoRestart: config?.autoRestart !== false,
          autoStart: config?.autoStart !== false,
          maxMemoryMb: config?.maxMemoryMb || 64
        };

        for (const [k, v] of Object.entries(initialSettings)) {
          await pool.query(
            `INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?)`,
            [k, JSON.stringify(v)]
          );
        }
        console.log('  🌱 [Seed] Đã nạp cài đặt hệ thống vào bảng system_settings.');
      }

      // 6. Seed Vouchers nếu trống
      const [voucherRows] = await pool.query('SELECT COUNT(*) as count FROM vouchers');
      if (voucherRows[0].count === 0) {
        const sampleVouchers = [
          { id: 'vch_welcome', code: 'CHAOBANMOI', discountPercent: 20, discountAmount: 0, minOrder: 30000, maxUses: 500, maxUsesPerUser: 1 },
          { id: 'vch_10k', code: 'GIAM10K', discountPercent: 0, discountAmount: 10000, minOrder: 50000, maxUses: 200, maxUsesPerUser: 2 },
          { id: 'vch_vip', code: 'VIP2026', discountPercent: 15, discountAmount: 0, minOrder: 100000, maxUses: 1000, maxUsesPerUser: 1 }
        ];
        for (const v of sampleVouchers) {
          await pool.query(
            `INSERT INTO vouchers (id, code, discount_percent, discount_amount, min_order, max_uses, max_uses_per_user, used_count, is_active)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1)`,
            [v.id, v.code, v.discountPercent, v.discountAmount, v.minOrder, v.maxUses, v.maxUsesPerUser]
          );
        }
        console.log(`  🌱 [Seed] Đã nạp ${sampleVouchers.length} mã Voucher mẫu vào MySQL.`);
      }

      // 7. Seed Rental Allocation Rules nếu chưa có
      const [allocSetting] = await pool.query("SELECT * FROM system_settings WHERE setting_key = 'rental_allocation_rules'");
      if (allocSetting.length === 0) {
        const defaultAllocationRules = {
          plans: {
            UPXU: {
              name: 'Auto Up Kim Cương',
              priceMonth: 50000,
              modType: 'UPXU',
              defaultFileId: 'file_1',
              desc: 'Gói tự động cày cuốc, đào khoáng sản và bán kim cương',
              features: ['farm', 'upThue']
            },
            FULL: {
              name: 'Full Auto',
              priceMonth: 90000,
              modType: 'CHIPMIX',
              defaultFileId: 'file_1',
              desc: 'Gói toàn năng hỗ trợ đầy đủ mọi hoạt động Auto Câu Cá, Đào KC & Farm',
              features: ['farm', 'fish', 'diamond', 'sellOre', 'upThue']
            },
            FISH: {
              name: 'Auto Câu Cá',
              priceMonth: 60000,
              modType: 'FISH',
              defaultFileId: 'file_1',
              desc: 'Gói chuyên biệt cho cần thủ, tối ưu hoá thời gian và lợi nhuận câu cá',
              features: ['fish', 'upThue']
            }
          },
          durationDiscounts: {
            1: 0,
            3: 10,
            6: 20,
            12: 30
          },
          proxyStrategy: 'dynamic_best_fit',
          serverBalanceStrategy: 'auto_balance',
          cancellationFeePercent: 10,
          minHoldHours: 24
        };
        await pool.query(
          `INSERT INTO system_settings (setting_key, setting_value, description) VALUES (?, ?, ?)`,
          ['rental_allocation_rules', JSON.stringify(defaultAllocationRules), 'Cấu hình bảng giá và quy tắc phân bổ bot tự động']
        );
        console.log('  🌱 [Seed] Đã nạp cấu hình phân bổ thuê bot (rental_allocation_rules) vào MySQL.');
      }

      // 8. Seed Topup Settings (Mệnh giá nạp & khuyến mãi) nếu chưa có
      const [topupSetting] = await pool.query("SELECT * FROM system_settings WHERE setting_key = 'topup_settings'");
      if (topupSetting.length === 0) {
        const defaultTopupSettings = {
          presets: [10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000],
          bonusTiers: [
            { minAmount: 50000, bonusPercent: 5, desc: 'Nạp từ 50.000đ tặng 5%' },
            { minAmount: 200000, bonusPercent: 10, desc: 'Nạp từ 200.000đ tặng 10%' },
            { minAmount: 500000, bonusPercent: 15, desc: 'Nạp từ 500.000đ tặng 15%' },
            { minAmount: 1000000, bonusPercent: 20, desc: 'Nạp từ 1.000.000đ tặng 20%' }
          ],
          minAmount: 10000
        };
        await pool.query(
          `INSERT INTO system_settings (setting_key, setting_value, description) VALUES (?, ?, ?)`,
          ['topup_settings', JSON.stringify(defaultTopupSettings), 'Cấu hình mệnh giá nạp tiền và tỷ lệ thưởng nạp']
        );
        console.log('  🌱 [Seed] Đã nạp cấu hình mệnh giá nạp (topup_settings) vào MySQL.');
      }
    } catch (seedErr) {
      console.warn('⚠️ [Code-First Migrator] Cảnh báo khi seed dữ liệu ban đầu:', seedErr.message);
    }

    await this._encryptLegacyPlaintextPasswords(pool);
    await this._migrateLegacyAccountAppIds(pool);
  }

  async _migrateLegacyAccountAppIds(pool) {
    try {
      const RmsWriter = require('../storage/RmsWriter');
      const [rows] = await pool.query(
        `SELECT id, username, file_id, app_id FROM accounts
         WHERE deleted_at IS NULL
           AND (rental_expires_at IS NULL OR rental_expires_at > NOW())
           AND (app_id IS NULL OR app_id = '' OR app_id LIKE 'avatar_%')`
      );
      if (rows.length > 0) {
        for (const r of rows) {
          RmsWriter.migrateLegacySuiteIfNeeded(
            { id: r.id, username: r.username, fileId: r.file_id, appId: r.app_id },
            r.file_id || 'file_1',
            { targetAppId: r.id, forceTargetId: true }
          );
          await pool.query(`UPDATE accounts SET app_id = ? WHERE id = ?`, [r.id, r.id]);
        }
        console.log(`  🔄 [Migration] Đã chuyển đổi app_id & RMS sang UUID cho ${rows.length} tài khoản cũ.`);
      }
    } catch (err) {
      console.warn('⚠️ [Code-First Migrator] Cảnh báo chuyển đổi legacy app_id:', err.message);
    }
  }

  async _encryptLegacyPlaintextPasswords(pool) {
    for (const table of ['accounts', 'proxies']) {
      try {
        const [rows] = await pool.query(
          `SELECT id, password FROM ${table} WHERE password IS NOT NULL AND password <> '' AND password NOT LIKE 'enc:%'`
        );
        if (rows.length > 0) {
          for (const r of rows) {
            await pool.query(`UPDATE ${table} SET password = ? WHERE id = ?`, [encrypt(r.password), r.id]);
          }
          console.log(`  🔐 [Security] Đã mã hóa AES-256 cho ${rows.length} mật khẩu cũ trong bảng [${table}].`);
        }
      } catch (err) {
        console.warn(`⚠️ [Code-First Migrator] Cảnh báo mã hóa mật khẩu bảng [${table}]:`, err.message);
      }
    }
  }
}

module.exports = DatabaseMigrator;
