/* HMI EXON Palletizer. Compatibile Chromium 74 (JAKA App): niente ?. ?? replaceAll */
'use strict';

const { h, clear, api, toast, fail } = UI;

const S = {
  view: 'production',
  cell: null,
  recipes: [],
  status: null,
  recipe: null,         // ricetta in modifica
  recipeDirty: false,
  recipeTab: 'box',
  layerIdx: 0,
  cellTab: 'lines',
  prod: {},             // riferimenti DOM vista produzione
  recipeCache: {},
  log: [],
  v3d: null,            // vista 3D (una sola, spostata tra le pagine)
  robotState: null,     // ultimo stato robot in tempo reale (giunti, uscite)
  models: [],           // modelli robot disponibili
};

const STANDARD_PALLETS = [
  ['', 'Personalizzato'],
  ['1200x800x144', 'EUR / EPAL 1200x800'],
  ['1200x1000x144', 'ISO 1200x1000'],
  ['800x600x144', 'Mezzo EUR 800x600'],
  ['1140x1140x150', 'Pallet 1140x1140'],
];

/* ============================== avvio ============================== */
function init() {
  document.getElementById('nav').addEventListener('click', (e) => {
    const b = e.target.closest ? e.target.closest('button') : e.target;
    const v = b && b.getAttribute('data-view');
    if (v) show(v);
  });
  api('GET', 'models/jaka/index.json').then((m) => { S.models = m; }).catch(() => {});
  Promise.all([loadCell(), loadRecipes()]).then(() => apply3dSetting()).then(() => {
    show('production');
    pollStatus();
    setInterval(pollStatus, 1000);
    subscribe();
  }).catch(fail);
}

function show(view) {
  S.view = view;
  Array.prototype.forEach.call(document.querySelectorAll('#nav button'), (b) => {
    b.className = b.getAttribute('data-view') === view ? 'active' : '';
  });
  Array.prototype.forEach.call(document.querySelectorAll('.view'), (s) => {
    s.className = 'view' + (s.id === 'view-' + view ? ' active' : '');
  });
  if (view !== 'production' && view !== 'robot3d' && S.v3d) S.v3d.view.detach();
  if (view === 'production') renderProduction();
  if (view === 'robot3d') renderRobot3d();
  if (view === 'recipes') renderRecipes();
  if (view === 'cell') renderCell();
  if (view === 'program') renderProgram();
  if (view === 'log') renderLog();
}

function loadCell() { return api('GET', '/api/cell').then((c) => { S.cell = c; }); }
function loadRecipes() { return api('GET', '/api/recipes').then((r) => { S.recipes = r; }); }

function subscribe() {
  if (!window.EventSource) return;
  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    let ev;
    try { ev = JSON.parse(m.data); } catch (e) { return; }
    if (ev.type === 'log') {
      S.log.push(ev.data);
      if (S.log.length > 300) S.log.shift();
      if (S.view === 'log') appendLog(ev.data);
      if (ev.data.level === 'error') toast(ev.data.msg, true);
    }
    if (ev.type === 'robotState') { S.robotState = ev.data; update3d(); }
    if (ev.type === 'done' || ev.type === 'reset' || ev.type === 'palletComplete') pollStatus();
  };
}

function pollStatus() {
  return api('GET', '/api/status').then((st) => {
    S.status = st;
    renderPills();
    if (S.view === 'production') updateProduction();
    update3d();
  }).catch(() => {
    const p = document.getElementById('pills');
    clear(p).appendChild(h('span', { class: 'pill bad', text: 'Server non raggiungibile' }));
  });
}

function renderPills() {
  const st = S.status;
  const p = clear(document.getElementById('pills'));
  const r = st.robot;
  const rs = r.status || {};
  const pill = (label, on, bad) => h('span', { class: 'pill' + (on ? ' on' : (bad ? ' bad' : '')), text: label });
  if (r.simulate) p.appendChild(h('span', { class: 'pill mid', text: 'SIMULAZIONE' }));
  p.appendChild(pill(r.connected ? 'Robot connesso' : 'Robot non connesso', r.connected, !r.connected));
  if (r.connected) {
    p.appendChild(pill(rs.poweredOn ? 'Alimentato' : 'Non alimentato', rs.poweredOn));
    p.appendChild(pill(rs.enabled ? 'Abilitato' : 'Disabilitato', rs.enabled));
    if (rs.emergencyStop) p.appendChild(pill('EMERGENZA', false, true));
    if (rs.protectiveStop) p.appendChild(pill('Arresto protettivo', false, true));
  }
  p.appendChild(pill(st.link.clients ? 'Programma robot collegato' : 'Programma robot non collegato', st.link.clients > 0));
  if (r.modelCheck && r.modelCheck.ok === false) p.appendChild(pill('Modello robot diverso' + (r.modelCheck.bestName ? ': ' + r.modelCheck.bestName : ''), false, true));
}

function getRecipe(id) {
  if (!id) return Promise.resolve(null);
  return api('GET', '/api/recipes/' + encodeURIComponent(id)).then((rc) =>
    api('GET', '/api/recipes/' + encodeURIComponent(id) + '/tasks').then((t) => {
      S.recipeCache[id] = { recipe: rc, tasks: t.tasks };
      return S.recipeCache[id];
    }));
}

/* ============================== PRODUZIONE ============================== */
function renderProduction() {
  const root = clear(document.getElementById('view-production'));
  S.prod = { stations: {} };
  root.appendChild(h('h2', null, h('span', { class: 'k', text: 'EXON Palletizer' }), 'Produzione'));
  const slot = h('div');
  root.appendChild(slot);
  attach3d(slot, false);
  const grid = h('div', { class: 'grid two' });
  root.appendChild(grid);
  S.cell.stations.forEach((s) => {
    const card = h('div', { class: 'card' });
    grid.appendChild(card);
    const ref = { card };
    S.prod.stations[s.id] = ref;
    const recipeSel = h('select');
    recipeSel.appendChild(h('option', { value: '', text: '- nessuna -' }));
    S.recipes.forEach((r) => recipeSel.appendChild(h('option', { value: r.id, text: r.name + ' (' + r.id + ')', selected: r.id === s.recipeId })));
    ref.badge = h('span', { class: 'badge' });
    ref.progress = h('div', { style: { width: '0%' } });
    ref.kBoxes = h('b', { text: '-' }); ref.kLayer = h('b', { text: '-' }); ref.kHeight = h('b', { text: '-' }); ref.kDone = h('b', { text: '-' });
    ref.layerCanvas = h('canvas', { class: 'layer' });
    ref.stackCanvas = h('canvas', { class: 'layer' });
    ref.errors = h('ul', { class: 'errors' });
    ref.nextInfo = h('div', { class: 'muted' });
    UI.append(card, [
      h('div', { class: 'row' }, h('h3', { text: s.name, style: { margin: 0 } }), ref.badge, h('span', { class: 'spacer' }),
        s.enabled ? null : h('span', { class: 'muted', text: 'stazione disattivata (Cella > Pallet)' })),
      h('div', { class: 'row' }, h('label', { class: 'f wide' }, 'Ricetta', recipeSel),
        h('button', { class: 'btn', text: 'Assegna', onclick: () => assignRecipe(s.id, recipeSel.value) })),
      h('div', { class: 'progress', style: { marginTop: '10px' } }, ref.progress),
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi' }, ref.kBoxes, h('span', { text: 'scatole' })),
        h('div', { class: 'kpi' }, ref.kLayer, h('span', { text: 'strato' })),
        h('div', { class: 'kpi' }, ref.kHeight, h('span', { text: 'altezza pila mm' })),
        h('div', { class: 'kpi' }, ref.kDone, h('span', { text: 'pallet completati' }))),
      ref.nextInfo,
      ref.errors,
      h('div', { class: 'grid', style: { gridTemplateColumns: '3fr 2fr', marginTop: '8px' } }, ref.layerCanvas, ref.stackCanvas),
      h('div', { class: 'row', style: { marginTop: '10px' } },
        h('button', { class: 'btn danger', text: 'Azzera pallet (nuovo pallet)', onclick: () => resetStation(s.id) }),
        h('button', { class: 'btn', text: 'Riparti da...', onclick: () => setTask(s.id) })),
    ]);
    ref.lc = new LayerCanvas(ref.layerCanvas, { pallet: { length: 1200, width: 800 }, box: { length: 1, width: 1 }, boxes: [], maxHeight: 300 });
  });

  // pannello robot
  const robot = h('div', { class: 'card' });
  S.prod.robotInfo = h('div', { class: 'muted' });
  const rb = (label, action, cls) => h('button', { class: 'btn ' + (cls || ''), text: label, onclick: () => robotAction(action) });
  const speed = h('input', { type: 'range', min: 5, max: 100, step: 5, value: 100 });
  const speedLbl = h('span', { text: '100%' });
  speed.addEventListener('input', () => { speedLbl.textContent = speed.value + '%'; });
  speed.addEventListener('change', () => robotAction('rapid_rate', { value: Number(speed.value) / 100 }));
  UI.append(robot, [
    h('h3', { text: 'Robot' }),
    h('div', { class: 'row' },
      h('button', { class: 'btn', text: 'Connetti', onclick: () => api('POST', '/api/robot/connect').then(pollStatus).catch(fail) }),
      h('button', { class: 'btn', text: 'Disconnetti', onclick: () => api('POST', '/api/robot/disconnect').then(pollStatus).catch(fail) }),
      rb('Accendi', 'power_on'), rb('Spegni', 'power_off'), rb('Abilita', 'enable'), rb('Disabilita', 'disable'), rb('Reset errori', 'clear_error')),
    h('div', { class: 'row' },
      rb('Carica programma', 'load'), rb('Avvia', 'play', 'ok'), rb('Pausa', 'pause'), rb('Riprendi', 'resume'), rb('Stop', 'stop', 'danger'),
      h('label', { class: 'f' }, 'Velocità globale', h('div', { class: 'row' }, speed, speedLbl))),
    S.prod.robotInfo,
  ]);
  root.appendChild(robot);

  S.prod.sim = h('div', { class: 'card' });
  root.appendChild(S.prod.sim);
  updateProduction();
}

function updateProduction() {
  const st = S.status;
  if (!st || !S.prod.stations) return;
  st.stations.forEach((ss) => {
    const ref = S.prod.stations[ss.id];
    if (!ref) return;
    const pct = ss.totalTasks ? Math.round(100 * ss.taskIndex / ss.totalTasks) : 0;
    ref.progress.style.width = pct + '%';
    ref.kBoxes.textContent = ss.boxesPlaced + ' / ' + ss.totalBoxes;
    ref.kLayer.textContent = ss.next ? String(ss.next.layerNo || 1) : (ss.complete ? 'fine' : '-');
    ref.kHeight.textContent = String(Math.round(ss.heightMm));
    ref.kDone.textContent = String(ss.palletsDone || 0);
    ref.badge.className = 'badge ' + (ss.complete ? 'ok' : '');
    ref.badge.textContent = !ss.enabled ? 'Disattiva' : (ss.complete ? 'Completo - cambiare pallet' : (ss.taskIndex ? 'In produzione' : 'Pronto'));
    ref.nextInfo.textContent = ss.next
      ? 'Prossimo: ' + (ss.next.kind === 'sheet' ? 'interfalda' : 'scatola ' + ss.next.boxNo) + ' - task ' + (ss.taskIndex + 1) + ' di ' + ss.totalTasks
      : '';
    const chk = (st.checks || []).filter((c) => c.id === ss.id)[0];
    clear(ref.errors);
    if (chk) chk.errors.forEach((e) => ref.errors.appendChild(h('li', { text: e })));
    // disegni
    if (ss.recipeId) {
      const cached = S.recipeCache[ss.recipeId];
      if (!cached) { getRecipe(ss.recipeId).then(updateProduction).catch(() => {}); return; }
      const rc = cached.recipe, tasks = cached.tasks;
      const cur = tasks[Math.min(ss.taskIndex, tasks.length - 1)];
      if (cur) {
        const layerNo = ss.complete ? tasks[tasks.length - 1].layerNo : cur.layerNo;
        const layerTasks = tasks.filter((t) => t.kind === 'box' && t.layerNo === (layerNo || 1));
        const firstIdx = tasks.indexOf(layerTasks[0]);
        const done = ss.complete ? layerTasks.length : Math.max(0, ss.taskIndex - firstIdx);
        ref.lc.set({ pallet: rc.pallet, box: rc.box, boxes: layerTasks.map((t) => ({ x: t.x, y: t.y, rot: t.rot })), doneCount: cur.kind === 'sheet' && !ss.complete ? 0 : done });
      }
      drawStack(ref.stackCanvas, rc, tasks, ss.taskIndex);
    }
  });
  const r = st.robot;
  const rs = r.status || {};
  const pend = st.pending;
  S.prod.robotInfo.textContent =
    'Programma robot: ' + (st.link.clients ? 'collegato' : 'in attesa di collegamento sulla porta ' + st.link.port) +
    (pend ? ' | ciclo in corso: stazione ' + pend.station + ', task ' + pend.task + (pend.line ? ', linea ' + pend.line : ', interfalda') : '') +
    (rs.tcp ? ' | TCP ' + UI.fmtPose(rs.tcp) : '') +
    ' | scatole totali ' + (st.stats.boxes || 0);

  // ingressi simulati
  const sim = clear(S.prod.sim);
  if (r.simulate) {
    const inp = st.simInputs || {};
    const tg = (k, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!inp[k], onchange: (e) => {
      const b = {}; b[k] = e.target.checked;
      api('POST', '/api/sim/inputs', b).then(pollStatus).catch(fail);
    } }), label);
    UI.append(sim, [h('h3', { text: 'Ingressi simulati' }),
      h('p', { class: 'hint', text: 'Modalità simulazione: "Accendi", "Abilita", poi "Avvia" fa partire un robot virtuale che esegue lo stesso ciclo del programma JKS.' }),
      h('div', { class: 'row' }, tg('r1', 'Scatola pronta linea 1'), tg('r2', 'Scatola pronta linea 2'), tg('p1', 'Pallet presente A'), tg('p2', 'Pallet presente B'))]);
  } else sim.style.display = 'none';
}

/* ============================== VISTA 3D ============================== */
function make3d() {
  if (S.v3d) return S.v3d;
  if (!window.THREE || !window.Scene3D) return null;
  const scena = h('div', { class: 'scena' });
  const stato = h('div', { class: 'stato' });
  const giunti = h('div', { class: 'giunti' });
  const avviso = h('div', { class: 'avviso', style: { display: 'none' } });
  const box = h('div', { class: 'v3d' });
  let view;
  try { view = new Scene3D.View(scena); } catch (e) {
    UI.append(box, h('div', { class: 'card', text: 'Vista 3D non disponibile su questo dispositivo (WebGL): ' + e.message }));
    S.v3d = { box: box, view: { attach: () => {}, detach: () => {} }, broken: true };
    return S.v3d;
  }
  const vb = (label, name) => h('button', { class: 'tb', text: label, onclick: () => view.view(name) });
  const full = h('button', { class: 'tb', text: 'Schermo intero', onclick: () => {
    const on = box.className.indexOf('pieno') < 0;
    box.className = 'v3d' + (on ? ' pieno' : '');
    full.className = 'tb' + (on ? ' on' : '');
    setTimeout(() => view.resize(), 30);
  } });
  UI.append(scena, [stato, giunti, avviso, h('div', { class: 'logo-sim' }, h('img', { src: 'img/logo-bianco.png', alt: 'EXON' }))]);
  UI.append(box, [scena, h('div', { class: 'barra' },
    h('span', { class: 'lbl', text: 'Punti di vista' }), vb('3D', 'iso'), vb('Alto', 'alto'), vb('Fronte', 'fronte'), vb('Lato', 'lato'),
    h('span', { class: 'sp' }), full)]);
  S.v3d = { box: box, view: view, stato: stato, giunti: giunti, avviso: avviso, first: true };
  return S.v3d;
}

/** vista 3D accesa? (Cella > Robot e rete). Spenta: niente librerie 3D caricate, niente pagina Robot 3D */
function is3d() { return !!(S.cell && S.cell.hmi && S.cell.hmi.view3d); }

let scripts3d = null;
function load3dScripts() {
  if (scripts3d) return scripts3d;
  const files = ['vendor/three.min.js', 'vendor/OrbitControls.js', 'kinematics.js', 'scene3d.js'];
  scripts3d = files.reduce((p, src) => p.then(() => new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src; el.onload = resolve; el.onerror = () => reject(new Error('Non caricato: ' + src));
    document.body.appendChild(el);
  })), Promise.resolve());
  return scripts3d;
}

function apply3dSetting() {
  const btn = document.querySelector('#nav button[data-view=robot3d]');
  if (btn) btn.style.display = is3d() ? '' : 'none';
  if (!is3d()) {
    if (S.v3d && !S.v3d.broken) S.v3d.view.detach();
    if (S.view === 'robot3d') show('production');
    return Promise.resolve();
  }
  return load3dScripts().catch(fail);
}

function attach3d(parent, big) {
  if (!is3d()) return;
  const v = make3d();
  if (!v) return;
  parent.appendChild(v.box);
  v.box.querySelector('.scena').style.height = big ? 'calc(100vh - 210px)' : '';
  v.view.attach();
  update3d();
}

/** aggiorna la vista 3D con cella, ricette, stato produzione e giunti */
function update3d() {
  if (!is3d()) return;
  const v = S.v3d;
  if (!v || v.broken || !v.view.visible || !S.cell) return;
  const c = S.cell, st = S.status;
  v.view.setModel(c.robot.model || 'jaka_zu12', c.tool);
  const rs = (st && st.robot && st.robot.status) || {};
  const live = S.robotState || {};
  const joints = live.joints || rs.joints;
  const connected = st && st.robot && st.robot.connected;
  if (joints) v.view.setJoints(joints);
  // pallet, nastri, interfalde
  const stations = [], stacks = [], seen = {}, lineBoxes = {};
  c.stations.forEach((s) => {
    const ss = st ? st.stations.filter((x) => x.id === s.id)[0] : null;
    const rid = (ss && ss.recipeId) || s.recipeId;
    const cached = rid ? S.recipeCache[rid] : null;
    if (rid && !cached) getRecipe(rid).then(update3d).catch(() => {});
    stations.push({ station: s, recipe: cached ? cached.recipe : null, tasks: cached ? cached.tasks : null, taskIndex: ss ? ss.taskIndex : 0 });
    if (cached && cached.recipe.interlayer && cached.recipe.interlayer.enabled && cached.recipe.interlayer.pickTaught && !seen[rid]) {
      seen[rid] = true;
      stacks.push({ recipe: cached.recipe, used: (st && st.sheets && st.sheets[rid]) || 0 });
    }
    if (cached) s.lines.forEach((lid) => { if (!lineBoxes[lid]) lineBoxes[lid] = { l: cached.recipe.box.length, w: cached.recipe.box.width, h: cached.recipe.box.height }; });
  });
  c.lines.forEach((l) => {
    const b = lineBoxes[l.id] || (lineBoxes[l.id] = { l: 400, w: 300, h: l.teachBoxHeight || 250 });
    b.ready = isLineReady(l);
  });
  v.view.setCell({ cell: c, stations: stations, sheetStacks: stacks, lineBoxes: lineBoxes });
  // oggetto in presa (ventose accese)
  const pend = st && st.pending;
  const sheetOn = c.io.sheetVacuumDo && c.io.sheetVacuumDo.enabled && outOn(c.io.sheetVacuumDo, live, rs);
  const boxOn = outOn(c.io.vacuumDo, live, rs);
  let held = null;
  if (boxOn || sheetOn) {
    const sid = pend ? pend.station : (c.stations[0] && c.stations[0].id);
    const stn = stations.filter((x) => x.station.id === sid)[0];
    const rc = stn && stn.recipe;
    if (rc && ((pend && pend.kind === 'sheet') || (sheetOn && !boxOn))) {
      held = { l: rc.interlayer.length, w: rc.interlayer.width, h: rc.interlayer.thickness || 3, sheet: true };
    } else if (rc) held = { l: rc.box.length, w: rc.box.width, h: rc.box.height };
  }
  v.view.setHeld(held);
  if (v.first && v.view.robot) { v.first = false; v.view.view('iso'); }
  // scritte sopra la scena
  const model = (S.models.filter((m) => m.id === c.robot.model)[0] || {}).name || c.robot.model;
  v.stato.innerHTML = '';
  UI.append(v.stato, [document.createTextNode(model + ' · '), h('i', { text: connected ? (c.robot.simulate ? 'simulazione' : 'in tempo reale') : 'non connesso' })]);
  if (joints) {
    v.giunti.style.display = '';
    v.giunti.innerHTML = '';
    UI.append(v.giunti, [h('b', { text: 'Giunti °' }), document.createTextNode(joints.map((q, i) => 'J' + (i + 1) + ' ' + Number(q).toFixed(1)).join('  '))]);
    const tcp = live.tcp || rs.tcp;
    if (tcp) UI.append(v.giunti, [h('b', { text: 'TCP mm / °', style: { marginTop: '4px' } }), document.createTextNode(UI.fmtPose(tcp))]);
  } else v.giunti.style.display = 'none';
  v.avviso.style.display = connected ? 'none' : '';
  v.avviso.textContent = 'Robot non connesso: la posizione mostrata non è quella reale';
  const mc = st && st.robot && st.robot.modelCheck;
  if (connected && mc && mc.ok === false) {
    v.avviso.style.display = '';
    v.avviso.textContent = 'Attenzione: il robot collegato ' + (mc.bestName ? 'sembra un ' + mc.bestName : 'non è il modello scelto') + ' (in Cella è scelto ' + model + ')';
  }
  if (v.view.error) { v.avviso.style.display = ''; v.avviso.textContent = v.view.error; }
}

function outOn(io, live, rs) {
  if (!io || io.enabled === false) return false;
  const arr = io.type === 1 ? (live.tioDout || rs.tioDout) : (live.dout || rs.dout);
  return !!(arr && arr[io.index]);
}

function isLineReady(l) {
  const st = S.status;
  if (!st) return true;
  if (st.robot && st.robot.simulate) return !!(st.simInputs || {})['r' + l.id];
  const di = l.boxReadyDi;
  if (!di || !di.enabled) return true;
  const rs = (st.robot && st.robot.status) || {};
  const arr = di.type === 1 ? rs.tioDin : rs.din;
  return !!(arr && arr[di.index]);
}

/** esito del riconoscimento del modello di robot collegato */
function modelCheckBox(c) {
  const st = S.status, mc = st && st.robot && st.robot.modelCheck;
  if (!mc) return h('p', { class: 'hint', text: 'Con il robot collegato l\'app controlla che il modello scelto sia quello vero (confronta giunti e posizione TCP).' });
  if (mc.ok === null) return h('p', { class: 'hint', text: 'Controllo del modello non possibile: ' + mc.reason + '.' });
  if (mc.ok) return h('p', { class: 'hint status-ok', text: 'Il modello scelto corrisponde al robot collegato.' });
  return h('div', { class: 'hint box' },
    h('b', { class: 'status-bad', text: 'Il robot collegato non è il modello scelto. ' }),
    mc.best ? h('span', null, 'Sembra un ', h('b', { text: mc.bestName }), '. ',
      h('button', { class: 'btn small', text: 'Usa ' + mc.bestName, onclick: () => { c.robot.model = mc.best; saveCell().then(() => { toast('Modello robot: ' + mc.bestName); renderCell(); }).catch(fail); } }))
      : h('span', { text: 'Nessun modello corrisponde: verificare che il sistema utente attivo sia la base (0).' }));
}

function renderRobot3d() {
  const root = clear(document.getElementById('view-robot3d'));
  root.appendChild(h('h2', null, h('span', { class: 'k', text: 'Tempo reale' }), 'Robot 3D'));
  const slot = h('div');
  root.appendChild(slot);
  attach3d(slot, true);
  root.appendChild(h('p', { class: 'hint', text: 'Il robot si muove con i giunti letti dal controller JAKA (porta 10000). Trascina per girare la vista, rotella o due dita per lo zoom, tasto destro per spostare. Modello del robot e altezza della base: Cella > Robot e rete.' }));
}

function assignRecipe(stationId, recipeId) {
  api('POST', '/api/production/station/' + stationId + '/assign', { recipeId: recipeId }).then(() => {
    toast('Ricetta assegnata');
    return loadCell();
  }).then(pollStatus).catch((e) => {
    if (/in corso/.test(e.message)) {
      UI.confirm(e.message + '. Forzare il cambio (il pallet attuale verrà azzerato)?').then((ok) => {
        if (ok) api('POST', '/api/production/station/' + stationId + '/assign', { recipeId: recipeId, force: true }).then(loadCell).then(pollStatus).catch(fail);
      });
    } else fail(e);
  });
}

function resetStation(id) {
  UI.confirm('Azzerare il conteggio del pallet? Usare solo con pallet vuoto in posizione.').then((ok) => {
    if (ok) api('POST', '/api/production/station/' + id + '/reset').then(pollStatus).catch(fail);
  });
}

function setTask(id) {
  const m = document.getElementById('modal');
  const box = clear(document.getElementById('modal-box'));
  const inp = h('input', { type: 'number', min: 1, step: 1, value: 1 });
  UI.append(box, [
    h('p', { text: 'Ripartire dal task numero (1 = primo elemento del pallet). I task precedenti vengono considerati già depositati.' }),
    inp,
    h('div', { class: 'row', style: { marginTop: '12px' } }, h('span', { class: 'spacer' }),
      h('button', { class: 'btn', text: 'Annulla', onclick: () => { m.className = 'modal hidden'; } }),
      h('button', { class: 'btn primary', text: 'Imposta', onclick: () => {
        m.className = 'modal hidden';
        api('POST', '/api/production/station/' + id + '/set-task', { index: Number(inp.value) - 1 }).then(pollStatus).catch(fail);
      } })),
  ]);
  m.className = 'modal';
}

function robotAction(name, body) {
  api('POST', '/api/robot/action/' + name, body || {}).then(() => { toast('Comando inviato: ' + name); pollStatus(); }).catch(fail);
}

/* ============================== RICETTE ============================== */
function renderRecipes() {
  const root = clear(document.getElementById('view-recipes'));
  root.appendChild(h('h2', null, h('span', { class: 'k', text: 'Formati e schemi' }), 'Ricette pallet'));
  const list = h('table', { class: 'list' });
  list.appendChild(h('tr', null, h('th', { text: 'Ricetta' }), h('th', { text: 'Scatola' })));
  S.recipes.forEach((r) => {
    const tr = h('tr', { class: S.recipe && S.recipe.id === r.id ? 'sel' : '', onclick: () => openRecipe(r.id) },
      h('td', null, h('b', { text: r.name }), h('div', { class: 'muted', text: r.id })),
      h('td', { class: 'muted', text: r.box.length + 'x' + r.box.width + 'x' + r.box.height + ' su ' + r.pallet.length + 'x' + r.pallet.width }));
    list.appendChild(tr);
  });
  const left = h('div', { class: 'card' },
    h('div', { class: 'row' }, h('h3', { text: 'Elenco', style: { margin: 0 } }), h('span', { class: 'spacer' }),
      h('button', { class: 'btn primary small', text: 'Nuova', onclick: newRecipe }),
      S.recipe ? h('button', { class: 'btn small', text: 'Duplica', onclick: duplicateRecipe }) : null,
      S.recipe ? h('button', { class: 'btn small danger', text: 'Elimina', onclick: deleteRecipe }) : null),
    list);
  const editor = h('div', { id: 'recipe-editor' });
  root.appendChild(h('div', { class: 'grid', style: { gridTemplateColumns: 'minmax(260px, 1fr) 3fr' } }, left, editor));
  renderRecipeEditor();
}

function openRecipe(id) {
  const go = () => api('GET', '/api/recipes/' + encodeURIComponent(id)).then((r) => {
    S.recipe = r; S.recipeDirty = false; S.layerIdx = 0;
    renderRecipes();
  }).catch(fail);
  if (S.recipeDirty) UI.confirm('Modifiche non salvate alla ricetta corrente. Continuare?').then((ok) => { if (ok) go(); });
  else go();
}

function newRecipe() {
  const id = prompt('ID nuova ricetta (lettere, numeri, _):', 'ricetta_' + (S.recipes.length + 1));
  if (!id) return;
  if (!/^[A-Za-z0-9_]+$/.test(id)) return toast('ID non valido', true);
  api('GET', '/api/recipe-template').then((t) => {
    t.id = id; t.name = id;
    t.layers = [];
    t.stack = [];
    S.recipe = t; S.recipeDirty = true; S.layerIdx = 0; S.recipeTab = 'box';
    renderRecipes();
  }).catch(fail);
}

function duplicateRecipe() {
  const id = prompt('ID della copia:', S.recipe.id + '_copia');
  if (!id || !/^[A-Za-z0-9_]+$/.test(id)) return;
  const copy = JSON.parse(JSON.stringify(S.recipe));
  copy.id = id; copy.name = S.recipe.name + ' (copia)';
  delete copy._rev;
  S.recipe = copy; S.recipeDirty = true;
  saveRecipe();
}

function deleteRecipe() {
  UI.confirm('Eliminare la ricetta ' + S.recipe.id + '?').then((ok) => {
    if (!ok) return;
    api('DELETE', '/api/recipes/' + encodeURIComponent(S.recipe.id)).then(() => { S.recipe = null; return loadRecipes(); }).then(renderRecipes).catch(fail);
  });
}

function saveRecipe() {
  const r = S.recipe;
  return api('PUT', '/api/recipes/' + encodeURIComponent(r.id), r).then((res) => {
    S.recipe = res.recipe; S.recipeDirty = false;
    delete S.recipeCache[r.id];
    if (res.errors.length) toast('Salvata con avvisi: ' + res.errors[0], true);
    else toast('Ricetta salvata');
    if (res.warning) toast(res.warning, true);
    return loadRecipes();
  }).then(renderRecipes).catch(fail);
}

function dirty() { S.recipeDirty = true; const b = document.getElementById('save-recipe'); if (b) b.className = 'btn primary'; }

function renderRecipeEditor() {
  const root = clear(document.getElementById('recipe-editor'));
  const r = S.recipe;
  if (!r) { root.appendChild(h('div', { class: 'card muted', text: 'Seleziona o crea una ricetta.' })); return; }
  const tabs = [['box', 'Scatola e pallet'], ['layers', 'Strati'], ['stack', 'Sequenza strati'], ['place', 'Prelievo e deposito'], ['sheet', 'Interfalda'], ['motion', 'Movimento']];
  const tabBar = h('div', { class: 'tabs' });
  tabs.forEach((t) => tabBar.appendChild(h('button', { class: S.recipeTab === t[0] ? 'active' : '', text: t[1], onclick: () => { S.recipeTab = t[0]; renderRecipeEditor(); } })));
  const body = h('div');
  UI.append(root, h('div', { class: 'card' },
    h('div', { class: 'row' }, UI.text(r, 'name', 'Nome ricetta', { wide: true, onchange: dirty }), h('span', { class: 'muted', text: 'ID: ' + r.id }),
      h('span', { class: 'spacer' }), h('button', { id: 'save-recipe', class: S.recipeDirty ? 'btn primary' : 'btn', text: 'Salva ricetta', onclick: saveRecipe })),
    tabBar, body));
  ({ box: tabBox, layers: tabLayers, stack: tabStack, place: tabPlace, sheet: tabSheet, motion: tabMotion })[S.recipeTab](body, r);
}

function tabBox(root, r) {
  const std = h('select');
  STANDARD_PALLETS.forEach((p) => std.appendChild(h('option', { value: p[0], text: p[1] })));
  std.addEventListener('change', () => {
    if (!std.value) return;
    const v = std.value.split('x').map(Number);
    r.pallet.length = v[0]; r.pallet.width = v[1]; r.pallet.height = v[2];
    dirty(); renderRecipeEditor();
  });
  UI.append(root, [
    h('h3', { text: 'Scatola' }),
    h('div', { class: 'row' }, UI.num(r, 'box.length', 'Lunghezza mm', { onchange: dirty }), UI.num(r, 'box.width', 'Larghezza mm', { onchange: dirty }),
      UI.num(r, 'box.height', 'Altezza mm', { onchange: dirty }), UI.num(r, 'box.mass', 'Massa kg', { onchange: dirty })),
    h('p', { class: 'hint box', text: 'La quota di presa viene calcolata in automatico: quota nastro della linea + altezza scatola. Cambiando formato non serve reinsegnare il punto di prelievo.' }),
    h('h3', { text: 'Pallet', style: { marginTop: '14px' } }),
    h('div', { class: 'row' }, h('label', { class: 'f' }, 'Standard', std),
      UI.num(r, 'pallet.length', 'Lunghezza (X) mm', { onchange: dirty }), UI.num(r, 'pallet.width', 'Larghezza (Y) mm', { onchange: dirty }),
      UI.num(r, 'pallet.height', 'Altezza pallet mm', { onchange: dirty }), UI.num(r, 'pallet.maxHeight', 'Altezza max totale mm', { onchange: dirty })),
    h('p', { class: 'hint', text: 'X del pallet = lunghezza, Y = larghezza, origine nell\'angolo insegnato come origine UCS della stazione.' }),
  ]);
}

/* ---------- strati ---------- */
function tabLayers(root, r) {
  if (S.layerIdx >= r.layers.length) S.layerIdx = Math.max(0, r.layers.length - 1);
  const layer = r.layers[S.layerIdx];
  const bar = h('div', { class: 'row' });
  r.layers.forEach((l, i) => bar.appendChild(h('button', { class: 'btn small' + (i === S.layerIdx ? ' primary' : ''), text: l.name + ' (' + l.boxes.length + ')', onclick: () => { S.layerIdx = i; renderRecipeEditor(); } })));
  bar.appendChild(h('button', { class: 'btn small', text: '+ Nuovo strato', onclick: () => {
    const ids = r.layers.map((l) => l.id);
    let n = 0; let id;
    do { id = String.fromCharCode(65 + (n % 26)) + (n >= 26 ? Math.floor(n / 26) : ''); n++; } while (ids.indexOf(id) >= 0);
    r.layers.push({ id: id, name: 'Strato ' + id, boxes: [] });
    S.layerIdx = r.layers.length - 1; dirty(); renderRecipeEditor();
  } }));
  root.appendChild(bar);
  if (!layer) { root.appendChild(h('p', { class: 'hint', text: 'Nessuno strato: crea uno strato e usa "Genera" per uno schema automatico.' })); return; }

  const gen = { type: 'columnBest', mirror: '', gap: r.placement.gap || 0, overhang: r.placement.overhang || 0 };
  const errs = h('ul', { class: 'errors' });
  const selInfo = h('div', { class: 'row' });
  const canvas = h('canvas', { class: 'layer' });
  const lc = new LayerCanvas(canvas, {
    pallet: r.pallet, box: r.box, boxes: layer.boxes, editable: true, maxHeight: 460, startCorner: r.placement.startCorner, overhang: r.placement.overhang,
    onChange: () => { dirty(); validate(); showSel(); },
    onSelect: () => showSel(),
  });
  function validate() {
    api('POST', '/api/pattern/validate', { boxes: layer.boxes, pallet: r.pallet, box: r.box, overhang: r.placement.overhang }).then((res) => {
      clear(errs);
      res.errors.forEach((e) => errs.appendChild(h('li', { text: e })));
    }).catch(() => {});
  }
  function showSel() {
    clear(selInfo);
    const i = lc.sel;
    if (i < 0 || !layer.boxes[i]) { selInfo.appendChild(h('span', { class: 'muted', text: 'Trascina per spostare, doppio click per ruotare di 90°. Seleziona una scatola per modificarla.' })); return; }
    const b = layer.boxes[i];
    const upd = () => { lc.draw(); dirty(); validate(); };
    UI.append(selInfo, [h('b', { text: 'Scatola ' + (i + 1) }),
      UI.num(b, 'x', 'X mm', { onchange: upd }), UI.num(b, 'y', 'Y mm', { onchange: upd }),
      UI.sel(b, 'rot', 'Rotazione', [[0, '0°'], [90, '90°'], [180, '180°'], [270, '270°']], upd),
      h('button', { class: 'btn small', text: '▲ prima', onclick: () => { if (i > 0) { layer.boxes.splice(i - 1, 0, layer.boxes.splice(i, 1)[0]); lc.sel = i - 1; upd(); showSel(); } } }),
      h('button', { class: 'btn small', text: '▼ dopo', onclick: () => { if (i < layer.boxes.length - 1) { layer.boxes.splice(i + 1, 0, layer.boxes.splice(i, 1)[0]); lc.sel = i + 1; upd(); showSel(); } } }),
      h('button', { class: 'btn small danger', text: 'Elimina', onclick: () => { layer.boxes.splice(i, 1); lc.sel = -1; upd(); showSel(); } })]);
  }
  const doGenerate = () => {
    api('POST', '/api/pattern/generate', { pallet: r.pallet, box: r.box, type: gen.type, mirror: gen.mirror || null, gap: gen.gap, overhang: gen.overhang, startCorner: r.placement.startCorner })
      .then((res) => {
        layer.boxes = res.boxes;
        lc.set({ boxes: layer.boxes }); lc.sel = -1;
        dirty(); validate(); showSel(); toast(res.boxes.length + ' scatole generate');
      }).catch(fail);
  };
  UI.append(root, [
    h('div', { class: 'row', style: { marginTop: '10px' } },
      UI.text(layer, 'name', 'Nome strato', { onchange: () => { dirty(); } }),
      UI.sel(gen, 'type', 'Schema', [['columnBest', 'Colonna (migliore)'], ['column0', 'Colonna 0°'], ['column90', 'Colonna 90°'], ['mixed', 'Misto / incrociato']]),
      UI.sel(gen, 'mirror', 'Specchia', [['', 'No'], ['x', 'su X'], ['y', 'su Y'], ['xy', 'ruota 180°']]),
      UI.num(gen, 'gap', 'Distanza tra scatole mm'), UI.num(gen, 'overhang', 'Sbordo mm'),
      h('button', { class: 'btn primary', text: 'Genera', onclick: doGenerate })),
    h('div', { class: 'row' },
      h('button', { class: 'btn small', text: '+ Aggiungi scatola', onclick: () => { layer.boxes.push({ x: r.pallet.length / 2, y: r.pallet.width / 2, rot: 0 }); lc.sel = layer.boxes.length - 1; lc.draw(); dirty(); validate(); showSel(); } }),
      h('button', { class: 'btn small', text: 'Ordina automaticamente', onclick: () => {
        api('POST', '/api/pattern/sort', { boxes: layer.boxes, pallet: r.pallet, startCorner: r.placement.startCorner }).then((res) => { layer.boxes = res.boxes; lc.set({ boxes: layer.boxes }); dirty(); });
      } }),
      h('button', { class: 'btn small', text: 'Duplica strato', onclick: () => {
        const ids = r.layers.map((l) => l.id); let n = 0; let id;
        do { id = String.fromCharCode(65 + (n % 26)) + (n >= 26 ? Math.floor(n / 26) : ''); n++; } while (ids.indexOf(id) >= 0);
        r.layers.push({ id: id, name: 'Strato ' + id, boxes: JSON.parse(JSON.stringify(layer.boxes)) });
        S.layerIdx = r.layers.length - 1; dirty(); renderRecipeEditor();
      } }),
      h('button', { class: 'btn small danger', text: 'Elimina strato', onclick: () => {
        if (r.stack.some((s) => s.layerId === layer.id)) return toast('Strato usato nella sequenza: rimuoverlo prima dalla sequenza', true);
        r.layers.splice(S.layerIdx, 1); dirty(); renderRecipeEditor();
      } }),
      h('span', { class: 'muted', text: 'Il numero sulla scatola è l\'ordine di deposito. Pallino blu = angolo di partenza.' })),
    canvas, selInfo, errs,
  ]);
  setTimeout(() => { lc.draw(); validate(); showSel(); }, 0);
}

/* ---------- sequenza ---------- */
function tabStack(root, r) {
  const list = h('div', { class: 'stack-list' });
  const side = h('canvas', { class: 'layer' });
  const info = h('div', { class: 'muted' });
  const refresh = () => { dirty(); renderRecipeEditor(); };
  // dall'alto in basso: l'ultimo elemento è in cima alla pila
  for (let i = r.stack.length - 1; i >= 0; i--) {
    const e = r.stack[i];
    const layer = r.layers.filter((l) => l.id === e.layerId)[0];
    UI.append(list, h('div', { class: 'item' },
      h('b', { text: String(i + 1) }),
      e.type === 'sheet' ? h('span', { class: 'tag sheet', text: 'Interfalda' }) : h('span', { class: 'tag', text: layer ? layer.name + ' (' + layer.boxes.length + ' scatole)' : 'strato mancante!' }),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn small', text: '▲', onclick: () => { if (i < r.stack.length - 1) { r.stack.splice(i + 1, 0, r.stack.splice(i, 1)[0]); refresh(); } } }),
      h('button', { class: 'btn small', text: '▼', onclick: () => { if (i > 0) { r.stack.splice(i - 1, 0, r.stack.splice(i, 1)[0]); refresh(); } } }),
      h('button', { class: 'btn small danger', text: '✕', onclick: () => { r.stack.splice(i, 1); refresh(); } })));
  }
  const addSel = h('select');
  r.layers.forEach((l) => addSel.appendChild(h('option', { value: l.id, text: l.name })));
  const q = { n: 6, pattern: r.layers.map((l) => l.id).join(','), sheet: 'none' };
  UI.append(root, [
    h('div', { class: 'grid two' },
      h('div', null,
        h('h3', { text: 'Pila (in alto = ultimo strato)' }),
        list,
        h('div', { class: 'row' }, addSel,
          h('button', { class: 'btn small', text: '+ Strato', onclick: () => { if (addSel.value) { r.stack.push({ type: 'layer', layerId: addSel.value }); refresh(); } } }),
          h('button', { class: 'btn small', text: '+ Interfalda', onclick: () => {
            if (!r.interlayer.enabled) toast('Ricorda di attivare l\'interfalda nella scheda Interfalda', true);
            r.stack.push({ type: 'sheet' }); refresh();
          } }))),
      h('div', null, h('h3', { text: 'Anteprima laterale' }), side, info,
        h('div', { class: 'card', style: { marginTop: '10px' } },
          h('h3', { text: 'Composizione rapida' }),
          h('div', { class: 'row' }, UI.num(q, 'n', 'Numero strati', { step: 1 }), UI.text(q, 'pattern', 'Alternanza strati (es. A,B)'),
            UI.sel(q, 'sheet', 'Interfalde', [['none', 'Nessuna'], ['bottom', 'Solo sul fondo'], ['between', 'Fondo e tra gli strati'], ['all', 'Fondo, tra strati e in cima']])),
          h('button', { class: 'btn', text: 'Componi sequenza', onclick: () => {
            const ids = q.pattern.split(',').map((s) => s.trim()).filter((s) => r.layers.some((l) => l.id === s));
            if (!ids.length) return toast('Alternanza non valida: usare gli ID degli strati', true);
            const st = [];
            if (q.sheet !== 'none') st.push({ type: 'sheet' });
            for (let k = 0; k < q.n; k++) {
              if (k > 0 && (q.sheet === 'between' || q.sheet === 'all')) st.push({ type: 'sheet' });
              st.push({ type: 'layer', layerId: ids[k % ids.length] });
            }
            if (q.sheet === 'all') st.push({ type: 'sheet' });
            if (q.sheet !== 'none' && !r.interlayer.enabled) { r.interlayer.enabled = true; toast('Interfalda attivata: insegnare il punto di prelievo nella scheda Interfalda'); }
            r.stack = st; refresh();
          } })))),
  ]);
  if (S.recipeDirty) {
    // anteprima calcolata localmente
    setTimeout(() => {
      const tasks = localTasks(r);
      drawStack(side, r, tasks, 0);
      const boxes = tasks.filter((t) => t.kind === 'box').length;
      const height = (tasks.length ? tasks[tasks.length - 1].topZ : 0) + r.pallet.height;
      info.textContent = boxes + ' scatole, altezza totale ' + Math.round(height) + ' mm, massa ' + Math.round(boxes * r.box.mass) + ' kg';
      if (r.pallet.maxHeight && height > r.pallet.maxHeight) { info.className = 'status-bad'; info.textContent += ' - SUPERA l\'altezza massima!'; }
    }, 0);
  } else {
    setTimeout(() => {
      const tasks = localTasks(r);
      drawStack(side, r, tasks, 0);
      const boxes = tasks.filter((t) => t.kind === 'box').length;
      info.textContent = boxes + ' scatole, altezza totale ' + Math.round((tasks.length ? tasks[tasks.length - 1].topZ : 0) + r.pallet.height) + ' mm';
    }, 0);
  }
}

/** Stessa logica di buildTasks lato server, per anteprima immediata */
function localTasks(r) {
  const tasks = [];
  let z = 0, layerNo = 0;
  const th = r.interlayer.thickness || 0;
  r.stack.forEach((e) => {
    if (e.type === 'sheet') { tasks.push({ kind: 'sheet', baseZ: z, topZ: z + th, layerNo: layerNo }); z += th; }
    else {
      const l = r.layers.filter((x) => x.id === e.layerId)[0];
      if (!l) return;
      layerNo++;
      l.boxes.forEach((b, i) => tasks.push({ kind: 'box', baseZ: z, topZ: z + r.box.height, layerNo: layerNo, boxNo: i + 1, boxesInLayer: l.boxes.length, x: b.x, y: b.y, rot: b.rot }));
      z += r.box.height;
    }
  });
  return tasks;
}

/* ---------- prelievo e deposito ---------- */
function tabPlace(root, r) {
  const lines = S.cell.lines.filter((l) => l.enabled);
  const pickInfo = h('div');
  const updInfo = () => {
    clear(pickInfo);
    lines.forEach((l) => {
      pickInfo.appendChild(h('div', { class: 'muted', text: l.name + ': ' + (l.taught
        ? 'nastro a Z ' + l.conveyorPose[2].toFixed(1) + ' mm → presa a Z ' + (l.conveyorPose[2] + r.box.height).toFixed(1) + ' mm (pre-presa ' + (l.conveyorPose[2] + r.box.height + r.pick.prePickZ).toFixed(1) + ')'
        : 'punto di prelievo non insegnato') }));
    });
  };
  const onCh = () => { dirty(); updInfo(); };
  UI.append(root, [
    h('h3', { text: 'Prelievo dal nastro' }),
    h('div', { class: 'row' }, UI.num(r, 'pick.prePickZ', 'Avvicinamento sopra presa (vuoto) mm', { onchange: onCh }),
      UI.num(r, 'pick.postPickZ', 'Sollevamento dopo presa (carico) mm', { onchange: onCh })),
    pickInfo,
    h('h3', { text: 'Deposito su pallet', style: { marginTop: '16px' } }),
    h('div', { class: 'row' },
      UI.sel(r, 'placement.startCorner', 'Angolo di partenza', [[0, 'Origine (0,0)'], [1, 'X max, Y 0'], [2, 'X max, Y max'], [3, 'X 0, Y max']], dirty),
      UI.num(r, 'placement.approachXY', 'Offset avvicinamento X/Y mm', { onchange: dirty }),
      UI.num(r, 'placement.prePlaceZ', 'Avvicinamento sopra deposito (carico) mm', { onchange: dirty }),
      UI.num(r, 'placement.postPlaceZ', 'Uscita dopo deposito (vuoto) mm', { onchange: dirty }),
      UI.num(r, 'placement.entryClearance', 'Margine punto ingresso sopra pila mm', { onchange: dirty })),
    h('div', { class: 'row' }, UI.num(r, 'placement.gap', 'Distanza tra scatole (generatore) mm', { onchange: dirty }),
      UI.num(r, 'placement.overhang', 'Sbordo consentito mm', { onchange: dirty })),
    h('p', { class: 'hint box', text: 'Le scatole vengono depositate partendo dall\'angolo scelto (lontano dal robot). L\'avvicinamento arriva in diagonale dal lato libero per non urtare le scatole già posate (come "pre-point X/Y offset" JAKA).' }),
  ]);
  updInfo();
}

/* ---------- interfalda (per ricetta) ---------- */
function tabSheet(root, r) {
  const il = r.interlayer;
  const used = (S.status && S.status.sheets && S.status.sheets[r.id]) || 0;
  UI.append(root, [
    h('p', { class: 'hint box', text: 'Ogni ricetta ha la propria interfalda: posizione di prelievo, formato e posizione di deposito sono specifici di questo pallet.' }),
    UI.chk(il, 'enabled', 'Interfalda attiva in questa ricetta', () => { dirty(); }),
    h('h3', { text: 'Foglio', style: { marginTop: '12px' } }),
    h('div', { class: 'row' }, UI.num(il, 'length', 'Lunghezza mm', { onchange: dirty }), UI.num(il, 'width', 'Larghezza mm', { onchange: dirty }),
      UI.num(il, 'thickness', 'Spessore mm', { onchange: dirty }), UI.num(il, 'mass', 'Massa kg', { onchange: dirty })),
    h('h3', { text: 'Prelievo dalla pila interfalde', style: { marginTop: '12px' } }),
    h('div', { class: 'row' }, UI.num(il, 'stackCount', 'Fogli nella pila piena', { step: 1, onchange: dirty }),
      UI.chk(il, 'decrementPick', 'Scendi di uno spessore a ogni foglio', dirty),
      UI.num(il, 'prePickZ', 'Avvicinamento mm', { onchange: dirty }), UI.num(il, 'postPickZ', 'Sollevamento mm', { onchange: dirty }),
      UI.num(il, 'pickDelay', 'Ritardo presa s', { onchange: dirty })),
    h('div', { class: 'row' }, h('span', null, 'Posa insegnata (sopra la pila piena): '), h('span', { class: 'pose-view', text: il.pickTaught ? UI.fmtPose(il.pickPose) : 'non insegnata' }),
      h('span', { class: 'badge', text: 'fogli usati: ' + used }),
      h('button', { class: 'btn small', text: 'Pila ricaricata', onclick: () => api('POST', '/api/sheets/' + encodeURIComponent(r.id) + '/reload').then(() => { toast('Contatore fogli azzerato'); pollStatus().then(renderRecipeEditor); }).catch(fail) })),
    UI.poseEditor(il.pickPose, (pose) => {
      const go = () => api('POST', '/api/teach/recipe/' + encodeURIComponent(r.id) + '/sheet', { pose: pose }).then((res) => {
        S.recipe = res.recipe; S.recipeDirty = false; toast('Prelievo interfalda insegnato'); renderRecipeEditor();
      }).catch(fail);
      if (S.recipeDirty) api('PUT', '/api/recipes/' + encodeURIComponent(r.id), r).then(go).catch(fail); else go();
    }, { applyLabel: 'Salva prelievo interfalda' }),
    h('h3', { text: 'Deposito sul pallet', style: { marginTop: '12px' } }),
    h('div', { class: 'row' }, UI.num(il, 'placeX', 'Centro X mm', { onchange: dirty }), UI.num(il, 'placeY', 'Centro Y mm', { onchange: dirty }),
      UI.sel(il, 'rot', 'Rotazione', [[0, '0°'], [90, '90°']], dirty),
      h('button', { class: 'btn small', text: 'Centra sul pallet', onclick: () => { il.placeX = r.pallet.length / 2; il.placeY = r.pallet.width / 2; dirty(); renderRecipeEditor(); } })),
    h('div', { class: 'row' }, UI.num(il, 'prePlaceZ', 'Avvicinamento mm', { onchange: dirty }), UI.num(il, 'postPlaceZ', 'Uscita mm', { onchange: dirty }),
      UI.num(il, 'placeDelay', 'Ritardo rilascio s', { onchange: dirty })),
    h('p', { class: 'hint', text: 'La quota Z di deposito è automatica (altezza attuale della pila). L\'interfalda si aggiunge alla sequenza nella scheda "Sequenza strati".' }),
  ]);
}

function tabMotion(root, r) {
  UI.append(root, [
    h('div', { class: 'row' }, UI.num(r, 'motion.speedEmpty', 'Velocità a vuoto mm/s', { onchange: dirty }), UI.num(r, 'motion.speedLoaded', 'Velocità con carico mm/s', { onchange: dirty }),
      UI.num(r, 'motion.speedSlow', 'Velocità lenta presa/deposito mm/s', { onchange: dirty }), UI.num(r, 'motion.accel', 'Accelerazione mm/s²', { onchange: dirty })),
    h('div', { class: 'row' }, UI.num(r, 'motion.pickDelay', 'Ritardo presa s', { onchange: dirty }), UI.num(r, 'motion.placeDelay', 'Ritardo rilascio s', { onchange: dirty }),
      UI.num(r, 'motion.boxReadyDelay', 'Ritardo dopo scatola pronta s', { onchange: dirty })),
    h('p', { class: 'hint', text: 'Il carico (payload) viene cambiato automaticamente: pinza + massa scatola in presa, sola pinza a vuoto.' }),
  ]);
}

/* ============================== CELLA ============================== */
function renderCell() {
  const root = clear(document.getElementById('view-cell'));
  const c = S.cell;
  const tabs = [['lines', 'Linee di prelievo'], ['stations', 'Pallet (stazioni)'], ['tool', 'Utensile e IO'], ['net', 'Robot e rete']];
  const bar = h('div', { class: 'tabs' });
  tabs.forEach((t) => bar.appendChild(h('button', { class: S.cellTab === t[0] ? 'active' : '', text: t[1], onclick: () => { S.cellTab = t[0]; renderCell(); } })));
  const body = h('div');
  UI.append(root, [
    h('div', { class: 'row' }, h('h2', { style: { margin: 0 } }, h('span', { class: 'k', text: 'Messa in servizio' }), 'Configurazione cella'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn primary', text: 'Salva configurazione', onclick: () => saveCell().then(() => toast('Configurazione salvata')).catch(fail) })),
    bar, body,
  ]);
  ({ lines: cellLines, stations: cellStations, tool: cellTool, net: cellNet })[S.cellTab](body, c);
}

function saveCell() { return api('PUT', '/api/cell', S.cell).then((c) => { S.cell = c; return apply3dSetting(); }); }

/** Salva la cella, esegue l'insegnamento, ricarica */
function teach(url, body, msg) {
  return saveCell().then(() => api('POST', url, body)).then((res) => {
    if (res.warnings && res.warnings.length) toast('Attenzione: ' + res.warnings.join(' - '), true);
    else toast(msg || 'Punto salvato');
    return loadCell();
  }).then(renderCell).catch(fail);
}

function cellLines(root, c) {
  const grid = h('div', { class: 'grid two' });
  root.appendChild(h('p', { class: 'hint box', text: 'Prelievo sopra la scatola: porta il TCP SOPRA una scatola appoggiata sul nastro (le ventose non devono toccare il nastro), indica l\'altezza di quella scatola e salva. L\'app calcola la quota del nastro e ricalcola la presa a ogni cambio formato.' }));
  root.appendChild(grid);
  c.lines.forEach((l) => {
    const t = { boxHeight: l.teachBoxHeight || 0 };
    UI.append(grid, h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h3', { text: l.name, style: { margin: 0 } }), h('span', { class: 'badge ' + (l.taught ? 'ok' : 'bad'), text: l.taught ? 'insegnata' : 'da insegnare' }),
        h('span', { class: 'spacer' }), UI.chk(l, 'enabled', 'Linea attiva')),
      h('div', { class: 'row' }, UI.text(l, 'name', 'Nome'),
        UI.num(l, 'conveyorLength', 'Lunghezza rulliera mm (3D)', { step: 10 }), UI.num(l, 'conveyorWidth', 'Larghezza mm (3D)', { step: 10 })),
      UI.ioField(l, 'boxReadyDi', 'DI scatola pronta'),
      h('h3', { text: 'Punto di prelievo', style: { marginTop: '12px' } }),
      h('div', { class: 'row' }, UI.num(t, 'boxHeight', 'Altezza scatola di riferimento mm')),
      UI.poseEditor(l.teachPose, (pose) => teach('/api/teach/line/' + l.id, { pose: pose, boxHeight: t.boxHeight }, l.name + ': prelievo insegnato'), { applyLabel: 'Salva prelievo' }),
      l.taught ? h('div', { class: 'hint' },
        h('div', null, 'Posa insegnata (sopra scatola h ' + l.teachBoxHeight + ' mm): ', h('span', { class: 'pose-view', text: UI.fmtPose(l.teachPose) })),
        h('div', null, 'Quota nastro calcolata: ', h('span', { class: 'pose-view', text: UI.fmtPose(l.conveyorPose) }))) : null));
  });
}

function cellStations(root, c) {
  const grid = h('div', { class: 'grid two' });
  root.appendChild(grid);
  c.stations.forEach((s) => {
    const linesRow = h('div', { class: 'row' }, h('b', { text: 'Preleva da:' }));
    c.lines.forEach((l) => {
      const cb = h('input', { type: 'checkbox', checked: s.lines.indexOf(l.id) >= 0 });
      cb.addEventListener('change', () => {
        s.lines = c.lines.filter((x) => (x.id === l.id ? cb.checked : s.lines.indexOf(x.id) >= 0)).map((x) => x.id);
      });
      linesRow.appendChild(h('label', { class: 'chk' }, cb, l.name));
    });
    const pt = (key, label) => h('details', null, h('summary', null, label + ': ', h('span', { class: 'pose-view', text: s.frameTeach[key] ? UI.fmtPose(s.frameTeach[key]) : 'non acquisito' })),
      UI.poseEditor(s.frameTeach[key], (pose) => teach('/api/teach/station/' + s.id + '/frame', { point: key, pose: pose }, label + ' salvato'), { applyLabel: 'Salva ' + label }));
    UI.append(grid, h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h3', { text: s.name, style: { margin: 0 } }), h('span', { class: 'spacer' }), UI.chk(s, 'enabled', 'Stazione attiva')),
      h('div', { class: 'row' }, UI.text(s, 'name', 'Nome')),
      linesRow,
      h('h3', { text: 'Sistema di riferimento pallet (UCS)', style: { marginTop: '12px' } }),
      h('p', { class: 'hint', text: 'Tre punti sulla superficie del pallet: origine (angolo), un punto lungo X (lunghezza), un punto verso +Y (larghezza).' }),
      pt('origin', 'Origine'), pt('xPoint', 'Punto su X'), pt('xyPoint', 'Punto verso Y'),
      h('details', null, h('summary', null, 'UCS risultante: ', h('span', { class: 'pose-view', text: s.frameTaught ? UI.fmtPose(s.frame) : 'non definito' }), ' (modifica diretta)'),
        UI.poseEditor(s.frame, (pose) => teach('/api/teach/station/' + s.id + '/frame', { frame: pose }, 'UCS salvato'), { applyLabel: 'Salva UCS', readLabel: 'Leggi posizione robot' })),
      h('h3', { text: 'Punto di ingresso pallet', style: { marginTop: '12px' } }),
      h('p', { class: 'hint', text: 'Punto di passaggio fuori dal pallet: la quota Z sale in automatico con l\'altezza della pila.' }),
      h('div', null, 'Attuale: ', h('span', { class: 'pose-view', text: s.entryTaught ? UI.fmtPose(s.entryPose) : 'non insegnato' })),
      UI.poseEditor(s.entryPose, (pose) => teach('/api/teach/station/' + s.id + '/entry', { pose: pose }, 'Ingresso salvato'), { applyLabel: 'Salva ingresso' }),
      h('h3', { text: 'Segnali', style: { marginTop: '12px' } }),
      UI.ioField(s, 'palletPresentDi', 'DI pallet presente'),
      UI.ioField(s, 'palletDoneDo', 'DO pallet completo'),
      h('p', { class: 'hint', text: 'Con "pallet presente" attivo: quando il pallet completo viene tolto e ne arriva uno nuovo, il conteggio riparte da solo.' })));
  });
}

function cellTool(root, c) {
  UI.append(root, [
    h('div', { class: 'card' }, h('h3', { text: 'Utensile (pinza)' }),
      h('div', { class: 'row' }, UI.num(c, 'tool.toolId', 'ID utensile (TCP) JAKA', { step: 1 }), UI.num(c, 'tool.userFrameId', 'ID sistema utente (0 = base)', { step: 1 }),
        UI.num(c, 'tool.gripperMass', 'Massa pinza kg'), UI.num(c, 'tool.tcpOffsetZ', 'Flangia → TCP Z mm'),
        UI.num(c, 'tool.gripperSize.0', 'Piastra ventose X mm'), UI.num(c, 'tool.gripperSize.1', 'Y mm')),
      h('div', { class: 'row' }, UI.num(c, 'tool.gripperCentroid.0', 'Baricentro pinza X'), UI.num(c, 'tool.gripperCentroid.1', 'Y'), UI.num(c, 'tool.gripperCentroid.2', 'Z'),
        UI.num(c, 'tool.yawOffset', 'Rotazione utensile attorno a Z °'), UI.chk(c, 'tool.minimizeRotation', 'Rotazione minima (180° = 0°)')),
      h('p', { class: 'hint', text: 'Insegnare il prelievo con l\'asse X del TCP lungo la LUNGHEZZA della scatola. Tutti i punti vanno acquisiti con questo utensile attivo e sistema utente base.' })),
    h('div', { class: 'card' }, h('h3', { text: 'Uscite e ingressi pinza' }),
      UI.ioField(c, 'io.vacuumDo', 'DO ventose scatola', false),
      UI.ioField(c, 'io.vacuumOkDi', 'DI vuoto OK'),
      UI.ioField(c, 'io.sheetVacuumDo', 'DO ventose interfalda'),
      h('p', { class: 'hint', text: 'Se "DO ventose interfalda" non è usato, l\'interfalda usa le stesse ventose della scatola.' })),
    h('div', { class: 'card' }, h('h3', { text: 'Posizione di riposo (home)' }),
      UI.chk(c, 'home.enabled', 'Vai in home all\'avvio del programma'),
      h('div', { class: 'row' }, [0, 1, 2, 3, 4, 5].map((i) => UI.num(c, 'home.joints.' + i, 'J' + (i + 1) + ' °', { width: '80px' })))),
  ]);
}

function cellNet(root, c) {
  UI.append(root, [
    h('div', { class: 'card' }, h('h3', { text: 'Controller JAKA' }),
      h('div', { class: 'row' }, UI.chk(c, 'robot.simulate', 'Modalità simulazione (nessun robot)'),
        UI.text(c, 'robot.ip', 'IP robot'), UI.num(c, 'robot.cmdPort', 'Porta comandi', { step: 1 }), UI.num(c, 'robot.statusPort', 'Porta stato', { step: 1 }),
        UI.text(c, 'robot.programName', 'Nome programma JAKA')),
      h('div', { class: 'row' },
        UI.sel(c, 'robot.model', 'Modello robot (vista 3D e simulazione)', (S.models.length ? S.models : [{ id: 'jaka_zu12', name: 'JAKA Zu 12' }]).map((m) => [m.id, m.name])),
        UI.num(c, 'robot.baseHeight', 'Altezza base robot da terra mm', { step: 1 }),
        UI.num(c, 'robot.simSpeed', 'Velocità simulazione (1 = reale)', { step: 0.5 }),
        UI.sel(c, 'robot.station', 'Struttura in 3D', [['exon-cobot', 'Pallettizzatore collaborativo EXON'], ['none', 'Nessuna']])),
      h('div', { class: 'row' }, UI.chk(c, 'hmi.view3d', 'Vista 3D in tempo reale (prova: la postazione 3D vera è ancora da generare)')),
      modelCheckBox(c),
      h('p', { class: 'hint', text: 'Porte standard JAKA: 10001 comandi, 10000 stato. Sulla porta 10001 è ammesso un solo client. Dopo la modifica: salva e premi "Connetti" in Produzione.' })),
    h('div', { class: 'card' }, h('h3', { text: 'Layout standard EXON' }),
      h('p', { class: 'hint', text: 'Postazione del pallettizzatore collaborativo del sito EXON: JAKA Zu 20 su colonna (base a 1435 mm da terra), rulliera di presa alta 800 mm dietro la colonna, un pallet EPAL per lato. Riporta robot, rulliere, pallet e punti di ingresso ai valori standard (le ricette non cambiano). Sono valori nominali: vanno verificati e reinsegnati sul robot.' }),
      h('button', { class: 'btn', text: 'Carica layout standard EXON', onclick: () => UI.confirm('Sostituire linee, pallet e posizione del robot con il layout standard EXON?').then((ok) => {
        if (!ok) return;
        api('POST', '/api/cell/standard-layout').then((cc) => { S.cell = cc; toast('Layout standard caricato'); renderCell(); update3d(); }).catch(fail);
      }) })),
    h('div', { class: 'card' }, h('h3', { text: 'Collegamento programma robot → server EXON' }),
      h('div', { class: 'row' }, UI.text(c, 'link.hostIp', 'IP di questo PC visto dal robot'), UI.num(c, 'link.port', 'Porta', { step: 1 })),
      h('p', { class: 'hint', text: 'Il programma JKS apre un socket verso questo indirizzo. La modifica della porta richiede il riavvio del server e la rigenerazione del programma.' })),
  ]);
}

/* ============================== PROGRAMMA ============================== */
function renderProgram() {
  const root = clear(document.getElementById('view-program'));
  const pre = h('pre', { class: 'code', text: 'caricamento...' });
  UI.append(root, [
    h('h2', null, h('span', { class: 'k', text: 'JAKA' }), 'Programma robot (JKS)'),
    h('div', { class: 'card' },
      h('p', { class: 'hint box', html: 'Il programma è <b>uno solo per la cella</b>: pose, velocità, strati e interfalde arrivano dal server a ogni ciclo, quindi cambiare ricetta o formato <b>non</b> richiede di modificarlo. Rigeneralo solo se cambi IO, utensile o indirizzo del server.' }),
      h('ol', { class: 'hint' },
        h('li', { text: 'Nella JAKA App crea un programma con il nome indicato in Cella > Robot e rete (default EXON_PALLET).' }),
        h('li', { text: 'Aggiungi un sottoprogramma di tipo script e incolla il testo qui sotto (oppure importa il file .jks scaricato).' }),
        h('li', { text: 'Verifica utensile e sistema utente, salva, poi avvia da JAKA App o dal pannello Robot di questa HMI.' })),
      h('div', { class: 'row' },
        h('a', { class: 'btn primary', href: '/api/jks?download=1', text: 'Scarica EXON_PALLET.jks', style: { textDecoration: 'none' } }),
        h('button', { class: 'btn', text: 'Copia', onclick: () => copyText(pre.textContent) }))),
    pre,
    h('div', { class: 'card' },
      h('h3', { text: 'HMI dentro la JAKA App (AddOn)' }),
      h('p', { class: 'hint', text: 'Pacchetto AddOn da caricare nella JAKA App (Impostazioni > Sistema > AddOn > +). Apre questa HMI dal tablet del robot all\'indirizzo ' +
        'http://' + S.cell.link.hostIp + ':' + location.port + '/ (IP impostato in Cella > Robot e rete).' }),
      h('a', { class: 'btn', href: '/api/addon', text: 'Scarica AddOn EXON_Palletizer.tar.gz', style: { textDecoration: 'none' } })),
  ]);
  api('GET', '/api/jks').then((t) => { pre.textContent = t; }).catch(fail);
}

function copyText(t) {
  const ta = h('textarea', { style: { position: 'fixed', left: '-1000px' } });
  ta.value = t; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('Copiato'); } catch (e) { fail(e); }
  document.body.removeChild(ta);
}

/* ============================== REGISTRO ============================== */
function renderLog() {
  const root = clear(document.getElementById('view-log'));
  UI.append(root, [h('h2', null, h('span', { class: 'k', text: 'Diagnostica' }), 'Registro eventi'), h('div', { class: 'card log', id: 'logbox' })]);
  api('GET', '/api/log').then((l) => { S.log = l; const box = document.getElementById('logbox'); clear(box); l.slice().reverse().forEach((e) => box.appendChild(logLine(e))); }).catch(fail);
}
function logLine(e) {
  const d = new Date(e.t);
  return h('div', { class: e.level, text: d.toLocaleTimeString() + '  ' + e.msg });
}
function appendLog(e) {
  const box = document.getElementById('logbox');
  if (box) box.insertBefore(logLine(e), box.firstChild);
}

init();
