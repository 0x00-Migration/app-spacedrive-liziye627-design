const http = require('node:http');
let attempts = 0;
function check() {
  const request = http.request({
    socketPath: '/tmp/sockets/3000.sock',
    path: process.env.HEALTH_PATH || '/api/dopame/health',
    headers: { Host: 'acde.local' },
  }, (response) => {
    let body = '';
    response.on('data', (chunk) => { body += chunk; });
    response.on('end', () => {
      if (response.statusCode === 200) {
        try {
          const data = JSON.parse(body);
          if (data.ready) process.exit(0);
        } catch {}
      }
      retry();
    });
  });
  request.on('error', retry);
  request.end();
}
function retry() {
  if (++attempts > 1200) process.exit(1);
  setTimeout(check, 500);
}
check();
