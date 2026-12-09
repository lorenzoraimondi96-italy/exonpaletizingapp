'use strict';
/**
 * Generatore del programma robot in JAKA Script (JKS).
 *
 * Il programma è GENERICO: tutte le pose, le velocità e i ritardi arrivano dal server
 * a ogni ciclo. Va rigenerato solo se cambiano IO, utensile o indirizzo del server,
 * NON quando si cambia ricetta o formato scatola.
 *
 * Regole JKS rispettate: una istruzione per riga, blocchi if/elif/else/while chiusi da
 * "end", stringhe di formato di sprintf passate come variabile.
 */

const { IDX, VECTOR_LEN, STATUS } = require('../core/protocol');

function slice6(name, idx) {
  return `${name} = res[${idx}:${idx + 6}]`;
}

function diExpr(di) {
  return di && di.enabled ? `get_digital_input(${di.type}, ${di.index})` : '1';
}

function generateJks(cell, opts) {
  const o = Object.assign({ readTimeout: 10, date: new Date() }, opts || {});
  const t = cell.tool;
  const io = cell.io;
  const L = [];
  const add = (indent, s) => L.push('    '.repeat(indent) + s);
  const n = VECTOR_LEN;
  const gc = t.gripperCentroid || [0, 0, 0];

  add(0, '# ==============================================================');
  add(0, '# EXON PALLETIZER - programma robot JAKA (JKS)');
  add(0, `# Generato il ${o.date.toISOString()} - server ${cell.link.hostIp}:${cell.link.port}`);
  add(0, '# Pose, velocita, strati e interfalde arrivano dal server EXON a ogni ciclo:');
  add(0, '# rigenerare solo se cambiano IO, utensile o indirizzo del server.');
  add(0, '# ==============================================================');
  add(0, `set_tool_id(${t.toolId})`);
  add(0, `set_user_frame_id(${t.userFrameId})`);
  add(0, `cogE = [${gc.join(', ')}]`);
  add(0, `massE = ${t.gripperMass}`);
  add(0, 'set_payload(massE, cogE)');
  add(0, `set_digital_output(${io.vacuumDo.type}, ${io.vacuumDo.index}, 0, 1)`);
  if (io.sheetVacuumDo && io.sheetVacuumDo.enabled) add(0, `set_digital_output(${io.sheetVacuumDo.type}, ${io.sheetVacuumDo.index}, 0, 1)`);
  if (cell.home && cell.home.enabled) {
    add(0, `homeJ = [${cell.home.joints.join(', ')}]`);
    add(0, 'movj(homeJ, 0, 30, 100, 0)');
  }
  add(0, `srvIp = "${cell.link.hostIp}"`);
  add(0, `srvPort = ${cell.link.port}`);
  add(0, 'sock = socket_open(srvIp, srvPort)');
  add(0, 'log_message(1, "EXON: connesso al server di pallettizzazione")');
  add(0, 'cmd = ""');
  add(0, 'fmtNext = "NEXT %f %f %f %f"');
  add(0, 'fmtDone = "DONE %f %f"');
  add(0, 'fmtFail = "FAIL %f %f %f"');
  add(0, 'hello = "HELLO"');
  add(0, 'socket_send(sock, hello)');
  add(0, `res = socket_read_real(sock, ${n}, 5)`);
  add(0, 'running = 1');
  add(0, 'while(running == 1):');
  add(1, '# ingressi: scatola pronta linee 1/2, pallet presente stazioni 1/2');
  add(1, `r1 = ${diExpr(cell.lines[0] && cell.lines[0].boxReadyDi)}`);
  add(1, `r2 = ${diExpr(cell.lines[1] && cell.lines[1].boxReadyDi)}`);
  add(1, `p1 = ${diExpr(cell.stations[0] && cell.stations[0].palletPresentDi)}`);
  add(1, `p2 = ${diExpr(cell.stations[1] && cell.stations[1].palletPresentDi)}`);
  add(1, 'sprintf(cmd, fmtNext, r1, r2, p1, p2)');
  add(1, 'socket_send(sock, cmd)');
  add(1, `res = socket_read_real(sock, ${n}, ${o.readTimeout})`);
  add(1, `st = res[${IDX.status}]`);
  add(1, `if(st == ${STATUS.BOX} || st == ${STATUS.SHEET}):`);
  add(2, `stn = res[${IDX.station}]`);
  add(2, `tsk = res[${IDX.task}]`);
  add(2, `vE = res[${IDX.speedEmpty}]`);
  add(2, `vL = res[${IDX.speedLoaded}]`);
  add(2, `vS = res[${IDX.speedSlow}]`);
  add(2, `acc = res[${IDX.accel}]`);
  add(2, `tPick = res[${IDX.pickDelay}]`);
  add(2, `tPlace = res[${IDX.placeDelay}]`);
  add(2, `tReady = res[${IDX.boxReadyDelay}]`);
  add(2, `massL = res[${IDX.payloadMass}]`);
  add(2, `cogL = res[${IDX.payloadCx}:${IDX.payloadCz + 1}]`);
  add(2, slice6('prePick', IDX.prePick));
  add(2, slice6('pick', IDX.pick));
  add(2, slice6('postPick', IDX.postPick));
  add(2, slice6('entry', IDX.entry));
  add(2, slice6('prePlace', IDX.prePlace));
  add(2, slice6('place', IDX.place));
  add(2, slice6('postPlace', IDX.postPlace));
  add(2, '# ---------- prelievo ----------');
  add(2, 'movl(prePick, 0, vE, acc, 0)');
  add(2, 'if(tReady > 0):');
  add(3, 'sleep(tReady)');
  add(2, 'end');
  add(2, 'movl(pick, 0, vS, acc, 0)');
  // ventose
  const sheetDo = io.sheetVacuumDo && io.sheetVacuumDo.enabled ? io.sheetVacuumDo : io.vacuumDo;
  add(2, `if(st == ${STATUS.BOX}):`);
  add(3, `set_digital_output(${io.vacuumDo.type}, ${io.vacuumDo.index}, 1, 1)`);
  add(2, 'else:');
  add(3, `set_digital_output(${sheetDo.type}, ${sheetDo.index}, 1, 1)`);
  add(2, 'end');
  add(2, 'sleep(tPick)');
  const okDi = io.vacuumOkDi;
  if (okDi && okDi.enabled) {
    add(2, `wait_input(${okDi.type}, ${okDi.index}, 1, 2)`);
    add(2, 'if(get_timeout() == 1):');
    add(3, `set_digital_output(${io.vacuumDo.type}, ${io.vacuumDo.index}, 0, 1)`);
    if (sheetDo !== io.vacuumDo) add(3, `set_digital_output(${sheetDo.type}, ${sheetDo.index}, 0, 1)`);
    add(3, 'movl(prePick, 0, vS, acc, 0)');
    add(3, 'sprintf(cmd, fmtFail, stn, tsk, 1)');
    add(3, 'socket_send(sock, cmd)');
    add(3, `ack = socket_read_real(sock, ${n}, 5)`);
    add(3, 'log_message(3, "EXON: vuoto non raggiunto in presa")');
    add(3, 'pause()');
    add(3, 'continue');
    add(2, 'end');
  }
  add(2, 'set_payload(massL, cogL)');
  add(2, 'movl(postPick, 0, vS, acc, 0)');
  add(2, '# ---------- deposito ----------');
  add(2, 'movl(entry, 0, vL, acc, 0)');
  add(2, 'movl(prePlace, 0, vL, acc, 0)');
  add(2, 'movl(place, 0, vS, acc, 0)');
  add(2, `if(st == ${STATUS.BOX}):`);
  add(3, `set_digital_output(${io.vacuumDo.type}, ${io.vacuumDo.index}, 0, 1)`);
  add(2, 'else:');
  add(3, `set_digital_output(${sheetDo.type}, ${sheetDo.index}, 0, 1)`);
  add(2, 'end');
  add(2, 'sleep(tPlace)');
  add(2, 'set_payload(massE, cogE)');
  add(2, 'movl(postPlace, 0, vS, acc, 0)');
  add(2, '# conferma al server: solo ora il contatore avanza');
  add(2, 'sprintf(cmd, fmtDone, stn, tsk)');
  add(2, 'socket_send(sock, cmd)');
  add(2, `ack = socket_read_real(sock, ${n}, 5)`);
  add(2, `if(ack[0] != ${STATUS.ACK}):`);
  add(3, 'log_message(3, "EXON: conferma deposito non ricevuta - verificare il contatore sull HMI")');
  add(3, 'pause()');
  add(2, 'end');
  add(2, 'movl(entry, 0, vE, acc, 0)');
  add(1, `elif(st == ${STATUS.ALL_DONE}):`);
  add(2, 'sleep(1)');
  add(1, `elif(st == ${STATUS.ERROR}):`);
  add(2, 'log_message(3, "EXON: errore dal server - controllare l HMI")');
  add(2, 'pause()');
  add(1, 'else:');
  add(2, 'sleep(0.2)');
  add(1, 'end');
  add(0, 'end');
  add(0, 'socket_close(sock)');
  return L.join('\n') + '\n';
}

module.exports = { generateJks };
