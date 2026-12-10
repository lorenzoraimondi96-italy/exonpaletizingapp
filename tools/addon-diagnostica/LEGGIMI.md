# AddOn di prova: cosa permette il controller JAKA

Serve a capire come far girare l'app EXON **dentro il controller JAKA**, senza PC. Secondo la
documentazione JAKA, un AddOn può avere un servizio che gira nel controller: Node-RED, e sui
controller nuovi anche Python. Questo AddOn prova cosa è permesso davvero e mostra il risultato
in una pagina.

Le prove **leggono soltanto**: il robot non si muove e non riceve comandi. L'unico file scritto è
un file di prova, cancellato subito.

## I pacchetti (cartella `pacchetti/`)

| File | Servizio | Quando |
|---|---|---|
| `EXON_Diag.tar.gz` | Node-RED (formato ufficiale AddOn 3.0) | **sempre, è il principale** |
| `EXON_Diag_Py.tar.gz` | Python, AddOn 3.0 | facoltativo |
| `EXON_Diag_PyNuovo.tar.gz` | Python 3, formato dei controller 3.x | facoltativo |

Se un pacchetto non si installa, segna il codice dell'errore (es. `0x0F0124`): anche quello è
un'informazione utile.

## Come si usa

1. Nella JAKA App: **Impostazioni → Sistema → AddOn → +**, scegli `EXON_Diag.tar.gz`.
2. Se l'AddOn non è acceso, accendilo dalla stessa pagina.
3. Premi il **globo** dell'AddOn: si apre la pagina "Prova controller". Le prove durano fino a un
   minuto.
4. Premi **Copia il rapporto** e manda il testo a EXON (oppure una foto dello schermo).
   La stessa pagina si apre anche dal PC: `http://IP_DEL_ROBOT/EXON_Diag/client/`.
5. Facoltativo: ripeti con `EXON_Diag_Py` e `EXON_Diag_PyNuovo`.
6. Alla fine puoi disinstallare gli AddOn di prova.

## Cosa prova

- servizio dell'AddOn acceso e la sua porta;
- versione di Node.js e Node-RED nel controller, moduli di Node.js permessi;
- se può avviare un programma Node.js separato (così l'app EXON gira quasi senza modifiche);
- se può salvare file (ricette, contatori);
- collegamento al robot sulle porte 10000 (stato) e 10001 (comandi), senza mandare comandi;
- se la porta 10090 (programma robot) è libera;
- un server web proprio su una porta fissa (8080, altrimenti 18080 o 28080), raggiungibile dal
  tablet;
- Python nel controller;
- browser del tablet e grafica 3D (WebGL).

## Rifare i pacchetti

```bash
node tools/addon-diagnostica/crea.js
```
