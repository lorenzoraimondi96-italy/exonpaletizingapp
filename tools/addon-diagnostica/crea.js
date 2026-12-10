'use strict';
/**
 * Crea gli AddOn di prova EXON da installare sul controller JAKA (o sulla VM JAKASim).
 * Dicono cosa permette il controller: Node.js, Node-RED, Python, file, porte, robot.
 *
 *   node tools/addon-diagnostica/crea.js [--out cartella]
 *
 * Pacchetti creati (cartella predefinita: tools/addon-diagnostica/pacchetti):
 *   EXON_Diag.tar.gz          servizio Node-RED (formato ufficiale AddOn 3.0)  <- il principale
 *   EXON_Diag_Py.tar.gz       servizio Python, AddOn 3.0 (languagetype = python)
 *   EXON_Diag_PyNuovo.tar.gz  servizio Python 3, come lo crea lo strumento per i controller 3.x
 */
const fs = require('fs');
const path = require('path');
const { makeTarGz } = require('../../src/addon/buildAddon');
const { flusso } = require('./servizio-nodered');

const QUI = __dirname;
const LOGO = path.join(QUI, '..', '..', 'public', 'img', 'logo-colori.png');

function ini(o) {
  return ['[AddOnInfo]',
    `convention = ${o.convention}`,
    `name = ${o.nome}`,
    `description = "${o.descrizione}"`, // max 35 caratteri
    'version = 1.0',
    'type = 3',
    'portal = ',
    `url = http://localhost/${o.nome}/client/`,
    `languagetype = ${o.linguaggio}`,
    `service = ${o.servizio}`,
    'serviceenabled = 1',
    ''].join('\n');
}

function pagina(nome, modo) {
  const html = fs.readFileSync(path.join(QUI, 'pagina.html'), 'utf8');
  const cfg = `<script>window.DIAG = ${JSON.stringify({ nome, modo })};</script>\n`;
  return html.replace('<script>\n/* Chromium 74', cfg + '<script>\n/* Chromium 74');
}

const PACCHETTI = [
  { nome: 'EXON_Diag', convention: '3.0', linguaggio: 'node-red', servizio: 'AddOn.json', descrizione: 'EXON prova controller (Node-RED)', modo: 'nodered' },
  { nome: 'EXON_Diag_Py', convention: '3.0', linguaggio: 'python', servizio: 'main.py', descrizione: 'EXON prova controller (Python)', modo: 'python' },
  { nome: 'EXON_Diag_PyNuovo', convention: '2.0', linguaggio: 'python3', servizio: 'main.py', descrizione: 'EXON prova controller (Python 3)', modo: 'python' },
];

function crea(p) {
  if (p.descrizione.length > 35) throw new Error(`Descrizione troppo lunga: ${p.descrizione}`);
  if (!/^[A-Za-z_]+$/.test(p.nome)) throw new Error(`Nome AddOn non valido: ${p.nome}`);
  const n = p.nome;
  const voci = [
    { name: `${n}/`, dir: true },
    { name: `${n}/${n}_config.ini`, data: ini(p) },
    { name: `${n}/client/`, dir: true },
    { name: `${n}/client/index.html`, data: pagina(n, p.modo) },
    { name: `${n}/client/logo.png`, data: fs.readFileSync(LOGO) },
  ];
  if (p.modo === 'nodered') {
    voci.push({ name: `${n}/${p.servizio}`, data: JSON.stringify(flusso(n), null, 1) });
  } else {
    voci.push({ name: `${n}/${p.servizio}`, data: fs.readFileSync(path.join(QUI, 'main.py')) });
  }
  return makeTarGz(voci);
}

if (require.main === module) {
  const o = process.argv.indexOf('--out');
  const out = path.resolve(o >= 0 ? process.argv[o + 1] : path.join(QUI, 'pacchetti'));
  fs.mkdirSync(out, { recursive: true });
  PACCHETTI.forEach((p) => {
    const f = path.join(out, `${p.nome}.tar.gz`);
    fs.writeFileSync(f, crea(p));
    console.log(`creato ${f}`);
  });
}

module.exports = { crea, ini, pagina, PACCHETTI };
