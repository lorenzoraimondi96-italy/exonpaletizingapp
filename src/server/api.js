'use strict';
/** API REST dell'HMI */

const { Router, HttpError } = require('./http');
const G = require('../core/geometry');
const Pt = require('../core/pattern');
const PZ = require('../core/palletizer');
const { validateRecipe, defaultRecipe, isPose } = require('../core/model');
const { generateJks } = require('../jaka/jksGenerator');
const { buildAddon, ADDON_NAME } = require('../addon/buildAddon');

function num(v, name) {
  const x = Number(v);
  if (!isFinite(x)) throw new HttpError(400, `${name} non valido`);
  return x;
}

function buildApi(app) {
  const r = new Router();
  const store = app.store;
  const pz = app.pz;

  const findLine = (id) => {
    const l = store.getCell().lines.find((x) => x.id === Number(id));
    if (!l) throw new HttpError(404, 'Linea inesistente');
    return l;
  };
  const findStation = (id) => {
    const s = store.getCell().stations.find((x) => x.id === Number(id));
    if (!s) throw new HttpError(404, 'Stazione inesistente');
    return s;
  };
  const findRecipe = (id) => {
    const rc = store.getRecipe(id);
    if (!rc) throw new HttpError(404, 'Ricetta inesistente');
    return rc;
  };
  /** Posa dal body (manuale) oppure dal robot (posizione attuale) */
  const poseFrom = async (body) => {
    if (body.pose) {
      if (!isPose(body.pose.map(Number))) throw new HttpError(400, 'Posa non valida (6 numeri)');
      return { pose: body.pose.map(Number), warnings: [] };
    }
    return app.currentPose();
  };

  /* ------------------------- stato ------------------------- */
  r.get('/api/status', () => ({
    robot: app.robotSummary(),
    link: { port: app.link.port, clients: app.link.connectedCount },
    stations: pz.summary(),
    checks: store.getCell().stations.filter((s) => s.enabled).map((s) => ({ id: s.id, errors: pz.checkStation(s) })),
    pending: pz.pending || null,
    inputs: pz.lastInputs,
    stats: store.getState().stats,
    sheets: store.getState().sheets,
    simInputs: app.simInputs,
  }));

  r.get('/api/log', () => app.logBuf.slice(-200));

  r.get('/api/events', ({ req, res }) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 2000\n\n');
    const send = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
    app.on('event', send);
    const ka = setInterval(() => res.write(': ka\n\n'), 15000);
    req.on('close', () => { app.off('event', send); clearInterval(ka); });
    return undefined;
  });

  /* ------------------------- cella ------------------------- */
  r.get('/api/cell', () => store.getCell());
  // riporta la cella al layout standard EXON (postazione del pallettizzatore collaborativo del sito)
  r.post('/api/cell/standard-layout', () => {
    const { standardLayout } = require('../core/layout');
    const cell = standardLayout(store.getCell());
    store.saveCell(cell);
    pz.invalidate && pz.invalidate();
    app.log('info', 'Cella riportata al layout standard EXON');
    return cell;
  });
  r.put('/api/cell', ({ body }) => {
    const cur = store.getCell();
    if (!body || !Array.isArray(body.lines) || !Array.isArray(body.stations)) throw new HttpError(400, 'Configurazione non valida');
    const next = Object.assign({}, cur, body);
    // i campi calcolati delle linee restano coerenti
    next.lines.forEach((l) => {
      if (l.taught) l.conveyorPose = PZ.conveyorFromTeach(l.teachPose, Number(l.teachBoxHeight) || 0);
    });
    store.saveCell(next);
    pz.invalidate();
    app.log('info', 'Configurazione cella salvata');
    return store.getCell();
  });

  /* ------------------------- insegnamento ------------------------- */
  r.get('/api/robot/pose', () => app.currentPose());

  // Linea: posa insegnata SOPRA la scatola di riferimento + altezza scatola
  r.post('/api/teach/line/:id', async ({ params, body }) => {
    const line = findLine(params.id);
    const h = num(body.boxHeight, 'Altezza scatola');
    if (h < 0) throw new HttpError(400, 'Altezza scatola negativa');
    const p = await poseFrom(body);
    line.teachPose = p.pose;
    line.teachBoxHeight = h;
    line.conveyorPose = PZ.conveyorFromTeach(p.pose, h);
    line.taught = true;
    store.saveCell();
    pz.invalidate();
    app.log('info', `${line.name}: presa insegnata sopra scatola h=${h} mm, nastro a z=${line.conveyorPose[2]}`);
    return { line, warnings: p.warnings };
  });

  // Stazione: punti UCS pallet (origin / xPoint / xyPoint) oppure frame diretto
  r.post('/api/teach/station/:id/frame', async ({ params, body }) => {
    const st = findStation(params.id);
    if (body.frame) {
      if (!isPose(body.frame.map(Number))) throw new HttpError(400, 'Frame non valido');
      st.frame = body.frame.map(Number);
      st.frameTaught = true;
      store.saveCell();
      return { station: st, warnings: [] };
    }
    const which = body.point;
    if (['origin', 'xPoint', 'xyPoint'].indexOf(which) < 0) throw new HttpError(400, 'Punto UCS non valido');
    const p = await poseFrom(body);
    st.frameTeach[which] = p.pose;
    const t = st.frameTeach;
    if (t.origin && t.xPoint && t.xyPoint) {
      try {
        st.frame = G.frameFrom3Points(t.origin, t.xPoint, t.xyPoint);
        st.frameTaught = true;
      } catch (e) {
        throw new HttpError(400, `Calcolo UCS impossibile: ${e.message}`);
      }
    }
    store.saveCell();
    return { station: st, warnings: p.warnings };
  });

  r.post('/api/teach/station/:id/entry', async ({ params, body }) => {
    const st = findStation(params.id);
    const p = await poseFrom(body);
    st.entryPose = p.pose;
    st.entryTaught = true;
    store.saveCell();
    return { station: st, warnings: p.warnings };
  });

  // Interfalda della ricetta: posa SOPRA la pila piena
  r.post('/api/teach/recipe/:id/sheet', async ({ params, body }) => {
    const rc = findRecipe(params.id);
    const p = await poseFrom(body);
    rc.interlayer.pickPose = p.pose;
    rc.interlayer.pickTaught = true;
    const saved = store.saveRecipe(rc);
    store.getState().sheets[rc.id] = 0;
    store.saveState();
    pz.invalidate();
    return { recipe: saved, warnings: p.warnings };
  });

  r.post('/api/sheets/:id/reload', ({ params }) => {
    findRecipe(params.id);
    store.getState().sheets[params.id] = 0;
    store.saveState();
    app.log('info', `Pila interfalde ricaricata (ricetta ${params.id})`);
    return { ok: true };
  });

  /* ------------------------- ricette ------------------------- */
  r.get('/api/recipes', () => store.listRecipes());
  r.get('/api/recipes/:id', ({ params }) => findRecipe(params.id));
  r.get('/api/recipe-template', () => defaultRecipe('nuova_ricetta', 'Nuova ricetta'));
  r.put('/api/recipes/:id', ({ params, body }) => {
    if (body.id !== params.id) throw new HttpError(400, 'ID ricetta incoerente');
    const errs = validateRecipe(body);
    // le ricette incomplete si possono salvare (bozza) ma vengono segnalate
    const inUse = store.getCell().stations.filter((s) => s.recipeId === body.id && pz.stationState(s.id).taskIndex > 0 && !pz.stationState(s.id).complete);
    const saved = store.saveRecipe(body);
    pz.invalidate();
    app.log('info', `Ricetta ${body.id} salvata`);
    return { recipe: saved, errors: errs, warning: inUse.length ? 'Ricetta in uso su un pallet in corso: verificare il punto di ripartenza' : null };
  });
  r.del('/api/recipes/:id', ({ params }) => {
    if (store.getCell().stations.some((s) => s.recipeId === params.id)) throw new HttpError(409, 'Ricetta assegnata a una stazione');
    store.deleteRecipe(params.id);
    return { ok: true };
  });
  r.get('/api/recipes/:id/tasks', ({ params }) => {
    const rc = findRecipe(params.id);
    const tasks = PZ.buildTasks(rc);
    return { tasks, height: tasks.length ? tasks[tasks.length - 1].topZ : 0, errors: validateRecipe(rc) };
  });

  /* ------------------------- schemi strato ------------------------- */
  r.post('/api/pattern/generate', ({ body }) => {
    const pallet = { length: num(body.pallet.length, 'Lunghezza pallet'), width: num(body.pallet.width, 'Larghezza pallet') };
    const box = { length: num(body.box.length, 'Lunghezza scatola'), width: num(body.box.width, 'Larghezza scatola'), height: 1 };
    const opts = { gap: Number(body.gap) || 0, overhang: Number(body.overhang) || 0 };
    let boxes = Pt.generateLayer(body.type || 'columnBest', pallet, box, opts);
    if (body.mirror) boxes = Pt.mirrorLayer(boxes, pallet, body.mirror);
    boxes = Pt.sortForPlacement(boxes, pallet, Number(body.startCorner) || 0);
    return { boxes, errors: Pt.validateLayer(boxes, pallet, box, opts.overhang) };
  });
  r.post('/api/pattern/validate', ({ body }) => ({
    errors: Pt.validateLayer(body.boxes || [], body.pallet, body.box, Number(body.overhang) || 0),
  }));
  r.post('/api/pattern/sort', ({ body }) => ({
    boxes: Pt.sortForPlacement(body.boxes || [], body.pallet, Number(body.startCorner) || 0),
  }));

  /* ------------------------- produzione ------------------------- */
  r.post('/api/production/station/:id/assign', ({ params, body }) => {
    const st = findStation(params.id);
    if (body.recipeId) findRecipe(body.recipeId);
    const ss = pz.stationState(st.id);
    if (st.recipeId !== body.recipeId && ss.taskIndex > 0 && !ss.complete && !body.force) {
      throw new HttpError(409, 'Pallet in corso: completare o azzerare prima di cambiare ricetta');
    }
    st.recipeId = body.recipeId || null;
    store.saveCell();
    pz.resetStation(st.id, 'cambio ricetta');
    return { ok: true };
  });
  r.post('/api/production/station/:id/reset', ({ params }) => { findStation(params.id); pz.resetStation(Number(params.id), 'manuale da HMI'); return { ok: true }; });
  r.post('/api/production/station/:id/set-task', ({ params, body }) => {
    findStation(params.id);
    pz.setTaskIndex(Number(params.id), num(body.index, 'Indice'));
    return { ok: true };
  });
  r.post('/api/sim/inputs', ({ body }) => {
    ['r1', 'r2', 'p1', 'p2'].forEach((k) => { if (k in body) app.simInputs[k] = body[k] ? 1 : 0; });
    return app.simInputs;
  });

  /* ------------------------- robot ------------------------- */
  r.post('/api/robot/connect', async () => { await app.connectRobot(); return app.robotSummary(); });
  r.post('/api/robot/disconnect', () => { app.disconnectRobot(); return app.robotSummary(); });
  const actions = {
    power_on: (c) => c.powerOn(), power_off: (c) => c.powerOff(), enable: (c) => c.enable(), disable: (c) => c.disable(),
    clear_error: (c) => c.clearError(), play: (c) => c.playProgram(), pause: (c) => c.pauseProgram(),
    resume: (c) => c.resumeProgram(), stop: (c) => c.stopProgram(),
    load: (c) => c.loadProgram(store.getCell().robot.programName),
  };
  r.post('/api/robot/action/:name', async ({ params, body }) => {
    const c = app.requireRobot();
    if (params.name === 'rapid_rate') {
      const v = num(body.value, 'Velocità');
      if (v <= 0 || v > 1) throw new HttpError(400, 'Velocità tra 0.01 e 1');
      await c.rapidRate(v);
    } else {
      const fn = actions[params.name];
      if (!fn) throw new HttpError(404, 'Azione sconosciuta');
      await fn(c);
    }
    app.log('info', `Robot: ${params.name}`);
    return app.robotSummary();
  });

  /* ------------------------- programma JKS ------------------------- */
  r.get('/api/jks', ({ res, query }) => {
    const text = generateJks(store.getCell());
    const headers = { 'Content-Type': 'text/plain; charset=utf-8' };
    if (query.download) headers['Content-Disposition'] = 'attachment; filename="EXON_PALLET.jks"';
    res.writeHead(200, headers);
    res.end(text);
    return undefined;
  });

  /* ------------------------- pacchetto AddOn JAKA ------------------------- */
  r.get('/api/addon', ({ res }) => {
    const cell = store.getCell();
    const url = `http://${cell.link.hostIp}:${app.opts.httpPort || 8080}/`;
    const buf = buildAddon(url);
    res.writeHead(200, {
      'Content-Type': 'application/gzip',
      'Content-Disposition': `attachment; filename="${ADDON_NAME}.tar.gz"`,
      'Content-Length': buf.length,
    });
    res.end(buf);
    return undefined;
  });

  return r;
}

module.exports = { buildApi };
