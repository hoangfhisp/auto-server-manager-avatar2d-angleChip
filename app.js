// Entry point cho cPanel Setup Node.js App
if (!process.env.UV_THREADPOOL_SIZE) {
  process.env.UV_THREADPOOL_SIZE = '2';
}
require('./config');
require('./server.js');
