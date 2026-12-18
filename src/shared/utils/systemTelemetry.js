const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

/**
 * Execute a short-lived command safely, returning trimmed stdout or null on failure.
 */
async function safeExec(cmd, args = [], timeout = 400) {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout, windowsHide: true });
    return String(stdout || '').trim() || null;
  } catch (_) {
    return null;
  }
}

/**
 * Snapshot cumulative CPU ticks across all logical cores.
 */
function snapshotCpuTimes() {
  return os.cpus().map((core) => {
    const times = core.times || {};
    const total = (times.user || 0) + (times.nice || 0) + (times.sys || 0) + (times.idle || 0) + (times.irq || 0);
    return { idle: times.idle || 0, total };
  });
}

function computeCpuPercent(start, end) {
  let idleDiff = 0;
  let totalDiff = 0;
  const len = Math.min(start.length, end.length);
  for (let i = 0; i < len; i += 1) {
    idleDiff += end[i].idle - start[i].idle;
    totalDiff += end[i].total - start[i].total;
  }
  if (totalDiff <= 0) return 0;
  return Number((100 * (1 - idleDiff / totalDiff)).toFixed(1));
}

let _cachedCpuModel = null;
let _cachedCpuCores = null;
let _cachedDeviceName = null;

/**
 * Resolve logical CPU core count (falls back to /proc/cpuinfo on Android when os.cpus() is empty).
 */
async function resolveCpuCores() {
  if (_cachedCpuCores) return _cachedCpuCores;
  const osCores = os.cpus().length;
  if (osCores > 0) {
    _cachedCpuCores = osCores;
    return _cachedCpuCores;
  }
  try {
    const raw = await fs.promises.readFile('/proc/cpuinfo', 'utf8');
    const matches = raw.match(/^processor\s*:/gm);
    if (matches && matches.length > 0) {
      _cachedCpuCores = matches.length;
      return _cachedCpuCores;
    }
  } catch (_) {
    // Ignore on non-Linux
  }
  return 1;
}

/**
 * Read CPU model name (cached permanently after first lookup).
 */
async function resolveCpuModel() {
  if (_cachedCpuModel) return _cachedCpuModel;
  const cpus = os.cpus();
  const osModel = cpus[0]?.model ? String(cpus[0].model).trim() : '';
  if (osModel && osModel.toLowerCase() !== 'unknown') {
    _cachedCpuModel = osModel;
    return _cachedCpuModel;
  }
  try {
    const raw = await fs.promises.readFile('/proc/cpuinfo', 'utf8');
    const hwMatch = raw.match(/^Hardware\s*:\s*(.+)$/m);
    if (hwMatch && hwMatch[1]) {
      _cachedCpuModel = hwMatch[1].trim();
      return _cachedCpuModel;
    }
    const modelMatch = raw.match(/^model name\s*:\s*(.+)$/m);
    if (modelMatch && modelMatch[1]) {
      _cachedCpuModel = modelMatch[1].trim();
      return _cachedCpuModel;
    }
  } catch (_) {
    // Ignore on non-Linux
  }
  _cachedCpuModel = 'Unknown CPU';
  return _cachedCpuModel;
}

/**
 * Resolve human-friendly device name (cached permanently after first lookup).
 */
async function resolveDeviceName() {
  if (_cachedDeviceName) return _cachedDeviceName;
  if (process.platform === 'android' || process.platform === 'linux') {
    const [manufacturer, model] = await Promise.all([
      safeExec('getprop', ['ro.product.manufacturer'], 300),
      safeExec('getprop', ['ro.product.model'], 300)
    ]);
    if (model) {
      _cachedDeviceName = (manufacturer && !model.toLowerCase().startsWith(manufacturer.toLowerCase()))
        ? `${manufacturer} ${model}`
        : model;
      return _cachedDeviceName;
    }
  }
  _cachedDeviceName = os.hostname();
  return _cachedDeviceName;
}

const DEFAULT_BATTERY_STATE = { supported: false, percentage: null, isCharging: false, status: 'AC' };
const DEFAULT_BATTERY_RETRY_BACKOFF_MS = [3000, 10000, 30000, 60000];

/**
 * Create a non-blocking stale-while-revalidate battery reader.
 * - Preserves the last valid supported reading when a transient probe fails/times out.
 * - Uses short escalating retry backoff on failures (3s -> 10s -> 30s -> 60s) instead of
 *   locking out for 30s after a single Termux:API cold-start timeout.
 */
function createBatteryReader(rawReader, options = {}) {
  const successTtlMs = Number.isFinite(options.successTtlMs) ? options.successTtlMs : 30000;
  const retryBackoffMs = Array.isArray(options.retryBackoffMs) && options.retryBackoffMs.length > 0
    ? options.retryBackoffMs
    : DEFAULT_BATTERY_RETRY_BACKOFF_MS;
  const nowFn = typeof options.nowFn === 'function' ? options.nowFn : Date.now;

  let cached = { ...DEFAULT_BATTERY_STATE };
  let nextRefreshTs = 0;
  let failStreak = 0;
  let inFlight = null;

  return function readBattery() {
    const now = nowFn();
    if (now >= nextRefreshTs && !inFlight) {
      inFlight = Promise.resolve()
        .then(() => rawReader())
        .then((res) => {
          if (res && res.supported) {
            cached = res;
            failStreak = 0;
            nextRefreshTs = nowFn() + successTtlMs;
          } else {
            const delay = retryBackoffMs[Math.min(failStreak, retryBackoffMs.length - 1)];
            failStreak += 1;
            nextRefreshTs = nowFn() + delay;
          }
        })
        .catch(() => {
          const delay = retryBackoffMs[Math.min(failStreak, retryBackoffMs.length - 1)];
          failStreak += 1;
          nextRefreshTs = nowFn() + delay;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return cached;
  };
}

const readBatteryInfo = createBatteryReader(readBatteryInfoRaw);

async function readBatteryInfoRaw() {
  if (process.platform === 'android' || process.platform === 'linux') {
    const termuxRaw = await safeExec('termux-battery-status', [], 2500);
    if (termuxRaw) {
      try {
        const parsed = JSON.parse(termuxRaw);
        if (typeof parsed.percentage === 'number') {
          const statusStr = String(parsed.status || '').toUpperCase();
          const pluggedStr = String(parsed.plugged || '').toUpperCase();
          const isCharging = statusStr === 'CHARGING' || statusStr === 'FULL' || (pluggedStr && pluggedStr !== 'UNPLUGGED');
          return {
            supported: true,
            percentage: Math.max(0, Math.min(100, Math.round(parsed.percentage))),
            isCharging,
            status: statusStr || (isCharging ? 'CHARGING' : 'DISCHARGING')
          };
        }
      } catch (_) {
        // Fallback to sysfs
      }
    }

    const candidates = ['battery', 'BAT0', 'BAT1'];
    for (const name of candidates) {
      try {
        const base = `/sys/class/power_supply/${name}`;
        const [capRaw, statusRaw] = await Promise.all([
          fs.promises.readFile(`${base}/capacity`, 'utf8'),
          fs.promises.readFile(`${base}/status`, 'utf8').catch(() => 'Unknown')
        ]);
        const pct = Number(String(capRaw).trim());
        if (Number.isFinite(pct)) {
          const st = String(statusRaw).trim().toUpperCase();
          return {
            supported: true,
            percentage: Math.max(0, Math.min(100, Math.round(pct))),
            isCharging: st === 'CHARGING' || st === 'FULL',
            status: st
          };
        }
      } catch (_) {
        // Try next candidate
      }
    }
  }

  if (process.platform === 'win32') {
    const psOut = await safeExec(
      'powershell',
      ['-NoProfile', '-Command', 'Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress'],
      800
    );
    if (psOut) {
      try {
        const parsed = JSON.parse(psOut);
        if (parsed && typeof parsed.EstimatedChargeRemaining === 'number') {
          const bStatus = Number(parsed.BatteryStatus);
          const isCharging = bStatus === 2 || (bStatus >= 6 && bStatus <= 9);
          return {
            supported: true,
            percentage: Math.max(0, Math.min(100, Math.round(parsed.EstimatedChargeRemaining))),
            isCharging,
            status: isCharging ? 'CHARGING' : 'DISCHARGING'
          };
        }
      } catch (_) {
        // Ignore
      }
    }
  }

  return { supported: false, percentage: null, isCharging: false, status: 'AC' };
}

/**
 * Snapshot RX/TX bytes for the selected interface (Linux/Android) or host-wide (Windows netstat -e).
 */
async function snapshotNetworkBytes(targetIfaceName = null) {
  if (process.platform === 'linux' || process.platform === 'android') {
    try {
      const raw = await fs.promises.readFile('/proc/net/dev', 'utf8');
      const virtualPattern = /(radmin|vpn|vmware|virtualbox|vbox|hyper-v|vethernet|hamachi|zerotier|tailscale|docker|tun|tap|br-|veth)/i;
      let fallbackRx = 0;
      let fallbackTx = 0;
      for (const line of raw.split('\n').slice(2)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('lo:')) continue;
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx === -1) continue;
        const iface = trimmed.slice(0, colonIdx).trim();
        const fields = trimmed.slice(colonIdx + 1).trim().split(/\s+/);
        if (fields.length < 9) continue;
        const rx = Number(fields[0]) || 0;
        const tx = Number(fields[8]) || 0;
        if (targetIfaceName && iface === targetIfaceName) {
          return { rx, tx, ts: Date.now(), iface };
        }
        if (!virtualPattern.test(iface)) {
          fallbackRx += rx;
          fallbackTx += tx;
        }
      }
      return { rx: fallbackRx, tx: fallbackTx, ts: Date.now(), iface: 'host' };
    } catch (_) {
      return null;
    }
  }

  if (process.platform === 'win32') {
    const out = await safeExec('netstat', ['-e'], 500);
    if (out) {
      const match = out.match(/Bytes\s+(\d+)\s+(\d+)/i);
      if (match) {
        return { rx: Number(match[1]) || 0, tx: Number(match[2]) || 0, ts: Date.now(), iface: 'host' };
      }
    }
  }

  return null;
}

function getPrimaryInterface() {
  const ifaces = os.networkInterfaces();
  const virtualPattern = /(radmin|vpn|vmware|virtualbox|vbox|hyper-v|vethernet|hamachi|zerotier|tailscale|docker|tun|tap)/i;
  let fallback = null;
  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      if (addr && addr.family === 'IPv4' && !addr.internal) {
        if (!virtualPattern.test(name)) {
          return { name, address: addr.address };
        }
        if (!fallback) {
          fallback = { name, address: addr.address };
        }
      }
    }
  }
  return fallback || { name: 'lo', address: '127.0.0.1' };
}

let _prevCpuSample = snapshotCpuTimes();
let _prevCpuSampleTs = Date.now();
let _prevProcCpu = process.cpuUsage();
let _prevBotCpuSeconds = null;
let _prevBotCpuTs = 0;
let _prevBotPidsKey = '';
let _prevNetSample = null;
let _cachedAppDiskBytes = 0;
let _cachedAppDiskTs = 0;
let _appDiskScanPromise = null;

/**
 * Read aggregate RSS (bytes) and cumulative CPU time (seconds) for running bot PIDs.
 */
async function readBotProcessesStats(botPids = []) {
  const uniquePids = Array.from(new Set(
    (Array.isArray(botPids) ? botPids : [])
      .map((p) => Number(p))
      .filter((p) => Number.isInteger(p) && p > 0)
  ));
  if (uniquePids.length === 0) {
    return { rssBytes: 0, cpuSeconds: 0, count: 0 };
  }

  if (process.platform === 'linux' || process.platform === 'android') {
    let rssBytes = 0;
    let cpuSeconds = 0;
    await Promise.all(uniquePids.map(async (pid) => {
      try {
        const [statusRaw, statRaw] = await Promise.all([
          fs.promises.readFile(`/proc/${pid}/status`, 'utf8'),
          fs.promises.readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '')
        ]);
        const rssMatch = statusRaw.match(/^VmRSS:\s+(\d+)\s+kB/m);
        if (rssMatch) {
          rssBytes += Number(rssMatch[1]) * 1024;
        }
        if (statRaw) {
          const rparen = statRaw.lastIndexOf(')');
          if (rparen !== -1) {
            const fields = statRaw.slice(rparen + 2).trim().split(/\s+/);
            const utime = Number(fields[11]) || 0;
            const stime = Number(fields[12]) || 0;
            cpuSeconds += (utime + stime) / 100;
          }
        }
      } catch (_) {
        // Process may have exited
      }
    }));
    return { rssBytes, cpuSeconds, count: uniquePids.length };
  }

  if (process.platform === 'win32') {
    const psOut = await safeExec(
      'powershell',
      ['-NoProfile', '-Command', `Get-Process -Id ${uniquePids.join(',')} -ErrorAction SilentlyContinue | Select-Object Id,WorkingSet64,CPU | ConvertTo-Json -Compress`],
      800
    );
    if (psOut) {
      try {
        const parsed = JSON.parse(psOut);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        let rssBytes = 0;
        let cpuSeconds = 0;
        for (const item of list) {
          if (!item) continue;
          rssBytes += Number(item.WorkingSet64) || 0;
          cpuSeconds += Number(item.CPU) || 0;
        }
        return { rssBytes, cpuSeconds, count: uniquePids.length };
      } catch (_) {
        // Ignore parse error
      }
    }
  }

  return { rssBytes: 0, cpuSeconds: 0, count: uniquePids.length };
}

/**
 * Recursively calculate total size of the website/app directory (cached 60s).
 */
async function getDirSizeSafe(dirPath, depth = 0) {
  if (depth > 8) return 0;
  let total = 0;
  let entries;
  try {
    entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  } catch (_) {
    return 0;
  }
  for (const entry of entries) {
    const full = `${dirPath}/${entry.name}`;
    try {
      if (entry.isSymbolicLink()) continue;
      if (entry.isFile()) {
        const st = await fs.promises.stat(full);
        total += st.size;
      } else if (entry.isDirectory()) {
        total += await getDirSizeSafe(full, depth + 1);
      }
    } catch (_) {
      // Ignore permission/transient errors
    }
  }
  return total;
}

function resolveAppDiskBytes() {
  const now = Date.now();
  if (now - _cachedAppDiskTs >= 120000 && !_appDiskScanPromise) {
    _appDiskScanPromise = getDirSizeSafe(process.cwd())
      .then((bytes) => {
        _cachedAppDiskBytes = bytes;
        _cachedAppDiskTs = Date.now();
      })
      .catch(() => {
        _cachedAppDiskTs = Date.now();
      })
      .finally(() => {
        _appDiskScanPromise = null;
      });
  }
  return _cachedAppDiskBytes;
}

/**
 * Collect cross-platform hardware & device telemetry (CPU, RAM, Disk, Battery, Network, OS),
 * including this website's (Node.js + running bots) own CPU, RAM, and Disk footprint.
 * Zero-wait: uses module-level previous snapshots and non-blocking background caches.
 */
async function collectSystemTelemetry(options = {}) {
  const botPids = Array.isArray(options?.botPids) ? options.botPids : [];
  const botPidsKey = botPids.map((p) => Number(p)).filter((p) => Number.isInteger(p) && p > 0).sort((a, b) => a - b).join(',');
  const now = Date.now();

  const cpuStart = _prevCpuSample;
  const procStart = _prevProcCpu;
  const elapsedMs = Math.max(1, now - _prevCpuSampleTs);
  const cpuEnd = snapshotCpuTimes();
  const procEnd = process.cpuUsage();

  _prevCpuSample = cpuEnd;
  _prevProcCpu = procEnd;
  _prevCpuSampleTs = now;

  const primaryInterface = getPrimaryInterface();
  const netStart = _prevNetSample;
  const battery = readBatteryInfo();
  const appDiskBytes = resolveAppDiskBytes();

  const [netEnd, cpuModel, cores, deviceName, botStats, diskRaw] = await Promise.all([
    snapshotNetworkBytes(primaryInterface.name),
    resolveCpuModel(),
    resolveCpuCores(),
    resolveDeviceName(),
    readBotProcessesStats(botPids),
    (async () => {
      try {
        if (typeof fs.promises.statfs !== 'function') return null;
        const stats = await fs.promises.statfs(process.cwd());
        const totalBytes = Number(stats.blocks) * Number(stats.bsize);
        const freeBytes = Number(stats.bfree) * Number(stats.bsize);
        const availableBytes = Number(stats.bavail) * Number(stats.bsize);
        const usedBytes = Math.max(0, totalBytes - freeBytes);
        const usagePercent = totalBytes > 0 ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : 0;
        return { totalBytes, freeBytes, availableBytes, usedBytes, usagePercent };
      } catch (_) {
        return null;
      }
    })()
  ]);

  const hasCpuTicks = cpuStart.length > 0 && cpuEnd.length > 0;
  let cpuUsagePercent = hasCpuTicks ? computeCpuPercent(cpuStart, cpuEnd) : 0;
  const procCpuMicros = procStart && procEnd
    ? Math.max(0, (procEnd.user - procStart.user) + (procEnd.system - procStart.system))
    : 0;
  const maxClamp = hasCpuTicks ? cpuUsagePercent : 100;
  const nodeCpuPercent = Number(Math.min(maxClamp, Math.max(0, (procCpuMicros / (elapsedMs * 1000 * cores)) * 100)).toFixed(2));

  let botCpuPercent = 0;
  if (botStats.count > 0 && _prevBotCpuSeconds !== null && _prevBotPidsKey === botPidsKey && (now - _prevBotCpuTs <= 15000)) {
    const botDeltaSec = Math.max(0, botStats.cpuSeconds - _prevBotCpuSeconds);
    const wallSec = Math.max(0.05, (Date.now() - _prevBotCpuTs) / 1000);
    botCpuPercent = Number(Math.min(maxClamp, (botDeltaSec / (wallSec * cores)) * 100).toFixed(2));
  }
  _prevBotCpuSeconds = botStats.cpuSeconds;
  _prevBotCpuTs = Date.now();
  _prevBotPidsKey = botPidsKey;

  const appCpuPercent = Number(Math.min(maxClamp, nodeCpuPercent + botCpuPercent).toFixed(2));
  if (!hasCpuTicks) {
    // Android SELinux blocks /proc/stat and os.loadavg() includes D-state kernel/modem threads (~20+),
    // so use actual measured Web+Bot CPU% (nodeCpuPercent + botCpuPercent) instead of loadavg.
    cpuUsagePercent = Number(Math.min(100, appCpuPercent).toFixed(1));
  }

  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const memUsagePercent = totalMem > 0 ? Number(((usedMem / totalMem) * 100).toFixed(1)) : 0;
  const processRssBytes = process.memoryUsage().rss;
  const botRssBytes = botStats.rssBytes || 0;
  const appTotalBytes = processRssBytes + botRssBytes;
  const appMemPercent = totalMem > 0
    ? Number(Math.min(memUsagePercent, (appTotalBytes / totalMem) * 100).toFixed(2))
    : 0;

  const disk = diskRaw
    ? {
        ...diskRaw,
        appBytes: appDiskBytes || 0,
        appUsagePercent: diskRaw.totalBytes > 0
          ? Number(Math.min(diskRaw.usagePercent, ((appDiskBytes || 0) / diskRaw.totalBytes) * 100).toFixed(2))
          : 0
      }
    : null;

  let rxBytesPerSec = 0;
  let txBytesPerSec = 0;
  if (netEnd) {
    if (netStart && netStart.iface === netEnd.iface && netEnd.ts > netStart.ts && (netEnd.ts - netStart.ts <= 15000)) {
      const elapsedSec = (netEnd.ts - netStart.ts) / 1000;
      rxBytesPerSec = Math.max(0, Math.round((netEnd.rx - netStart.rx) / elapsedSec));
      txBytesPerSec = Math.max(0, Math.round((netEnd.tx - netStart.tx) / elapsedSec));
    }
    _prevNetSample = netEnd;
  }

  return {
    deviceName,
    platform: os.platform(),
    arch: os.arch(),
    osRelease: os.release(),
    nodeVersion: process.version,
    uptimeSeconds: Math.floor(os.uptime()),
    cpu: {
      model: cpuModel,
      cores,
      usagePercent: cpuUsagePercent,
      nodeUsagePercent: nodeCpuPercent,
      botUsagePercent: botCpuPercent,
      appUsagePercent: appCpuPercent,
      estimated: !hasCpuTicks,
      loadAvg: os.loadavg().map((v) => Number(v.toFixed(2)))
    },
    memory: {
      totalBytes: totalMem,
      freeBytes: freeMem,
      usedBytes: usedMem,
      usagePercent: memUsagePercent,
      processRssBytes,
      botRssBytes,
      appTotalBytes,
      botCount: botStats.count,
      appUsagePercent: appMemPercent
    },
    disk,
    battery,
    network: {
      ...primaryInterface,
      rxBytesPerSec,
      txBytesPerSec
    }
  };
}

module.exports = { collectSystemTelemetry, createBatteryReader };
