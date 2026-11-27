const http = require('node:http');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { createStaticServer } = require('../../electron/static-server.cjs');

const ROOT = path.resolve(__dirname, '../..');
function startTestServer(options = {}) {
  const server = createStaticServer(ROOT, options);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve({
        server,
        port: server.address().port,
        baseUrl: `http://127.0.0.1:${server.address().port}`
      });
    });
  });
}

function stopTestServer(server) {
  return new Promise((resolve) => {
    if (!server) {
      resolve();
      return;
    }
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    server.close(() => resolve());
  });
}

function rawHttpRequest(port, method, reqPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks)
          });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('静态服务只暴露运行时必需资源并拦截越权方法与路径', async () => {
  const { server, port, baseUrl } = await startTestServer();
  try {
    for (const allowedPath of [
      '/',
      '/index.html',
      '/src/css/style.css',
      '/src/js/bundle.js',
      '/vendor/jszip.min.js',
      '/LICENSE',
      '/THIRD_PARTY_NOTICES.md',
      '/assets/favicon.svg'
    ]) {
      const res = await fetch(`${baseUrl}${allowedPath}`);
      expect(res.status, `expected 200 for ${allowedPath}`).toBe(200);
    }

    for (const blockedPath of [
      '/package.json',
      '/electron/main.cjs',
      '/tools/static-server.cjs',
      '/src/js/core/state.js',
      '/vendor/private.bin',
      '/../package.json',
      '/%2e%2e/package.json'
    ]) {
      const res = await rawHttpRequest(port, 'GET', blockedPath, {
        Host: `127.0.0.1:${port}`
      });
      expect(res.statusCode, `expected 403 for ${blockedPath}`).toBe(403);
    }

    const postStatic = await rawHttpRequest(port, 'POST', '/index.html', {
      Host: `127.0.0.1:${port}`
    });
    expect(postStatic.statusCode).toBe(405);
    expect(postStatic.headers.allow).toBe('GET, HEAD');

    const headStatic = await rawHttpRequest(port, 'HEAD', '/index.html', {
      Host: `127.0.0.1:${port}`
    });
    expect(headStatic.statusCode).toBe(200);
    expect(headStatic.body.length).toBe(0);
  } finally {
    await stopTestServer(server);
  }
});
