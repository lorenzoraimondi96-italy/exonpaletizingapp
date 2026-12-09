'use strict';
/**
 * Layout standard EXON: la postazione del "Pallettizzatore collaborativo" del sito EXON
 * (sito/landing/js/sim-cobot.js e c3Stazione in sito/js/animazioni.js, misure dal file STEP):
 * - JAKA Zu 20 su colonna fissa, base del robot a 1435 mm da terra;
 * - base mobile 1360 x 1620 mm con tasche per le forche, colonna e quadro a bordo;
 * - un pallet 1200 x 800 per lato del robot (1200 in profondità), fermi pallet sul retro;
 * - rulliera di presa alta 800 mm, larga 550 mm, dietro la colonna, con fermo in fondo;
 * - colli 390 x 390 x 300, pinza a ventose 350 x 300.
 *
 * Sistema base robot (mm): X verso la rulliera (retro della postazione), Y verso il pallet A,
 * Z in alto. Nel sito (Y in alto, metri): X robot = z sito - 0,59; Y robot = x sito; Z robot = y sito - 1,435.
 * Sono valori NOMINALI: si confermano con lo studio 3D e si reinsegnano sul robot.
 */

const G = require('./geometry');
const { generateLayer } = require('./pattern');
const { defaultRecipe } = require('./model');

const BASE_H = 1435;        // base robot da terra
const CONVEYOR_H = 800;     // piano rulliera da terra
const PALLET_H = 144;       // pallet EPAL
const BOX = { length: 390, width: 390, height: 300, mass: 10 };

function standardLayout(cell) {
  const zConv = CONVEYOR_H - BASE_H;            // -635
  const zPallet = PALLET_H - BASE_H;            // -1291 (piano del pallet)
  cell.robot.model = 'jaka_zu20';
  cell.robot.baseHeight = BASE_H;
  cell.robot.station = 'exon-cobot';
  cell.tool.tcpOffsetZ = 120;
  cell.tool.gripperSize = [350, 300];
  cell.tool.yawOffset = 0;

  // rulliera di presa: collo fermo con il centro a 920 mm di lato e 1010 mm dietro la base
  const l1 = cell.lines[0], l2 = cell.lines[1];
  Object.assign(l1, {
    name: 'Rulliera di presa', enabled: true, teachBoxHeight: BOX.height,
    teachPose: [1010, 920, zConv + BOX.height, 180, 0, 90], conveyorPose: [1010, 920, zConv, 180, 0, 90],
    taught: true, conveyorLength: 4900, conveyorWidth: 550,
  });
  // seconda linea (opzione): simmetrica alla prima
  Object.assign(l2, {
    name: 'Linea 2 (opzione)', enabled: false, teachBoxHeight: BOX.height,
    teachPose: [1010, -920, zConv + BOX.height, 180, 0, -90], conveyorPose: [1010, -920, zConv, 180, 0, -90],
    taught: true, conveyorLength: 4900, conveyorWidth: 550,
  });

  // pallet: centro a ±1120 mm di lato, da 0 a 1200 mm in profondità (davanti = lato operatore)
  const pallets = [
    { y0: 720, y1: 1520, entryY: 500 },    // A: a sinistra guardando la rulliera
    { y0: -1520, y1: -720, entryY: -500 }, // B: a destra
  ];
  cell.stations.forEach((s, i) => {
    const p = pallets[i];
    const origin = [-590, p.y0, zPallet, 180, 0, 0];
    const xPoint = [610, p.y0, zPallet, 180, 0, 0];
    const xyPoint = [-590, p.y1, zPallet, 180, 0, 0];
    Object.assign(s, {
      name: 'Pallet ' + String.fromCharCode(65 + i), enabled: true, lines: [1],
      frameTeach: { origin, xPoint, xyPoint }, frame: G.frameFrom3Points(origin, xPoint, xyPoint), frameTaught: true,
      entryPose: [10, p.entryY, 185, 180, 0, 0], entryTaught: true,
    });
  });
  return cell;
}

/** Ricetta d'esempio del sito: colli 390 x 390 x 300, 6 per strato (3 x 2), 2 strati su EPAL 1200 x 800 */
function sampleRecipe() {
  const r = defaultRecipe('esempio_390', 'Esempio 390x390x300 (sito EXON)');
  r.box = Object.assign({}, BOX);
  r.pallet = { length: 1200, width: 800, height: PALLET_H, maxHeight: 1600 };
  r.layers = [{ id: 'A', name: 'Strato 3 x 2', boxes: generateLayer('columnBest', r.pallet, r.box, {}) }];
  r.stack = [{ type: 'layer', layerId: 'A' }, { type: 'layer', layerId: 'A' }];
  return r;
}

module.exports = { standardLayout, sampleRecipe, BASE_H };
