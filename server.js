// Невеликий сервер без залежностей: віддає сторінку застосунку і перенаправляє запити
// /api/config до емулятора. Так браузер звертається до API з того самого джерела (origin),
// і не потрібні CORS-заголовки з боку емулятора. WebSocket браузер відкриває напряму
// (ws://localhost:21700) — на нього обмеження CORS не поширюються.

import { createServer, request } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT ?? 8080);
const RADAR_HTTP = process.env.RADAR_HTTP ?? 'http://localhost:21700';
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/** Перенаправляє GET/PUT /api/config → RADAR_HTTP/config і повертає відповідь як є. */
function proxyConfig(req, res) {
  const target = new URL('/config', RADAR_HTTP);
  const upstream = request(
    target,
    { method: req.method, headers: { 'content-type': req.headers['content-type'] ?? 'application/json' } },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, {
        'content-type': upstreamRes.headers['content-type'] ?? 'application/json',
      });
      upstreamRes.pipe(res);
    },
  );
  upstream.on('error', () => {
    res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: `Емулятор недоступний за адресою ${RADAR_HTTP}. Чи запущено Docker-контейнер?` }));
  });
  req.pipe(upstream);
}

async function serveStatic(req, res) {
  const path = new URL(req.url, 'http://x').pathname;
  const file = normalize(join(PUBLIC_DIR, path === '/' ? 'index.html' : path));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Не знайдено');
  }
}

createServer((req, res) => {
  if (req.url.startsWith('/api/config')) proxyConfig(req, res);
  else serveStatic(req, res);
}).listen(PORT, () => {
  console.log(`Застосунок: http://localhost:${PORT}`);
  console.log(`API емулятора: ${RADAR_HTTP}/config (через /api/config)`);
});
