'use strict';
// Test di index.html e app.js con un DOM minimo simulato (nessuna dipendenza).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { avvia: avviaPagina, html, sorgenti, ISIN, SCRIPT } = require('./harness.js');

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
  for (const m of (app + sorgenti['account.js']).matchAll(/['"]#([A-Za-z0-9]+)/g)) assert.ok(ids.includes(m[1]), `#${m[1]}`);
});

test('index.html: consigli sopra il calcolatore, più di uno, ciascuno con fonte https', () => {
  const inizio = html.indexOf('class="consigli"');
  assert.ok(inizio > 0 && inizio < html.indexOf('id="modulo"'));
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
  for (const f of ['core.js', 'app.js', 'vault.js']) assert.doesNotMatch(sorgenti[f], /localStorage/, f);
  assert.doesNotMatch(html, /<(script|img|iframe)[^>]+src="(https?:)?\/\//i);
  // rel="canonical" indica solo l'indirizzo della pagina: non carica nulla.
  const senzaCanonical = html.replace(/<link\b[^>]*\srel="canonical"[^>]*>/gi, '');
  assert.doesNotMatch(senzaCanonical, /<link[^>]+href="(https?:)?\/\//i);
  for (const m of senzaCanonical.matchAll(/<(?:script[^>]+src|link[^>]+href)="([^"]+)"/g)) {
    assert.ok(!m[1].startsWith('/'), `percorso assoluto non adatto a GitHub Pages: ${m[1]}`);
    assert.ok(fs.existsSync(path.join(__dirname, '..', m[1])), `manca ${m[1]}`);
  }
});
