# EXON Palletizer per cobot JAKA

Applicazione di pallettizzazione EXON per robot collaborativi **JAKA**, scritta in **Node.js**
senza dipendenze esterne. Comprende un server con HMI web, un programma robot JKS generato
in automatico e un pacchetto AddOn per aprire l'HMI dalla JAKA App.

Riprende il funzionamento del pacchetto pallettizzazione ufficiale JAKA (UCS pallet, strati
modificabili, punto di ingresso, offset di avvicinamento, interfalde, segnali, payload automatico)
e aggiunge le funzioni che mancano:

| Funzione | App JAKA standard | EXON Palletizer |
|---|---|---|
| Punto di prelievo | TCP a contatto col nastro (ventose sul nastro) | TCP **sopra la scatola**: si insegna su una scatola di altezza nota. L'app ricava la quota del nastro e ricalcola la presa a ogni cambio formato |
| Punti di prelievo | 1 | **2 linee indipendenti** (1 linea → 2 pallet, 2 linee → 2 pallet, 2 linee → 1 pallet) |
| Interfalda | una sola posizione di prelievo e di deposito | **interfalda per ricetta**: ogni ricetta pallet ha prelievo, formato, pila e deposito propri |
| Interfaccia | JAKA App | **HMI EXON** (logo, colori e carattere del sito EXON) con **robot 3D in tempo reale** come nella JAKA App |

## Vista 3D del robot in tempo reale

> **Per ora è spenta.** Il modello 3D vero della postazione EXON è **ancora da generare** dallo
> STEP (vedi *Da fare*). Nel frattempo le posizioni si controllano con la vista 3D della JAKA App
> sul teach pendant. Si accende da *Cella → Robot e rete → Vista 3D in tempo reale*; quando è spenta
> l'HMI non carica né three.js né i modelli.

Nelle pagine **Produzione** e **Robot 3D** si vede la cella in 3D: il robot JAKA (modello ufficiale)
si muove con i **giunti letti dal controller** (porta 10000, `joint_actual_position`), con la pinza,
i due nastri con la scatola in attesa, i pallet che si riempiono strato per strato, la pila delle
interfalde e la scatola (o l'interfalda) in presa quando le ventose sono accese.

- Modello del robot: **Cella > Robot e rete** (Zu 3/5/7/12/18/20/30, Pro 7/16, S 5/7/12, A 5/12, MiniCobo),
  con l'altezza della base da terra. Lo stesso modello serve al simulatore per calcolare i giunti
  (cinematica inversa), quindi anche senza robot la vista 3D mostra movimenti realistici.
- I modelli 3D vengono dai file URDF/STL ufficiali JAKA (repository ROS pubblico
  [JakaCobot/jaka_robot](https://github.com/JakaCobot/jaka_robot)), alleggeriti (circa 22 mila
  triangoli e 300-500 kB per robot) con `tools/converti-modelli-jaka.py` e salvati in `public/models/jaka/`.
- Il disegno 3D usa three.js r128 (licenza MIT, in `public/vendor/`), l'ultima versione classica che gira
  sul Chromium 74 della JAKA App.
- **RoboDK**: le librerie di robot RoboDK funzionano solo dentro il programma RoboDK (con licenza) e
  non si possono mettere in una pagina web del teach pendant; per la vista in tempo reale si usano
  quindi i modelli ufficiali JAKA. RoboDK resta utile in ufficio per studi di cella e tempi ciclo.

### Layout standard EXON

Alla prima installazione la cella parte con la **postazione del pallettizzatore collaborativo del
sito EXON** (stessa struttura della simulazione del sito, misure dal file STEP):

- JAKA Zu 20 su colonna fissa, base del robot a 1435 mm da terra, quadro e pannello sulla colonna;
- base mobile 1360 × 1620 mm con tasche per le forche;
- rulliera di presa alta 800 mm dietro la colonna, con fermo; colli 390 × 390 × 300;
- un pallet EPAL per lato del robot (Pallet A a sinistra, Pallet B a destra guardando dal pannello),
  fermi pallet sul retro;
- pinza a ventose 350 × 300, ricetta d'esempio con 2 strati da 6 colli.

Sistema base robot: X verso la rulliera, Y verso il Pallet A, Z in alto. I valori sono **nominali**
(da confermare con lo studio 3D) e si possono ricaricare da *Cella → Robot e rete → Carica layout
standard EXON*. Tutti i 168 punti del ciclo d'esempio sono raggiungibili dal Zu 20 (verificato con
la cinematica inversa).

### Controllo del modello di robot

Con il robot collegato, l'app confronta i giunti letti con la posizione TCP del controller e
riconosce il modello vero (serve il sistema utente base 0). Se non è quello scelto in Cella compare
un avviso ("Modello robot diverso: JAKA Zu 7") con il pulsante per usarlo. I modelli con la stessa
geometria (es. Zu 7, S 7 e Pro 7) non si distinguono tra loro.

### Funziona senza internet

Il teach pendant non ha accesso al repository né a internet: **tutto quello che serve è dentro
l'applicazione** e viene servito dal server EXON (PC o IPC della cella):

- carattere Archivo (licenza OFL) in `public/fonts/`, logo EXON in `public/img/`;
- three.js e i modelli 3D dei robot in `public/vendor/` e `public/models/`;
- il pacchetto AddOn (`.tar.gz`) si scarica dall'HMI (pagina **Programma**) e contiene solo la pagina
  che apre l'HMI dal server EXON, con il logo per la schermata di errore.

Il pendant tiene in memoria i file grandi (modelli, librerie) per un giorno: dopo la prima apertura
la vista 3D parte subito.

## Come funziona

```
 ┌─────────────── PC / IPC EXON (Node.js) ────────────────┐
 │  HMI web (porta 8080)  ◄── browser / tablet / JAKA App  │
 │  Motore pallettizzazione: ricette, strati, contatori    │
 │  Server programma robot (porta 10090)  ◄────────────┐   │
 │  Client JAKA TCP 10001 (comandi) / 10000 (stato) ──┐ │   │
 └────────────────────────────────────────────────────┼─┼───┘
                                                      ▼ │
 ┌──────────────── Controller JAKA ──────────────────────┼──┐
 │  Programma EXON_PALLET (JKS) ── socket_open ──────────┘  │
 │    ciclo: NEXT → riceve le pose → movl → DONE            │
 └──────────────────────────────────────────────────────────┘
```

* I movimenti li esegue **il controller JAKA**, con il programma JKS `EXON_PALLET`. Così restano
  attivi la sicurezza, la gestione delle collisioni e i comandi pausa/stop della JAKA App.
* A ogni ciclo il programma chiede al server la prossima scatola (`NEXT`) e riceve un vettore con
  tutte le pose: pre-presa, presa, post-presa, ingresso, pre-deposito, deposito e uscita. Riceve
  anche velocità, ritardi e payload.
* Il contatore avanza **solo** quando il robot conferma il deposito (`DONE`). Se il programma si
  ferma a metà ciclo, nessuna scatola viene saltata.
* Il programma JKS è **unico per la cella**. Cambiare ricetta, formato scatola o schema non
  richiede di modificarlo.

## Avvio rapido

Requisiti: Node.js 16 o successivo (nessun `npm install` necessario).

```bash
npm start                      # HMI su http://localhost:8080
```

```bash
node src/index.js --simulate   # senza robot: controller JAKA e robot virtuali
```

```bash
npm test                       # test automatici
```

In simulazione: **Produzione → Accendi → Abilita → Avvia**. Un robot virtuale esegue lo stesso
ciclo del programma JKS e i pallet si riempiono sull'HMI. Gli ingressi "scatola pronta" e
"pallet presente" si possono attivare e disattivare dalla pagina Produzione.

Opzioni: `--port 8080`, `--data ./data` (cartella dei dati), `--debug-link` (registra i messaggi
scambiati col robot). Variabili equivalenti: `EXON_HTTP_PORT`, `EXON_DATA_DIR`, `EXON_SIMULATE=1`.

I dati restano in `data/`: `cell.json` (cella), `recipes.json` (ricette), `state.json` (contatori).

## Messa in servizio

1. **Rete** (*Cella → Robot e rete*): IP del robot, togli "simulazione", IP di questo PC visto dal
   robot. Salva e premi **Connetti** in Produzione.
2. **Utensile** (*Cella → Utensile e IO*): ID utensile JAKA, massa e baricentro della pinza,
   distanza flangia-TCP e uscite delle ventose. Tutti i punti vanno acquisiti con **questo
   utensile attivo e sistema utente base (0)**. L'HMI avvisa se il robot ne usa altri.
3. **Linee di prelievo** (*Cella → Linee*), per ogni linea:
   * porta il TCP **sopra** una scatola appoggiata sul nastro, con l'asse X del TCP lungo la
     lunghezza della scatola;
   * inserisci l'altezza di quella scatola, poi premi *Leggi posizione robot* e *Salva prelievo*;
   * l'app calcola la quota del nastro. Per ogni formato la presa sarà *nastro + altezza scatola*.
4. **Pallet** (*Cella → Pallet*), per ogni stazione:
   * UCS a 3 punti sulla superficie del pallet: origine (angolo), un punto lungo X, un punto
     verso Y;
   * punto di ingresso pallet;
   * linee da cui prelevare e segnali (pallet presente, pallet completo).
5. **Ricette** (*Ricette*):
   * scatola e pallet;
   * strati (generati in automatico a colonna o misti, poi modificabili trascinando le scatole;
     doppio click per ruotare);
   * sequenza strati e interfalde;
   * offset, velocità;
   * **interfalda della ricetta**, con il suo punto di prelievo insegnato sopra la pila piena.
6. **Programma robot** (*Programma robot*): scarica `EXON_PALLET.jks`, oppure copia il testo in
   un sottoprogramma script della JAKA App, e salvalo con il nome impostato in cella.
7. **AddOn** (facoltativo): *Programma robot → Scarica AddOn*, poi nella JAKA App
   *Impostazioni → Sistema → AddOn → +*. L'HMI EXON si apre dal tablet del robot.
8. **Produzione**: assegna la ricetta alla stazione, poi Accendi → Abilita → Carica programma →
   Avvia.

Cambio pallet: con il segnale "pallet presente" attivo, il conteggio riparte da solo quando si
toglie il pallet completo e ne arriva uno nuovo. Altrimenti si usa *Azzera pallet*.
*Riparti da...* serve a riprendere da un punto preciso, per esempio dopo aver tolto delle scatole.

## Protocollo programma robot ↔ server

Il robot invia comandi testuali con `socket_send` e legge la risposta con
`socket_read_real(sock, 64, timeout)`. Il controller invia `get#real#64#` e il server risponde
`{v0,...,v63}`.

| Comando | Significato |
|---|---|
| `NEXT r1 r2 p1 p2` | prossimo ciclo; `r` = scatola pronta linea 1/2, `p` = pallet presente stazione 1/2 |
| `DONE s t` | deposito eseguito, stazione `s`, task `t`: il contatore avanza |
| `FAIL s t c` | ciclo fallito (es. vuoto non raggiunto): il contatore non avanza |
| `HELLO` | collegamento iniziale |

Vettore di risposta (indici in `src/core/protocol.js`):

| Indici | Contenuto |
|---|---|
| `[0]` | stato: 0 attesa, 1 scatola, 2 interfalda, 3 tutti i pallet completi, 9 conferma, -1 errore |
| `[1..6]` | stazione, linea, task, strato, scatola nello strato, task totali |
| `[7..10]` | payload con carico |
| `[11..52]` | 7 pose da 6 valori |
| `[53..60]` | velocità, accelerazione, ritardi, massa a vuoto |
| `[62]` | codice errore |

## Struttura

```
src/core/      geometria (RPY JAKA, UCS da 3 punti), schemi strato, motore, modello, salvataggio
src/jaka/      client TCP 10001/10000, server per il programma robot, generatore JKS
src/server/    HTTP + API REST
src/sim/       controller JAKA simulato e robot virtuale
src/addon/     generatore pacchetto AddOn JAKA (.tar.gz)
src/core/kinematics.js  cinematica diretta e inversa dei robot JAKA (usata da simulatore e HMI)
public/        HMI (HTML/JS/CSS, compatibile con il Chromium 74 della JAKA App)
public/scene3d.js       vista 3D della cella
public/models/jaka/     modelli 3D dei robot JAKA (JSON + binario)
public/vendor/          three.js r128 + OrbitControls (MIT)
public/fonts/, img/     carattere Archivo (OFL) e logo EXON
tools/         conversione dei modelli URDF/STL JAKA (solo sviluppo, Python)
test/          test con node:test
```

## Da validare sul robot reale o su JAKASim

Il codice segue la documentazione JAKA pubblica (vedi Fonti) ed è provato col simulatore incluso,
ma **non ancora su un controller reale**. Prima della produzione va verificato, preferibilmente
sulla macchina virtuale JAKASim:

- [ ] sintassi del programma JKS generato sulla versione di controller del cliente
  (`socket_read_real`, sottointervalli `res[a:b]`, `elif`, `continue`);
- [ ] convenzione degli angoli: si usa RPY ad assi fissi `R = Rz·Ry·Rx` in gradi. Verificare
  confrontando una posa calcolata con il teach pendant;
- [ ] direzione di avvicinamento e rotazioni scatola con la pinza reale (`yawOffset`,
  "rotazione minima");
- [ ] formato di `get_tcp_pos` e di `set_payload` sulla versione firmware in uso;
- [ ] AddOn: installazione del `.tar.gz` e apertura dell'HMI nella JAKA App.
- [ ] vista 3D: confrontare la posa del robot 3D con quella vera (stessi giunti) e verificare
  che la WebGL della JAKA App sia attiva sul pendant in uso;
- [ ] simulatore: la cinematica viene dal modello URDF ufficiale; la posa TCP calcolata va
  confrontata con quella del pendant (utensile = flangia + `tcpOffsetZ` lungo Z).

## Da fare

- [ ] **App dentro il controller, senza PC**: gli AddOn JAKA possono avere un servizio che gira nel
  controller (Node-RED; sui controller nuovi anche Python). Prima si installa l'AddOn di prova
  (`tools/addon-diagnostica/`, vedi il suo `LEGGIMI.md`) per sapere cosa permette il controller,
  poi si porta l'app dentro l'AddOn.
- [ ] **Modello 3D della postazione dallo STEP** del pallettizzatore EXON: sostituire la postazione
  disegnata a blocchi (`exonStation` in `public/scene3d.js`) con il modello vero alleggerito, e
  prendere dallo STEP le posizioni standard (base robot, rulliera, pallet) per `src/core/layout.js`.
  Poi riaccendere la vista 3D di default.
- [ ] Posizioni standard definitive della postazione (le darà EXON): oggi in `src/core/layout.js`
  ci sono valori nominali presi dalla simulazione del sito.

## Fonti consultate

- [JakaCobot/Palletizers](https://github.com/JakaCobot/Palletizers): pacchetto pallettizzazione
  JAKA e manuale (riferimento funzionale)
- [JakaCobot/jaka_addon_kit](https://github.com/JakaCobot/jaka_addon_kit) e
  [documentazione AddOn 3.0](https://github.com/JakaCobot/JakaCobot.github.io): struttura degli
  AddOn, API JAKA App
- Manuale JAKA Script (JKS): `docs/guide/jks.md` nel repository della documentazione JAKA
- [JakaCobot/jaka_robot](https://github.com/JakaCobot/jaka_robot): modelli URDF/STL dei robot
  JAKA e driver ROS (i giunti del controller vanno al modello senza offset)
- [Robot-Exp-Platform/libjaka-rs](https://github.com/Robot-Exp-Platform/libjaka-rs): nomi e campi
  dei comandi TCP/IP porta 10001
