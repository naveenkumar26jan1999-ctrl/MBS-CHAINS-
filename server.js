'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = parseInt(process.env.PORT || '8080', 10);
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

const CONFIG_PATH = path.join(ROOT, 'firebase-applet-config.json');
const INDEX_PATH = path.join(ROOT, 'index.html');
const BUNDLE_PATH = path.join(ROOT, 'public', 'firebase-bundle.js');

function readPublicConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    return JSON.stringify({
      apiKey: raw.apiKey || '',
      authDomain: raw.authDomain || '',
      projectId: raw.projectId || '',
      storageBucket: raw.storageBucket || '',
      messagingSenderId: raw.messagingSenderId || '',
      appId: raw.appId || '',
      firestoreDatabaseId: raw.firestoreDatabaseId || ''
    });
  } catch {
    return '{}';
  }
}

const CSP_DIRECTIVES = [
  "default-src 'none'",
  "script-src 'self' 'report-sample' https://apis.google.com https://www.gstatic.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.googleusercontent.com",
  "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://*.google.com https://*.gstatic.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://*.firebaseapp.com",
  "frame-src 'self' blob: https://*.firebaseapp.com https://accounts.google.com https://apis.google.com https://www.google.com",
  "child-src 'self' blob: https://*.firebaseapp.com https://accounts.google.com https://apis.google.com https://www.google.com",
  "font-src 'self' data:",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'self'"
];
if (process.env.K_SERVICE) CSP_DIRECTIVES.push('upgrade-insecure-requests');
const CSP = CSP_DIRECTIVES.join('; ');

function setSecurityHeaders(res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=(), browsing-topics=(), accelerometer=(), gyroscope=(), magnetometer=()');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Vary', 'Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site');
  if (process.env.K_SERVICE) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function isBlockedCrossSite(req) {
  const site = req.headers['sec-fetch-site'];
  const mode = req.headers['sec-fetch-mode'];
  const dest = req.headers['sec-fetch-dest'];
  if (!site) return false;
  if (site === 'same-origin' || site === 'none') return false;
  if (site === 'cross-site' && mode === 'navigate' && req.method === 'GET' && !['object', 'embed'].includes(dest)) {
    return false;
  }
  return true;
}

function sendFile(res, filePath, contentType, cacheControl) {
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      setSecurityHeaders(res);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    setSecurityHeaders(res);
    res.setHeader('Content-Type', contentType);
    if (cacheControl) res.setHeader('Cache-Control', cacheControl);
    res.writeHead(200);
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  let reqUrl;
  try {
    reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    setSecurityHeaders(res);
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }
  const p = reqUrl.pathname;

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    setSecurityHeaders(res);
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }

  if (p === '/healthz') {
    setSecurityHeaders(res);
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }

  if (isBlockedCrossSite(req)) {
    setSecurityHeaders(res);
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  if (p === '/' || p === '/index.html') {
    sendFile(res, INDEX_PATH, 'text/html; charset=utf-8', 'no-cache');
    return;
  }

  if (p === '/manifest.webmanifest') {
    sendFile(res, path.join(ROOT, 'manifest.webmanifest'), 'application/manifest+json; charset=utf-8', 'no-cache');
    return;
  }

  if (p === '/sw.js') {
    sendFile(res, path.join(ROOT, 'sw.js'), 'application/javascript; charset=utf-8', 'no-cache');
    return;
  }

  if (p === '/robots.txt') {
    sendFile(res, path.join(ROOT, 'robots.txt'), 'text/plain; charset=utf-8', 'public, max-age=3600');
    return;
  }

  if (p === '/sitemap.xml') {
    sendFile(res, path.join(ROOT, 'sitemap.xml'), 'application/xml; charset=utf-8', 'public, max-age=3600');
    return;
  }

  if (p === '/public/icon-192.png' || p === '/public/icon-512.png') {
    sendFile(res, path.join(ROOT, 'public', path.basename(p)), 'image/png', 'public, max-age=86400');
    return;
  }

  if (p === '/firebase-config.json') {
    setSecurityHeaders(res);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.writeHead(200);
    res.end(readPublicConfig());
    return;
  }

  if (p === '/version.json') {
    sendFile(res, path.join(ROOT, 'version.json'), 'application/json; charset=utf-8', 'no-store');
    return;
  }

  if (p === '/assets/firebase-bundle.js' || p === '/public/firebase-bundle.js') {
    sendFile(res, BUNDLE_PATH, 'application/javascript; charset=utf-8', 'public, max-age=3600');
    return;
  }

  if (p === '/assets/app.js' || p === '/public/app.js') {
    sendFile(res, path.join(ROOT, 'public', 'app.js'), 'application/javascript; charset=utf-8', 'no-cache');
    return;
  }

  setSecurityHeaders(res);
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.listen(PORT, HOST, () => {
  console.log(`SRI MBS CHAINS running at http://localhost:${PORT}`);
});
