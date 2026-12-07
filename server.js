/**
 * Server Entrypoint
 * Delegates execution to modular HttpServer in src/interfaces/http/HttpServer.js
 */
if (!process.env.UV_THREADPOOL_SIZE) {
  process.env.UV_THREADPOOL_SIZE = '2';
}
require('./config');
const HttpServer = require('./src/interfaces/http/HttpServer');

const app = new HttpServer();
app.start();

let shuttingDown = false;
const gracefulShutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`🛑 [Server] Nhận tín hiệu ${signal}, đang dừng gọn các tiến trình bot cục bộ...`);
  const forceTimer = setTimeout(() => {
    process.exit(0);
  }, 5000);
  if (forceTimer.unref) forceTimer.unref();

  try {
    if (app.multiBotManager && typeof app.multiBotManager.detachAndStopLocalProcessesForRestart === 'function') {
      await app.multiBotManager.detachAndStopLocalProcessesForRestart(2000);
    }
    await app.stop();
  } catch (e) {}
  process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

module.exports = app;
