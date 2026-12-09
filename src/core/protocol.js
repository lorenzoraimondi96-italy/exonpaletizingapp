'use strict';
/**
 * Protocollo tra il programma JKS sul robot e il server EXON.
 *
 * Il robot apre un socket TCP verso il server e:
 *   1) invia un comando testuale con socket_send (es. "NEXT 1 0 1 0")
 *   2) legge la risposta con socket_read_real(sock, N, timeout)
 *      -> il controller invia "get#real#N#" e il server risponde "{v0,v1,...,vN-1}"
 *
 * Comandi:
 *   NEXT r1 r2 p1 p2   r1/r2 = scatola pronta linea 1/2, p1/p2 = pallet presente stazione 1/2
 *   DONE s t           deposito completato stazione s, task t (1-based)
 *   FAIL s t codice    ciclo fallito (presa persa ecc.), il contatore NON avanza
 *   HELLO              collegamento iniziale (risposta: stato server)
 *
 * Il vettore di risposta ha lunghezza fissa VECTOR_LEN.
 */

const VECTOR_LEN = 64;

// Stato restituito in [0]
const STATUS = {
  ERROR: -1,
  WAIT: 0,        // niente da fare ora (nessuna scatola pronta / pallet assente)
  BOX: 1,         // ciclo scatola
  SHEET: 2,       // ciclo interfalda
  ALL_DONE: 3,    // tutti i pallet attivi completi
  ACK: 9,         // conferma comandi DONE / FAIL / HELLO
};

// Indici nel vettore
const IDX = {
  status: 0,
  station: 1,
  line: 2,
  task: 3,
  layer: 4,
  boxInLayer: 5,
  totalTasks: 6,
  payloadMass: 7,
  payloadCx: 8, payloadCy: 9, payloadCz: 10,
  prePick: 11,     // 6 valori
  pick: 17,
  postPick: 23,
  entry: 29,
  prePlace: 35,
  place: 41,
  postPlace: 47,
  speedEmpty: 53,
  speedLoaded: 54,
  speedSlow: 55,
  accel: 56,
  pickDelay: 57,
  placeDelay: 58,
  emptyMass: 59,
  boxReadyDelay: 60,
  viaCount: 61,     // riservato
  errorCode: 62,
  seq: 63,          // contatore risposte (debug)
};

const ERROR_CODES = {
  1: 'Comando sconosciuto',
  2: 'Nessuna stazione configurata',
  3: 'Ricetta mancante o non valida',
  4: 'Punto non insegnato',
  5: 'Errore interno',
};

/** Serializza un vettore nel formato atteso da socket_read_real: {a,b,c} */
function formatVector(v) {
  const out = new Array(VECTOR_LEN).fill(0);
  for (let i = 0; i < Math.min(v.length, VECTOR_LEN); i++) {
    const x = Number(v[i]);
    out[i] = isFinite(x) ? Math.round(x * 10000) / 10000 : 0;
  }
  return '{' + out.join(',') + '}';
}

function emptyVector(status, errorCode) {
  const v = new Array(VECTOR_LEN).fill(0);
  v[IDX.status] = status;
  if (errorCode) v[IDX.errorCode] = errorCode;
  return v;
}

function putPose(v, idx, pose) {
  for (let i = 0; i < 6; i++) v[idx + i] = pose[i];
}

module.exports = { VECTOR_LEN, STATUS, IDX, ERROR_CODES, formatVector, emptyVector, putPose };
