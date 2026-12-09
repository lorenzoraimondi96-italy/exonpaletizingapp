'use strict';
/** Mini router HTTP senza dipendenze + file statici */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2', '.bin': 'application/octet-stream', '.webp': 'image/webp',
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

class Router {
  constructor() { this.routes = []; }
  add(method, pattern, handler) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    this.routes.push({ method, re, keys, handler });
  }
  get(p, h) { this.add('GET', p, h); }
  post(p, h) { this.add('POST', p, h); }
  put(p, h) { this.add('PUT', p, h); }
  del(p, h) { this.add('DELETE', p, h); }
  match(method, pathname) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(pathname);
      if (m) {
        const params = {};
        r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
        return { handler: r.handler, params };
      }
    }
    return null;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 5 * 1024 * 1024) { reject(new HttpError(413, 'Richiesta troppo grande')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(new HttpError(400, 'JSON non valido')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(body);
}

/** File serviti fuori da public (stesso codice usato da server e HMI) */
const SHARED = {
  '/kinematics.js': path.join(__dirname, '..', 'core', 'kinematics.js'),
};
// file grandi che non cambiano tra una versione e l'altra: il teach pendant li tiene in cache
const LONG_CACHE = /^\/(vendor|models|fonts|img)\//;

function createServer(router, publicDir) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    // CORS: l'HMI può essere aperta anche dalla pagina AddOn nella JAKA App
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

    if (url.pathname.startsWith('/api/')) {
      const m = router.match(req.method, url.pathname);
      if (!m) return sendJson(res, 404, { error: 'API non trovata' });
      try {
        const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req);
        const out = await m.handler({ params: m.params, query: Object.fromEntries(url.searchParams), body, req, res });
        if (out === undefined) return; // la handler ha già risposto (es. SSE, download)
        sendJson(res, 200, out);
      } catch (e) {
        const status = e.status || 500;
        if (status >= 500) console.error('[http]', e);
        sendJson(res, status, { error: e.message });
      }
      return;
    }

    // file statici
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = SHARED[rel] || path.normalize(path.join(publicDir, rel));
    if (!SHARED[rel] && !file.startsWith(publicDir)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': MIME['.txt'] }); return res.end('Non trovato'); }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': LONG_CACHE.test(rel) ? 'public, max-age=86400' : 'no-cache',
      });
      res.end(data);
    });
  });
}

module.exports = { Router, createServer, HttpError, sendJson };
