'use strict';
// Test di index.html e app.js con un DOM minimo simulato (nessuna dipendenza).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { avvia: avviaPagina, html, sorgenti, leggi, ISIN, SCRIPT, SCHEDA } = require('./harness.js');

const app = sorgenti['app.js'];
const avvia = () => avviaPagina().conIsin();

// ---------- app.js ----------
test('pagina iniziale: tre righe di esempio, risultato nascosto', () => {
  const p = avvia();
  assert.equal(p.corpo.rows.length, 3);
  assert.equal(p.nodi['#risultato'].hidden, true);
  p.corpo.rows.forEach((_, i) => p.input(i).forEach(x => assert.ok(x.attributes['aria-label'])));
});

test('invio con i valori di esempio: niente ricarica, tabella con nuove rate in formato italiano', () => {
  const p = avvia();
  const evento = p.invia();
  assert.equal(evento.defaultPrevented, true);
  assert.equal(p.nodi['#risultato'].hidden, false);
  assert.match(p.sintesi(), /12 mesi/);
  assert.match(p.sintesi(), /senza vendere/);
  const t = p.righe();
  assert.equal(t.length, 4);
  assert.equal(t[0].length, 6);
  assert.deepEqual(t[1].slice(1, 4), ['210,00 €', '143,33 €', '-66,67 €']);
  assert.deepEqual(t[2].slice(1, 4), ['60,00 €', '110,00 €', '+50,00 €']);
  assert.deepEqual(t[3].slice(1, 4), ['30,00 €', '46,67 €', '+16,67 €']);
  assert.equal(t[1][4], '70,0%');
  assert.equal(t[1][5], '70,0%');
});

test('orizzonte insufficiente: avvisa e indica i mesi minimi', () => {
  const p = avvia();
  p.nodi['#mesi'].value = '1';
  p.invia();
  assert.match(p.sintesi(), /non torni del tutto/);
  assert.match(p.sintesi(), /In 1 mese\b/);
  assert.match(p.sintesi(), /almeno 4 mesi/);
});

test('originale 0% ancora in portafoglio: spiega che è impossibile senza vendere', () => {
  const p = avvia();
  [['80', '70'], ['20', '14'], ['0', '16']].forEach(([t, c], i) => { p.input(i)[2].value = t; p.input(i)[3].value = c; });
  p.invia();
  assert.match(p.sintesi(), /0%/);
  assert.match(p.sintesi(), /senza vendere/);
  assert.doesNotMatch(p.sintesi(), /almeno \d+ mes/);
});

test('entro la soglia: messaggio "non serve modificare" e differenze nulle', () => {
  const p = avvia();
  p.nodi['#soglia'].value = '10';
  p.invia();
  assert.match(p.sintesi(), /Non serve modificare/);
  p.righe().slice(1).forEach(r => assert.equal(r[1], r[2]));
});

test('input non validi: mostra gli errori e nessuna tabella (anche dopo un calcolo valido)', () => {
  const p = avvia();
  p.invia();
  p.nodi['#rata'].value = 'abc';
  p.input(0)[2].value = '50';
  p.invia();
  assert.equal(p.nodi['#risultato'].hidden, false);
  assert.match(p.sintesi(), /rata/i);
  assert.match(p.sintesi(), /somma/i);
  assert.equal(p.righe().length, 0);
});

test('numeri italiani nel modulo: percentuali con virgola e importi con migliaia', () => {
  const p = avvia();
  [['33,4', '40,5'], ['33,3', '29,5'], ['33,3', '30']].forEach(([t, c], i) => { p.input(i)[2].value = t; p.input(i)[3].value = c; });
  p.nodi['#valore'].value = '1.234,56';
  p.nodi['#rata'].value = '1.000';
  p.invia();
  const t = p.righe();
  assert.equal(t.length, 4);
  const somma = col => t.slice(1).reduce((s, r) => s + Math.round(Number(r[col].replace(/[^\d,]/g, '').replace(',', '.')) * 100), 0);
  assert.equal(somma(1), 100000);
  assert.equal(somma(2), 100000);
});

test('nome vuoto sostituito; nome con HTML trattato come testo', () => {
  const p = avvia();
  p.input(0)[1].value = '   ';
  p.input(1)[1].value = '<img src=x onerror=alert(1)>';
  p.invia();
  const t = p.righe();
  assert.equal(t[1][0], `Strumento 1 (${ISIN[0]})`);
  assert.equal(t[2][0], `<img src=x onerror=alert(1)> (${ISIN[1]})`);
});

test('modifica, aggiunta e rimozione nascondono il risultato ormai superato', () => {
  const p = avvia();
  const box = p.nodi['#risultato'];
  p.invia();
  p.nodi['#modulo'].emit('input');
  assert.equal(box.hidden, true);
  p.invia();
  p.nodi['#aggiungi'].emit('click');
  assert.equal(box.hidden, true);
  assert.equal(p.corpo.rows.length, 4);
  p.conIsin().invia();
  assert.equal(box.hidden, false);
  p.corpo.rows[3].querySelectorAll('button')[0].emit('click');
  assert.equal(box.hidden, true);
  assert.equal(p.corpo.rows.length, 3);
});

test('rimuovendo le righe fino a una sola viene chiesto di inserirne almeno 2', () => {
  const p = avvia();
  p.corpo.rows[2].querySelectorAll('button')[0].emit('click');
  p.corpo.rows[1].querySelectorAll('button')[0].emit('click');
  p.invia();
  assert.match(p.sintesi(), /almeno 2/);
});

test('ISIN mancanti: con i valori di esempio non calcola e chiede l\'ISIN di ogni riga', () => {
  const p = avviaPagina();
  p.invia();
  assert.equal(p.righe().length, 0);
  for (const n of [1, 2, 3]) assert.match(p.sintesi(), new RegExp(`Strumento ${n}: inserisci l.ISIN`));
});

test('ISIN nel modulo: non valido o ripetuto blocca il calcolo, minuscole e spazi accettati', () => {
  const p = avvia();
  p.input(0)[0].value = 'IE00B4L5Y984';
  p.invia();
  assert.match(p.sintesi(), /ISIN non valido/);
  assert.equal(p.righe().length, 0);
  p.input(0)[0].value = ISIN[1].toLowerCase();
  p.invia();
  assert.match(p.sintesi(), /ISIN ripetuto/);
  assert.equal(p.righe().length, 0);
  p.input(0)[0].value = `  ${ISIN[0].toLowerCase()}  `;
  p.invia();
  assert.equal(p.righe().length, 4);
  assert.ok(p.righe()[1][0].endsWith(`(${ISIN[0]})`));
});

test('importi ambigui e mesi non interi nel modulo: errore, nessuna tabella', () => {
  for (const [campo, valore, atteso] of [['valore', '10,000', /valore/i], ['rata', '1,500', /rata/i],
    ['mesi', '1.000', /mesi/i], ['mesi', '12,5', /mesi/i], ['mesi', '', /mesi/i]]) {
    const p = avvia();
    p.nodi['#' + campo].value = valore;
    p.invia();
    assert.match(p.sintesi(), atteso, `${campo}=${valore}`);
    assert.equal(p.righe().length, 0, `${campo}=${valore}`);
  }
});

test('il risultato riporta valore e rata come sono stati letti', () => {
  const p = avvia();
  p.invia();
  assert.match(p.sintesi().replace(/\s/g, ' '), /10\.000,00 € di portafoglio e 300,00 € di rata/);
});

// ---------- scheda justETF per riga ----------
test('collegamento alla scheda: nascosto finché l\'ISIN non è valido, segue ciò che si scrive', () => {
  const p = avviaPagina();
  p.corpo.rows.forEach((_, i) => assert.equal(p.link(i).hidden, true));
  p.digita(0, 0, ` ${ISIN[0].toLowerCase()} `);
  assert.equal(p.link(0).hidden, false);
  assert.equal(p.link(0).href, SCHEDA + ISIN[0]);
  assert.equal(p.link(1).hidden, true);
  p.digita(0, 0, ISIN[1]);
  assert.equal(p.link(0).href, SCHEDA + ISIN[1]);
  for (const errato of ['IE00B4L5Y98', 'IE00B4L5Y984', '']) {
    p.digita(0, 0, errato);
    assert.equal(p.link(0).hidden, true, errato);
  }
});

test('collegamento alla scheda: nuova scheda senza referrer, presente anche nelle righe aggiunte', () => {
  const p = avviaPagina();
  p.nodi['#aggiungi'].emit('click');
  p.corpo.rows.forEach((_, i) => {
    assert.equal(p.corpo.rows[i].querySelectorAll('a').length, 1);
    assert.equal(p.link(i).target, '_blank');
    assert.match(p.link(i).rel, /\bnoopener\b/);
    assert.match(p.link(i).rel, /\bnoreferrer\b/);
    assert.match(p.link(i).textContent, /justETF/);
  });
  p.digita(3, 0, ISIN[3]);
  assert.equal(p.link(3).href, SCHEDA + ISIN[3]);
});

// ---------- inserisciStrumento ----------
const valoriRiga = (p, i) => p.input(i).map(x => x.value);

test('inserisciStrumento: toglie le righe mai toccate e riempie la prima rimasta senza ISIN', () => {
  const p = avviaPagina();
  p.input(0)[0].value = ISIN[0];
  p.input(1)[0].value = '   '; // toccata ma ancora senza ISIN: resta ed è libera
  assert.equal(p.ctx.inserisciStrumento(ISIN[2], 'Oro fisico'), 2);
  assert.equal(p.corpo.rows.length, 2); // "ETC oro", mai toccata, se ne va
  assert.equal(valoriRiga(p, 0)[0], ISIN[0]);
  assert.deepEqual(valoriRiga(p, 1), [ISIN[2], 'Oro fisico', '20', '14']);
  assert.equal(p.link(1).hidden, false);
  assert.equal(p.link(1).href, SCHEDA + ISIN[2]);
});

test('inserisciStrumento: senza righe libere ne aggiunge una a 0% e nasconde il risultato', () => {
  const p = avvia();
  p.invia();
  assert.equal(p.ctx.inserisciStrumento(ISIN[3], 'Quarto'), 4);
  assert.equal(p.corpo.rows.length, 4);
  assert.deepEqual(valoriRiga(p, 3), [ISIN[3], 'Quarto', '0', '0']);
  assert.equal(p.link(3).href, SCHEDA + ISIN[3]);
  assert.equal(p.nodi['#risultato'].hidden, true);
});

test('inserisciStrumento: ISIN già in tabella, anche scritto diversamente: 0 e nessuna modifica', () => {
  const p = avvia();
  p.input(1)[0].value = `  ${ISIN[1].toLowerCase()} `;
  p.input(2)[0].value = ''; // di nuovo riga d'esempio: con un doppione non va comunque tolta
  const prima = p.modulo();
  assert.equal(p.ctx.inserisciStrumento(ISIN[1], 'Doppione'), 0);
  assert.deepEqual(p.modulo(), prima);
});

test('inserisciStrumento: l\'esempio intatto viene tolto, i suoi pesi non passano allo strumento', () => {
  const p = avviaPagina();
  p.invia(); // mostra gli errori sugli ISIN mancanti
  assert.equal(p.ctx.inserisciStrumento(ISIN[2], 'Oro fisico'), 1);
  assert.equal(p.corpo.rows.length, 1);
  assert.deepEqual(valoriRiga(p, 0), [ISIN[2], 'Oro fisico', '0', '0']);
  assert.equal(p.link(0).href, SCHEDA + ISIN[2]);
  assert.equal(p.link(0).hidden, false);
  assert.equal(p.nodi['#risultato'].hidden, true);
  assert.equal(p.ctx.inserisciStrumento(ISIN[0], 'Azioni'), 2);
  assert.deepEqual(valoriRiga(p, 1), [ISIN[0], 'Azioni', '0', '0']);
  assert.deepEqual(valoriRiga(p, 0), [ISIN[2], 'Oro fisico', '0', '0']);
});

test('inserisciStrumento: basta una cella modificata perché la riga resti; le altre d\'esempio se ne vanno', () => {
  for (let riga = 0; riga < 3; riga++) {
    for (let colonna = 0; colonna < 4; colonna++) {
      const p = avviaPagina();
      p.input(riga)[colonna].value = [ISIN[1], 'Mio nome', '55', '45'][colonna];
      const tenuta = p.modulo().righe[riga];
      const numero = p.ctx.inserisciStrumento(ISIN[3], 'Nuovo');
      const attese = tenuta[0] === ''
        ? [[ISIN[3], 'Nuovo', tenuta[2], tenuta[3]]]
        : [tenuta, [ISIN[3], 'Nuovo', '0', '0']];
      assert.deepEqual(p.modulo().righe, attese, `cella ${riga},${colonna}`);
      assert.equal(numero, attese.length, `cella ${riga},${colonna}`);
    }
  }
});

test('inserisciStrumento: solo righe d\'esempio o vuote, anche dopo aggiunte e rimozioni: tolte tutte', () => {
  const togli = (p, i) => p.corpo.rows[i].querySelectorAll('button')[0].emit('click');
  const aggiungi = p => p.nodi['#aggiungi'].emit('click');
  const casi = {
    'riga d\'esempio tolta': p => togli(p, 0),
    'riga vuota aggiunta': p => aggiungi(p),
    'tolta e aggiunte': p => { togli(p, 1); aggiungi(p); aggiungi(p); },
    'solo righe vuote': p => { aggiungi(p); for (let i = 0; i < 3; i++) togli(p, 0); },
    'nessuna riga': p => { for (let i = 0; i < 3; i++) togli(p, 0); }
  };
  for (const [nome, prepara] of Object.entries(casi)) {
    const p = avviaPagina();
    prepara(p);
    assert.equal(p.ctx.inserisciStrumento(ISIN[3], 'Nuovo'), 1, nome);
    assert.deepEqual(p.modulo().righe, [[ISIN[3], 'Nuovo', '0', '0']], nome);
  }
});

test('inserisciStrumento: le righe modificate restano nell\'ordine, fra righe aggiunte e d\'esempio', () => {
  const p = avviaPagina();
  p.nodi['#aggiungi'].emit('click'); // indice 3: vuota e mai toccata
  p.nodi['#aggiungi'].emit('click'); // indice 4: vuota, poi modificata
  p.input(0)[0].value = ISIN[0];
  p.input(2)[2].value = '15';
  p.input(4)[1].value = 'Mio';
  assert.equal(p.ctx.inserisciStrumento(ISIN[3], 'Nuovo'), 2);
  assert.deepEqual(p.modulo().righe, [
    [ISIN[0], 'ETF azionario globale', '70', '78'],
    [ISIN[3], 'Nuovo', '15', '8'],
    ['', 'Mio', '0', '0']
  ]);
});

test('CSS: il collegamento nascosto resta nascosto', () => {
  const css = leggi('style.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /a\.scheda:not\(\[hidden\]\)\s*\{[^}]*display\s*:/);
  // Nessun'altra regola che colpisca il collegamento può imporre display ignorando hidden.
  for (const [, selettori, corpo] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/(^|[;\s])display\s*:/.test(corpo)) continue;
    for (const s of selettori.split(',').map(x => x.trim())) {
      const colpisce = /\.scheda\b/.test(s) || /(^|[\s>+~])a([.:[][^\s>+~]*)?$/.test(s);
      if (colpisce) assert.match(s, /:not\(\[hidden\]\)/, s);
    }
  }
});

test('unici indirizzi esterni nel codice: la scheda justETF, con il solo ISIN', () => {
  const indirizzi = Object.values(sorgenti).join('\n').match(/(https?|wss?):\/\/[^\s'"`)]+/g) || [];
  assert.ok(indirizzi.length > 0);
  for (const u of indirizzi) assert.ok(u.startsWith(SCHEDA), u);
});

test('index.html: ricerca già visibile e fuori dal modulo, collegamento a justETF protetto', () => {
  const apertura = html.match(/<section\b[^>]*\sid="ricerca"[^>]*>/);
  assert.ok(apertura, 'manca la sezione #ricerca');
  // Visibile già nell'HTML: se comparisse dopo gli script sposterebbe il calcolatore.
  assert.doesNotMatch(apertura[0], /\shidden\b/);
  const inizio = apertura.index;
  const fine = html.indexOf('</section>', inizio);
  assert.ok(fine < html.indexOf('<form id="modulo"'), 'Invio nella ricerca non deve calcolare');
  assert.match(html.slice(inizio, fine), /id="cerca"/);
  const esterni = [...html.matchAll(/<a [^>]*href="https:\/\/www\.justetf\.com[^"]*"[^>]*>/g)];
  assert.ok(esterni.length >= 1);
  for (const [tag] of esterni) assert.match(tag, /rel="noopener noreferrer"/);
});

test('ricerca: ricerca.js la nasconde solo se il catalogo manca o è vuoto; riga informativa con spazio riservato', () => {
  for (const catalogo of [null, undefined, {}, { dati: [] }, { dati: 'x' }]) {
    assert.equal(avviaPagina({ catalogo }).nodi['#ricerca'].hidden, true, JSON.stringify(catalogo));
  }
  const pieno = { aggiornato: '2026-12-19', dati: [[ISIN[0], 'Prova', 'E', 1]] };
  assert.equal(avviaPagina({ catalogo: pieno }).nodi['#ricerca'].hidden, false);
  // Altezza minima: il testo scritto dallo script non deve spingere giù il calcolatore.
  assert.match(leggi('style.css'), /#infoCatalogo\s*\{[^}]*min-height\s*:\s*[\d.]+(em|rem|px)/);
});

// ---------- index.html ----------
test('index.html: italiano, viewport e script nell\'ordine giusto', () => {
  assert.match(html, /<html lang="it">/);
  assert.match(html, /name="viewport"/);
  const posizioni = SCRIPT.map(f => html.indexOf(`src="${f}"`));
  posizioni.forEach((x, i) => assert.ok(x > 0, `manca ${SCRIPT[i]}`));
  assert.deepEqual(posizioni, [...posizioni].sort((a, b) => a - b));
});

test('index.html: contiene tutti gli id usati da app.js, senza duplicati', () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const m of (app + sorgenti['account.js'] + sorgenti['ricerca.js']).matchAll(/['"]#([A-Za-z0-9]+)/g)) assert.ok(ids.includes(m[1]), `#${m[1]}`);
});

test('index.html: calcolatore prima dei consigli, collegati da sotto il titolo; più di uno, ciascuno con fonte https', () => {
  const apertura = html.match(/<section\b[^>]*\sid="consigli"[^>]*>/);
  assert.ok(apertura, 'manca la sezione id="consigli"');
  assert.match(apertura[0], /\sclass="consigli"/);
  const inizio = apertura.index;
  assert.ok(html.indexOf('id="modulo"') > 0 && html.indexOf('id="modulo"') < inizio, 'il calcolatore viene prima dei consigli');
  const titolo = html.indexOf('</h1>');
  const collegamento = html.search(/<a\b[^>]*\shref="#consigli"/);
  const calcolatore = html.indexOf('<h2>Calcolatore</h2>');
  assert.ok(titolo > 0 && titolo < collegamento && collegamento < calcolatore,
    'il collegamento ai consigli sta fra il titolo e il calcolatore');
  const sezione = html.slice(inizio, html.indexOf('</section>', inizio));
  const voci = sezione.match(/<li>[\s\S]*?<\/li>/g) || [];
  assert.ok(voci.length >= 3);
  voci.forEach(v => assert.match(v, /href="https:\/\//, v));
});

test('index.html: avvertenza sulla consulenza e ipotesi dichiarate', () => {
  assert.match(html, /non è consulenza finanziaria/i);
  assert.match(html, /prezzi costanti/i);
});

test('index.html: campo password di tipo password, colonna ISIN, pulsanti del conto non inviano il calcolo', () => {
  assert.match(html, /<input[^>]*id="password"[^>]*type="password"/);
  assert.match(html, /<th>ISIN<\/th>/);
  for (const id of ['accedi', 'crea', 'rimuovi', 'salva', 'esporta', 'elimina', 'esci']) {
    assert.match(html, new RegExp(`<button type="button" id="${id}"`), id);
  }
});

test('CSP: restrittiva, prima delle risorse, e pagina compatibile (niente script o stili in linea)', () => {
  const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(m, 'CSP assente');
  const regole = Object.fromEntries(m[1].split(';').map(x => x.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]));
  assert.deepEqual(regole, { 'default-src': "'none'", 'script-src': "'self'", 'style-src': "'self'", 'base-uri': "'none'", 'form-action': "'none'" });
  assert.ok(m.index < html.indexOf('<link') && m.index < html.indexOf('<script'));
  for (const s of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.match(s[1], /\ssrc=/);
    assert.equal(s[2].trim(), '');
  }
  assert.doesNotMatch(html, /<style\b|<[^>]+\s(style|on[a-z]+)=|javascript:/i);
  assert.doesNotMatch(Object.values(sorgenti).join('\n'), /\beval\s*\(|new Function|\.style\b|setAttribute\(\s*['"](style|on)/);
});

test('privacy e hosting statico: nessuna chiamata di rete né risorse esterne caricate', () => {
  const tutto = Object.values(sorgenti).join('\n');
  assert.doesNotMatch(tutto, /fetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|sessionStorage|indexedDB|document\.cookie|console\.|innerHTML/);
  for (const f of ['core.js', 'app.js', 'vault.js', 'ricerca.js']) assert.doesNotMatch(sorgenti[f], /localStorage/, f);
  assert.doesNotMatch(html, /<(script|img|iframe)[^>]+src="(https?:)?\/\//i);
  // rel="canonical" indica solo l'indirizzo della pagina: non carica nulla.
  const senzaCanonical = html.replace(/<link\b[^>]*\srel="canonical"[^>]*>/gi, '');
  assert.doesNotMatch(senzaCanonical, /<link[^>]+href="(https?:)?\/\//i);
  for (const m of senzaCanonical.matchAll(/<(?:script[^>]+src|link[^>]+href)="([^"]+)"/g)) {
    assert.ok(!m[1].startsWith('/'), `percorso assoluto non adatto a GitHub Pages: ${m[1]}`);
    assert.ok(fs.existsSync(path.join(__dirname, '..', m[1])), `manca ${m[1]}`);
  }
});
