'use strict';
// Accesso, salvataggio, esportazione e importazione (account.js + index.html).
const test = require('node:test');
const assert = require('node:assert/strict');
const { avvia, memoria, altera, ISIN } = require('./harness.js');

const PW = 'password-segreta-1';
const SEGRETI = [PW, 'PensioneSegreta', 'AzionarioSegreto', ...ISIN.slice(0, 3), '123.456,78', '987,65'];

function compila(p) {
  p.conIsin();
  p.input(0)[1].value = 'AzionarioSegreto';
  p.nodi['#valore'].value = '123.456,78';
  p.nodi['#rata'].value = '987,65';
  p.nodi['#mesi'].value = '24';
  p.nodi['#soglia'].value = '1,5';
  return p;
}
async function conPortafoglio(utente = 'mario', mem = memoria()) {
  const p = compila(avvia({ memoria: mem }));
  await p.crea(utente, PW);
  await p.salva('PensioneSegreta');
  return p;
}
const senzaSegreti = (grezzo, dove) => {
  const oggetto = JSON.parse(grezzo);
  const tutto = grezzo + Buffer.from(oggetto.dati, 'base64').toString('utf8');
  for (const s of SEGRETI) assert.ok(!tutto.includes(s), `"${s}" in chiaro in ${dove}`);
};
const istantanea = mem => JSON.stringify([...mem.dati]);

test('crea account: entra, svuota il campo password, conserva solo dati cifrati', async () => {
  const p = avvia();
  assert.equal(p.loggato(), false);
  await p.crea('Mario', PW);
  assert.equal(p.loggato(), true);
  assert.equal(p.nodi['#chi'].textContent, 'mario');
  assert.equal(p.nodi['#password'].value, '');
  assert.equal(p.nodi['#password2'].value, '');
  assert.match(p.stato(), /creato/i);
  assert.deepEqual([...p.localStorage.dati.keys()], ['pac:mario']);
  assert.deepEqual(p.elenco(), []);
});

test('crea account: credenziali deboli o nome già usato rifiutati senza scrivere', async () => {
  const mem = memoria();
  const p = avvia({ memoria: mem });
  await p.crea('mario', 'corta');
  assert.match(p.stato(), /8 caratteri/);
  await p.crea('', PW);
  assert.match(p.stato(), /nome utente/i);
  assert.equal(mem.dati.size, 0);
  assert.equal(p.loggato(), false);
  await conPortafoglio('mario', mem);
  const prima = istantanea(mem);
  await p.crea(' MARIO ', 'altra-password-9');
  assert.match(p.stato(), /esiste già/);
  assert.equal(p.loggato(), false);
  assert.equal(istantanea(mem), prima);
  assert.ok(p.pulsantiConto.every(b => !b.disabled), 'pulsanti rimasti disattivati dopo un errore');
});

test('accesso: password errata e utente inesistente non entrano', async () => {
  const mem = memoria();
  await conPortafoglio('mario', mem);
  const prima = istantanea(mem);
  const p = avvia({ memoria: mem });
  await p.accedi('mario', 'password-sbagliata');
  assert.match(p.stato(), /errati/);
  assert.equal(p.loggato(), false);
  assert.deepEqual(p.elenco(), []);
  await p.accedi('luigi', PW);
  assert.match(p.stato(), /Nessun account/);
  assert.equal(p.loggato(), false);
  assert.equal(istantanea(mem), prima);
});

test('localStorage manomesso o corrotto: accesso negato senza eccezioni', async () => {
  const mem = memoria();
  await conPortafoglio('mario', mem);
  const c = JSON.parse(mem.getItem('pac:mario'));
  for (const guasto of [JSON.stringify({ ...c, dati: altera(c.dati) }), '{non json', 'null', '{}']) {
    mem.dati.set('pac:mario', guasto);
    const p = avvia({ memoria: mem });
    await p.accedi('mario', PW);
    assert.equal(p.loggato(), false, guasto.slice(0, 30));
    assert.ok(p.stato().length > 0);
    assert.equal(mem.getItem('pac:mario'), guasto, 'il dato non va riscritto');
  }
});

test('salva e ricarica dopo aver riaperto la pagina: tutti i campi tornano identici', async () => {
  const mem = memoria();
  const primo = await conPortafoglio('mario', mem);
  assert.match(primo.stato(), /salvato/);
  assert.deepEqual(primo.elenco(), ['PensioneSegreta']);
  primo.invia();
  const atteso = { modulo: primo.modulo(), righe: primo.righe() };

  const p = avvia({ memoria: mem });
  await p.accedi('mario', PW);
  assert.deepEqual(p.elenco(), ['PensioneSegreta']);
  p.invia();
  await p.scegli('PensioneSegreta');
  assert.equal(p.nodi['#risultato'].hidden, true, 'il vecchio risultato va nascosto');
  assert.equal(p.nodi['#nomePortafoglio'].value, 'PensioneSegreta');
  assert.deepEqual(p.modulo(), atteso.modulo);
  p.invia();
  assert.deepEqual(p.righe(), atteso.righe);
});

test('salva: richiede un nome e ISIN validi', async () => {
  const p = compila(avvia());
  await p.crea('mario', PW);
  const prima = istantanea(p.localStorage);
  await p.salva('   ');
  assert.match(p.stato(), /nome/i);
  p.input(0)[0].value = '';
  await p.salva('x');
  assert.match(p.stato(), /ISIN/);
  p.input(0)[0].value = 'IE00B4L5Y984';
  await p.salva('x');
  assert.match(p.stato(), /non valido/);
  assert.deepEqual(p.elenco(), []);
  assert.equal(istantanea(p.localStorage), prima);
});

test('salva: sovrascrive solo dopo conferma; nomi particolari conservati', async () => {
  const mem = memoria();
  const p = await conPortafoglio('mario', mem);
  p.registro.risposta = false;
  p.nodi['#rata'].value = '111';
  await p.salva('PensioneSegreta');
  assert.equal(p.registro.conferme.length, 1);
  await p.scegli('PensioneSegreta');
  assert.equal(p.nodi['#rata'].value, '987,65');
  p.registro.risposta = true;
  p.nodi['#rata'].value = '222';
  await p.salva('PensioneSegreta');
  const nomi = ['__proto__', 'constructor', 'toString', '<b>x</b>'];
  for (const n of nomi) await p.salva(n);

  const q = avvia({ memoria: mem });
  await q.accedi('mario', PW);
  assert.deepEqual(q.elenco().sort(), [...nomi, 'PensioneSegreta'].sort());
  for (const n of [...nomi, 'PensioneSegreta']) {
    await q.scegli(n);
    assert.equal(q.nodi['#rata'].value, '222', n);
  }
});

test('nessun dato in chiaro in localStorage né nel file esportato', async () => {
  const p = await conPortafoglio();
  for (const [chiave, valore] of p.localStorage.dati) {
    for (const s of SEGRETI) assert.ok(!chiave.includes(s));
    senzaSegreti(valore, 'localStorage');
  }
  const { nome, contenuto } = await p.esporta();
  assert.equal(nome, 'pac-mario.json');
  senzaSegreti(contenuto, 'file esportato');
});

test('isolamento fra utenti nello stesso browser', async () => {
  const mem = memoria();
  await conPortafoglio('mario', mem);
  const diMario = mem.getItem('pac:mario');

  const luigi = avvia({ memoria: mem });
  await luigi.crea('luigi', PW);
  assert.deepEqual(luigi.elenco(), []);
  compila(luigi);
  await luigi.salva('Solo di Luigi');
  assert.equal(mem.getItem('pac:mario'), diMario);

  const mario = avvia({ memoria: mem });
  await mario.accedi('mario', PW);
  assert.deepEqual(mario.elenco(), ['PensioneSegreta']);

  // il contenuto di Mario copiato sotto il nome di Luigi non si apre
  mem.dati.set('pac:luigi', diMario);
  const intruso = avvia({ memoria: mem });
  await intruso.accedi('luigi', PW);
  assert.equal(intruso.loggato(), false);
});

test('esporta e importa su un altro dispositivo', async () => {
  const origine = await conPortafoglio();
  const atteso = origine.modulo();
  const { contenuto } = await origine.esporta();

  const altro = avvia();
  await altro.carica(contenuto, 'Mario', PW);
  assert.equal(altro.loggato(), true);
  assert.deepEqual(altro.elenco(), ['PensioneSegreta']);
  assert.equal(altro.nodi['#password'].value, '');
  assert.equal(altro.nodi['#file'].value, '');
  await altro.scegli('PensioneSegreta');
  assert.deepEqual(altro.modulo(), atteso);

  const riaperto = avvia({ memoria: altro.localStorage });
  await riaperto.accedi('mario', PW);
  assert.deepEqual(riaperto.elenco(), ['PensioneSegreta']);
});

test('importa: password errata, utente errato, file manomesso o estraneo non cambiano nulla', async () => {
  const mem = memoria();
  const origine = await conPortafoglio('mario', mem);
  const { contenuto } = await origine.esporta();
  const c = JSON.parse(contenuto);
  const prima = istantanea(mem);
  for (const [file, utente, pw] of [
    [contenuto, 'mario', 'password-sbagliata'], [contenuto, 'luigi', PW],
    [JSON.stringify({ ...c, dati: altera(c.dati) }), 'mario', PW],
    [JSON.stringify({ ...c, utente: 'luigi' }), 'luigi', PW],
    [contenuto.slice(0, -10), 'mario', PW], ['ciao', 'mario', PW], ['{}', 'mario', PW], ['null', 'mario', PW]
  ]) {
    const p = avvia({ memoria: mem });
    await p.carica(file, utente, pw);
    assert.equal(p.loggato(), false, file.slice(0, 40));
    assert.match(p.stato(), /errati|non è un salvataggio valido/);
    assert.equal(p.nodi['#file'].value, '');
    assert.equal(istantanea(mem), prima);
  }
});

test('importa sopra dati esistenti: chiede conferma, "no" conserva quelli presenti', async () => {
  const mem = memoria();
  const p1 = await conPortafoglio('mario', mem);
  const vecchio = (await p1.esporta()).contenuto;
  await p1.salva('Nuovo');
  const prima = istantanea(mem);

  const p = avvia({ memoria: mem });
  p.registro.risposta = false;
  await p.carica(vecchio, 'mario', PW);
  assert.equal(p.registro.conferme.length, 1);
  assert.match(p.registro.conferme[0], /portafogli/i);
  assert.match(p.registro.conferme[0], /password/i);
  assert.equal(p.loggato(), false);
  assert.equal(istantanea(mem), prima);

  p.registro.risposta = true;
  await p.carica(vecchio, 'mario', PW);
  assert.deepEqual(p.elenco(), ['PensioneSegreta']);
});

test('esporta con scelta della cartella: scrive il file cifrato; annulla non scarica nulla', async () => {
  let scritto = '', chiuso = false, suggerito;
  const p = compila(avvia({
    picker: async o => {
      suggerito = o.suggestedName;
      return { createWritable: async () => ({ write: async t => { scritto += t; }, close: async () => { chiuso = true; } }) };
    }
  }));
  await p.crea('Mario Rossi/..', PW);
  await p.salva('PensioneSegreta');
  await p.clic('#esporta');
  assert.match(suggerito, /^pac-[\p{L}\p{N}_-]+\.json$/u);
  assert.equal(chiuso, true);
  senzaSegreti(scritto, 'file nella cartella');
  assert.equal(p.registro.download.length, 0);
  assert.match(p.stato(), /cartella/);

  const annulla = avvia({ picker: async () => { const e = new Error('annullato'); e.name = 'AbortError'; throw e; } });
  await annulla.crea('mario', PW);
  await annulla.clic('#esporta');
  assert.equal(annulla.registro.download.length, 0);
  assert.ok(annulla.pulsantiConto.every(b => !b.disabled));
});

test('esporta: se la scelta della cartella non è disponibile, ripiega sul download', async () => {
  const p = avvia({ picker: async () => { const e = new Error('no'); e.name = 'SecurityError'; throw e; } });
  await p.crea('mario', PW);
  await p.clic('#esporta');
  assert.equal(p.registro.download.length, 1);
});

test('browser che non conserva i dati: avvisa e l\'esportazione funziona comunque', async () => {
  const mem = memoria();
  mem.piena = true;
  const p = compila(avvia({ memoria: mem }));
  await p.crea('mario', PW);
  assert.match(p.stato(), /Salva in cartella/);
  await p.salva('PensioneSegreta');
  assert.match(p.stato(), /non riuscito/);
  const { contenuto } = await p.esporta();
  const altro = avvia();
  await altro.carica(contenuto, 'mario', PW);
  assert.deepEqual(altro.elenco(), ['PensioneSegreta']);
});

test('elimina: solo con conferma e in modo permanente', async () => {
  const mem = memoria();
  const p = await conPortafoglio('mario', mem);
  await p.salva('Secondo');
  const prima = istantanea(mem);

  p.nodi['#elenco'].value = '';
  await p.clic('#elimina');
  assert.equal(p.registro.conferme.length, 0);

  p.nodi['#elenco'].value = 'PensioneSegreta';
  p.registro.risposta = false;
  await p.clic('#elimina');
  assert.equal(istantanea(mem), prima);
  assert.equal(p.elenco().length, 2);

  p.registro.risposta = true;
  p.nodi['#elenco'].value = 'PensioneSegreta';
  await p.clic('#elimina');
  assert.match(p.stato(), /eliminato/);
  assert.deepEqual(p.elenco(), ['Secondo']);

  const q = avvia({ memoria: mem });
  await q.accedi('mario', PW);
  assert.deepEqual(q.elenco(), ['Secondo']);
});

test('esci: ricarica la pagina, la sessione non può più scrivere, serve di nuovo la password', async () => {
  const mem = memoria();
  const p = await conPortafoglio('mario', mem);
  const prima = istantanea(mem);
  await p.clic('#esci');
  assert.equal(p.registro.ricariche, 1);
  await p.salva('DopoUscita');
  await p.clic('#esporta').catch(() => {});
  assert.equal(istantanea(mem), prima);
  assert.equal(p.registro.download.length, 0);

  const riaperta = avvia({ memoria: mem });
  assert.equal(riaperta.loggato(), false);
  assert.deepEqual(riaperta.elenco(), []);
  assert.ok(!JSON.stringify(riaperta.modulo()).includes('AzionarioSegreto'));
});

test('il calcolatore funziona anche senza account e non scrive nulla', () => {
  const p = avvia().conIsin();
  p.invia();
  assert.equal(p.righe().length, 4);
  assert.equal(p.localStorage.dati.size, 0);
});

// ---------- conferma password ----------
test('crea account: le due password devono coincidere', async () => {
  for (const ripetuta of ['', PW + 'x', PW.toUpperCase()]) {
    const p = avvia();
    p.nodi['#utente'].value = 'mario';
    p.nodi['#password'].value = PW;
    p.nodi['#password2'].value = ripetuta;
    await p.clic('#crea');
    assert.match(p.stato(), /non coincidono/, ripetuta);
    assert.equal(p.loggato(), false);
    assert.equal(p.localStorage.dati.size, 0);
  }
});

test('crea account: non sovrascrive un dato esistente anche se illeggibile', async () => {
  for (const guasto of ['{non json', 'null', '', '{}']) {
    const mem = memoria();
    mem.dati.set('pac:mario', guasto);
    const p = avvia({ memoria: mem });
    await p.crea('mario', PW);
    assert.match(p.stato(), /esiste già/, JSON.stringify(guasto));
    assert.equal(mem.getItem('pac:mario'), guasto);
  }
});

// ---------- Invio da tastiera ----------
test('Invio nei campi di accesso: accede, oppure crea se la seconda password è compilata', async () => {
  for (const campo of ['#utente', '#password', '#password2']) {
    const mem = memoria();
    const invio = async (p, ripetuta) => {
      p.nodi['#utente'].value = 'mario';
      p.nodi['#password'].value = PW;
      p.nodi['#password2'].value = ripetuta;
      const e = p.nodi[campo].emit('keydown', { key: 'Enter' });
      assert.equal(e.defaultPrevented, true);
      await (ripetuta ? p.nodi['#crea'] : p.nodi['#accedi']).ultimo;
    };
    const nuovo = avvia({ memoria: mem });
    await invio(nuovo, PW);
    assert.equal(nuovo.loggato(), true, `crea da ${campo}`);
    assert.equal(nuovo.nodi['#accedi'].ultimo, undefined);
    const dopo = avvia({ memoria: mem });
    await invio(dopo, '');
    assert.equal(dopo.loggato(), true, `accedi da ${campo}`);
    assert.equal(dopo.nodi['#crea'].ultimo, undefined);
  }
});

test('altri tasti nei campi di accesso non fanno nulla', () => {
  const p = avvia();
  for (const campo of ['#utente', '#password', '#password2']) {
    for (const key of ['a', 'Tab', 'Escape', ' ']) {
      assert.equal(p.nodi[campo].emit('keydown', { key }).defaultPrevented, false);
    }
  }
  assert.equal(p.nodi['#accedi'].ultimo, undefined);
  assert.equal(p.nodi['#crea'].ultimo, undefined);
});

// ---------- elimina account ----------
test('elimina account: solo con conferma, solo quello indicato, poi il nome è di nuovo libero', async () => {
  const mem = memoria();
  await conPortafoglio('mario', mem);
  await conPortafoglio('luigi', mem);
  const luigi = mem.getItem('pac:luigi');
  const prima = istantanea(mem);
  const p = avvia({ memoria: mem });

  for (const utente of ['', 'nessuno']) {
    p.nodi['#utente'].value = utente;
    await p.clic('#rimuovi');
    assert.match(p.stato(), /nome utente/i);
  }
  assert.equal(p.registro.conferme.length, 0);

  p.nodi['#utente'].value = ' MARIO ';
  p.registro.risposta = false;
  await p.clic('#rimuovi');
  assert.match(p.registro.conferme[0], /mario/);
  assert.equal(istantanea(mem), prima);

  p.registro.risposta = true;
  await p.clic('#rimuovi');
  assert.equal(mem.getItem('pac:mario'), null);
  assert.equal(mem.getItem('pac:luigi'), luigi);
  assert.match(p.stato(), /eliminato/);
  assert.ok(p.pulsantiConto.every(b => !b.disabled));

  await p.crea('mario', PW);
  assert.equal(p.loggato(), true);
  assert.deepEqual(p.elenco(), []);
});

// ---------- due schede ----------
async function dueSchede() {
  const mem = memoria();
  const a = await conPortafoglio('mario', mem);
  const b = compila(avvia({ memoria: mem }));
  await b.accedi('mario', PW);
  return { mem, a, b };
}

test('due schede: quella non aggiornata non sovrascrive (salva, elimina, esporta)', async () => {
  const { mem, a, b } = await dueSchede();
  await b.salva('DaSchedaB');
  const diB = mem.getItem('pac:mario');

  await a.salva('DaSchedaA');
  assert.match(a.stato(), /altra scheda/);
  assert.equal(mem.getItem('pac:mario'), diB);

  a.nodi['#elenco'].value = 'PensioneSegreta';
  await a.clic('#elimina');
  assert.match(a.stato(), /altra scheda/);
  assert.equal(mem.getItem('pac:mario'), diB);

  await a.clic('#esporta');
  assert.match(a.stato(), /altra scheda/);
  assert.equal(a.registro.download.length, 0);
  assert.ok(a.pulsantiConto.every(x => !x.disabled));

  // chi ha scritto per ultimo può continuare
  await b.salva('AncoraB');
  assert.match(b.stato(), /salvato/);

  const nuova = avvia({ memoria: mem });
  await nuova.accedi('mario', PW);
  assert.deepEqual(nuova.elenco().sort(), ['AncoraB', 'DaSchedaB', 'PensioneSegreta']);
});

test('due schede: un account eliminato in una non viene ricreato dall\'altra', async () => {
  const { mem, a, b } = await dueSchede();
  b.nodi['#utente'].value = 'mario';
  await b.clic('#rimuovi');
  await a.salva('Fantasma');
  assert.match(a.stato(), /altra scheda/);
  assert.equal(mem.getItem('pac:mario'), null);
});

test('una sola scheda: salvataggi ripetuti non vengono scambiati per modifiche esterne', async () => {
  const p = await conPortafoglio();
  for (const n of ['b', 'c']) {
    await p.salva(n);
    assert.match(p.stato(), /salvato/);
  }
  await p.esporta();
  assert.doesNotMatch(p.stato(), /altra scheda/);
});
