'use strict';
// Ricerca nel catalogo (ricerca.js + index.html) e forma di catalogo.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const PAC = require('../core.js');
const { avvia, memoria, leggi, ISIN, SCHEDA } = require('./harness.js');

const CATALOGO = {
  aggiornato: '2026-12-19', fonte: 'ESMA FIRDS',
  dati: [
    [ISIN[0], 'Azionario Mondo ETF', 'E', 1],
    [ISIN[1], 'Obbligazionario Mondo ETF', 'E', 0],
    [ISIN[2], 'Oro Fisico Mondo ETC', 'P', 1],
    [ISIN[3], 'Titolo Mondo <img src=x onerror=alert(1)>', 'A', 0]
  ]
};
const pagina = (catalogo = CATALOGO) => avvia({ catalogo });
const testoVoce = voce => voce.children[0].textContent;
const scegli = (p, isin) => {
  const voce = p.voci().find(v => testoVoce(v).includes(isin));
  assert.ok(voce, `${isin} non è fra i risultati`);
  voce.children[0].emit('click');
};

test('senza catalogo valido la ricerca resta nascosta e il calcolatore funziona', () => {
  for (const catalogo of [null, undefined, {}, { dati: [] }, { dati: 'x' }, { aggiornato: '2026-12-19' }]) {
    const p = avvia({ catalogo }); // non pagina(): undefined userebbe il predefinito
    assert.equal(p.nodi['#ricerca'].hidden, true, JSON.stringify(catalogo));
    p.cerca('mondo');
    assert.equal(p.voci().length, 0);
    p.conIsin().invia();
    assert.equal(p.righe().length, 4);
  }
});

test('con il catalogo la ricerca compare, con fonte, data italiana e avviso ESMA', () => {
  const p = pagina();
  assert.equal(p.nodi['#ricerca'].hidden, false);
  const info = p.nodi['#infoCatalogo'].textContent;
  assert.match(info, /\b4 strumenti/);
  assert.match(info, /ESMA FIRDS/);
  assert.match(info, /19\/12\/2026/);
  assert.match(info, /filtrati/);
  assert.match(info, /non approva/);
  assert.equal(p.voci().length, 0);
});

test('risultati: nome, ISIN, tipo, Borsa Italiana e scheda justETF; ETFplus per primi', () => {
  const p = pagina();
  p.cerca('mondo');
  assert.equal(p.voci().length, 4);
  const testi = p.voci().map(testoVoce);
  assert.deepEqual(testi.map(t => t.includes('Borsa Italiana')), [true, true, false, false]);
  const attesi = [[ISIN[0], /· ETF\b/], [ISIN[2], /ETC\/ETN/], [ISIN[1], /· ETF\b/], [ISIN[3], /· altro/]];
  attesi.forEach(([isin, tipo], i) => {
    assert.ok(testi[i].includes(isin), testi[i]);
    assert.ok(testi[i].includes(CATALOGO.dati.find(v => v[0] === isin)[1]), 'nome mostrato come testo');
    assert.match(testi[i], tipo);
    const [pulsante, link] = p.voci()[i].children;
    assert.equal(pulsante.type, 'button');
    assert.equal(link.hidden, false);
    assert.equal(link.href, SCHEDA + isin);
    assert.equal(link.target, '_blank');
    assert.match(link.rel, /noreferrer/);
  });
});

test('tipo sconosciuto mostrato come "altro"', () => {
  const p = pagina({ ...CATALOGO, dati: [[ISIN[0], 'Strano', 'Z', 0]] });
  p.cerca('strano');
  assert.match(testoVoce(p.voci()[0]), /altro/);
});

test('testo corto, nessun risultato, lista sostituita a ogni ricerca', () => {
  const p = pagina();
  p.cerca('mondo');
  p.cerca('mo');
  assert.equal(p.voci().length, 0);
  assert.equal(p.esitoRicerca(), '');
  p.cerca('zzzzz');
  assert.match(p.esitoRicerca(), /Nessun risultato/);
  p.cerca('oro fisico');
  assert.equal(p.voci().length, 1);
  assert.equal(p.esitoRicerca(), '');
});

test('più di 20 risultati: ne mostra 20 e dice quanti sono; con 20 esatti non avvisa', () => {
  const tanti = n => ({ ...CATALOGO, dati: Array.from({ length: n }, (_, i) => [`IE${String(i).padStart(10, '0')}`, `Fondo ${i}`, 'E', 0]) });
  const p = pagina(tanti(35));
  p.cerca('fondo');
  assert.equal(p.voci().length, 20);
  assert.match(p.esitoRicerca(), /20 di 35/);
  const q = pagina(tanti(20));
  q.cerca('fondo');
  assert.equal(q.voci().length, 20);
  assert.equal(q.esitoRicerca(), '');
});

test('un clic aggiunge lo strumento alla tabella; il secondo avvisa che c\'è già', () => {
  const p = pagina();
  p.input(0)[2].value = '60'; // prima riga modificata dall'utente: resta, ed è libera
  p.input(1)[0].value = 'GB0002634946';
  p.input(2)[0].value = ISIN[2];
  p.cerca('azionario');
  scegli(p, ISIN[0]);
  assert.deepEqual(p.input(0).map(x => x.value).slice(0, 2), [ISIN[0], 'Azionario Mondo ETF']);
  assert.equal(p.link(0).href, SCHEDA + ISIN[0]);
  assert.match(p.esitoRicerca(), /Inserito nella riga 1: Azionario Mondo ETF\. Controlla le percentuali/);
  const dopo = p.modulo();
  scegli(p, ISIN[0]);
  assert.match(p.esitoRicerca(), /già nella tabella/);
  assert.deepEqual(p.modulo(), dopo);
});

test('cercare non nasconde il risultato calcolato; scegliere uno strumento sì', () => {
  const p = pagina();
  p.conIsin();
  p.input(0)[0].value = 'GB0002634946';
  p.invia();
  assert.equal(p.nodi['#risultato'].hidden, false);
  p.cerca('azionario');
  assert.equal(p.nodi['#risultato'].hidden, false);
  scegli(p, ISIN[0]);
  assert.equal(p.nodi['#risultato'].hidden, true);
  assert.match(p.esitoRicerca(), /riga 4\b/);
});

test('dalla pagina iniziale: l\'esempio lascia il posto allo strumento scelto, con pesi 0', () => {
  const p = pagina();
  p.cerca('oro fisico');
  scegli(p, ISIN[2]);
  assert.deepEqual(p.modulo().righe, [[ISIN[2], 'Oro Fisico Mondo ETC', '0', '0']]);
  assert.match(p.esitoRicerca(), /riga 1\b/);
});

test('giro completo: scelgo dal catalogo, calcolo, salvo e ritrovo i collegamenti', async () => {
  const mem = memoria();
  const p = avvia({ catalogo: CATALOGO, memoria: mem });
  p.cerca('mondo');
  for (const isin of ISIN.slice(0, 3)) scegli(p, isin);
  assert.equal(p.corpo.rows.length, 3);
  [['70', '78'], ['20', '14'], ['10', '8']].forEach(([t, c], i) => {
    assert.deepEqual(p.input(i).map(x => x.value).slice(2), ['0', '0']);
    p.input(i)[2].value = t;
    p.input(i)[3].value = c;
  });
  p.invia();
  assert.equal(p.righe().length, 4);
  p.righe().slice(1).forEach((r, i) => assert.ok(r[0].endsWith(`(${ISIN[i]})`), r[0]));
  await p.crea('mario', 'password-segreta-1');
  await p.salva('Dal catalogo');

  const q = avvia({ memoria: mem }); // anche senza catalogo
  await q.accedi('mario', 'password-segreta-1');
  await q.scegli('Dal catalogo');
  ISIN.slice(0, 3).forEach((isin, i) => {
    assert.equal(q.link(i).hidden, false);
    assert.equal(q.link(i).href, SCHEDA + isin);
  });
});

const delProgetto = (() => {
  const window = {};
  vm.runInNewContext(leggi('catalogo.js'), { window });
  return window.CATALOGO;
})();

test('catalogo.js e pagina coerenti: la ricerca compare solo se c\'è un catalogo', () => {
  const p = avvia({ catalogoDalFile: true });
  assert.equal(p.nodi['#ricerca'].hidden, delProgetto === null);
});

const saltato = delProgetto === null && 'catalogo.js è il segnaposto: la forma del catalogo non è verificata';

test('catalogo.js del progetto: catalogo ben formato', { skip: saltato }, () => {
  const c = delProgetto;
  assert.match(c.aggiornato, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(c.fonte, 'ESMA FIRDS');
  assert.ok(c.dati.length >= 2000);
  assert.ok(c.dati.filter(v => v[3] === 1 && v[2] !== 'E').length >= 200, 'ETC/ETN su ETFplus');
  assert.equal(new Set(c.dati.map(v => v[0])).size, c.dati.length, 'ISIN ripetuti');
  for (const [isin, nome, tipo, italia, ...altro] of c.dati) {
    assert.ok(PAC.isinValido(isin), isin);
    assert.ok(typeof nome === 'string' && nome.trim(), isin);
    assert.ok(['E', 'P', 'A'].includes(tipo), isin);
    assert.ok(italia === 0 || italia === 1, isin);
    assert.equal(altro.length, 0);
  }
});
