const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const EventEmitter = require('events');
const ProxyChecker = require('../network/ProxyChecker');
const BotIpcProtocol = require('./BotIpcProtocol');
const { formatLogTimestamp } = require('../../shared/utils/formatters');

/**
 * SingleBotProcess (Infrastructure Layer)
 * Manages an individual Java process execution for a single Avatar account.
 */
class SingleBotProcess extends EventEmitter {
  constructor(account, fileProfile, globalConfig, proxy = null) {
    super();
    this.account = account;
    this.fileProfile = fileProfile;
    this.globalConfig = globalConfig;
    this.proxy = proxy;
    this.child = null;
    this.startTime = null;
    this.sessionStartedAt = null;
    this.lifecycleState = 'IDLE'; // IDLE | STARTING | RUNNING | STOPPING | STOPPED
    this.restartAttempts = 0;
    this.isManualStop = false;
    this.loginWatchdogTimer = null;
    this._isCheckingProxy = false;
    this.accountState = {
      state: 'idle',
      message: 'Chưa chạy',
      isError: false,
      isMaintenance: false
    };
    this.playerStats = {
      coins: 0,
      gold: 0,
      lockedGold: 0,
      targetCoins: 0,
      earnedCoins: 0,
      collectedHearts: 0,
      kcx: '+0',
      nhb: '+0',
      farmingTime: '--:--',
      farmingCountdown: '--:--',
      startedAt: '--',
      expiresAt: 'Vĩnh viễn'
    };
    this.autoState = {
      isRunning: false,
      autoType: null,
      status: 'idle',
      message: ''
    };
    this.eventState = null;
    this.workspaceRoot = path.resolve(__dirname, '../../../');
    this._stdoutBuffer = '';
    this._stderrBuffer = '';
  }

  resolveJar(jarFilename) {
    if (!jarFilename) return '';
    const candidates = [
      path.resolve(this.workspaceRoot, 'jars/games', jarFilename),
      path.resolve(this.workspaceRoot, 'jars/emulator', jarFilename),
      path.resolve(this.workspaceRoot, 'jars', jarFilename),
      path.resolve(this.workspaceRoot, jarFilename)
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return path.resolve(this.workspaceRoot, 'jars/games', jarFilename);
  }

  getLifecycleState() {
    return this.lifecycleState;
  }

  buildProxyArgs(proxy) {
    const args = [];
    if (!proxy || !proxy.host || !proxy.port) return args;

    const type = (proxy.type || 'socks').toLowerCase();
    if (type === 'socks' || type === 'socks5' || type === 'socks4') {
      args.push(`-DsocksProxyHost=${proxy.host}`);
      args.push(`-DsocksProxyPort=${proxy.port}`);
      const socksVersion = (type === 'socks4') ? '4' : '5';
      args.push(`-DsocksProxyVersion=${socksVersion}`);
      if (proxy.username) {
        args.push(`-Djava.net.socks.username=${proxy.username}`);
        args.push(`-Davatar.proxyUser=${proxy.username}`);
      }
      if (proxy.password) {
        args.push(`-Djava.net.socks.password=${proxy.password}`);
        args.push(`-Davatar.proxyPass=${proxy.password}`);
      }
    } else {
      args.push(`-Dhttp.proxyHost=${proxy.host}`);
      args.push(`-Dhttp.proxyPort=${proxy.port}`);
      args.push(`-Dhttps.proxyHost=${proxy.host}`);
      args.push(`-Dhttps.proxyPort=${proxy.port}`);
      if (proxy.username) {
        args.push(`-Dhttp.proxyUser=${proxy.username}`);
        args.push(`-Davatar.proxyUser=${proxy.username}`);
      }
      if (proxy.password) {
        args.push(`-Dhttp.proxyPassword=${proxy.password}`);
        args.push(`-Davatar.proxyPass=${proxy.password}`);
      }
    }
    if (process.platform !== 'android') {
      args.push('-Djava.net.useSystemProxies=true');
    }
    args.push('-Dhttp.nonProxyHosts=angelchip.net|*.angelchip.net');
    args.push('-Dhttps.nonProxyHosts=angelchip.net|*.angelchip.net');
    args.push('-Djdk.http.auth.tunneling.disabledSchemes=');
    args.push(`-Davatar.proxyHost=${proxy.host}`);
    args.push(`-Davatar.proxyPort=${proxy.port}`);
    args.push(`-Davatar.proxyType=${type}`);
    return args;
  }

  buildArgs(javaBin) {
    const args = [];
    const memoryMb = parseInt(this.globalConfig.maxMemoryMb || 64, 10);
    const ultraLowThreads = Boolean(this.globalConfig.botUltraLowThreads || process.env.BOT_ULTRA_LOW_THREADS === 'true');
    const isAndroid = process.platform === 'android';

    // =========================================================================
    // TỐI ƯU HÓA CHO LINUX CPANEL (LVE/NPROC), VPS & WINDOWS (JDK 8 / JDK 17)
    // 1. Tối ưu RAM: Khởi đầu 8MB, trần mặc định 64MB, ép Min/MaxHeapFreeRatio trả RAM về OS,
    //    nén Metaspace & CompressedClassSpaceSize (mặc định HotSpot giữ 1GB Virtual Mem).
    // 2. Tối ưu Luồng (Threads): SerialGC đơn luồng, ActiveProcessorCount=1, tối đa 1 JIT thread
    //    (hoặc -Xint cắt hẳn JIT thread nếu bật BOT_ULTRA_LOW_THREADS=true).
    // 3. Android/Termux ARM32 (OpenJDK 17): giữ stack -Xss256k, CodeCache 24M, không ép
    //    -client / ActiveProcessorCount=1 để tránh nghẽn luồng socket & game tick.
    // =========================================================================
    args.push('-XX:+IgnoreUnrecognizedVMOptions');
    // Giữ reflection trên JNI native accessor trên OpenJDK 9-17 (KHÔNG dùng noInflation=true vì nó ép generate bytecode ngay lần gọi đầu -> NoClassDefFoundError: ConstructorAccessorImpl dưới MIDletClassLoader)
    args.push('-Dsun.reflect.inflationThreshold=2147483647');
    args.push('-Djava.net.preferIPv4Stack=true');
    args.push('-Djava.net.preferIPv6Addresses=false');
    args.push(`-Xmx${memoryMb}M`);
    args.push(isAndroid ? '-Xms16M' : '-Xms8M');
    args.push(isAndroid ? '-Xss256k' : '-Xss160k');
    if (!isAndroid) {
      args.push('-client');
    }
    args.push('-XX:+UseSerialGC');
    if (!isAndroid) {
      args.push('-XX:-UseBiasedLocking');
      args.push('-XX:MetaspaceSize=10M');
      args.push('-XX:MaxMetaspaceSize=28M');
      args.push('-XX:CompressedClassSpaceSize=8M');
    }
    args.push('-XX:MinHeapFreeRatio=10');
    args.push('-XX:MaxHeapFreeRatio=25');
    args.push('-XX:-UsePerfData');
    if (!isAndroid) {
      args.push('-XX:ActiveProcessorCount=1');
    }
    args.push('-Djava.util.concurrent.ForkJoinPool.common.parallelism=1');

    if (ultraLowThreads) {
      args.push('-Xint');
    } else {
      args.push('-XX:TieredStopAtLevel=1');
      args.push('-XX:CICompilerCount=1');
      args.push('-XX:InitialCodeCacheSize=1M');
      args.push(isAndroid ? '-XX:ReservedCodeCacheSize=24M' : '-XX:ReservedCodeCacheSize=4M');
    }

    // Tắt triệt để toàn bộ Graphic AWT/2D pipeline không dùng trong chế độ Headless
    args.push('-Djava.awt.headless=true');
    args.push('-Dsun.java2d.noddraw=true');
    args.push('-Dsun.java2d.opengl=false');
    args.push('-Dsun.java2d.d3d=false');

    args.push('-Dfile.encoding=UTF-8');
    args.push('-Dsun.stdout.encoding=UTF-8');
    args.push('-Dsun.stderr.encoding=UTF-8');
    args.push('-Dstdout.encoding=UTF-8');
    args.push('-Dstderr.encoding=UTF-8');
    args.push(`-Duser.home=${this.workspaceRoot}`);

    // Pass account-specific properties (Password is kept strictly out of CLI args to protect against ps aux exposure)
    if (this.account.username) args.push(`-Davatar.user=${this.account.username}`);
    args.push(`-Davatar.server=${this.account.serverId !== undefined ? this.account.serverId : 0}`);
    args.push(`-Davatar.serverName=${this.account.serverName || (this.account.serverId === 0 ? 'Hoàn Mỹ' : 'Diệu Kỳ')}`);

    // =========================================================================
    // BẢO MẬT TẦNG 2: RUNTIME ENFORCEMENT - CHỈ NẠP THÔNG SỐ CỦA TÍNH NĂNG ĐƯỢC PHÉP
    // =========================================================================
    let allowedFeatures = this.account.allowedFeatures || null;
    if (!allowedFeatures && this.account.rentalPlan) {
      if (this.account.rentalPlan === 'FULL') {
        allowedFeatures = ['farm', 'fish', 'diamond', 'sellOre', 'upThue'];
      } else if (this.account.rentalPlan === 'FISH') {
        allowedFeatures = ['fish', 'upThue'];
      } else {
        allowedFeatures = ['farm', 'upThue'];
      }
    }

    const hasFeature = (f) => !allowedFeatures || allowedFeatures.includes(f);

    if (hasFeature('upThue')) {
      const tc = (this.account.targetCoins !== undefined && this.account.targetCoins !== null) ? parseInt(this.account.targetCoins, 10) : 0;
      const ud = (this.account.upDays !== undefined && this.account.upDays !== null) ? parseInt(this.account.upDays, 10) : 0;
      args.push(`-Davatar.targetCoins=${tc}`);
      args.push(`-Davatar.upDays=${ud}`);
    }
    if (this.account.pendingReset) {
      args.push('-Davatar.resetOnStart=true');
      this.account.pendingReset = false;
    }
    if (this.account.farmSettings && hasFeature('farm')) {
      const jsonStr = JSON.stringify(this.account.farmSettings);
      const b64 = Buffer.from(jsonStr, 'utf8').toString('base64');
      args.push(`-Davatar.farmSettingsB64=${b64}`);
    }
    if (this.account.diamondSettings && hasFeature('diamond')) {
      const jsonStr = JSON.stringify(this.account.diamondSettings);
      const b64 = Buffer.from(jsonStr, 'utf8').toString('base64');
      args.push(`-Davatar.diamondSettingsB64=${b64}`);
    }
    if (this.account.fishSettings && hasFeature('fish')) {
      const jsonStr = JSON.stringify(this.account.fishSettings);
      const b64 = Buffer.from(jsonStr, 'utf8').toString('base64');
      args.push(`-Davatar.fishSettingsB64=${b64}`);
    }
    if (this.account.sellOreSettings && hasFeature('sellOre')) {
      const jsonStr = JSON.stringify(this.account.sellOreSettings);
      const b64 = Buffer.from(jsonStr, 'utf8').toString('base64');
      args.push(`-Davatar.sellOreSettingsB64=${b64}`);
    }

    const safeAppId = String(this.account.appId || this.account.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    args.push(`-Davatar.appId=${safeAppId}`);

    // CHỈ khôi phục auto nếu auto ĐANG THỰC SỰ CHẠY và CHƯA HOÀN THÀNH
    let autoToStart = null;
    const isCompletedOrFinished = (this.autoState && (this.autoState.status === 'finished' || this.autoState.finished)) ||
      (this.accountState && (this.accountState.state === 'target_reached' || this.accountState.isCompleted));

    if (!isCompletedOrFinished && this.autoState && this.autoState.isRunning && this.autoState.autoType) {
      autoToStart = this.autoState.autoType;
    }

    // Chặn autoStartType nếu không thuộc tính năng cho phép của gói
    if (autoToStart) {
      const autoFeatureMap = { farm: 'farm', fish: 'fish', diamond: 'diamond', sell_ore: 'sellOre' };
      const reqFeat = autoFeatureMap[autoToStart];
      if (reqFeat && !hasFeature(reqFeat)) {
        autoToStart = null;
      }
    }

    if (autoToStart) {
      args.push(`-Davatar.autoStartType=${autoToStart}`);
      if (!this.autoState || !this.autoState.isRunning) {
        this.autoState = {
          isRunning: true,
          autoType: autoToStart,
          status: 'running',
          message: `Khôi phục ${this.getFriendlyName(autoToStart)}...`
        };
      }
    }

    // Proxy configuration (Directly injected Proxy, Account-specific Proxy, File Profile Proxy, or Global Proxy)
    let proxy = this.proxy;
    if (!proxy && this.account.proxyId && Array.isArray(this.globalConfig.proxies)) {
      proxy = this.globalConfig.proxies.find(p => p.id === this.account.proxyId) || null;
    } else if (!proxy && this.fileProfile && this.fileProfile.proxy && this.fileProfile.proxy.enabled && this.fileProfile.proxy.host) {
      proxy = this.fileProfile.proxy;
    } else if (!proxy && this.globalConfig.proxy && this.globalConfig.proxy.enabled && this.globalConfig.proxy.host) {
      proxy = this.globalConfig.proxy;
    }

    // FAIL-CLOSED SECURITY GUARD:
    // 1. Tài khoản thuê của khách hàng (có userId hoặc có hạn thuê rentalExpiresAt):
    //    -> BẮT BUỘC phải có Proxy hợp lệ để bảo vệ 100% IP máy chủ.
    // 2. Tài khoản quản trị nội bộ của Admin (không gắn userId / không có hạn thuê):
    //    -> Cho phép chạy bằng IP Mặc định (Direct IP máy chủ) nếu Admin không gán Proxy.
    const isCustomerRental = Boolean(this.account && (this.account.userId || this.account.rentalExpiresAt));
    if (isCustomerRental && (!proxy || !proxy.host || !proxy.port)) {
      const errText = `[SECURITY BLOCK] Không tìm thấy cấu hình Proxy hợp lệ cho tài khoản thuê [${this.account.username || this.account.id}]. Đã chặn đứng tiến trình bot để bảo vệ 100% IP máy chủ!`;
      this.emitLog('error', `🚨 ${errText}`);
      throw new Error(errText);
    }
    this.proxy = proxy;

    if (proxy && proxy.host && proxy.port) {
      args.push(...this.buildProxyArgs(proxy));
      this.usingDirectIp = false;
    } else {
      this.usingDirectIp = true;
      this.emitLog('info', `🌐 [${this.account.username}] Đang chạy bằng IP Mặc định (Direct IP của máy chủ).`);
    }

    // Emulator JAR & Classpath
    const emulatorName = this.globalConfig.emulatorJar || 'AngelChipEmulator_V2Proxy.jar';
    const emulatorJar = this.resolveJar(emulatorName);
    const javaEngineBin = path.resolve(this.workspaceRoot, 'java-engine/bin');
    const cpSeparator = process.platform === 'win32' ? ';' : ':';
    args.push('-cp', `${emulatorJar}${cpSeparator}${javaEngineBin}${cpSeparator}${this.workspaceRoot}`);
    args.push('AvatarHeadlessLauncher');

    // Headless args
    args.push('--headless');
    args.push('--rms', this.globalConfig.rmsMode === 'memory' ? 'memory' : 'file');
    args.push('--appid', safeAppId);

    // Target game JAR with Auto Integrity Verification & Recovery
    let gameJar = (this.fileProfile && this.fileProfile.gameJar) ? this.fileProfile.gameJar : (this.globalConfig.gameJar || 'avatar_upxu_build34.jar');
    let gameJarPath = this.resolveJar(gameJar);

    if (!fs.existsSync(gameJarPath)) {
      this.emitLog('warn', `⚠️ [${this.account.username}] Không tìm thấy file game [${gameJar}], đang tìm file thay thế trong jars/...`);
      const fallbackList = ['avatar_upxu_build34.jar', 'avatar_fish_build40.jar', 'avatar_upxu_build32.jar'];
      for (const alt of fallbackList) {
        const altPath = this.resolveJar(alt);
        if (fs.existsSync(altPath)) {
          gameJarPath = altPath;
          this.emitLog('info', `✅ [${this.account.username}] Sử dụng file game có sẵn: [${alt}]`);
          break;
        }
      }
    }
    args.push(gameJarPath);

    return args;
  }

  start(javaBin) {
    if (this.lifecycleState === 'STOPPING') {
      this.emitLog('warn', `⏳ [${this.account.username}] Tiến trình đang dừng, vui lòng đợi hoàn tất trước khi khởi chạy lại.`);
      return false;
    }

    if (this.child && !this.child.killed && this.lifecycleState === 'RUNNING') {
      return false;
    }

    this.isManualStop = false;
    this.lifecycleState = 'STARTING';

    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }

    try {
      const RmsWriter = require('../storage/RmsWriter');
      RmsWriter.migrateLegacySuiteIfNeeded(this.account, this.fileProfile ? this.fileProfile.id : 'file_1');
    } catch (_) {}

    try {
      const args = this.buildArgs(javaBin);
      const serverName = this.account.serverName || (this.account.serverId === 0 ? 'Hoàn Mỹ' : 'Diệu Kỳ');
      this.emitLog('system', `🚀 [${this.account.username}] Khởi chạy tiến trình bot trên Server [${serverName}]...`);

      const child = spawn(javaBin, args, {
        cwd: this.workspaceRoot,
        detached: process.platform !== 'win32',
        env: {
          ...process.env,
          MALLOC_ARENA_MAX: process.env.MALLOC_ARENA_MAX || '2',
          JAVA_TOOL_OPTIONS: '-Dfile.encoding=UTF-8 -Dsun.jnu.encoding=UTF-8',
          AVATAR_USER: this.account.username || '',
          AVATAR_PASS: this.account.password || ''
        }
      });

      this.child = child;
      this.startTime = Date.now();
      if (!this.sessionStartedAt) {
        this.sessionStartedAt = this.startTime;
      }
      this.lifecycleState = 'RUNNING';
      const pid = child.pid;
      this.emitLog('info', `✅ [${this.account.username}] Bot đang chạy (PID: ${pid})`);
      this.emit('started', { accountId: this.account.id, pid });

      // Reset stream buffers
      this._stdoutBuffer = '';
      this._stderrBuffer = '';

      // Handle STDOUT with stream line buffering and 64KB max buffer overflow protection
      child.stdout.on('data', (chunk) => {
        this._stdoutBuffer += chunk.toString('utf8');
        if (this._stdoutBuffer.length > 65536) {
          this._stdoutBuffer = this._stdoutBuffer.slice(-32768);
        }
        const lines = this._stdoutBuffer.split('\n');
        this._stdoutBuffer = lines.pop(); // Keep incomplete trailing fragment
        for (const line of lines) {
          this.processLogOutput(line, 'stdout');
        }
      });

      // Handle STDERR with stream line buffering and 64KB max buffer overflow protection
      child.stderr.on('data', (chunk) => {
        this._stderrBuffer += chunk.toString('utf8');
        if (this._stderrBuffer.length > 65536) {
          this._stderrBuffer = this._stderrBuffer.slice(-32768);
        }
        const lines = this._stderrBuffer.split('\n');
        this._stderrBuffer = lines.pop();
        for (const line of lines) {
          this.processLogOutput(line, 'stderr');
        }
      });

      // Handle Exit
      child.on('close', (code, signal) => {
        // Guard against race condition: if this.child has already been replaced by a newer spawn, do not overwrite this.child
        if (this.child !== child) {
          return;
        }

        if (this._stdoutBuffer && this._stdoutBuffer.trim()) {
          this.processLogOutput(this._stdoutBuffer, 'stdout');
          this._stdoutBuffer = '';
        }
        if (this._stderrBuffer && this._stderrBuffer.trim()) {
          this.processLogOutput(this._stderrBuffer, 'stderr');
          this._stderrBuffer = '';
        }

        const isTargetReached = Boolean(this.accountState && (this.accountState.state === 'target_reached' || this.accountState.isCompleted));
        const wasManual = this.isManualStop;
        const isPermanentError = Boolean(code === 2 || (this.accountState && (this.accountState.state === 'auth_error' || this.accountState.state === 'account_locked' || this.accountState.state === 'proxy_expired')));

        if (isTargetReached) {
          this.emitLog('success', `🏆 [${this.account.username}] Tiến trình bot đã dừng sau khi hoàn thành mục tiêu.`);
        } else if (isPermanentError) {
          this.emitLog('error', `🛑 [${this.account.username}] Dừng bot do lỗi xác thực / tài khoản bị khóa / proxy hết hạn (Mã thoát: ${code}).`);
        } else if (wasManual) {
          this.emitLog('info', `⏹️ [${this.account.username}] Tiến trình bot đã dừng.`);
        } else if (code === 0) {
          this.emitLog('info', `✅ [${this.account.username}] Tiến trình bot kết thúc (Mã: 0).`);
        } else {
          this.emitLog('warn', `⚠️ [${this.account.username}] Tiến trình bot dừng với mã thoát: ${code || signal || '0'}`);
        }

        this.child = null;
        this.startTime = null;
        this.lifecycleState = 'STOPPED';
        const willAutoRestart = Boolean(!wasManual && !isTargetReached && !isPermanentError && this.globalConfig.autoRestart);
        if (!willAutoRestart) {
          this.sessionStartedAt = null;
        }
        this.emit('stopped', { accountId: this.account.id, code, wasManual, isTargetReached, isPermanentError });

        if (willAutoRestart) {
          this.scheduleRestart(javaBin);
        }
      });

      child.on('error', (err) => {
        this.emitLog('error', `❌ [${this.account.username}] Lỗi tiến trình bot: ${err.message}`);
        this.emit('process-error', { accountId: this.account.id, error: err });
        // Only emit raw 'error' if a listener is registered to prevent unhandled error event crash in Node.js
        if (this.listenerCount('error') > 0) {
          this.emit('error', { accountId: this.account.id, error: err });
        }
      });

      return true;
    } catch (err) {
      this.lifecycleState = 'STOPPED';
      this.emitLog('error', `❌ [${this.account.username}] Không thể khởi chạy: ${err.message}`);
      return false;
    }
  }

  processLogOutput(rawText, streamType) {
    const lines = rawText.split('\n');
    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line) continue;

      const parsed = BotIpcProtocol.parseLine(line, streamType, {
        username: this.account.username,
        accountState: this.accountState,
        autoState: this.autoState,
        playerStats: this.playerStats,
        proxyId: this.account.proxyId
      });

      if (parsed.accountStatusUpdate) {
        this.accountState = {
          ...this.accountState,
          ...parsed.accountStatusUpdate
        };
        if (parsed.accountStatusUpdate.state === 'online') {
          this.restartAttempts = 0;
        }
        this.emit('account-status', { accountId: this.account.id, state: this.accountState });

        if (parsed.accountStatusUpdate.state === 'auth_error' || parsed.accountStatusUpdate.state === 'account_locked') {
          this.isManualStop = true;
          setTimeout(() => {
            if (this.child) {
              this.stop(true);
            }
          }, 2500);
        }
      }

      if (parsed.isTargetReached) {
        this.isManualStop = true;
        if (this.account) {
          this.account.lastAutoType = null;
        }
        this.autoState = {
          isRunning: false,
          autoType: null,
          subTask: null,
          status: 'finished',
          message: 'Đã hoàn thành mục tiêu!'
        };
        this.emit('auto-status', { accountId: this.account.id, autoState: this.autoState });
        const targetMsg = (parsed.accountStatusUpdate && parsed.accountStatusUpdate.message)
          ? parsed.accountStatusUpdate.message
          : 'Đã đạt mục tiêu up xu theo cài đặt!';
        this.accountState = {
          state: 'target_reached',
          message: targetMsg,
          isCompleted: true,
          isError: false,
          isMaintenance: false
        };
        this.emit('account-status', { accountId: this.account.id, state: this.accountState });
        this.emitLog('success', `🏆 [${this.account.username}] 🎉 HOÀN THÀNH MỤC TIÊU: ${this.accountState.message}`);
        // Chờ tiến trình Java tự động kết thúc (Java gọi System.exit(0) sau 2s). Sau 3.5s dọn dẹp an toàn
        setTimeout(() => {
          if (this.child) {
            this.stop(true);
          }
        }, 3500);
      }

      if (parsed.autoStatusUpdate) {
        this.autoState = {
          ...this.autoState,
          ...parsed.autoStatusUpdate
        };
        if (!this.autoState.isRunning || this.autoState.status === 'finished' || this.autoState.finished) {
          if (this.account) {
            this.account.lastAutoType = null;
          }
        }
        this.emit('auto-status', { accountId: this.account.id, autoState: this.autoState });

        if (!this.autoState.isRunning && (this.autoState.status === 'finished' || this.autoState.finished)) {
          if (this.autoResetTimer) clearTimeout(this.autoResetTimer);
          this.autoResetTimer = setTimeout(() => {
            this.autoState = {
              isRunning: false,
              autoType: null,
              subTask: null,
              status: 'idle',
              message: ''
            };
            this.emit('auto-status', { accountId: this.account.id, autoState: this.autoState });
          }, 5000);
        }
      }

      if (parsed.statsUpdate) {
        const prevAvatarUrl = this.playerStats?.avatarUrl;
        const statsUpdatedAt = Date.now();
        this.playerStats = {
          ...this.playerStats,
          ...parsed.statsUpdate,
          statsUpdatedAt
        };
        // Emit only delta statsUpdate so SSE & IPC do not re-broadcast heavy base64 avatar strings on every tick
        const deltaStats = { ...parsed.statsUpdate, statsUpdatedAt };
        if (deltaStats.avatarUrl && deltaStats.avatarUrl === prevAvatarUrl) {
          delete deltaStats.avatarUrl;
        }
        this.emit('stats', { accountId: this.account.id, stats: deltaStats });
      }

      if (parsed.eventStatusUpdate) {
        const update = parsed.eventStatusUpdate;
        const source = update.source === 'fish' ? 'fish' : 'farm';
        const todayStr = new Date().toISOString().slice(0, 10);

        if (!this.eventState || this.eventState.date !== todayStr || update.isNewDay) {
          const prevFarmMax = this.eventState?.farm?.max || 120;
          const prevFishMax = this.eventState?.fish?.max || 100;
          this.eventState = {
            date: todayStr,
            farm: { items: {}, total: 0, max: prevFarmMax },
            fish: { items: {}, total: 0, max: prevFishMax },
            updatedAt: Date.now()
          };
        }

        const group = this.eventState[source];
        if (group && update.current !== undefined) {
          const itemKey = update.item ? String(update.item).trim() : source;
          const currentVal = Number(update.current) || 0;
          group.items[itemKey] = currentVal;
          if (update.max && Number(update.max) > 0) {
            group.max = Number(update.max);
          }
          // update.current trực tiếp phản ánh số lượng tích lũy hôm nay (ví dụ 31/120)
          group.total = currentVal;
        }

        this.eventState.updatedAt = Date.now();
        this.emit('event-status', { accountId: this.account.id, eventState: this.eventState });
      }

      if (parsed.proxyExpiredReason) {
        this.emit('proxy-expired', {
          proxyId: this.account.proxyId,
          reason: parsed.proxyExpiredReason
        });
      }

      if (parsed.shouldCheckProxyHealth) {
        this.triggerProxyHealthCheck('Mất kết nối mạng / Socket Timeout qua Proxy');
      }

      if (parsed.loginWatchdogAction === 'clear') {
        if (this.loginWatchdogTimer) {
          clearTimeout(this.loginWatchdogTimer);
          this.loginWatchdogTimer = null;
        }
      } else if (parsed.loginWatchdogAction === 'reset') {
        if (this.loginWatchdogTimer) clearTimeout(this.loginWatchdogTimer);
        this.loginWatchdogTimer = setTimeout(() => {
          if (this.accountState.state !== 'online' && (!this.playerStats || this.playerStats.coins <= 0)) {
            this.triggerProxyHealthCheck('Quá thời gian chờ kết nối game (Login Timeout qua Proxy)');
          }
        }, 18000);
      }

      if (parsed.formattedText && !parsed.handledSpecialPacket) {
        this.emitLog(parsed.logType, parsed.formattedText);
      }
    }
  }

  emitLog(type, text) {
    const timestamp = formatLogTimestamp();
    const logEntry = {
      timestamp,
      type,
      accountId: this.account.id,
      username: this.account.username,
      userId: this.account.userId || null,
      text: text.trimEnd()
    };
    this.emit('log', logEntry);
  }

  scheduleRestart(javaBin) {
    if (this.accountState && (this.accountState.state === 'target_reached' || this.accountState.isCompleted)) {
      return;
    }
    if (this.accountState && (this.accountState.state === 'auth_error' || this.accountState.state === 'account_locked')) {
      this.emitLog('error', `🛑 [${this.account.username}] Dừng tự động kết nối lại vì lỗi xác thực tài khoản hoặc tài khoản bị khóa!`);
      return;
    }
    if (this.accountState && this.accountState.state === 'proxy_expired') {
      this.emitLog('error', `🛑 [${this.account.username}] Dừng tự động kết nối lại vì Proxy đã HẾT HẠN! Vui lòng đổi Proxy trong Quản Lý Proxy.`);
      return;
    }

    const MAX_RESTART_ATTEMPTS = 5;
    if (this.restartAttempts >= MAX_RESTART_ATTEMPTS) {
      this.emitLog('error', `🛑 [${this.account.username}] Đã đạt giới hạn tối đa ${MAX_RESTART_ATTEMPTS} lần tự khởi động lại. Dừng bot để bảo vệ hệ thống.`);
      this.stop();
      return;
    }

    this.restartAttempts++;
    // Exponential backoff with jitter: 5s, 9s, 16s, 29s, capped at 30s
    const baseDelay = Math.min(30000, 5000 * Math.pow(1.8, this.restartAttempts - 1));
    const jitter = Math.floor(Math.random() * 2000);
    const delay = Math.round(baseDelay + jitter);

    this.emitLog('warn', `🔄 [${this.account.username}] Tự động khởi động lại sau ${(delay / 1000).toFixed(1)}s (Lần ${this.restartAttempts}/${MAX_RESTART_ATTEMPTS})...`);

    this.restartTimer = setTimeout(() => {
      if (!this.isManualStop && this.lifecycleState !== 'STOPPING') {
        this.start(javaBin);
      }
    }, delay);
  }

  triggerProxyHealthCheck(reason = '') {
    if (this._isCheckingProxy || this.isManualStop) return;
    const proxy = this.proxy || (this.globalConfig.proxies || []).find(p => p.id === this.account.proxyId);
    if (!proxy) return;

    this._isCheckingProxy = true;
    ProxyChecker.testProxy(proxy, 3500).then(result => {
      this._isCheckingProxy = false;
      if (result.isExpired) {
        this.accountState = {
          state: 'proxy_expired',
          message: 'Proxy đã hết hạn hoặc mất kết nối!',
          isError: true,
          isMaintenance: false
        };
        this.emit('proxy-expired', {
          proxyId: this.account.proxyId,
          reason: result.message
        });
        this.emit('account-status', { accountId: this.account.id, state: this.accountState });
        this.emitLog('error', `🛑 [${this.account.username}] PHÁT HIỆN PROXY ĐÃ HẾT HẠN / MẤT KẾT NỐI (${result.message})! Đã đánh cờ hết hạn và dừng bot.`);
        this.stop();
      }
    }).catch(() => {
      this._isCheckingProxy = false;
    });
  }

  stop(preserveTargetState = false) {
    this.isManualStop = true;
    if (!preserveTargetState) {
      this.sessionStartedAt = null;
    }
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.loginWatchdogTimer) {
      clearTimeout(this.loginWatchdogTimer);
      this.loginWatchdogTimer = null;
    }

    if (!this.child || this.lifecycleState === 'STOPPING' || this.lifecycleState === 'STOPPED') {
      this.lifecycleState = 'STOPPED';
      return true;
    }

    this.lifecycleState = 'STOPPING';
    const targetChild = this.child;
    const pid = targetChild.pid;
    this.emitLog('system', `⏹️ [${this.account.username}] Đang dừng tiến trình bot (PID: ${pid})...`);

    try {
      if (process.platform === 'win32' && pid) {
        execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
      } else if (pid) {
        // Unix/Linux: Try graceful SIGTERM to process group first
        try {
          process.kill(-pid, 'SIGTERM');
        } catch (e) {
          try { targetChild.kill('SIGTERM'); } catch (err) {}
        }
        // Forceful fallback with SIGKILL after 2500ms if still alive
        setTimeout(() => {
          try {
            if (process.kill(-pid, 0)) {
              process.kill(-pid, 'SIGKILL');
            }
          } catch (e) {
            try { targetChild.kill('SIGKILL'); } catch (err) {}
          }
        }, 2500);
      }
    } catch (e) {
      try {
        targetChild.kill('SIGKILL');
      } catch (err) {}
    }

    if (this.child === targetChild) {
      this.child = null;
      this.startTime = null;
      this.lifecycleState = 'STOPPED';
    }

    if (this.account) {
      this.account.lastAutoType = null;
    }
    this.autoState = { isRunning: false, autoType: null, subTask: null, status: 'stopped', message: '' };
    if (!preserveTargetState && this.accountState?.state !== 'target_reached') {
      this.accountState = { state: 'idle', message: 'Đã dừng', isError: false, isMaintenance: false };
    }
    return true;
  }

  getStatus() {
    const isRunning = Boolean(this.child && !this.child.killed && this.child.exitCode === null && this.lifecycleState === 'RUNNING');
    const sessionAnchor = this.sessionStartedAt || this.startTime;
    let uptimeSeconds = 0;
    if (isRunning && sessionAnchor) {
      uptimeSeconds = Math.max(0, Math.floor((Date.now() - sessionAnchor) / 1000));
    }

    return {
      accountId: this.account.id,
      userId: this.account?.userId || null,
      username: this.account.username,
      serverId: this.account.serverId,
      serverName: this.account.serverName,
      fileId: this.account.fileId,
      running: isRunning,
      pid: this.child ? this.child.pid : null,
      sessionStartedAt: isRunning ? sessionAnchor : null,
      startTime: this.startTime,
      uptimeSeconds,
      restartAttempts: this.restartAttempts,
      usingDirectIp: Boolean(this.usingDirectIp),
      accountState: isRunning ? this.accountState : { state: 'offline', message: 'Đang tắt', isError: false, isMaintenance: false },
      autoState: isRunning ? this.autoState : { isRunning: false, autoType: null, status: 'idle', message: '' },
      eventState: isRunning ? this.eventState : null,
      stats: this.playerStats || {
        coins: 0,
        gold: 0,
        lockedGold: 0,
        targetCoins: 0,
        earnedCoins: 0,
        collectedHearts: 0,
        startedAt: '--',
        expiresAt: 'Vĩnh viễn'
      }
    };
  }

  getFriendlyName(type) {
    if (type === 'diamond' || type === 'kc') return 'Auto Kim Cương';
    if (type === 'fish' || type === 'cc') return 'Auto Câu Cá';
    if (type === 'farm') return 'Auto Farm';
    if (type === 'sell_ore' || type === 'banda' || type === 'stone' || type === 'bd') return 'Auto Bán Đá';
    if (type === 'tai_xiu') return 'Auto Tài Xỉu';
    if (type === 'baby') return 'Auto Chăm Em Bé';
    if (type === 'event' || type === 'sk') return 'Auto Sự Kiện';
    return 'Auto';
  }

  triggerAuto(autoType = 'farm', action = 'start') {
    if (this.child && this.child.stdin && !this.child.stdin.destroyed) {
      try {
        const validAutoTypes = ['farm', 'diamond', 'kc', 'fish', 'cau_ca', 'cc', 'sell_ore', 'banda', 'stone', 'bd', 'event', 'sk', 'all'];
        autoType = String(autoType || '').trim().toLowerCase();
        action = String(action || '').trim().toLowerCase();
        if (!validAutoTypes.includes(autoType) && validAutoTypes.includes(action)) {
          autoType = action;
          action = 'start';
        }
        if (!validAutoTypes.includes(autoType) || /[\r\n\0]/.test(autoType) || (action !== 'start' && action !== 'stop')) {
          this.emitLog('error', `🛑 [${this.account.username}] Bị chặn: Lệnh auto không hợp lệ!`);
          return false;
        }

        if (action === 'start') {
          // BẢO MẬT TẬNG TIẾN TRÌNH (DEFENSE IN DEPTH): Chặn can thiệp tính năng ngoài gói thuê
          if (this.account.rentalPlan) {
            let allowed = this.account.allowedFeatures;
            if (!allowed || !Array.isArray(allowed)) {
              if (this.account.rentalPlan === 'FULL') allowed = ['farm', 'fish', 'diamond', 'sellOre', 'upThue'];
              else if (this.account.rentalPlan === 'FISH') allowed = ['fish', 'upThue'];
              else allowed = ['farm', 'upThue'];
            }
            const featMap = {
              farm: 'farm',
              diamond: 'diamond', kc: 'diamond',
              fish: 'fish', cau_ca: 'fish', cc: 'fish',
              sell_ore: 'sellOre', banda: 'sellOre', stone: 'sellOre', bd: 'sellOre'
            };

            if (autoType === 'all') {
              if (!allowed.includes('farm') || !allowed.includes('fish') || !allowed.includes('diamond')) {
                this.emitLog('error', `🛑 [${this.account.username}] Bị chặn: Gói [${this.account.rentalPlan}] không hỗ trợ chạy All Auto!`);
                return false;
              }
            } else if (autoType === 'event' || autoType === 'sk') {
              if (!allowed.includes('diamond') && this.account.rentalPlan !== 'FULL') {
                this.emitLog('error', `🛑 [${this.account.username}] Bị chặn: Gói [${this.account.rentalPlan}] không hỗ trợ Auto Sự Kiện!`);
                return false;
              }
            } else {
              const needed = featMap[autoType];
              if (!needed || !allowed.includes(needed)) {
                this.emitLog('error', `🛑 [${this.account.username}] Bị chặn: Gói [${this.account.rentalPlan}] không có tính năng [${this.getFriendlyName(autoType)}]!`);
                return false;
              }
            }
          }

          // Kiểm tra xem có phải bật Subtask (Farm / Bán Đá) khi Auto lớn (KC / Câu Cá) đang chạy không
          const isParentRunning = this.autoState && this.autoState.isRunning && (this.autoState.autoType === 'diamond' || this.autoState.autoType === 'kc' || this.autoState.autoType === 'fish');
          const isTargetSubTask = (autoType === 'farm' || autoType === 'sell_ore' || autoType === 'banda' || autoType === 'stone' || autoType === 'bd');

          if (autoType === 'farm' && this.account.farmSettings) {
            const jsonStr = JSON.stringify(this.account.farmSettings);
            this.child.stdin.write(`FARM_SETTINGS ${jsonStr}\n`);
          } else if (autoType === 'diamond' && this.account.diamondSettings) {
            const jsonStr = JSON.stringify(this.account.diamondSettings);
            this.child.stdin.write(`DIAMOND_SETTINGS ${jsonStr}\n`);
          } else if (autoType === 'fish' && this.account.fishSettings) {
            const jsonStr = JSON.stringify(this.account.fishSettings);
            this.child.stdin.write(`FISH_SETTINGS ${jsonStr}\n`);
          } else if ((autoType === 'sell_ore' || autoType === 'banda' || autoType === 'stone') && this.account.sellOreSettings) {
            const jsonStr = JSON.stringify(this.account.sellOreSettings);
            this.child.stdin.write(`SELL_ORE_SETTINGS ${jsonStr}\n`);
          }
          this.child.stdin.write(`START_AUTO ${autoType}\n`);

          const friendlyName = this.getFriendlyName(autoType);
          const isOnline = Boolean(this.accountState && this.accountState.state === 'online');

          if (isParentRunning && isTargetSubTask) {
            this.autoState = {
              ...this.autoState,
              subTask: autoType,
              status: isOnline ? 'running' : 'pending',
              message: isOnline
                ? `Đang tạm chuyển sang ${friendlyName} (từ ${this.getFriendlyName(this.autoState.autoType)})...`
                : `Đang chờ vào game để chạy ${friendlyName}...`
            };
          } else {
            this.account.lastAutoType = autoType;
            this.autoState = {
              isRunning: true,
              autoType,
              subTask: null,
              status: isOnline ? 'running' : 'pending',
              message: isOnline ? `Đang chạy ${friendlyName}...` : `Đang chờ vào game để chạy ${friendlyName}...`
            };
          }
        } else if (action === 'stop') {
          this.child.stdin.write(`STOP_AUTO ${autoType}\n`);
          if (autoType === 'all' || !this.autoState?.subTask || this.autoState?.autoType === autoType) {
            this.account.lastAutoType = null;
          }

          // Nếu chỉ dừng subtask khi auto lớn đang chạy -> quay lại auto lớn, không tắt tiến trình auto!
          if (this.autoState && this.autoState.isRunning && this.autoState.subTask &&
            (this.autoState.subTask === autoType || (autoType === 'farm' && this.autoState.subTask === 'farm') ||
              ((autoType === 'sell_ore' || autoType === 'banda' || autoType === 'stone' || autoType === 'bd') &&
                (this.autoState.subTask === 'sell_ore' || this.autoState.subTask === 'banda' || this.autoState.subTask === 'stone' || this.autoState.subTask === 'bd')))) {
            this.autoState.subTask = null;
            this.autoState.message = `Đang tiếp tục chạy ${this.getFriendlyName(this.autoState.autoType)}...`;
            this.emit('auto-status', { accountId: this.account.id, autoState: this.autoState });
            return true;
          }

          // Dừng toàn bộ
          this.account.lastAutoType = null;
          this.autoState = {
            isRunning: false,
            autoType: null,
            subTask: null,
            status: 'stopped',
            message: 'Đã dừng Auto'
          };
          if (this.autoResetTimer) clearTimeout(this.autoResetTimer);
          this.autoResetTimer = setTimeout(() => {
            this.autoState = {
              isRunning: false,
              autoType: null,
              subTask: null,
              status: 'idle',
              message: ''
            };
            this.emit('auto-status', { accountId: this.account.id, autoState: this.autoState });
          }, 4000);
        }
        this.emit('auto-status', { accountId: this.account.id, autoState: this.autoState });
        return true;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  applySetup(targetCoins, upDays) {
    this.account.targetCoins = targetCoins;
    this.account.upDays = upDays;
    if (this.child && this.child.stdin && !this.child.stdin.destroyed) {
      try {
        this.child.stdin.write(`SETUP ${targetCoins || 0} ${upDays || 0}\n`);
        return true;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  applyFarmSettings(farmSettings) {
    if (!farmSettings) return false;
    this.account.farmSettings = {
      ...(this.account.farmSettings || {}),
      ...farmSettings
    };
    if (this.child && this.child.stdin && !this.child.stdin.destroyed) {
      try {
        const jsonStr = JSON.stringify(this.account.farmSettings);
        this.child.stdin.write(`FARM_SETTINGS ${jsonStr}\n`);
        return true;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  applyDiamondSettings(diamondSettings) {
    if (!diamondSettings) return false;
    this.account.diamondSettings = {
      ...(this.account.diamondSettings || {}),
      ...diamondSettings
    };
    if (this.child && this.child.stdin && !this.child.stdin.destroyed) {
      try {
        const jsonStr = JSON.stringify(this.account.diamondSettings);
        this.child.stdin.write(`DIAMOND_SETTINGS ${jsonStr}\n`);
        return true;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  applyFishSettings(fishSettings) {
    if (!fishSettings) return false;
    this.account.fishSettings = {
      ...(this.account.fishSettings || {}),
      ...fishSettings
    };
    if (this.child && this.child.stdin && !this.child.stdin.destroyed) {
      try {
        const jsonStr = JSON.stringify(this.account.fishSettings);
        this.child.stdin.write(`FISH_SETTINGS ${jsonStr}\n`);
        return true;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  applySellOreSettings(sellOreSettings) {
    if (!sellOreSettings) return false;
    this.account.sellOreSettings = {
      ...(this.account.sellOreSettings || {}),
      ...sellOreSettings
    };
    if (this.child && this.child.stdin && !this.child.stdin.destroyed) {
      try {
        const jsonStr = JSON.stringify(this.account.sellOreSettings);
        this.child.stdin.write(`SELL_ORE_SETTINGS ${jsonStr}\n`);
        return true;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  resetData() {
    this.account.targetCoins = 0;
    this.account.upDays = 0;
    this.playerStats.targetCoins = 0;
    this.playerStats.earnedCoins = 0;
    this.playerStats.collectedHearts = 0;
    this.playerStats.expiresAt = 'Vĩnh viễn';

    if (this.child && this.child.stdin && !this.child.stdin.destroyed) {
      try {
        this.child.stdin.write('RESET_DATA\n');
      } catch (e) { }
    }
    this.emit('stats', { accountId: this.account.id, stats: this.playerStats });
    return true;
  }
}

module.exports = SingleBotProcess;
