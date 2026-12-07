# Production Deployment & Environment Guide

> Step-by-step operations manual for deploying Avatar Multi-Bot Manager across cPanel Hosting, Linux VPS (Ubuntu/Debian), and Windows local development.

---

## 1. Platform Comparison & Architecture

| Platform | Process Manager | Java Runtime | Persistence Mechanism | Typical Use Case |
| :--- | :--- | :--- | :--- | :--- |
| **cPanel Shared/Cloud** | Phusion Passenger | Portable OpenJDK 8 (No root) | Continuous HTTP Listener | Low-cost 24/7 web hosting |
| **Linux VPS (Ubuntu/Debian)** | Systemd / PM2 | System OpenJDK 8 | Native System Daemon | Enterprise multi-bot farm |
| **Android (Termux Native)** | `termux-services` (`runit`) | System OpenJDK 17 (ARM32) | `runsvdir` + `termux-wake-lock` | Portable 24/7 low-power mobile server |
| **Windows Workstation** | Node CLI / Terminal | Installed JDK 8+ | Developer Terminal | Local mod testing & development |

---

## 2. Deploying on cPanel via "Setup Node.js App"

cPanel's **Setup Node.js App** (powered by CloudLinux and Phusion Passenger) allows hosting Node.js applications on shared and reseller hosting without root privileges.

### Step 1: Upload Source Code
1. Exclude `node_modules/`, `.git/`, and local temporary files.
2. Compress the project folder into a `.zip` archive (e.g. `avatar-bot.zip`).
3. In cPanel $\rightarrow$ Open **File Manager** $\rightarrow$ Upload and extract into your application directory (e.g., `/home/username/avatar-bot`).

### Step 2: Configure Application in cPanel
1. Navigate to **Software** $\rightarrow$ **Setup Node.js App**.
2. Click **Create Application**:
   * **Node.js version**: Select `18.x`, `20.x`, or higher.
   * **Application mode**: `Production`.
   * **Application root**: `avatar-bot`.
   * **Application URL**: Select your domain or subdomain (e.g., `bot.yourdomain.com`).
   * **Application startup file**: `app.js` *(Crucial: Phusion Passenger loads `app.js`)*.
3. Click **Create**.

### Step 3: Install Dependencies
Click **Run NPM Install** in the cPanel Node.js interface, or enter the virtual environment via SSH:
```bash
source /home/username/nodevenv/avatar-bot/20/bin/activate
cd /home/username/avatar-bot
npm install --omit=dev
```

### Step 4: Portable OpenJDK 8 Setup (Zero Root Required)
If the hosting server does not have Java 8 installed globally, install a standalone user-space OpenJDK 8 into `jre/` (or let `JreManager` download it automatically):

```bash
# In your project root on cPanel terminal:
mkdir -p jre && cd jre
wget https://github.com/adoptium/temurin8-binaries/releases/download/jdk8u402-b06/OpenJDK8U-jre_x64_linux_hotspot_8u402b06.tar.gz
tar -xzf OpenJDK8U-jre_x64_linux_hotspot_8u402b06.tar.gz --strip-components=1
rm OpenJDK8U-jre_x64_linux_hotspot_8u402b06.tar.gz
```

Set the path in `.env.production`:
```env
JAVA_HOME=/home/username/avatar-bot/.jre
```

---

## 3. Deploying on Linux VPS (Ubuntu 22.04 / Debian 12)

### Step 1: System Prerequisites
```bash
sudo apt update && sudo apt install -y curl git openjdk-8-jre-headless xvfb
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

### Step 2: Clone & Configure
```bash
cd /opt
git clone https://github.com/hoangfhisp/auto-server-manager-avatar2d-angleChip.git avatar-bot
cd avatar-bot
npm install --omit=dev
cp .env.example .env.production
nano .env.production
```

### Step 3: Systemd Daemon Configuration
Create a service definition at `/etc/systemd/system/avatar-bot.service`:

```ini
[Unit]
Description=Avatar Multi-Bot Manager & Automation Platform
After=network.target mysql.service

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/avatar-bot
Environment=NODE_ENV=production
Environment=UV_THREADPOOL_SIZE=2
Environment=MALLOC_ARENA_MAX=2
Environment=SINGLE_WORKER_MODE=true
ExecStart=/usr/bin/node --v8-pool-size=1 --max-old-space-size=192 server.js
Restart=always
RestartSec=5
LimitNOFILE=65535
LimitNPROC=4096

[Install]
WantedBy=multi-user.target
```

Enable and start the service:
```bash
sudo systemctl daemon-reload
sudo systemctl enable avatar-bot
sudo systemctl start avatar-bot
sudo systemctl status avatar-bot
```

---

## 3.5. Deploying on Android via Termux (Non-Root + `termux-services` + Cloudflare Tunnel)

Android devices (e.g., ARM32 `armeabi-v7a` phones) can run the full Node.js + MariaDB + OpenJDK 17 stack 24/7 without root using Termux, `termux-services` (`runit`), and Cloudflare Tunnel.

> [!IMPORTANT]
> **Official Termux Downloads & Documentation (Do NOT use Google Play Store):**
> * [Termux Official Website](https://termux.dev/) · [Termux on F-Droid (Recommended)](https://f-droid.org/packages/com.termux/) · [Termux GitHub Releases](https://github.com/termux/termux-app/releases) · [Termux Wiki](https://wiki.termux.com/wiki/Main_Page)

### Step 1: Required Android / MIUI Permissions & OS Settings

Before installing packages, grant the following permissions so Android/MIUI does not suspend background daemons when the screen turns off or USB is unplugged:

| Permission / Setting | Purpose | Reference |
| :--- | :--- | :--- |
| **Battery Optimization → Unrestricted / No restrictions** | Prevents Android Doze from killing `node`, `cloudflared`, or `mariadbd` on battery | Android App Info → Battery |
| **WakeLock (`termux-wake-lock`)** | Keeps CPU & Wi-Fi awake while screen is off | [Termux WakeLock Wiki](https://wiki.termux.com/wiki/Termux-wake-lock) |
| **Notifications (Android 13+)** | Required for the persistent Termux foreground service & **Acquire wakelock** button | Android App Info → Notifications |
| **Autostart & Recents Lock (MIUI / ColorOS / OneUI)** | Prevents vendor OEM task cleaners from sweeping Termux | App Info → Autostart; lock Termux in Recents |
| **Storage (`termux-setup-storage`)** *(Optional)* | Needed only if copying `.jar` files or backups from `/sdcard/Download` | [Termux Storage Wiki](https://wiki.termux.com/wiki/Internal_and_external_storage) |
| **Phantom Process Killer** *(Android 12–14)* | Disable child-process limits if running multiple Java bots (`Developer Options → Disable child process restrictions` or `max_phantom_processes=2147483647`) | [Termux Android 12+ Guide](https://github.com/termux/termux-app#android-12-phantom-process-killer) |

### Step 2: Install Runtime Packages & Activate `termux-services`

```bash
pkg update -y && pkg upgrade -y
pkg install -y git nodejs openjdk-17 mariadb cloudflared termux-services openssh
```

* `nodejs` & `openjdk-17`: Runs the Node.js supervisor and headless Java bot processes.
* `mariadb`: Local MySQL-compatible database.
* `cloudflared`: Exposes `http://127.0.0.1:3001` over HTTPS without port forwarding ([Cloudflare Tunnel Docs](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)).
* `termux-services`: Provides `runit` (`runsvdir` / `sv`) to keep services alive independently of USB/ADB ([Termux-services Wiki](https://wiki.termux.com/wiki/Termux-services)).

> **Important:** After installing `termux-services`, **force-close and reopen the Termux app once** so `runsvdir` starts supervising `$PREFIX/var/service`.

### Step 3: Initialize MariaDB & Create Database

```bash
mariadb-install-db
sv-enable mysqld
sv up mysqld
mariadb -u root -e "CREATE DATABASE IF NOT EXISTS avatar_2d_bot_manager CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
```

### Step 4: Clone Repository, Configure `.env.production` & Compile Java Engine

```bash
mkdir -p ~/deploy/autos ~/logs
cd ~/deploy/autos
git clone https://github.com/hoangfhisp/auto-server-manager-avatar2d-angleChip.git
cd auto-server-manager-avatar2d-angleChip
npm install
cp .env.example .env.production
# Edit .env.production: set NODE_ENV=production, PORT=3001, DB_*, APP_SECRET, JWT_SECRET,
# SINGLE_WORKER_MODE=true, and CORS_ALLOWED_ORIGINS=https://your-domain.trycloudflare.com
node java-engine/build.js
```

### Step 5: Register Persistent Services (`avatar-bot` & `cloudflared`) under `runit`

> [!WARNING]
> Do **not** start `node` via `adb shell` (even with `nohup`). Processes spawned from `adbd` are grouped under the USB ADB cgroup and will be killed when the USB cable is unplugged, causing `502 Bad Gateway` on Cloudflare Tunnel. Always supervise `node` under Termux `runsvdir`.

```bash
mkdir -p $PREFIX/var/service/avatar-bot
cat << 'EOF' > $PREFIX/var/service/avatar-bot/run
#!/data/data/com.termux/files/usr/bin/sh
export PREFIX=/data/data/com.termux/files/usr
export HOME=/data/data/com.termux/files/home
export PATH=$PREFIX/bin:$PATH
export NODE_ENV=production
export SINGLE_WORKER_MODE=true
mkdir -p "$HOME/logs"
cd "$HOME/deploy/autos/auto-server-manager-avatar2d-angleChip" || exit 1
exec node --v8-pool-size=1 --max-old-space-size=192 server.js >> "$HOME/logs/avatar-bot.log" 2>&1
EOF
chmod 700 $PREFIX/var/service/avatar-bot/run
sv-enable avatar-bot
```

To expose `http://127.0.0.1:3001` over HTTPS via Cloudflare Tunnel under `runit` (`$PREFIX/var/service/cloudflared/run`), choose one of the two options below:

#### Option A — Free Temporary Domain (Quick Tunnel `trycloudflare.com`)
Suitable for quick testing (the URL changes every time `cloudflared` restarts):
```bash
mkdir -p $PREFIX/var/service/cloudflared
cat << 'EOF' > $PREFIX/var/service/cloudflared/run
#!/data/data/com.termux/files/usr/bin/sh
# Use --protocol http2 for smoother SSE/WebSocket streaming (avoids QUIC UDP pacing delays)
exec cloudflared tunnel --protocol http2 --url http://127.0.0.1:3001 2>&1
EOF
chmod 700 $PREFIX/var/service/cloudflared/run
sv-enable cloudflared
```

#### Option B — Custom Domain (Cloudflare Named Tunnel — Recommended for Production)
If you own a domain (e.g. `yourdomain.com`) managed on Cloudflare DNS:
1. In **Cloudflare Zero Trust Dashboard → Networks → Tunnels**, create a new **Cloudflared** tunnel and copy the `<TUNNEL_TOKEN>`.
2. Under **Public Hostname**, add `yourdomain.com` (or `bot.yourdomain.com`) pointing to Service `HTTP` → `127.0.0.1:3001`.
3. Register `$PREFIX/var/service/cloudflared/run` on Termux (never commit `<TUNNEL_TOKEN>` to git):
```bash
mkdir -p $PREFIX/var/service/cloudflared
cat << 'EOF' > $PREFIX/var/service/cloudflared/run
#!/data/data/com.termux/files/usr/bin/sh
exec cloudflared tunnel --protocol http2 run --token "<YOUR_TUNNEL_TOKEN>" 2>&1
EOF
chmod 700 $PREFIX/var/service/cloudflared/run
sv-enable cloudflared
```
4. Update `CORS_ALLOWED_ORIGINS=https://yourdomain.com` in `.env.production` and run `sv restart avatar-bot`.

### Step 6: Daily Management, Logs & Update Workflow

* **Service control** (run inside Termux or SSH): `sv status avatar-bot`, `sv restart avatar-bot`, `sv down avatar-bot`, `sv up avatar-bot`.
* **View logs**: `tail -f ~/logs/avatar-bot.log`.
* **Update code**: `cd ~/deploy/autos/auto-server-manager-avatar2d-angleChip && git pull && node java-engine/build.js && sv restart avatar-bot`.
* **Keep awake on battery**: Run `termux-wake-lock` once per Termux session.
* **Wi-Fi Stability (Recommended)**: Assign a **Static IP** (e.g. `192.168.1.55/24`, Gateway `192.168.1.1`) in Android Wi-Fi settings to prevent periodic router DHCP lease drops (`CMD_IP_CONFIGURATION_LOST`).

---

## 4. JVM Memory & Process Tuning for Constrained Environments

When running dozens of Java processes under CloudLinux LVE or VPS memory limits, untuned JVM instances will quickly consume all physical RAM and trigger the OS killer or `spawn EAGAIN` errors.

> [!TIP]
> **Recommended Production JVM Flags:**  
> The system automatically applies low-footprint, multi-JDK (`OpenJDK 8 / 11 / 17`) flags via `SingleBotProcess.js`:
> ```bash
> -XX:+IgnoreUnrecognizedVMOptions -Xms8M -Xmx64M -Xss160k -XX:+UseSerialGC \
> -XX:MetaspaceSize=10M -XX:MaxMetaspaceSize=28M -XX:CompressedClassSpaceSize=8M \
> -XX:MinHeapFreeRatio=10 -XX:MaxHeapFreeRatio=25 -XX:-UsePerfData \
> -XX:ActiveProcessorCount=1 -XX:TieredStopAtLevel=1 -XX:CICompilerCount=1 \
> -XX:InitialCodeCacheSize=1M -XX:ReservedCodeCacheSize=4M -Djava.awt.headless=true
> ```
> * `-Xms8M -Xmx64M` + `Min/MaxHeapFreeRatio=10/25`: Keeps per-bot RSS ~35–55MB and returns unused heap to the OS after login.
> * `-XX:CompressedClassSpaceSize=8M` & `MALLOC_ARENA_MAX=2`: Eliminates the ~1GB default HotSpot virtual memory reservation and glibc arena bloat on multi-core cPanel/VPS hosts.
> * `-XX:+UseSerialGC -XX:ActiveProcessorCount=1 -XX:CICompilerCount=1`: Minimizes GC/JIT threads. Set `BOT_ULTRA_LOW_THREADS=true` in `.env` on strict cPanel NPROC limits to enable `-Xint` (cuts the JIT compiler thread completely).
> * **Cross-JDK Reflection & IPv4 Flags**: `SingleBotProcess.js` automatically passes `-Dsun.reflect.inflationThreshold=2147483647` (keeps reflection on JNI native accessors across OpenJDK 8/17/21 so `MIDletClassLoader` never fails with `NoClassDefFoundError: jdk/internal/reflect/MethodAccessorImpl`), `-Djava.net.preferIPv4Stack=true`, and `-Djava.net.preferIPv6Addresses=false`.
> * **Android ARM32 Profile (`process.platform === 'android'`)**: Automatically adjusts to `-Xms16M`, `-Xss256k`, `-XX:ReservedCodeCacheSize=24M`, and omits `-client` / `-XX:ActiveProcessorCount=1` / strict metaspace caps to avoid ARM32 OpenJDK 17 startup and socket-tick stalls, while leaving Linux x64 cPanel OpenJDK 8 flags untouched.

---

## 5. Reverse Proxy Configuration for Real-time SSE

When running behind Nginx or LiteSpeed, you must disable response buffering for the Server-Sent Events stream. Otherwise, terminal logs and payment alerts will be held in proxy buffers and never reach the browser in real time.

### Nginx Configuration

```nginx
server {
    server_name bot.yourdomain.com;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Dedicated SSE Route: Disable all buffering
    location /api/events {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Connection '';
        proxy_buffering off;
        proxy_cache off;
        chunked_transfer_encoding off;
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }
}
```

### LiteSpeed / cPanel `.htaccess`

On cPanel hosting with LiteSpeed Web Server, add the following to your public root `.htaccess`:

```apache
<IfModule mod_rewrite.c>
    RewriteEngine On
    # Disable LiteSpeed output buffering on SSE stream
    RewriteRule ^api/events$ - [E=no-gzip:1]
</IfModule>
```

---

## 6. Comprehensive Environment Variable Matrix (`.env`)

| Variable | Type | Default Value | Required | Description |
| :--- | :--- | :--- | :--- | :--- |
| `NODE_ENV` | `string` | `development` | Yes | Runtime environment (`development` / `production`) |
| `PORT` | `number` | `3001` | Yes | HTTP port listener |
| `DB_HOST` | `string` | `localhost` | Yes | MySQL server hostname or IP |
| `DB_PORT` | `number` | `3306` | Yes | MySQL port |
| `DB_USER` | `string` | `root` | Yes | MySQL username |
| `DB_PASSWORD` | `string` | `""` | Yes | MySQL password |
| `DB_NAME` | `string` | `avatar_2d_bot_manager` | Yes | Target database name |
| `DB_CONNECTION_LIMIT` | `number` | `6` | No | Connection pool capacity (`maxIdle: 2`, `idleTimeout: 60s`) |
| `DEFAULT_MAX_MEMORY` | `number` | `64` | No | Max JVM heap (`-Xmx`) per bot process in MB |
| `UV_THREADPOOL_SIZE` | `number` | `2` | No | Node.js libuv I/O thread pool size |
| `MALLOC_ARENA_MAX` | `number` | `2` | No | Limits Linux glibc memory arenas across cPanel/VPS |
| `BOT_ULTRA_LOW_THREADS` | `boolean` | `false` | No | Enables `-Xint` on bot JVMs to eliminate JIT threads on strict NPROC hosts |
| `SINGLE_WORKER_MODE` | `boolean` | `false` | No | Disables disk IPC file watchers when running a single Node worker (VPS) |
| `APP_SECRET` | `string` | Random 32 chars | Yes | Secret encryption key for tokens & sessions |
| `JWT_SECRET` | `string` | Random 32 chars | Yes | Secret key for signing JWT authorization tokens |
| `JWT_EXPIRES_IN` | `string` | `24h` | No | JWT access token lifespan |
| `JAVA_HOME` | `string` | System Path | No | Custom path to standalone JRE / JDK installation |
| `PAYOS_ENABLED` | `boolean` | `false` | No | Enable payOS 24/7 bank transfer integration |
| `PAYOS_CLIENT_ID` | `string` | `""` | Optional | payOS merchant client identifier |
| `PAYOS_API_KEY` | `string` | `""` | Optional | payOS merchant API key |
| `PAYOS_CHECKSUM_KEY` | `string` | `""` | Optional | payOS HMAC-SHA256 checksum verification key |
| `BANK_NAME` | `string` | `MBBank` | Optional | Beneficiary bank name displayed on payment QR |
| `BANK_ACCOUNT_NUMBER`| `string` | `""` | Optional | Beneficiary bank account number |
| `BANK_ACCOUNT_NAME` | `string` | `""` | Optional | Beneficiary account holder name |
| `PROXY_VN_ENABLED` | `boolean` | `true` | No | Enable on-demand proxy auto-purchase via proxy.vn |
| `PROXY_VN_API_KEY` | `string` | `""` | Optional | API key for authenticating with proxy.vn |
| `CORS_ALLOWED_ORIGINS`| `string` | `*` (Dev) | No | Comma-separated list of allowed origins |


---

## SSE & Environment Notes (Updated)
- SSE endpoint uses `POST /api/events/ticket` followed by `GET /api/events?ticket=<ticket>`.
- `SseEventBus` sends `Content-Encoding: identity`, `X-Accel-Buffering: no`, `res.flushHeaders()`, TCP `setNoDelay(true)`, an initial 2KB incompressible base64 comment padding (`retry: 3000`), and a 15s heartbeat so Cloudflare Tunnel, Nginx, and LiteSpeed flush real-time logs with zero buffering delay.
- `corsMiddleware` and `SseEventBus` normalize trailing slashes in `CORS_ALLOWED_ORIGINS` and allow same-host reverse-proxied origins via `x-forwarded-host` / `host`.
