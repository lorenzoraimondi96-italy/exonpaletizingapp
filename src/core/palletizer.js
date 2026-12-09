'use strict';
/**
 * Motore di pallettizzazione.
 *
 * - Trasforma una ricetta in una sequenza di "task" (scatola o interfalda)
 * - Calcola tutte le pose (prelievo, ingresso, avvicinamento, deposito, uscita)
 * - Decide quale stazione/linea servire (2 linee, 2 pallet)
 * - Avanza i contatori solo quando il robot conferma il deposito (DONE)
 */

const EventEmitter = require('events');
const G = require('./geometry');
const { cornerPoint } = require('./pattern');
const P = require('./protocol');
const { isPose } = require('./model');

/* ------------------------------------------------------------------ */
/* Sequenza                                                           */
/* ------------------------------------------------------------------ */

/**
 * Espande la ricetta in task ordinati.
 * Ogni task: { kind:'box'|'sheet', layerNo, boxNo, boxesInLayer, baseZ, topZ, x, y, rot }
 * baseZ/topZ in mm sopra la superficie del pallet.
 */
function buildTasks(recipe) {
  const tasks = [];
  const layersById = {};
  (recipe.layers || []).forEach((l) => { layersById[l.id] = l; });
  let z = 0;
  let layerNo = 0;
  const il = recipe.interlayer || {};
  (recipe.stack || []).forEach((entry) => {
    if (entry.type === 'sheet') {
      tasks.push({ kind: 'sheet', layerNo, boxNo: 0, boxesInLayer: 0, baseZ: z, topZ: z + (il.thickness || 0),
        x: il.placeX, y: il.placeY, rot: il.rot || 0 });
      z += il.thickness || 0;
    } else if (entry.type === 'layer') {
      const layer = layersById[entry.layerId];
      if (!layer) return;
      layerNo += 1;
      layer.boxes.forEach((b, i) => {
        tasks.push({ kind: 'box', layerNo, boxNo: i + 1, boxesInLayer: layer.boxes.length, baseZ: z,
          topZ: z + recipe.box.height, x: b.x, y: b.y, rot: b.rot || 0 });
      });
      z += recipe.box.height;
    }
  });
  return tasks;
}

function stackHeight(recipe) {
  const t = buildTasks(recipe);
  return t.length ? t[t.length - 1].topZ : 0;
}

/* ------------------------------------------------------------------ */
/* Pose                                                               */
/* ------------------------------------------------------------------ */

function addZ(pose, dz) {
  const p = pose.slice();
  p[2] = G.round4(p[2] + dz);
  return p;
}

/**
 * Quota nastro dalla posa insegnata sopra la scatola di riferimento.
 * Sottrae l'altezza della scatola lungo Z base (nastri orizzontali).
 */
function conveyorFromTeach(teachPose, boxHeight) {
  return addZ(teachPose, -boxHeight);
}

/** Posa di presa sul nastro per un'altezza scatola */
function pickPoseFor(line, boxHeight) {
  return addZ(line.conveyorPose, boxHeight);
}

/** Posa (base robot) di un punto espresso nel sistema pallet con rotazione attorno a Z pallet */
function palletPointToBase(framePose, x, y, z, yawDeg, tool) {
  const F = G.poseToTransform(framePose);
  // Utensile rivolto verso il basso: Rx(180), poi rotazione scatola attorno a Z pallet
  const local = {
    R: G.matMul(G.rotZ((yawDeg + (tool.yawOffset || 0)) * G.DEG), G.rotX(Math.PI)),
    t: [x, y, z],
  };
  return G.transformToPose(G.compose(F, local));
}

function effectiveRot(rot, tool) {
  let r = ((rot % 360) + 360) % 360;
  if (tool.minimizeRotation) r = r % 180;
  return r;
}

/** Baricentro/carico con scatola in presa (riferito alla flangia) */
function loadedPayload(tool, mass, height) {
  const mg = tool.gripperMass || 0;
  const cg = tool.gripperCentroid || [0, 0, 0];
  const cb = [0, 0, (tool.tcpOffsetZ || 0) + height / 2];
  const m = mg + mass;
  if (m <= 0) return { mass: 0, centroid: [0, 0, 0] };
  return {
    mass: G.round4(m),
    centroid: [0, 1, 2].map((i) => G.round4((mg * cg[i] + mass * cb[i]) / m)),
  };
}

/** Posa di ingresso pallet sollevata in base all'altezza attuale della pila */
function entryPoseFor(station, recipe, currentTopZ, carriedHeight) {
  const clearance = (recipe.placement && recipe.placement.entryClearance) || 0;
  const F = G.poseToTransform(station.frame);
  const pTop = G.matVec(F.R, [recipe.pallet.length / 2, recipe.pallet.width / 2, currentTopZ + carriedHeight + clearance]);
  const topBaseZ = pTop[2] + F.t[2];
  const e = station.entryPose.slice();
  if (topBaseZ > e[2]) e[2] = G.round4(topBaseZ);
  return e;
}

/**
 * Calcola tutte le pose di un ciclo.
 * Restituisce { prePick, pick, postPick, entry, prePlace, place, postPlace, payload }
 */
function computeCycle(cell, recipe, station, line, task, sheetsUsed) {
  const tool = cell.tool;
  const pl = recipe.placement;
  const pk = recipe.pick;
  const res = {};

  if (task.kind === 'box') {
    const pick = pickPoseFor(line, recipe.box.height);
    res.pick = pick;
    res.prePick = addZ(pick, pk.prePickZ);
    res.postPick = addZ(pick, pk.postPickZ);
    const rot = effectiveRot(task.rot, tool);
    const c = cornerPoint(recipe.pallet, pl.startCorner || 0);
    const dirX = c.x === 0 ? 1 : -1;
    const dirY = c.y === 0 ? 1 : -1;
    const a = pl.approachXY || 0;
    res.place = palletPointToBase(station.frame, task.x, task.y, task.topZ, rot, tool);
    res.prePlace = palletPointToBase(station.frame, task.x + dirX * a, task.y + dirY * a, task.topZ + pl.prePlaceZ, rot, tool);
    res.postPlace = palletPointToBase(station.frame, task.x, task.y, task.topZ + pl.postPlaceZ, rot, tool);
    res.entry = entryPoseFor(station, recipe, task.baseZ, recipe.box.height);
    res.payload = loadedPayload(tool, recipe.box.mass, recipe.box.height);
  } else {
    const il = recipe.interlayer;
    const used = il.decrementPick ? Math.min(sheetsUsed || 0, Math.max(0, (il.stackCount || 1) - 1)) : 0;
    const pick = addZ(il.pickPose, -used * (il.thickness || 0));
    res.pick = pick;
    res.prePick = addZ(pick, il.prePickZ);
    res.postPick = addZ(pick, il.postPickZ);
    const rot = effectiveRot(task.rot, tool);
    res.place = palletPointToBase(station.frame, task.x, task.y, task.topZ, rot, tool);
    res.prePlace = palletPointToBase(station.frame, task.x, task.y, task.topZ + il.prePlaceZ, rot, tool);
    res.postPlace = palletPointToBase(station.frame, task.x, task.y, task.topZ + il.postPlaceZ, rot, tool);
    res.entry = entryPoseFor(station, recipe, task.baseZ, 0);
    res.payload = loadedPayload(tool, il.mass || 0, il.thickness || 0);
  }
  return res;
}

/* ------------------------------------------------------------------ */
/* Motore con stato                                                   */
/* ------------------------------------------------------------------ */

class Palletizer extends EventEmitter {
  /**
   * @param {object} store  oggetto con getCell(), getRecipe(id), getState(), saveState()
   */
  constructor(store) {
    super();
    this.store = store;
    this.seq = 0;
    this.taskCache = {};
    this.lastServedStation = 0;
    this.lineRR = {};
    this.lastInputs = { ready: [0, 0], present: [0, 0] };
  }

  get cell() { return this.store.getCell(); }
  get state() { return this.store.getState(); }

  tasksFor(recipe) {
    const key = recipe.id + ':' + (recipe._rev || 0);
    if (!this.taskCache[key]) this.taskCache = { [key]: buildTasks(recipe) };
    return this.taskCache[key];
  }

  invalidate() { this.taskCache = {}; }

  stationState(id) {
    const st = this.state;
    if (!st.stations[id]) st.stations[id] = { taskIndex: 0, complete: false, palletsDone: 0, recipeId: null, lastPresent: null };
    return st.stations[id];
  }

  /** Riepilogo per HMI */
  summary() {
    const cell = this.cell;
    return cell.stations.map((s) => {
      const ss = this.stationState(s.id);
      const recipe = s.recipeId ? this.store.getRecipe(s.recipeId) : null;
      const tasks = recipe ? this.tasksFor(recipe) : [];
      const next = tasks[ss.taskIndex] || null;
      return {
        id: s.id, name: s.name, enabled: s.enabled, recipeId: s.recipeId, recipeName: recipe ? recipe.name : null,
        taskIndex: ss.taskIndex, totalTasks: tasks.length, complete: ss.complete, palletsDone: ss.palletsDone,
        boxesPlaced: tasks.slice(0, ss.taskIndex).filter((t) => t.kind === 'box').length,
        totalBoxes: tasks.filter((t) => t.kind === 'box').length,
        next: next ? { kind: next.kind, layerNo: next.layerNo, boxNo: next.boxNo } : null,
        heightMm: ss.taskIndex > 0 && tasks[ss.taskIndex - 1] ? tasks[ss.taskIndex - 1].topZ : 0,
      };
    });
  }

  /** Verifica che stazione/ricetta/linee siano pronte per produrre */
  checkStation(s) {
    const errs = [];
    if (!s.frameTaught) errs.push(`${s.name}: sistema di riferimento pallet non insegnato`);
    if (!s.entryTaught) errs.push(`${s.name}: punto di ingresso non insegnato`);
    const recipe = s.recipeId ? this.store.getRecipe(s.recipeId) : null;
    if (!recipe) errs.push(`${s.name}: nessuna ricetta assegnata`);
    else {
      if (recipe.interlayer && recipe.interlayer.enabled && !recipe.interlayer.pickTaught) {
        errs.push(`${s.name}: ricetta "${recipe.name}" - prelievo interfalda non insegnato`);
      }
      if (!this.tasksFor(recipe).length) errs.push(`${s.name}: la ricetta non contiene scatole`);
    }
    const lines = this.cell.lines.filter((l) => s.lines.indexOf(l.id) >= 0 && l.enabled);
    if (!lines.length) errs.push(`${s.name}: nessuna linea di prelievo attiva`);
    lines.forEach((l) => { if (!l.taught) errs.push(`${l.name}: punto di prelievo non insegnato`); });
    return errs;
  }

  /**
   * Richiesta del robot: prossimo ciclo.
   * ready[i] = DI scatola pronta linea i+1, present[i] = DI pallet presente stazione i+1
   */
  next(ready, present) {
    const cell = this.cell;
    ready = ready || [];
    present = present || [];
    this.lastInputs = { ready: ready.slice(), present: present.slice() };
    this.seq += 1;

    const stations = cell.stations.filter((s) => s.enabled);
    if (!stations.length) return this._err(2);

    // Ripristino automatico: pallet completo rimosso e nuovo pallet presente
    stations.forEach((s, i) => {
      const di = s.palletPresentDi;
      const idx = cell.stations.indexOf(s);
      if (!di || !di.enabled) return;
      const ss = this.stationState(s.id);
      const p = present[idx] ? 1 : 0;
      if (ss.complete && ss.lastPresent === 0 && p === 1) this.resetStation(s.id, 'nuovo pallet rilevato');
      ss.lastPresent = p;
    });

    const candidates = [];
    let allComplete = true;
    for (const s of stations) {
      const ss = this.stationState(s.id);
      const recipe = s.recipeId ? this.store.getRecipe(s.recipeId) : null;
      if (!recipe) return this._err(3);
      if (!s.frameTaught || !s.entryTaught) return this._err(4);
      const tasks = this.tasksFor(recipe);
      if (ss.taskIndex >= tasks.length) {
        if (!ss.complete) this._complete(s.id);
        continue;
      }
      allComplete = false;
      const idx = cell.stations.indexOf(s);
      if (s.palletPresentDi && s.palletPresentDi.enabled && !present[idx]) continue;
      const task = tasks[ss.taskIndex];
      if (task.kind === 'sheet') {
        if (!recipe.interlayer.pickTaught) return this._err(4);
        candidates.push({ s, ss, recipe, task, line: null });
        continue;
      }
      const lines = cell.lines.filter((l) => l.enabled && s.lines.indexOf(l.id) >= 0);
      const readyLines = lines.filter((l) => !l.boxReadyDi.enabled || ready[l.id - 1]);
      if (!readyLines.length) continue;
      if (readyLines.some((l) => !l.taught)) return this._err(4);
      // round robin tra le linee pronte di questa stazione
      const last = this.lineRR[s.id] || 0;
      const sorted = readyLines.slice().sort((a, b) => ((a.id <= last) - (b.id <= last)) || (a.id - b.id));
      candidates.push({ s, ss, recipe, task, line: sorted[0] });
    }

    if (!candidates.length) {
      const v = P.emptyVector(allComplete ? P.STATUS.ALL_DONE : P.STATUS.WAIT);
      v[P.IDX.seq] = this.seq;
      return v;
    }

    // round robin tra le stazioni candidate
    const lastS = this.lastServedStation;
    candidates.sort((a, b) => ((a.s.id <= lastS) - (b.s.id <= lastS)) || (a.s.id - b.s.id));
    const c = candidates[0];
    this.lastServedStation = c.s.id;
    if (c.line) this.lineRR[c.s.id] = c.line.id;

    const sheetsUsed = (this.state.sheets[c.recipe.id] || 0);
    const cyc = computeCycle(cell, c.recipe, c.s, c.line, c.task, sheetsUsed);
    const tasks = this.tasksFor(c.recipe);
    const v = P.emptyVector(c.task.kind === 'box' ? P.STATUS.BOX : P.STATUS.SHEET);
    const I = P.IDX;
    v[I.station] = c.s.id;
    v[I.line] = c.line ? c.line.id : 0;
    v[I.task] = c.ss.taskIndex + 1;
    v[I.layer] = c.task.layerNo;
    v[I.boxInLayer] = c.task.boxNo;
    v[I.totalTasks] = tasks.length;
    v[I.payloadMass] = cyc.payload.mass;
    v[I.payloadCx] = cyc.payload.centroid[0];
    v[I.payloadCy] = cyc.payload.centroid[1];
    v[I.payloadCz] = cyc.payload.centroid[2];
    P.putPose(v, I.prePick, cyc.prePick);
    P.putPose(v, I.pick, cyc.pick);
    P.putPose(v, I.postPick, cyc.postPick);
    P.putPose(v, I.entry, cyc.entry);
    P.putPose(v, I.prePlace, cyc.prePlace);
    P.putPose(v, I.place, cyc.place);
    P.putPose(v, I.postPlace, cyc.postPlace);
    const m = c.recipe.motion;
    v[I.speedEmpty] = m.speedEmpty;
    v[I.speedLoaded] = m.speedLoaded;
    v[I.speedSlow] = m.speedSlow;
    v[I.accel] = m.accel;
    if (c.task.kind === 'box') {
      v[I.pickDelay] = m.pickDelay;
      v[I.placeDelay] = m.placeDelay;
      v[I.boxReadyDelay] = m.boxReadyDelay || 0;
    } else {
      v[I.pickDelay] = c.recipe.interlayer.pickDelay;
      v[I.placeDelay] = c.recipe.interlayer.placeDelay;
    }
    v[I.emptyMass] = cell.tool.gripperMass || 0;
    v[I.seq] = this.seq;

    this.pending = { station: c.s.id, task: c.ss.taskIndex + 1, kind: c.task.kind, line: c.line ? c.line.id : 0, at: Date.now() };
    this.emit('cycle', Object.assign({ poses: cyc }, this.pending));
    return v;
  }

  /** Conferma deposito. Idempotente: avanza solo se il task coincide. */
  done(stationId, taskNo) {
    const ss = this.stationState(stationId);
    const s = this.cell.stations.find((x) => x.id === stationId);
    if (!s) return this._err(2);
    if (ss.taskIndex + 1 === taskNo) {
      const recipe = this.store.getRecipe(s.recipeId);
      const tasks = recipe ? this.tasksFor(recipe) : [];
      const task = tasks[ss.taskIndex];
      if (task && task.kind === 'sheet') {
        this.state.sheets[recipe.id] = (this.state.sheets[recipe.id] || 0) + 1;
      }
      ss.taskIndex += 1;
      this.state.stats.cycles = (this.state.stats.cycles || 0) + 1;
      if (task && task.kind === 'box') this.state.stats.boxes = (this.state.stats.boxes || 0) + 1;
      if (ss.taskIndex >= tasks.length) this._complete(stationId);
      this.store.saveState();
      this.emit('done', { station: stationId, task: taskNo, kind: task ? task.kind : null });
    }
    this.pending = null;
    const v = P.emptyVector(P.STATUS.ACK);
    v[P.IDX.station] = stationId;
    v[P.IDX.task] = ss.taskIndex;
    v[P.IDX.seq] = ++this.seq;
    return v;
  }

  fail(stationId, taskNo, code) {
    this.pending = null;
    this.emit('fail', { station: stationId, task: taskNo, code });
    const v = P.emptyVector(P.STATUS.ACK);
    v[P.IDX.seq] = ++this.seq;
    return v;
  }

  _complete(stationId) {
    const ss = this.stationState(stationId);
    if (ss.complete) return;
    ss.complete = true;
    ss.palletsDone = (ss.palletsDone || 0) + 1;
    this.store.saveState();
    this.emit('palletComplete', { station: stationId });
  }

  resetStation(stationId, reason) {
    const ss = this.stationState(stationId);
    ss.taskIndex = 0;
    ss.complete = false;
    this.store.saveState();
    this.emit('reset', { station: stationId, reason: reason || 'manuale' });
  }

  /** Imposta manualmente la ripartenza (es. dopo rimozione scatole) */
  setTaskIndex(stationId, index) {
    const s = this.cell.stations.find((x) => x.id === stationId);
    const recipe = s && s.recipeId ? this.store.getRecipe(s.recipeId) : null;
    const max = recipe ? this.tasksFor(recipe).length : 0;
    const ss = this.stationState(stationId);
    ss.taskIndex = Math.max(0, Math.min(max, Math.floor(index)));
    ss.complete = ss.taskIndex >= max && max > 0;
    this.store.saveState();
    this.emit('reset', { station: stationId, reason: `ripartenza da task ${ss.taskIndex + 1}` });
  }

  _err(code) {
    const v = P.emptyVector(P.STATUS.ERROR, code);
    v[P.IDX.seq] = this.seq;
    this.emit('error', { code, message: P.ERROR_CODES[code] });
    return v;
  }
}

module.exports = {
  buildTasks, stackHeight, computeCycle, conveyorFromTeach, pickPoseFor, palletPointToBase,
  loadedPayload, entryPoseFor, effectiveRot, addZ, Palletizer, isPose,
};
