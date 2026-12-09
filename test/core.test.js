'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const fs = require('fs');
const path = require('path');

const G = require('../src/core/geometry');
const Pt = require('../src/core/pattern');
const PZ = require('../src/core/palletizer');
const P = require('../src/core/protocol');
const { Store } = require('../src/core/store');
const { defaultRecipe } = require('../src/core/model');

const near = (a, b, tol) => Math.abs(a - b) <= (tol || 1e-3);
const nearArr = (a, b, tol) => a.length === b.length && a.every((v, i) => near(v, b[i], tol));

test('rpy <-> matrice: andata e ritorno', () => {
  for (const rpy of [[0, 0, 0], [180, 0, 0], [10, 20, 30], [-170, 45, 90], [179, -30, -120]]) {
    const back = G.matrixToRpy(G.rpyToMatrix(rpy[0], rpy[1], rpy[2]));
    const R1 = G.rpyToMatrix(rpy[0], rpy[1], rpy[2]);
    const R2 = G.rpyToMatrix(back[0], back[1], back[2]);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) assert.ok(near(R1[i][j], R2[i][j], 1e-9));
  }
});

test('frame da 3 punti', () => {
  const f = G.frameFrom3Points([100, 200, 50], [600, 200, 50], [100, 900, 50]);
  assert.ok(nearArr(f, [100, 200, 50, 0, 0, 0]));
  const f2 = G.frameFrom3Points([0, 0, 0], [0, 100, 0], [-100, 0, 0]);
  assert.ok(near(f2[5], 90));
});

test('griglia 1200x800 con scatola 400x300', () => {
  const pallet = { length: 1200, width: 800 };
  const box = { length: 400, width: 300, height: 200 };
  const a = Pt.gridLayer(pallet, box, { rot: 0 });
  assert.strictEqual(a.length, 6); // 3 x 2
  const b = Pt.gridLayer(pallet, box, { rot: 90 });
  assert.strictEqual(b.length, 8); // 4 x 2
  assert.deepStrictEqual(Pt.validateLayer(a, pallet, box, 0), []);
  assert.deepStrictEqual(Pt.validateLayer(b, pallet, box, 0), []);
});

test('schema misto migliore o uguale alla griglia', () => {
  const pallet = { length: 1200, width: 800 };
  const box = { length: 380, width: 280, height: 200 };
  const mixed = Pt.mixedLayer(pallet, box, {});
  const grid = Pt.generateLayer('columnBest', pallet, box, {});
  assert.ok(mixed.length >= grid.length);
  assert.deepStrictEqual(Pt.validateLayer(mixed, pallet, box, 0), []);
  const mir = Pt.mirrorLayer(mixed, pallet, 'xy');
  assert.deepStrictEqual(Pt.validateLayer(mir, pallet, box, 0), []);
});

test('validazione rileva sovrapposizioni e sbordi', () => {
  const pallet = { length: 1200, width: 800 };
  const box = { length: 400, width: 300, height: 200 };
  const errs = Pt.validateLayer([{ x: 200, y: 150, rot: 0 }, { x: 300, y: 150, rot: 0 }, { x: 1100, y: 150, rot: 0 }], pallet, box, 0);
  assert.ok(errs.some((e) => /sovrapposte/.test(e)));
  assert.ok(errs.some((e) => /fuori/.test(e)));
});

test('prelievo sopra la scatola: quota nastro e cambio formato', () => {
  // Insegnato con TCP sopra una scatola alta 250 a z=1000 -> nastro a z=750
  const conveyor = PZ.conveyorFromTeach([500, -300, 1000, 180, 0, 90], 250);
  assert.deepStrictEqual(conveyor, [500, -300, 750, 180, 0, 90]);
  const line = { conveyorPose: conveyor };
  // Nuovo formato alto 180 -> presa a z=930
  assert.deepStrictEqual(PZ.pickPoseFor(line, 180), [500, -300, 930, 180, 0, 90]);
});

test('posa di deposito nel sistema pallet', () => {
  const tool = { yawOffset: 0, minimizeRotation: true };
  const p = PZ.palletPointToBase([1000, 0, 100, 0, 0, 0], 200, 150, 250, 0, tool);
  assert.ok(nearArr(p.slice(0, 3), [1200, 150, 350]));
  // utensile rivolto verso il basso
  const R = G.rpyToMatrix(p[3], p[4], p[5]);
  assert.ok(near(R[2][2], -1));
  // pallet ruotato di 90° attorno a Z
  const q = PZ.palletPointToBase([1000, 0, 100, 0, 0, 90], 200, 0, 0, 0, tool);
  assert.ok(nearArr(q.slice(0, 3), [1000, 200, 100]));
});

test('payload con scatola', () => {
  const pl = PZ.loadedPayload({ gripperMass: 2, gripperCentroid: [0, 0, 50], tcpOffsetZ: 100 }, 2, 200);
  assert.strictEqual(pl.mass, 4);
  assert.ok(near(pl.centroid[2], (2 * 50 + 2 * 200) / 4));
});

function makeRecipe(withSheet) {
  const r = defaultRecipe('test_r', 'Test');
  r.box = { length: 400, width: 300, height: 200, mass: 5 };
  r.layers = [
    { id: 'A', name: 'A', boxes: Pt.gridLayer(r.pallet, r.box, { rot: 0 }) },
  ];
  r.stack = withSheet
    ? [{ type: 'sheet' }, { type: 'layer', layerId: 'A' }, { type: 'sheet' }, { type: 'layer', layerId: 'A' }]
    : [{ type: 'layer', layerId: 'A' }, { type: 'layer', layerId: 'A' }];
  r.interlayer.enabled = !!withSheet;
  r.interlayer.pickPose = [0, 800, 400, 180, 0, 0];
  r.interlayer.pickTaught = true;
  r.interlayer.thickness = 5;
  return r;
}

test('sequenza con interfalde: quote cumulative', () => {
  const tasks = PZ.buildTasks(makeRecipe(true));
  assert.strictEqual(tasks.length, 1 + 6 + 1 + 6);
  assert.strictEqual(tasks[0].kind, 'sheet');
  assert.strictEqual(tasks[1].baseZ, 5);
  assert.strictEqual(tasks[1].topZ, 205);
  assert.strictEqual(tasks[7].kind, 'sheet');
  assert.strictEqual(tasks[7].baseZ, 205);
  assert.strictEqual(tasks[8].topZ, 410);
});

function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exon-'));
  const store = new Store(dir);
  const cell = store.getCell();
  cell.lines[0].enabled = true;
  cell.lines[0].taught = true;
  cell.lines[0].conveyorPose = [500, -500, 700, 180, 0, 0];
  cell.lines[1].enabled = true;
  cell.lines[1].taught = true;
  cell.lines[1].conveyorPose = [-500, -500, 700, 180, 0, 0];
  cell.lines[1].boxReadyDi.enabled = true;
  cell.lines[0].boxReadyDi.enabled = true;
  cell.stations[0].frame = [600, 300, 100, 0, 0, 0];
  cell.stations[0].frameTaught = true;
  cell.stations[0].entryTaught = true;
  cell.stations[0].entryPose = [600, 0, 900, 180, 0, 0];
  cell.stations[0].lines = [1, 2];
  cell.stations[1].enabled = false; // il layout standard di prima installazione le attiva entrambe
  return { store, dir };
}

test('motore: ciclo completo con 2 linee e interfalde per ricetta', () => {
  const { store } = tmpStore();
  const r = store.saveRecipe(makeRecipe(true));
  store.getCell().stations[0].recipeId = r.id;
  const pz = new PZ.Palletizer(store);

  // nessuna scatola pronta, ma il primo task è un'interfalda -> si fa comunque
  let v = pz.next([0, 0], [1, 1]);
  assert.strictEqual(v[P.IDX.status], P.STATUS.SHEET);
  assert.strictEqual(v[P.IDX.pick + 2], 400); // prima interfalda alla quota insegnata
  pz.done(1, v[P.IDX.task]);

  // ora serve una scatola: nessuna linea pronta -> attesa
  v = pz.next([0, 0], [1, 1]);
  assert.strictEqual(v[P.IDX.status], P.STATUS.WAIT);

  // linea 2 pronta
  v = pz.next([0, 1], [1, 1]);
  assert.strictEqual(v[P.IDX.status], P.STATUS.BOX);
  assert.strictEqual(v[P.IDX.line], 2);
  assert.strictEqual(v[P.IDX.pick + 2], 900); // nastro 700 + scatola 200
  assert.strictEqual(v[P.IDX.place + 2], 100 + 5 + 200); // pallet z + interfalda + scatola
  // NEXT ripetuto senza DONE non avanza il contatore
  const again = pz.next([0, 1], [1, 1]);
  assert.strictEqual(again[P.IDX.task], v[P.IDX.task]);
  pz.done(1, v[P.IDX.task]);
  // DONE duplicato ignorato
  pz.done(1, v[P.IDX.task]);
  assert.strictEqual(pz.stationState(1).taskIndex, 2);

  // entrambe pronte: alternanza tra le linee
  const l1 = pz.next([1, 1], [1, 1]); pz.done(1, l1[P.IDX.task]);
  const l2 = pz.next([1, 1], [1, 1]); pz.done(1, l2[P.IDX.task]);
  assert.notStrictEqual(l1[P.IDX.line], l2[P.IDX.line]);

  // completa il pallet
  let guard = 0;
  for (;;) {
    v = pz.next([1, 1], [1, 1]);
    if (v[P.IDX.status] === P.STATUS.ALL_DONE) break;
    if (v[P.IDX.status] === P.STATUS.SHEET) {
      // seconda interfalda: quota di presa scesa di uno spessore
      assert.strictEqual(v[P.IDX.pick + 2], 395);
    }
    pz.done(1, v[P.IDX.task]);
    assert.ok(guard++ < 50);
  }
  assert.strictEqual(pz.stationState(1).complete, true);
  assert.strictEqual(store.getState().sheets[r.id], 2);

  pz.resetStation(1);
  v = pz.next([1, 1], [1, 1]);
  assert.strictEqual(v[P.IDX.task], 1);
});

test('motore: errore se punti non insegnati', () => {
  const { store } = tmpStore();
  const r = store.saveRecipe(makeRecipe(false));
  store.getCell().stations[0].recipeId = r.id;
  store.getCell().stations[0].frameTaught = false;
  const pz = new PZ.Palletizer(store);
  pz.on('error', () => {});
  const v = pz.next([1, 1], [1, 1]);
  assert.strictEqual(v[P.IDX.status], P.STATUS.ERROR);
  assert.strictEqual(v[P.IDX.errorCode], 4);
});

test('formato vettore per socket_read_real', () => {
  const s = P.formatVector([1, 2.5, -3]);
  assert.ok(s.startsWith('{1,2.5,-3,0'));
  assert.strictEqual(s.split(',').length, P.VECTOR_LEN);
});

test('prima installazione: layout standard EXON e ricetta d\'esempio', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exon-'));
  const store = new Store(dir);
  const c = store.getCell();
  assert.strictEqual(c.robot.model, 'jaka_zu20');
  assert.strictEqual(c.robot.baseHeight, 1435);
  assert.strictEqual(c.lines[0].conveyorPose[2], 800 - 1435);
  assert.deepStrictEqual(c.stations[0].frame, [-590, 720, -1291, 0, 0, 0]);
  assert.strictEqual(c.stations[0].recipeId, 'esempio_390');
  assert.strictEqual(store.getRecipe('esempio_390').layers[0].boxes.length, 6);
  // il motore accetta il layout così com'è
  const pz = new PZ.Palletizer(store);
  assert.deepStrictEqual(pz.checkStation(c.stations[0]), []);
});
