'use strict';
/**
 * Crea il pacchetto AddOn JAKA (AddOn 3.0, tipo 3 = pagina web) che apre l'HMI EXON
 * dentro la JAKA App (Impostazioni > Sistema > AddOn > "+" > carica il .tar.gz).
 *
 * Struttura (vedi JakaCobot/jaka_addon_kit, esempio JAKA_Web):
 *   EXON_Palletizer/
 *     EXON_Palletizer_config.ini
 *     client/index.html        -> reindirizza all'HMI sul PC/IPC
 *
 * Uso da riga di comando:  node src/addon/buildAddon.js --url http://192.168.1.10:8080 [--out dist]
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ADDON_NAME = 'EXON_Palletizer';

function configIni(version) {
  // description max 35 caratteri (limite JAKA)
  return [
    '[AddOnInfo]',
    'convention = 3.0',
    `name = ${ADDON_NAME}`,
    'description = "EXON pallettizzazione HMI"',
    `version = ${version}`,
    'type = 3',
    'portal = ',
    `url = http://localhost/${ADDON_NAME}/client/`,
    'languagetype = node-red',
    'service = null',
    'serviceenabled = 0',
    '',
  ].join('\n');
}

function clientHtml(hmiUrl) {
  const safe = String(hmiUrl).replace(/[<>"']/g, '');
  return `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>EXON Palletizer</title>
<style>
  html, body { margin: 0; height: 100%; font-family: Arial, sans-serif; background: #f4f5f6; }
  iframe { border: 0; width: 100%; height: 100%; display: block; }
  .err { display: none; padding: 40px; text-align: center; color: #15181c; }
  .err img { height: 60px; margin-bottom: 18px; }
  .err h2 { font-size: 24px; margin: 0 0 10px; }
  .err a { color: #e1261c; }
  .err button { font: inherit; font-weight: bold; padding: 10px 22px; border: 0; border-radius: 10px; background: #e1261c; color: #fff; }
</style>
</head>
<body>
<iframe id="hmi" src="${safe}"></iframe>
<div class="err" id="err">
  <img src="logo.png" alt="EXON">
  <h2>HMI EXON non raggiungibile</h2>
  <p>Verificare che il server EXON sia acceso e raggiungibile all'indirizzo<br><a href="${safe}">${safe}</a></p>
  <p><button onclick="location.reload()">Riprova</button></p>
</div>
<script>
  // Verifica raggiungibilita' del server (la JAKA App usa Chromium 74)
  var x = new XMLHttpRequest();
  x.timeout = 4000;
  x.onload = function () { if (x.status !== 200) fail(); };
  x.onerror = fail; x.ontimeout = fail;
  x.open('GET', '${safe}'.replace(/\\/$/, '') + '/api/status');
  x.send();
  function fail() { document.getElementById('hmi').style.display = 'none'; document.getElementById('err').style.display = 'block'; }
  try { JAKAController.jakaCall(JSON.stringify({ type: 'getLanguage' })); } catch (e) {}
</script>
</body>
</html>
`;
}

/* ---------------- tar (ustar) minimale ---------------- */
function tarHeader(name, size, isDir, mtime) {
  const b = Buffer.alloc(512, 0);
  const w = (str, off, len) => b.write(str, off, Math.min(len, Buffer.byteLength(str)), 'utf8');
  const oct = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
  if (Buffer.byteLength(name) > 100) throw new Error(`Nome troppo lungo per tar: ${name}`);
  w(name, 0, 100);
  w(isDir ? '0000755\0' : '0000644\0', 100, 8);
  w(oct(0, 8), 108, 8);
  w(oct(0, 8), 116, 8);
  w(oct(size, 12), 124, 12);
  w(oct(mtime, 12), 136, 12);
  b.fill(' ', 148, 156);
  w(isDir ? '5' : '0', 156, 1);
  w('ustar\0', 257, 6);
  w('00', 263, 2);
  w('root', 265, 32);
  w('root', 297, 32);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += b[i];
  w(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return b;
}

/** entries: [{ name, data?: Buffer|string, dir?: true }] */
function makeTarGz(entries) {
  const mtime = Math.floor(Date.now() / 1000);
  const parts = [];
  entries.forEach((e) => {
    if (e.dir) { parts.push(tarHeader(e.name.replace(/\/?$/, '/'), 0, true, mtime)); return; }
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8');
    parts.push(tarHeader(e.name, data.length, false, mtime), data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad, 0));
  });
  parts.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(parts));
}

function buildAddon(hmiUrl, version) {
  const v = version || require('../../package.json').version;
  return makeTarGz([
    { name: `${ADDON_NAME}/`, dir: true },
    { name: `${ADDON_NAME}/${ADDON_NAME}_config.ini`, data: configIni(v) },
    { name: `${ADDON_NAME}/client/`, dir: true },
    { name: `${ADDON_NAME}/client/index.html`, data: clientHtml(hmiUrl) },
    // logo nel pacchetto: la pagina di errore si vede anche senza server e senza internet
    { name: `${ADDON_NAME}/client/logo.png`, data: fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'img', 'logo-colori.png')) },
  ]);
}

if (require.main === module) {
  const i = process.argv.indexOf('--url');
  const url = i >= 0 ? process.argv[i + 1] : 'http://192.168.1.10:8080/';
  const o = process.argv.indexOf('--out');
  const out = path.resolve(o >= 0 ? process.argv[o + 1] : 'dist');
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, `${ADDON_NAME}.tar.gz`);
  fs.writeFileSync(file, buildAddon(url));
  console.log(`AddOn creato: ${file}  (HMI: ${url})`);
}

module.exports = { buildAddon, makeTarGz, configIni, clientHtml, ADDON_NAME };
