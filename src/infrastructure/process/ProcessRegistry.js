const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

/**
 * ProcessRegistry (Infrastructure Layer)
 * Central shared process & PID registry stored on disk (data/runtime/pids.json).
 * Provides cross-worker process discovery, OS-level liveness verification,
 * duplicate execution locking, and cross-worker process termination.
 */
class ProcessRegistry {
  constructor(runtimeDir = null) {
    this.workspaceRoot = path.resolve(__dirname, '../../../');
    this.runtimeDir = runtimeDir || path.resolve(this.workspaceRoot, 'data/runtime');
    this.pidsFile = path.resolve(this.runtimeDir, 'pids.json');
    this.lockFile = path.resolve(this.runtimeDir, 'pids.json.lock');
    this._cachedData = null;
    this._cachedMtimeMs = 0;
    this._flushTimer = null;
    this._pendingUpdates = new Map();
    this._pendingUnregisters = new Map();
    this._localIdentities = new Map();
    this.ensureDir();
  }

  _stripHeavyStats(stats) {
    if (!stats || typeof stats !== 'object') return stats;
    const clean = {};
    for (const [k, v] of Object.entries(stats)) {
      if (k === 'avatar') continue;
      if (k === 'avatarUrl') {
        if (typeof v === 'string' && v.length <= 65536) clean[k] = v;
        continue;
      }
      if (typeof v === 'string' && v.length > 512) continue;
      clean[k] = v;
    }
    return clean;
  }

  _sanitizeUpdates(updates) {
    if (!updates || typeof updates !== 'object') return updates;
    if (!updates.stats) return updates;
    return {
      ...updates,
      stats: this._stripHeavyStats(updates.stats)
    };
  }

  _sleepSync(ms) {
    try {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    } catch (_) {
      const end = Date.now() + ms;
      while (Date.now() < end) {}
    }
  }

  _withFileLock(fn, timeoutMs = 2000) {
    this.ensureDir();
    let lockFd = null;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        lockFd = fs.openSync(this.lockFile, 'wx');
        break;
      } catch (e) {
        if (e.code !== 'EEXIST') {
          throw e;
        }
        try {
          const stat = fs.statSync(this.lockFile);
          if (Date.now() - stat.mtimeMs > 5000) {
            fs.unlinkSync(this.lockFile);
            continue;
          }
        } catch (_) {}
        this._sleepSync(5);
      }
    }
    if (lockFd === null) {
      const err = new Error('Timed out waiting for ProcessRegistry file lock');
      err.code = 'ELOCKTIMEOUT';
      throw err;
    }
    try {
      return fn();
    } finally {
      try { fs.closeSync(lockFd); } catch (_) {}
      try { fs.unlinkSync(this.lockFile); } catch (_) {}
    }
  }

  _readRegistryFromDisk() {
    this.ensureDir();
    try {
      if (!fs.existsSync(this.pidsFile)) return {};
      const raw = fs.readFileSync(this.pidsFile, 'utf8');
      return raw.trim() ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  _matchesIdentity(record, identity) {
    if (!record) return false;
    if (!identity) return true;
    if (identity.pid && record.pid !== identity.pid) return false;
    if (identity.startTime && record.startTime !== identity.startTime) return false;
    return true;
  }

  _flushPendingUpdates() {
    if (this._pendingUpdates.size === 0 && this._pendingUnregisters.size === 0) return;
    const pending = Array.from(this._pendingUpdates.entries());
    const pendingDeletes = Array.from(this._pendingUnregisters.entries());
    this._pendingUpdates.clear();
    this._pendingUnregisters.clear();
    try {
      this._withFileLock(() => {
        const latest = this._readRegistryFromDisk();
        let changed = false;
        for (const [accountId, identity] of pendingDeletes) {
          if (latest[accountId] && this._matchesIdentity(latest[accountId], identity)) {
            delete latest[accountId];
            changed = true;
          }
        }
        for (const [accountId, patch] of pending) {
          if (!latest[accountId]) {
            if (patch && patch.pid) {
              latest[accountId] = patch;
              changed = true;
            }
            continue;
          }
          latest[accountId] = {
            ...latest[accountId],
            ...patch,
            ...(patch.stats ? { stats: { ...(latest[accountId].stats || {}), ...patch.stats } } : {})
          };
          changed = true;
        }
        if (changed) {
          this.writeRegistry(latest);
        } else {
          this._cachedData = latest;
        }
      });
    } catch (e) {
      for (const [accountId, identity] of pendingDeletes) {
        if (!this._pendingUpdates.has(accountId)) {
          this._pendingUnregisters.set(accountId, identity);
        }
      }
      for (const [accountId, patch] of pending) {
        if (this._pendingUnregisters.has(accountId)) continue;
        const newer = this._pendingUpdates.get(accountId);
        this._pendingUpdates.set(accountId, newer ? { ...patch, ...newer } : patch);
      }
      this._scheduleFlush();
    }
  }

  _scheduleFlush() {
    if (this._flushTimer) return;
    this._flushTimer = setTimeout(() => {
      this._flushTimer = null;
      this._flushPendingUpdates();
    }, 2500);
    if (this._flushTimer && typeof this._flushTimer.unref === 'function') {
      this._flushTimer.unref();
    }
  }

  ensureDir() {
    try {
      if (!fs.existsSync(this.runtimeDir)) {
        fs.mkdirSync(this.runtimeDir, { recursive: true });
      }
    } catch (e) {
      console.error('[ProcessRegistry] Error ensuring runtime dir:', e.message);
    }
  }

  /**
   * Check if a PID is alive on the operating system
   * Works on Linux (cPanel) and Windows
   */
  static isPidAlive(pid) {
    if (!pid || typeof pid !== 'number' || pid <= 0) return false;
    try {
      // process.kill with signal 0 checks for process existence without killing it
      process.kill(pid, 0);
      return true;
    } catch (err) {
      // ESRCH: No such process
      // EPERM: Process exists but user has no permission to signal it (it is still alive!)
      return err.code === 'EPERM';
    }
  }

  /**
   * Terminate a process by PID across workers
   */
  static killPid(pid, force = false) {
    if (!pid || !ProcessRegistry.isPidAlive(pid)) return true;
    try {
      if (process.platform === 'win32') {
        execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
      } else {
        process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
        // Give it a brief grace period, then SIGKILL if still alive
        setTimeout(() => {
          if (ProcessRegistry.isPidAlive(pid)) {
            try {
              process.kill(pid, 'SIGKILL');
            } catch (e) {}
          }
        }, 1500);
      }
      return true;
    } catch (e) {
      try {
        if (process.platform !== 'win32') {
          process.kill(pid, 'SIGKILL');
        }
      } catch (e2) {}
      return !ProcessRegistry.isPidAlive(pid);
    }
  }

  readRegistry() {
    this.ensureDir();
    try {
      if (!fs.existsSync(this.pidsFile)) {
        this._cachedData = {};
        this._cachedMtimeMs = 0;
        return {};
      }
      const stat = fs.statSync(this.pidsFile);
      if (this._cachedData && stat.mtimeMs && stat.mtimeMs === this._cachedMtimeMs) {
        return { ...this._cachedData };
      }
      const raw = fs.readFileSync(this.pidsFile, 'utf8');
      const parsed = raw.trim() ? JSON.parse(raw) : {};
      this._cachedData = parsed;
      this._cachedMtimeMs = stat.mtimeMs || Date.now();
      return { ...parsed };
    } catch (e) {
      return {};
    }
  }

  writeRegistry(data) {
    this.ensureDir();
    this._cachedData = data;
    const serialized = JSON.stringify(data);
    try {
      const tempFile = `${this.pidsFile}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tempFile, serialized, 'utf8');
      fs.renameSync(tempFile, this.pidsFile);
      try {
        this._cachedMtimeMs = fs.statSync(this.pidsFile).mtimeMs;
      } catch (_) {}
      return true;
    } catch (e) {
      try {
        fs.writeFileSync(this.pidsFile, serialized, 'utf8');
        try {
          this._cachedMtimeMs = fs.statSync(this.pidsFile).mtimeMs;
        } catch (_) {}
        return true;
      } catch (e2) {
        console.error('[ProcessRegistry] Error writing registry:', e2.message);
        return false;
      }
    }
  }

  /**
   * Cleans up any dead PIDs from the registry and returns active records
   */
  getActiveBots() {
    const data = this.readRegistry();
    let modified = false;
    const active = {};

    for (const [accId, record] of Object.entries(data)) {
      if (record && record.pid && ProcessRegistry.isPidAlive(record.pid)) {
        active[accId] = record;
      } else {
        modified = true;
      }
    }

    if (modified) {
      try {
        return this._withFileLock(() => {
          const latest = this._readRegistryFromDisk();
          const latestActive = {};
          let latestModified = false;
          for (const [accId, record] of Object.entries(latest)) {
            if (record && record.pid && ProcessRegistry.isPidAlive(record.pid)) {
              latestActive[accId] = record;
            } else {
              latestModified = true;
            }
          }
          if (latestModified) {
            this.writeRegistry(latestActive);
          }
          return latestActive;
        });
      } catch (_) {}
    }

    return active;
  }

  isAccountRunning(accountId) {
    if (!accountId) return false;
    const active = this.getActiveBots();
    return Boolean(active[accountId] && active[accountId].pid && ProcessRegistry.isPidAlive(active[accountId].pid));
  }

  getBot(accountId) {
    const active = this.getActiveBots();
    return active[accountId] || null;
  }

  register(accountId, info) {
    if (!accountId || !info || !info.pid) return;
    this._pendingUnregisters.delete(accountId);
    this._pendingUpdates.delete(accountId);
    const startTime = info.startTime || Date.now();
    this._localIdentities.set(accountId, { pid: info.pid, startTime });
    const record = {
      accountId,
      userId: info.userId || null,
      username: info.username || '',
      serverId: info.serverId !== undefined ? info.serverId : 0,
      serverName: info.serverName || '',
      fileId: info.fileId || 'file_1',
      pid: info.pid,
      workerPid: process.pid,
      startTime,
      sessionStartedAt: info.sessionStartedAt || startTime,
      running: true,
      stats: this._stripHeavyStats(info.stats || {}),
      accountState: info.accountState || { state: 'idle', message: 'Đang khởi chạy...' },
      autoState: info.autoState || { isRunning: false, autoType: null, status: 'idle', message: '' },
      eventState: info.eventState || null,
      lastUpdate: Date.now()
    };
    try {
      this._withFileLock(() => {
        const data = this._readRegistryFromDisk();
        data[accountId] = record;
        this.writeRegistry(data);
      });
    } catch (err) {
      console.warn('[ProcessRegistry] Lock contention on register, deferring flush:', err.message);
      if (this._cachedData) this._cachedData[accountId] = record;
      this._pendingUpdates.set(accountId, record);
      this._scheduleFlush();
    }
  }

  update(accountId, updates) {
    if (!accountId) return;
    this._pendingUnregisters.delete(accountId);
    const cleanUpdates = this._sanitizeUpdates(updates);
    const prevPatch = this._pendingUpdates.get(accountId) || {};
    const mergedPatch = {
      ...prevPatch,
      ...cleanUpdates,
      ...(prevPatch.stats || cleanUpdates.stats
        ? { stats: { ...(prevPatch.stats || {}), ...(cleanUpdates.stats || {}) } }
        : {}),
      lastUpdate: Date.now()
    };
    this._pendingUpdates.set(accountId, mergedPatch);

    if (this._cachedData && this._cachedData[accountId]) {
      this._cachedData[accountId] = {
        ...this._cachedData[accountId],
        ...mergedPatch,
        ...(mergedPatch.stats
          ? { stats: { ...(this._cachedData[accountId].stats || {}), ...mergedPatch.stats } }
          : {})
      };
    }
    this._scheduleFlush();
  }

  unregister(accountId, expectedIdentity = null) {
    if (!accountId) return;
    this._pendingUpdates.delete(accountId);
    const cachedRecord = this._cachedData ? this._cachedData[accountId] : null;
    const identity = expectedIdentity && (expectedIdentity.pid || expectedIdentity.startTime)
      ? { pid: expectedIdentity.pid ?? null, startTime: expectedIdentity.startTime ?? null }
      : (this._localIdentities.get(accountId) || (cachedRecord ? { pid: cachedRecord.pid ?? null, startTime: cachedRecord.startTime ?? null } : null));
    this._localIdentities.delete(accountId);
    if (cachedRecord && this._matchesIdentity(cachedRecord, identity)) {
      delete this._cachedData[accountId];
    }
    try {
      this._withFileLock(() => {
        const data = this._readRegistryFromDisk();
        if (data[accountId] && this._matchesIdentity(data[accountId], identity)) {
          delete data[accountId];
          this.writeRegistry(data);
        }
      });
    } catch (err) {
      console.warn('[ProcessRegistry] Lock contention on unregister, scheduling retry:', err.message);
      this._pendingUnregisters.set(accountId, identity);
      this._scheduleFlush();
    }
  }

  killAccount(accountId, force = false) {
    const bot = this.getBot(accountId);
    if (!bot || !bot.pid) {
      this.unregister(accountId);
      return true;
    }
    const killed = ProcessRegistry.killPid(bot.pid, force);
    this.unregister(accountId, { pid: bot.pid, startTime: bot.startTime });
    return killed;
  }
}

module.exports = ProcessRegistry;
