# -*- coding: utf-8 -*-
"""
AddOn di prova EXON (variante Python): dice cosa permette il controller JAKA.
Gira DENTRO il controller come servizio dell'AddOn. Scrive il rapporto in client/rapporto.json,
che la pagina dell'AddOn legge. Prove in sola lettura: al robot ci si collega senza mandare
comandi; l'unico file di prova viene cancellato subito.
Compatibile con Python 2.7 e 3.x, solo libreria standard.
"""
from __future__ import print_function

import json
import os
import platform
import re
import socket
import subprocess
import sys
import time

QUI = os.path.dirname(os.path.abspath(__file__))
RAPPORTO = os.path.join(QUI, 'client', 'rapporto.json')


def sh(cmd, timeout=10):
    try:
        p = subprocess.Popen(cmd, shell=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        fine = time.time() + timeout
        while p.poll() is None and time.time() < fine:
            time.sleep(0.1)
        if p.poll() is None:
            p.kill()
            return 'ERRORE: tempo scaduto'
        out = p.stdout.read()
        if not isinstance(out, str):
            out = out.decode('utf-8', 'replace')
        return out.strip()[:4000]
    except Exception as e:  # noqa: BLE001
        return 'ERRORE: %s' % e


def tcp(porta, secondi):
    esito = {'porta': porta, 'connesso': False, 'byte': 0, 'inizio': '', 'chiavi': []}
    testo = b''
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(secondi)
    try:
        s.connect(('127.0.0.1', porta))
        esito['connesso'] = True
        fine = time.time() + secondi
        while time.time() < fine and len(testo) < 65536:
            try:
                b = s.recv(8192)
            except socket.timeout:
                break
            if not b:
                break
            testo += b
    except Exception as e:  # noqa: BLE001
        esito['errore'] = str(e)
    finally:
        s.close()
    t = testo.decode('utf-8', 'replace')
    esito['byte'] = len(testo)
    esito['inizio'] = t[:500]
    visti = []
    for k in re.findall(r'"([A-Za-z_][A-Za-z0-9_]*)"\s*:', t):
        if k not in visti:
            visti.append(k)
        if len(visti) >= 80:
            break
    esito['chiavi'] = visti
    return esito


def ascolta(porta):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(('0.0.0.0', porta))
        s.listen(1)
        return {'porta': porta, 'libera': True}
    except Exception as e:  # noqa: BLE001
        return {'porta': porta, 'libera': False, 'errore': str(e)}
    finally:
        s.close()


def scrittura(cartella):
    f = os.path.join(cartella, 'exon_prova_scrittura.txt')
    try:
        with open(f, 'w') as h:
            h.write('prova')
        with open(f) as h:
            ok = h.read() == 'prova'
        os.remove(f)
        return 'OK' if ok else 'letto male'
    except Exception as e:  # noqa: BLE001
        return 'ERRORE: %s' % e


def rapporto():
    R = {'ok': True, 'ora': time.strftime('%Y-%m-%dT%H:%M:%S'), 'variante': 'python'}
    R['python'] = {
        'versione': sys.version, 'eseguibile': sys.executable, 'argv': sys.argv,
        'cwd': os.getcwd(), 'cartella': QUI, 'piattaforma': platform.platform(),
        'uid': os.getuid() if hasattr(os, 'getuid') else None,
    }
    R['comandi'] = {
        'uname': sh('uname -a'),
        'os': sh('head -4 /etc/os-release 2>/dev/null'),
        'utente': sh('id'),
        'disco': sh('df -h / /tmp 2>/dev/null'),
        'programmi': sh('for p in node nodejs npm python3 python python2 nginx; do printf "%s: " $p; command -v $p || echo -; done'),
        'node': sh('for n in $( (command -v node nodejs; for p in $(pgrep -f node-red 2>/dev/null); do readlink -f /proc/$p/exe; done) | sort -u); do echo "$n: $($n -v 2>&1)"; done'),
        'processi': sh("ps -eo pid,user,args 2>/dev/null | grep -i -E 'node|python|nginx' | grep -v grep | cut -c1-240 | head -40"),
        'porte': sh('(ss -ltnp 2>/dev/null || netstat -ltnp 2>/dev/null) | head -50'),
        'contenuto': sh('ls -la "%s" "%s" | head -60' % (QUI, os.path.dirname(QUI))),
    }
    R['scrittura'] = {QUI: scrittura(QUI), '/tmp': scrittura('/tmp')}
    R['robotStato10000'] = tcp(10000, 1.5)
    R['robotComandi10001'] = tcp(10001, 0.8)
    R['portaProgramma10090'] = ascolta(10090)
    return R


def scrivi(R):
    try:
        with open(RAPPORTO, 'w') as h:
            json.dump(R, h, indent=1)
    except Exception as e:  # noqa: BLE001
        print('EXON_Diag: impossibile scrivere il rapporto: %s' % e)


def main():
    scrivi({'ok': False, 'stato': 'prove in corso', 'ora': time.strftime('%Y-%m-%dT%H:%M:%S')})
    try:
        R = rapporto()
    except Exception as e:  # noqa: BLE001
        R = {'ok': False, 'errore': str(e)}
    scrivi(R)
    print('EXON_Diag: rapporto scritto in %s' % RAPPORTO)
    # Il servizio resta acceso: il controller lo vede in funzione.
    while True:
        time.sleep(60)


if __name__ == '__main__':
    main()
