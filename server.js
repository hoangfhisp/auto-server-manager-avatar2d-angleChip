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

module.exports = app;
