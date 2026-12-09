'use strict';
const test = require('node:test');
const assert = require('node:assert');
const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');

const { JsonStreamParser } = require('../src/jaka/jsonStream');
const { JakaTcpClient } = require('../src/jaka/tcpClient');
const { LinkServer } = require('../src/jaka/linkServer');
const { generateJks } = require('../src/jaka/jksGenerator');
const { FakeController } = require('../src/sim/fakeController');
const { defaultCell } = require('../src/core/model');
const P = require('../src/core/protocol');

test('parser JSON su stream spezzato e concatenato', () => {
  const got = [];
  const p = new JsonStreamParser((o) => got.push(o));
  p.push('{"a":1,"s":"x}{"}{"b"');
  p.push(':{"c":[1,2]}}  {"d":');
  p.push('3}');
  assert.deepStrictEqual(got, [{ a: 1, s: 'x}{' }, { b: { c: [1, 2] } }, { d: 3 }]);
});

async function freePort() {
  return new Promise((r) => {
    const s = net.createServer();
    s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); });
  });
}

test('client TCP 10001 contro controller simulato', async () => {
  const cmdPort = await freePort();
  const statusPort = await freePort();
  const fc = new FakeController({ cmdPort, statusPort });
  await fc.start();
  const c = new JakaTcpClient({ host: '127.0.0.1', port: cmdPort, reconnectMs: 0 });
  await c.connect();
  await assert.rejects(c.enable(), /errore 2/);
  await c.powerOn();
  await c.enable();
  const pos = await c.getTcpPos();
  assert.strictEqual(pos.length, 6);
  // comandi in parallelo: vengono serializzati
  const [a, b] = await Promise.all([c.getJointPos(), c.getRobotState()]);
  assert.strictEqual(a.length, 6);
  assert.strictEqual(b.power, 'powered_on');
  c.close();
  await fc.stop();
});

function linkClient(port) {
  const sock = net.createConnection({ port, host: '127.0.0.1' });
  let buf = '';
  const waiters = [];
  sock.on('data', (d) => {
    buf += d;
    let m;
    while ((m = /^\{([^}]*)\}/.exec(buf))) { buf = buf.slice(m[0].length); waiters.shift()(m[1].split(',').map(Number)); }
  });
  return {
    ready: new Promise((r) => sock.on('connect', r)),
    raw: (s) => sock.write(s),
    rawRead: (s) => new Promise((r) => { waiters.push(r); sock.write(s); }),
    read: (n) => new Promise((r) => { waiters.push(r); sock.write(`get#real#${n}#`); }),
    close: () => sock.destroy(),
  };
}

test('server robot: formati socket_send e socket_read_real', async () => {
  const port = await freePort();
  const seen = [];
  const srv = new LinkServer({ onCommand: (cmd, args) => { seen.push([cmd, args]); const v = P.emptyVector(P.STATUS.ACK); v[1] = args[0] || 0; return v; } }, { port });
  await srv.listen();
  const c = linkClient(port);
  await c.ready;
  // testo in chiaro con float stile sprintf %f
  c.raw('NEXT 1.000000 0.000000 1.000000 0.000000');
  let v = await c.read(64);
  assert.strictEqual(v.length, 64);
  assert.strictEqual(v[0], P.STATUS.ACK);
  // formato <nome><"valore">
  c.raw('<cmd><"DONE 2.000000 5.000000">');
  v = await c.read(8);
  assert.strictEqual(v.length, 8);
  assert.strictEqual(v[1], 2);
  // comando e richiesta nello stesso pacchetto
  v = await c.rawRead('DONE 7 1get#real#4#');
  assert.strictEqual(v.length, 4);
  assert.deepStrictEqual(seen.map((s) => s[0]), ['NEXT', 'DONE', 'DONE']);
  assert.deepStrictEqual(seen[0][1], [1, 0, 1, 0]);
  assert.deepStrictEqual(seen[2][1], [7, 1]);
  c.close();
  await srv.close();
});

test('generatore JKS: struttura e indici coerenti con il protocollo', () => {
  const cell = defaultCell();
  cell.lines[0].boxReadyDi = { type: 0, index: 3, enabled: true };
  cell.io.vacuumOkDi = { type: 1, index: 0, enabled: true };
  const jks = generateJks(cell, { date: new Date(0) });
  assert.match(jks, /r1 = get_digital_input\(0, 3\)/);
  assert.match(jks, /r2 = 1/);
  assert.match(jks, new RegExp(`place = res\\[${P.IDX.place}:${P.IDX.place + 6}\\]`));
  assert.match(jks, /socket_read_real\(sock, 64, 10\)/);
  assert.match(jks, /wait_input\(1, 0, 1, 2\)/);
  // blocchi bilanciati: ogni if/while chiuso da end
  const lines = jks.split('\n').map((l) => l.trim());
  const opens = lines.filter((l) => /^(if|while)\(.*\):$/.test(l)).length;
  const ends = lines.filter((l) => l === 'end').length;
  assert.strictEqual(opens, ends);
  // nessuna istruzione su più righe
  assert.ok(lines.every((l) => !l.endsWith(',')));
});

test('pacchetto AddOn: tar.gz con config e client', () => {
  const zlib = require('zlib');
  const { buildAddon } = require('../src/addon/buildAddon');
  const tar = zlib.gunzipSync(buildAddon('http://10.0.0.5:8080/', '1.0'));
  assert.strictEqual(tar.length % 512, 0);
  const names = [];
  for (let off = 0; off < tar.length; ) {
    const name = tar.slice(off, off + 100).toString().replace(/\0.*$/, '');
    if (!name) break;
    names.push(name);
    const size = parseInt(tar.slice(off + 124, off + 136).toString().replace(/\0.*$/, ''), 8);
    off += 512 + Math.ceil(size / 512) * 512;
  }
  assert.deepStrictEqual(names, ['EXON_Palletizer/', 'EXON_Palletizer/EXON_Palletizer_config.ini', 'EXON_Palletizer/client/', 'EXON_Palletizer/client/index.html', 'EXON_Palletizer/client/logo.png']);
  const s = tar.toString();
  assert.match(s, /type = 3/);
  assert.match(s, /src="http:\/\/10\.0\.0\.5:8080\/"/);
});
