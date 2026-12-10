'use strict';
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const { crea, PACCHETTI } = require('../tools/addon-diagnostica/crea');

/** Legge i file di un tar.gz creato da makeTarGz. */
function leggiTar(buf) {
  const t = zlib.gunzipSync(buf);
  const file = {};
  let o = 0;
  while (o + 512 <= t.length) {
    const nome = t.slice(o, o + 100).toString('utf8').replace(/\0.*$/, '');
    if (!nome) break;
    const size = parseInt(t.slice(o + 124, o + 136).toString('utf8').replace(/\0.*$/, '').trim() || '0', 8);
    file[nome] = t.slice(o + 512, o + 512 + size);
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return file;
}

test('AddOn di prova: pacchetti completi e validi', () => {
  PACCHETTI.forEach((p) => {
    const f = leggiTar(crea(p));
    const n = p.nome;
    const ini = f[`${n}/${n}_config.ini`].toString();
    assert.match(ini, new RegExp(`name = ${n}\\n`));
    assert.match(ini, new RegExp(`url = http://localhost/${n}/client/`));
    assert.match(ini, /serviceenabled = 1/);
    assert.ok(f[`${n}/client/index.html`].toString().includes(`"nome":"${n}"`));
    assert.ok(f[`${n}/client/logo.png`].length > 1000);
    assert.ok(f[`${n}/${p.servizio}`].length > 100);
  });
});

test('AddOn di prova: flusso Node-RED con funzioni sintatticamente valide', () => {
  const f = leggiTar(crea(PACCHETTI[0]));
  const flusso = JSON.parse(f['EXON_Diag/AddOn.json'].toString());
  const fun = flusso.filter((x) => x.type === 'function');
  assert.strictEqual(fun.length, 2);
  fun.forEach((x) => {
    // come Node-RED: il corpo viene messo dentro una funzione
    assert.doesNotThrow(() => new Function('msg', 'node', 'os', 'fs', 'cp', 'net', 'http', 'pth', 'proc', x.func));
    if (x.initialize) assert.doesNotThrow(() => new Function('os', 'fs', 'cp', 'net', 'http', 'pth', 'proc', x.initialize));
  });
  const ids = new Set(flusso.map((x) => x.id));
  flusso.forEach((x) => (x.wires || []).flat().forEach((w) => assert.ok(ids.has(w), `filo verso ${w}`)));
});
