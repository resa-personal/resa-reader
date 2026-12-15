// servir-local.js — vista previa del sitio en esta PC antes de subirlo (npm run ver).
// No hace falta para el uso diario: en internet el sitio lo sirve GitHub Pages.
// Escucha solo en 127.0.0.1:4032 y sirve la carpeta docs/ tal cual la publicaría Pages.

const http = require('http');
const fs = require('fs');
const path = require('path');

const PUERTO = 4032;
const DOCS = path.join(__dirname, '..', 'docs');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  // En Pages el sitio vive bajo /resa-reader/: se acepta con y sin ese prefijo.
  let rel = decodeURIComponent(u.pathname).replace(/^\/resa-reader/, '').replace(/^\/+/, '') || 'index.html';
  if (rel.endsWith('/')) rel += 'index.html';
  const f = path.normalize(path.join(DOCS, rel));
  if (!f.startsWith(DOCS)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('No encontrado'); }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}).listen(PUERTO, '127.0.0.1', () => console.log(`Vista previa en http://127.0.0.1:${PUERTO}/  (Ctrl+C para cerrar)`));
