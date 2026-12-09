'use strict';
/**
 * Modello dati: configurazione cella e ricette pallet.
 *
 * DIFFERENZE RISPETTO AL PACCHETTO PALLETTIZZAZIONE JAKA STANDARD
 * 1) Punto di prelievo insegnato SOPRA la scatola: si memorizza la quota del nastro
 *    (posa insegnata - altezza della scatola di riferimento). Al cambio formato la
 *    quota di presa viene ricalcolata in automatico (nastro + altezza nuova scatola).
 * 2) Due linee di prelievo (2 pick point) indipendenti.
 * 3) Interfalda definita in ogni ricetta pallet (posizione di prelievo e di deposito
 *    proprie), non una sola posizione globale.
 */

const ZERO_POSE = [0, 0, 0, 0, 0, 0];

function io(type, index, enabled) {
  return { type: type || 0, index: index || 0, enabled: !!enabled };
}

function defaultLine(id) {
  return {
    id,
    name: `Linea ${id}`,
    enabled: id === 1,
    // Posa insegnata con il TCP appoggiato SOPRA una scatola di riferimento
    teachPose: ZERO_POSE.slice(),
    // Altezza della scatola usata durante l'insegnamento (mm)
    teachBoxHeight: 0,
    // Quota nastro calcolata = teachPose con z - teachBoxHeight (lungo Z base)
    conveyorPose: ZERO_POSE.slice(),
    taught: false,
    // DI "scatola pronta" della linea
    boxReadyDi: io(0, id - 1, false),
    // Punti di passaggio opzionali tra prelievo e ingresso pallet (pose base)
    viaPoints: [],
    // Solo per la vista 3D: lunghezza e larghezza della rulliera (mm)
    conveyorLength: 3000,
    conveyorWidth: 550,
  };
}

function defaultStation(id) {
  return {
    id,
    name: `Pallet ${String.fromCharCode(64 + id)}`,
    enabled: id === 1,
    recipeId: null,
    // Linee da cui questa stazione può prelevare
    lines: [1],
    // Sistema di riferimento del pallet (UCS) nel sistema base robot
    frame: ZERO_POSE.slice(),
    frameTeach: { origin: null, xPoint: null, xyPoint: null },
    frameTaught: false,
    // Punto di ingresso pallet (z sollevata automaticamente con l'altezza del pallet)
    entryPose: ZERO_POSE.slice(),
    entryTaught: false,
    palletPresentDi: io(0, 4 + id, false),
    palletDoneDo: io(0, 4 + id, false),
  };
}

function defaultCell() {
  return {
    version: 1,
    robot: {
      ip: '192.168.1.100',
      cmdPort: 10001,
      statusPort: 10000,
      simulate: true,
      // Nome del programma JAKA da caricare/avviare dall'HMI
      programName: 'EXON_PALLET',
      // Modello 3D/cinematica (public/models/jaka/<model>.json) e altezza della base dal pavimento (mm), per la vista 3D
      model: 'jaka_zu12',
      baseHeight: 0,
      // Struttura disegnata in 3D attorno al robot: 'exon-cobot' (pallettizzatore collaborativo EXON) o 'none'
      station: 'exon-cobot',
      // Velocità del robot virtuale in simulazione (1 = tempo reale)
      simSpeed: 2,
    },
    link: {
      // Porta del server a cui si collega il programma JKS del robot
      port: 10090,
      // IP di questo PC/IPC visto dal robot (usato nel programma JKS generato)
      hostIp: '192.168.1.10',
    },
    tool: {
      toolId: 1,
      userFrameId: 0,
      gripperMass: 3.0,
      gripperCentroid: [0, 0, 60],
      // Distanza flangia -> TCP lungo Z utensile (mm), per il baricentro della scatola
      tcpOffsetZ: 150,
      // Rotazione aggiuntiva dell'utensile attorno a Z (gradi)
      yawOffset: 0,
      // Rotazione minima: tratta 180°/270° come 0°/90° (TCP al centro scatola)
      minimizeRotation: true,
      // Ingombro della piastra a ventose (mm), per la vista 3D
      gripperSize: [350, 300],
    },
    io: {
      vacuumDo: io(1, 0, true),        // ventose scatola (default: IO utensile DO0)
      vacuumOkDi: io(1, 0, false),     // vuoto raggiunto (sensore)
      sheetVacuumDo: io(1, 1, true),   // ventose interfalda
      sheetVacuumOkDi: io(1, 1, false),
    },
    home: { enabled: false, joints: [0, 90, 0, 90, -90, 0] },
    // Interfaccia: vista 3D in tempo reale spenta finché non c'è il modello 3D vero della postazione
    // (da generare dallo STEP); per ora le posizioni si controllano con la vista 3D della JAKA App.
    hmi: { view3d: false },
    lines: [defaultLine(1), defaultLine(2)],
    stations: [defaultStation(1), defaultStation(2)],
  };
}

function defaultInterlayer(pallet) {
  return {
    enabled: false,
    // Posa insegnata SOPRA la pila di interfalde piena (TCP sul foglio in cima)
    pickPose: ZERO_POSE.slice(),
    pickTaught: false,
    thickness: 3,
    // Numero di fogli nella pila: la quota di presa scende di "thickness" a ogni foglio
    stackCount: 50,
    decrementPick: true,
    length: pallet ? pallet.length : 1200,
    width: pallet ? pallet.width : 800,
    // Centro del foglio nel sistema pallet
    placeX: pallet ? pallet.length / 2 : 600,
    placeY: pallet ? pallet.width / 2 : 400,
    rot: 0,
    prePickZ: 80,
    postPickZ: 150,
    prePlaceZ: 80,
    postPlaceZ: 80,
    mass: 0.5,
    pickDelay: 0.3,
    placeDelay: 0.3,
  };
}

function defaultRecipe(id, name) {
  const pallet = { length: 1200, width: 800, height: 144, maxHeight: 1800 };
  return {
    id: id || 'ricetta_1',
    name: name || 'Ricetta 1',
    box: { length: 400, width: 300, height: 250, mass: 8 },
    pallet,
    layers: [],
    stack: [],
    placement: {
      startCorner: 0,
      approachXY: 20,
      prePlaceZ: 100,
      postPlaceZ: 100,
      entryClearance: 100,
      overhang: 0,
      gap: 0,
    },
    pick: {
      prePickZ: 100,
      postPickZ: 150,
    },
    motion: {
      speedEmpty: 800,
      speedLoaded: 500,
      speedSlow: 100,
      accel: 2000,
      pickDelay: 0.2,
      placeDelay: 0.2,
      boxReadyDelay: 0,
    },
    interlayer: defaultInterlayer(pallet),
  };
}

function isPose(p) {
  return Array.isArray(p) && p.length === 6 && p.every((v) => typeof v === 'number' && isFinite(v));
}

/** Validazione ricetta: restituisce un elenco di errori leggibili */
function validateRecipe(r) {
  const errs = [];
  if (!r || typeof r !== 'object') return ['Ricetta non valida'];
  if (!/^[A-Za-z0-9_]+$/.test(r.id || '')) errs.push('ID ricetta: solo lettere, numeri e _');
  const b = r.box || {};
  ['length', 'width', 'height'].forEach((k) => { if (!(b[k] > 0)) errs.push(`Scatola: ${k} deve essere > 0`); });
  if (!(b.mass >= 0)) errs.push('Scatola: massa non valida');
  const p = r.pallet || {};
  ['length', 'width'].forEach((k) => { if (!(p[k] > 0)) errs.push(`Pallet: ${k} deve essere > 0`); });
  const layerIds = new Set((r.layers || []).map((l) => l.id));
  (r.stack || []).forEach((s, i) => {
    if (s.type === 'layer' && !layerIds.has(s.layerId)) errs.push(`Sequenza strati: voce ${i + 1} usa uno strato inesistente`);
    if (s.type === 'sheet' && !(r.interlayer && r.interlayer.enabled)) errs.push(`Sequenza strati: voce ${i + 1} è un'interfalda ma l'interfalda della ricetta è disattivata`);
  });
  if (!(r.stack || []).some((s) => s.type === 'layer')) errs.push('La sequenza non contiene strati');
  (r.layers || []).forEach((l) => { if (!l.boxes || !l.boxes.length) errs.push(`Strato "${l.name || l.id}" vuoto`); });
  if (r.interlayer && r.interlayer.enabled && !isPose(r.interlayer.pickPose)) errs.push('Interfalda: posa di prelievo non valida');
  return errs;
}

module.exports = {
  ZERO_POSE, io, defaultCell, defaultLine, defaultStation, defaultRecipe, defaultInterlayer,
  validateRecipe, isPose,
};
