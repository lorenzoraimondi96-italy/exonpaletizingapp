#!/usr/bin/env node
'use strict';
/**
 * EXON Palletizer per cobot JAKA - avvio server.
 *
 *   node src/index.js [--port 8080] [--data ./data] [--simulate] [--debug-link]
 *
 * Variabili d'ambiente equivalenti: EXON_HTTP_PORT, EXON_DATA_DIR, EXON_SIMULATE=1
 */

const path = require('path');
const { App } = require('./app');
const { createServer } = require('./server/http');
const { buildApi } = require('./server/api');

function arg(name, def) {
  const i = process.argv.indexOf(name);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return def;
}

async function main() {
  const port = Number(arg('--port', process.env.EXON_HTTP_PORT || 8080));
  const dataDir = path.resolve(arg('--data', process.env.EXON_DATA_DIR || path.join(__dirname, '..', 'data')));
  const app = new App({
    dataDir,
    simulate: process.argv.includes('--simulate') || process.env.EXON_SIMULATE === '1',
    debugLink: process.argv.includes('--debug-link'),
    httpPort: port,
  });
  await app.start();
  const server = createServer(buildApi(app), path.join(__dirname, '..', 'public'));
  server.listen(port, () => {
    app.log('info', `HMI EXON Palletizer: http://localhost:${port}  (dati: ${dataDir})`);
  });
  const shutdown = async () => {
    app.log('info', 'Arresto in corso...');
    server.close();
    await app.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error('Avvio fallito:', e.message);
  process.exit(1);
});
