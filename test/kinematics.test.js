'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const K = require('../src/core/kinematics');

const DIR = path.join(__dirname, '..', 'public', 'models', 'jaka');
const index = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8'));
const load = (id) => new K.Robot(JSON.parse(fs.readFileSync(path.join(DIR, id + '.json'), 'utf8')));

test('modelli JAKA: file presenti e coerenti', () => {
  assert.ok(index.length >= 10);
  index.forEach((m) => {
    const j = JSON.parse(fs.readFileSync(path.join(DIR, m.id + '.json'), 'utf8'));
    assert.strictEqual(j.joints.length, 6, m.id);
    assert.strictEqual(j.links.length, 7, m.id);
    assert.strictEqual(fs.statSync(path.join(DIR, j.bin)).size, j.bytes, m.id);
  });
});

test('Zu 12: braccio verticale con J2=90 e J4=90 (altezza = somma dei bracci)', () => {
  const r = load('jaka_zu12');
  const p = r.fk([0, 90, 0, 90, 0, 0]);
  assert.ok(Math.abs(p[2] - (142.65 + 595 + 571.5 + 115)) < 1, String(p));
});

test('cinematica inversa: ritorna sulla stessa posa (tutti i modelli)', () => {
  index.forEach((m) => {
    const r = load(m.id);
    // posa raggiungibile: dai giunti di una postura tipica da pallettizzatore
    const q0 = [20, 80, -100, 110, 90, 10];
    const pose = r.fk(q0);
    const s = r.ik(pose);
    assert.ok(s && s.ok, m.id + ' non risolta ' + JSON.stringify(s && [s.posErr, s.rotErr]));
    const back = r.fk(s.q);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(back[i] - pose[i]) < 0.5, m.id);
  });
});

test('cinematica inversa: continuità con i giunti precedenti', () => {
  const r = load('jaka_zu20');
  let q = r.ik([900, 0, 300, 180, 0, 0]).q;
  for (let x = 900; x >= 300; x -= 50) {
    const s = r.ik([x, 300, 300, 180, 0, 0], q);
    assert.ok(s.ok);
    for (let i = 0; i < 6; i++) assert.ok(Math.abs(s.q[i] - q[i]) < 40, 'salto giunto ' + (i + 1));
    q = s.q;
  }
});
