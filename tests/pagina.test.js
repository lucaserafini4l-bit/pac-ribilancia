'use strict';
// Struttura della pagina, esempio numerico, domande frequenti, anteprima social e README.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const PAC = require('../core.js');
const { avvia, memoria, html, sorgenti, leggi, ISIN } = require('./harness.js');

const RADICE = path.join(__dirname, '..');
const SITO = 'https://lucaserafini4l-bit.github.io/pac-ribilancia/';
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'";
const readme = leggi('README.md');

// ---------- utilità ----------
const spazi = t => t.replace(/\s+/g, ' ').trim();
const testo = h => spazi(h.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
const eur = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
const euro = v => spazi(eur.format(v));
const pct = v => v.toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';

function una(re, dove = html) {
  const trovati = [...dove.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))];
  assert.equal(trovati.length, 1, `attesa una sola corrispondenza per ${re}, trovate ${trovati.length}`);
  return trovati[0];
}
// Le sezioni della pagina non sono annidate (lo verifica il test sulla struttura).
function sezione(apertura) {
  const inizio = html.indexOf(apertura);
  assert.ok(inizio >= 0, `manca ${apertura}`);
  return html.slice(inizio, html.indexOf('</section>', inizio));
}
function meta(chiave) {
  const trovati = [...html.matchAll(/<meta\b[^>]*>/g)].map(m => m[0])
    .filter(t => new RegExp(`\\s(property|name)="${chiave}"`).test(t));
  assert.equal(trovati.length, 1, `meta ${chiave}: trovati ${trovati.length}`);
  return trovati[0].match(/\scontent="([^"]*)"/)[1];
}
function rng(seed) { // mulberry32, come in core.test.js
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const intero = (r, min, max) => min + Math.floor(r() * (max - min + 1));
function percentuali(r, n) {
  const pesi = Array.from({ length: n }, () => intero(r, 1, 100));
  const tot = pesi.reduce((s, v) => s + v, 0);
  const out = pesi.map(p => Math.floor(p * 100 / tot));
  let resto = 100 - out.reduce((s, v) => s + v, 0);
  for (let i = 0; resto > 0; i = (i + 1) % n) { out[i]++; resto--; }
  return out;
}
const dati = (target, attuale, extra = {}) => ({
  assets: target.map((t, i) => ({ nome: `S${i}`, target: t, attuale: attuale[i] })),
  valore: 10000, rata: 300, mesi: 12, soglia: 2, ...extra
});
const casoCasuale = (r, target, attuale) => dati(target, attuale, {
  valore: intero(r, 100, 500000), rata: intero(r, 1000, 500000) / 100,
  mesi: intero(r, 1, 600), soglia: intero(r, 0, 10)
});

// =====================================================================
// 1. Calcolatore in cima, senza rompere la pagina
// =====================================================================
test('ordine: calcolatore prima di account, istruzioni, esempio, domande frequenti e consigli', () => {
  const punti = [
    ['titolo', /<h1>/], ['collegamento ai consigli', /<a href="#consigli">/],
    ['titolo del calcolatore', /<h2>Calcolatore<\/h2>/], ['ricerca', /<section id="ricerca"/],
    ['modulo', /<form id="modulo"/], ['risultato', /<section id="risultato"/], ['account', /<section id="conto">/],
    ['come si usa', /<h2>Come si usa<\/h2>/], ['esempio', /<section id="esempio">/], ['domande frequenti', /<section id="faq">/],
    ['consigli', /<section id="consigli" class="consigli">/], ['piè di pagina', /<footer>/], ['script', /<script src="core\.js">/]
  ].map(([nome, re]) => [nome, una(re).index]);
  for (let i = 1; i < punti.length; i++) {
    assert.ok(punti[i - 1][1] < punti[i][1], `"${punti[i - 1][0]}" deve venire prima di "${punti[i][0]}"`);
  }
});

test('ordine: sopra il calcolatore solo titolo, breve introduzione e collegamento ai consigli', () => {
  const sopra = html.slice(html.indexOf('<body>') + '<body>'.length, html.indexOf('<h2>Calcolatore</h2>'));
  assert.doesNotMatch(sopra, /<(section|ol|ul|table|form|input|button|h2)\b/);
  assert.equal((sopra.match(/<p\b/g) || []).length, 2);
  assert.deepEqual([...sopra.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)].map(m => m[1]), ['#consigli']);
  // Il numero annunciato dal collegamento è quello dei consigli davvero presenti.
  const annunciati = Number(testo(sopra).match(/Leggi i (\d+) consigli prima di iniziare/)[1]);
  assert.equal(annunciati, (sezione('<section id="consigli"').match(/<li>/g) || []).length);
  una(/\sid="consigli"/);
  assert.ok(testo(sopra).length < 300, `introduzione troppo lunga: ${testo(sopra).length} caratteri`);
  assert.match(testo(sopra), /senza vendere quote/);
  assert.match(testo(sopra), /anche senza account/);
});

test('struttura: tag di blocco bilanciati e annidati correttamente, sezioni non annidate', () => {
  const pila = [];
  const re = /<(\/?)(html|head|body|section|div|form|table|thead|tbody|tr|td|th|ol|ul|li|label|select|footer|p|h1|h2|h3|a|b|button)\b[^>]*>/g;
  for (const [tag, chiude, nome] of html.matchAll(re)) {
    if (chiude) assert.equal(pila.pop(), nome, `chiusura inattesa ${tag}`);
    else {
      if (nome === 'section') assert.ok(!pila.includes('section'), 'sezione annidata');
      if (nome === 'form') assert.ok(!pila.includes('form'), 'modulo annidato');
      pila.push(nome);
    }
  }
  assert.deepEqual(pila, []);
});

test('spostando i blocchi non si è perso nulla: ogni controllo è nel contenitore giusto', () => {
  const dentro = (blocco, ids) => {
    for (const id of ids) {
      una(new RegExp(`\\sid="${id}"`));
      assert.match(blocco, new RegExp(`\\sid="${id}"`), `#${id} fuori posto`);
    }
  };
  const modulo = html.slice(html.indexOf('<form id="modulo"'), html.indexOf('</form>'));
  dentro(modulo, ['strumenti', 'aggiungi', 'valore', 'rata', 'mesi', 'soglia']);
  assert.match(modulo, /<button type="submit">Calcola le nuove rate<\/button>/);
  dentro(sezione('<section id="ricerca"'), ['cerca', 'esitoRicerca', 'risultatiRicerca', 'infoCatalogo']);
  dentro(sezione('<section id="risultato"'), ['sintesi', 'esito']);
  dentro(sezione('<section id="conto">'), ['accesso', 'utente', 'password', 'password2', 'accedi', 'crea', 'rimuovi',
    'file', 'area', 'chi', 'elenco', 'nomePortafoglio', 'salva', 'esporta', 'elimina', 'esci', 'stato']);
  assert.equal((sezione('<section id="consigli" class="consigli">').match(/<li>/g) || []).length, 7, 'consigli persi');
  const come = html.slice(html.indexOf('<h2>Come si usa</h2>'), html.indexOf('</section>', html.indexOf('<h2>Come si usa</h2>')));
  assert.equal((come.match(/<li>/g) || []).length, 4, 'passi di "Come si usa" persi');
});

test('funzioni: ricerca nel catalogo vero, calcolo, account, salvataggio, esportazione e caricamento', async () => {
  const mem = memoria();
  const p = avvia({ catalogoDalFile: true, memoria: mem });
  assert.equal(p.nodi['#ricerca'].hidden, false);
  for (const isin of ISIN.slice(0, 3)) {
    p.cerca(isin);
    assert.equal(p.voci().length, 1, `${isin} non trovato nel catalogo`);
    p.voci()[0].children[0].emit('click');
  }
  assert.deepEqual(p.modulo().righe.map(r => r[0]), ISIN.slice(0, 3));
  [['70', '78'], ['20', '14'], ['10', '8']].forEach(([t, c], i) => { p.input(i)[2].value = t; p.input(i)[3].value = c; });
  p.invia();
  assert.equal(p.righe().length, 4);

  await p.crea('mario', 'password-di-prova-1');
  assert.equal(p.loggato(), true);
  await p.salva('Prova');
  assert.match(p.stato(), /salvato/);
  const file = await p.esporta();

  const altro = avvia(); // altro dispositivo: memoria vuota
  await altro.carica(file.contenuto, 'mario', 'password-di-prova-1');
  assert.equal(altro.loggato(), true);
  assert.deepEqual(altro.elenco(), ['Prova']);
  await altro.scegli('Prova');
  assert.equal(altro.stato(), 'Portafoglio "Prova" caricato nel calcolatore qui sopra.');
  // "qui sopra" è vero solo se il calcolatore precede il messaggio di stato.
  assert.ok(html.indexOf('<form id="modulo"') < html.indexOf('id="stato"'));
  assert.deepEqual(altro.modulo(), p.modulo());
  altro.invia();
  assert.deepEqual(altro.righe(), p.righe());
});

// =====================================================================
// 2a. Esempio numerico: gli stessi numeri del motore
// =====================================================================
function leggiEsempio() {
  const blocco = sezione('<section id="esempio">');
  const t = testo(blocco);
  const m = t.match(/Hai ([\d.,]+) € investiti e un PAC da ([\d.,]+) € al mese\. Avevi deciso ([\d,]+)% azionario, ([\d,]+)% obbligazionario e ([\d,]+)% oro; oggi sei a ([\d,]+)%, ([\d,]+)% e ([\d,]+)%\. Scegli di riequilibrare in (\d+) mesi\./);
  assert.ok(m, 'la premessa dell\'esempio non è più riconoscibile: aggiornare il test');
  const corpo = blocco.match(/<tbody>([\s\S]*?)<\/tbody>/)[1];
  const righe = [...corpo.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
    .map(r => [...r[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map(c => testo(c[1])));
  const valore = PAC.leggiNumero(m[1], true);
  const rata = PAC.leggiNumero(m[2], true);
  const target = [m[3], m[4], m[5]].map(x => PAC.leggiNumero(x));
  const attuale = [m[6], m[7], m[8]].map(x => PAC.leggiNumero(x));
  const mesi = Number(m[9]);
  const soglia = PAC.leggiNumero(html.match(/<input id="soglia"[^>]*value="([^"]*)"/)[1]);
  const d = dati(target, attuale, { valore, rata, mesi, soglia });
  return { blocco, t, righe, d, r: PAC.calcola(d) };
}

test('esempio: tabella coerente con la premessa e intestazioni corrette', () => {
  const { blocco, righe, d } = leggiEsempio();
  assert.deepEqual([...blocco.matchAll(/<th>([^<]*)<\/th>/g)].map(x => x[1]),
    ['Strumento', 'Originale', 'Attuale', 'Rata di partenza', 'Nuova rata']);
  assert.equal(righe.length, 3);
  righe.forEach((riga, i) => {
    assert.equal(riga.length, 5);
    assert.equal(riga[1], `${d.assets[i].target}%`, riga[0]);
    assert.equal(riga[2], `${d.assets[i].attuale}%`, riga[0]);
  });
});

test('esempio: rate di partenza e nuove rate identiche a PAC.calcola', () => {
  const { righe, r } = leggiEsempio();
  assert.deepEqual(r.errori, []);
  assert.equal(r.daModificare, true);
  assert.deepEqual(righe.map(x => x[3]), r.righe.map(x => euro(x.rataOriginale)));
  assert.deepEqual(righe.map(x => x[4]), r.righe.map(x => euro(x.rataNuova)));
});

test('esempio: rata totale invariata, pesi finali e mesi minimi come dichiarato', () => {
  const { t, righe, d, r } = leggiEsempio();
  const totale = t.match(/La rata totale resta ([\d.,]+) €/);
  assert.equal(PAC.leggiNumero(totale[1], true), d.rata);
  for (const colonna of [3, 4]) {
    const somma = righe.reduce((s, x) => s + Math.round(PAC.leggiNumero(x[colonna].replace('€', ''), true) * 100), 0);
    assert.equal(somma, Math.round(d.rata * 100), `colonna ${colonna}`);
  }
  const pesi = t.match(/Dopo (\d+) mesi, a prezzi costanti, i pesi tornano a ([\d,]+)%, ([\d,]+)% e ([\d,]+)% senza vendere nulla/);
  assert.ok(pesi, 'frase sui pesi finali non riconosciuta');
  assert.equal(Number(pesi[1]), d.mesi);
  assert.deepEqual(pesi.slice(2).map(x => PAC.leggiNumero(x)), d.assets.map(a => a.target));
  assert.equal(r.raggiunto, true);
  assert.deepEqual(r.righe.map(x => pct(x.pesoFinale)), d.assets.map(a => pct(a.target)));
  assert.ok(r.righe.every(x => x.rataNuova >= 0), 'nessuna rata negativa: non si vende');

  const frase = t.match(/Per tornare ai pesi originali senza vendere servirebbero almeno (\d+) mesi: puoi sceglierne di più, come qui\./);
  assert.ok(frase, 'frase sui mesi minimi non riconosciuta');
  const minimi = Number(frase[1]);
  assert.equal(r.mesiMinimi, minimi);
  assert.equal(PAC.calcola({ ...d, mesi: minimi - 1 }).raggiunto, false);
  // "puoi sceglierne di più, come qui": l'esempio supera il minimo e ogni durata maggiore funziona.
  assert.ok(d.mesi > minimi, `l'esempio usa ${d.mesi} mesi, il minimo è ${minimi}`);
  for (let mesi = minimi; mesi <= 600; mesi++) {
    const out = PAC.calcola({ ...d, mesi });
    assert.equal(out.raggiunto, true, `${mesi} mesi`);
    assert.ok(out.scostamentoFinale < 0.05, `${mesi} mesi: scostamento ${out.scostamentoFinale}`);
  }
});

test('esempio: con i valori già nel modulo la pagina mostra gli stessi numeri', () => {
  const { t, righe, d } = leggiEsempio();
  const p = avvia().conIsin();
  assert.deepEqual(p.modulo().righe.map(x => x.slice(1)),
    righe.map((x, i) => [x[0], String(d.assets[i].target), String(d.assets[i].attuale)]));
  assert.deepEqual([PAC.leggiNumero(p.nodi['#valore'].value, true), PAC.leggiNumero(p.nodi['#rata'].value, true),
    Number(p.nodi['#mesi'].value)], [d.valore, d.rata, d.mesi]);
  p.invia();
  assert.deepEqual(p.righe().slice(1).map(x => [x[1], x[2]]), righe.map(x => [x[3], x[4]]));
  assert.match(p.sintesi(), /per 12 mesi: torni all’allocazione originale senza vendere/);
  p.nodi['#mesi'].value = '1';
  p.invia();
  assert.ok(p.sintesi().includes(`almeno ${t.match(/servirebbero almeno (\d+) mesi/)[1]} mesi`), p.sintesi());
});

test('esempio: dichiarato come inventato e senza collegamenti o risorse esterne', () => {
  const blocco = sezione('<section id="esempio">');
  assert.match(testo(blocco), /Numeri inventati, a solo scopo didattico/);
  assert.doesNotMatch(blocco, /<a\b|\ssrc=|\shref=/);
});

// =====================================================================
// 2b. Domande frequenti: affermazioni vere rispetto al codice
// =====================================================================
function domande() {
  const blocco = sezione('<section id="faq">');
  assert.match(blocco, /<h2>Domande frequenti<\/h2>/);
  return Object.fromEntries([...blocco.matchAll(/<h3>([\s\S]*?)<\/h3>\s*<p>([\s\S]*?)<\/p>/g)]
    .map(m => [testo(m[1]), testo(m[2])]));
}
const risposta = inizio => {
  const trovata = Object.entries(domande()).find(([d]) => d.startsWith(inizio));
  assert.ok(trovata, `domanda "${inizio}…" assente`);
  return trovata[1];
};

test('FAQ: cinque domande, ognuna con risposta', () => {
  const voci = Object.entries(domande());
  assert.equal(voci.length, 5);
  assert.equal((sezione('<section id="faq">').match(/<h3>/g) || []).length, 5);
  for (const [d, r] of voci) {
    assert.match(d, /\?$/);
    assert.ok(r.length > 20, d);
  }
});

test('FAQ senza vendere: le rate non diventano negative e chi è in eccesso non riceve più di prima', () => {
  assert.match(risposta('Si può ribilanciare'), /^Sì, indirizzando le nuove rate verso gli strumenti sottopesati/);
  const r = rng(20270101);
  let provati = 0;
  for (let k = 0; k < 3000; k++) {
    const n = intero(r, 2, 6);
    const d = casoCasuale(r, percentuali(r, n), percentuali(r, n));
    const out = PAC.calcola(d);
    assert.deepEqual(out.errori, []);
    for (const x of out.righe) assert.ok(x.rataNuova >= 0, JSON.stringify(d));
    if (!out.daModificare) continue;
    provati++;
    out.righe.forEach((x, i) => {
      if (d.assets[i].attuale > d.assets[i].target) assert.ok(x.rataNuova <= x.rataOriginale + 0.01 + 1e-9, JSON.stringify(d));
    });
  }
  assert.ok(provati > 1000);
});

test('FAQ senza vendere: se i mesi non bastano il calcolatore dice quanti ne servono', () => {
  assert.match(risposta('Si può ribilanciare'), /servono più mesi, e il calcolatore dice quanti/);
  const p = avvia().conIsin();
  p.nodi['#valore'].value = '100.000';
  p.nodi['#rata'].value = '100';
  p.invia();
  const m = p.sintesi().match(/servono almeno (\d+) mesi/);
  assert.ok(m, p.sintesi());
  const attesi = PAC.calcola(dati([70, 20, 10], [78, 14, 8], { valore: 100000, rata: 100 })).mesiMinimi;
  assert.equal(Number(m[1]), attesi);
  p.nodi['#mesi'].value = m[1];
  p.invia();
  assert.match(p.sintesi(), /torni all’allocazione originale senza vendere/);
});

test('FAQ quando rifare il calcolo: il risultato assume prezzi costanti', () => {
  assert.match(risposta('Quando va rifatto'), /assume prezzi costanti/);
  assert.match(risposta('Quando va rifatto'), /ogni pochi mesi/);
  assert.match(testo(html.slice(html.indexOf('<footer>'))), /ripeti il calcolo ogni pochi mesi/);
  const r = rng(7);
  for (let k = 0; k < 500; k++) {
    const n = intero(r, 2, 6);
    const d = casoCasuale(r, percentuali(r, n), percentuali(r, n));
    const out = PAC.calcola(d);
    out.righe.forEach((x, i) => {
      // Nessun rendimento: peso finale = (valore di oggi + versamenti) / (totale di oggi + versamenti).
      const atteso = (d.assets[i].attuale / 100 * d.valore + x.rataNuova * d.mesi) / (d.valore + d.rata * d.mesi) * 100;
      assert.ok(Math.abs(x.pesoFinale - atteso) < 1e-6, JSON.stringify(d));
    });
  }
});

test('FAQ account: calcolo e ricerca funzionano senza, senza scrivere nulla', () => {
  assert.match(risposta('Serve un account'), /^No\. Il calcolatore funziona senza/);
  const mem = memoria();
  const p = avvia({ catalogoDalFile: true, memoria: mem }).conIsin();
  p.invia();
  assert.equal(p.righe().length, 4);
  p.cerca(ISIN[0]);
  assert.equal(p.voci().length, 1);
  assert.equal(mem.dati.size, 0);
  assert.equal(p.nodi['#area'].hidden, true, 'salvataggio disponibile solo dopo l\'accesso');
});

test('FAQ account: serve per salvare nel browser oppure in un file cifrato', async () => {
  assert.match(risposta('Serve un account'), /l’account serve solo se vuoi salvare i portafogli, nel browser o in un file cifrato/);
  const area = html.slice(html.indexOf('<div id="area"'), html.indexOf('id="stato"'));
  assert.match(area, /id="salva"/);
  assert.match(area, /id="esporta"/);
  const p = avvia().conIsin();
  await p.crea('mario', 'password-di-prova-1');
  await p.salva('SoloNelFile');
  assert.ok(p.localStorage.getItem('pac:mario'), 'salvato nel browser');
  const { contenuto } = await p.esporta();
  const chiaro = contenuto + Buffer.from(JSON.parse(contenuto).dati, 'base64').toString('utf8');
  for (const s of ['SoloNelFile', ISIN[0], 'password-di-prova-1']) assert.ok(!chiaro.includes(s), `"${s}" leggibile nel file`);
});

test('FAQ peso originale 0%: nessun nuovo acquisto, il peso diminuisce ma non arriva a zero (casi casuali)', () => {
  const t = risposta('Un ETF con peso originale 0%');
  assert.match(t, /^No: non riceve nuovi acquisti/);
  assert.match(t, /il suo peso diminuisce, ma non arriva a zero/);
  const r = rng(42);
  for (let k = 0; k < 3000; k++) {
    const n = intero(r, 2, 6);
    const target = [0, ...percentuali(r, n - 1)];
    const attuale = percentuali(r, n);
    if (attuale[0] === 0) { // lo strumento in uscita deve essere ancora in portafoglio
      attuale[attuale.indexOf(Math.max(...attuale))]--;
      attuale[0] = 1;
    }
    const d = casoCasuale(r, target, attuale);
    if (k % 5 === 0) d.soglia = 100; // anche quando non si interviene
    const out = PAC.calcola(d);
    assert.deepEqual(out.errori, []);
    const x = out.righe[0];
    assert.equal(x.rataNuova, 0, JSON.stringify(d));
    assert.ok(x.pesoFinale < x.attuale, JSON.stringify(d));
    assert.ok(x.pesoFinale > 0, JSON.stringify(d));
    assert.equal(out.mesiMinimi, null);
    assert.equal(out.raggiunto, false);
  }
});

test('FAQ peso originale 0%: la pagina mostra rata 0 e non promette un numero di mesi', () => {
  const p = avvia().conIsin();
  [['80', '70'], ['20', '14'], ['0', '16']].forEach(([t, c], i) => { p.input(i)[2].value = t; p.input(i)[3].value = c; });
  p.invia();
  assert.equal(p.righe()[3][2], '0,00 €');
  assert.doesNotMatch(p.sintesi(), /almeno \d+ mes/);
  assert.match(p.sintesi(), /non può arrivare a 0%/);
});

test('FAQ dati: cifrati sul dispositivo, nome utente in chiaro', async () => {
  const t = risposta('Dove finiscono');
  assert.match(t, /Restano sul tuo dispositivo/);
  assert.match(t, /cifrati con la tua password, il nome utente no/);
  const p = avvia().conIsin();
  p.input(0)[1].value = 'NomeDaNonLeggere';
  await p.crea('mario', 'password-di-prova-1');
  await p.salva('PortafoglioDaNonLeggere');
  assert.deepEqual([...p.localStorage.dati.keys()], ['pac:mario']);
  const grezzo = p.localStorage.getItem('pac:mario');
  assert.equal(JSON.parse(grezzo).utente, 'mario');
  const decodificato = grezzo + Buffer.from(JSON.parse(grezzo).dati, 'base64').toString('utf8');
  for (const s of ['password-di-prova-1', 'NomeDaNonLeggere', 'PortafoglioDaNonLeggere', ISIN[0]]) {
    assert.ok(!decodificato.includes(s), `"${s}" leggibile`);
  }
});

test('FAQ dati: chi usa lo stesso browser può cancellarli senza conoscere la password', async () => {
  assert.match(risposta('Dove finiscono'), /Chi usa lo stesso browser può cancellarli/);
  const mem = memoria();
  await avvia({ memoria: mem }).crea('mario', 'password-di-prova-1');
  const estraneo = avvia({ memoria: mem });
  estraneo.nodi['#utente'].value = 'mario';
  await estraneo.clic('#rimuovi');
  assert.equal(mem.dati.size, 0);
});

test('FAQ dati: l\'avvertenza sulle pagine con la stessa origine resta (i dati stanno in localStorage)', () => {
  assert.match(risposta('Dove finiscono'), /stessa origine .*possono leggere il testo cifrato o cancellarlo/);
  assert.match(sorgenti['account.js'], /localStorage\.setItem/);
});

// =====================================================================
// 3. Anteprima social, CSP e promessa di non inviare dati
// =====================================================================
test('Open Graph e Twitter: meta presenti una volta sola, indirizzi assoluti coerenti', () => {
  const canonical = una(/<link rel="canonical" href="([^"]+)">/)[1];
  assert.equal(canonical, SITO);
  assert.equal(meta('og:url'), SITO);
  assert.equal(meta('og:type'), 'website');
  assert.equal(meta('og:locale'), 'it_IT');
  assert.equal(meta('og:image'), SITO + 'anteprima.png');
  assert.equal(meta('og:image:width'), '1200');
  assert.equal(meta('og:image:height'), '630');
  assert.equal(meta('twitter:card'), 'summary_large_image');
  for (const chiave of ['og:title', 'og:description', 'og:image:alt']) assert.ok(meta(chiave).trim().length > 10, chiave);
  const testa = html.slice(0, html.indexOf('</head>'));
  assert.equal((testa.match(/property="og:/g) || []).length, (html.match(/property="og:/g) || []).length);
  // Open Graph usa "property", Twitter usa "name".
  assert.doesNotMatch(html, /name="og:|property="twitter:/);
  // Se ci sono meta Twitter con immagine o testo propri, devono puntare allo stesso sito.
  for (const m of html.matchAll(/name="twitter:image" content="([^"]*)"/g)) assert.equal(m[1], SITO + 'anteprima.png');
});

test('anteprima.png: PNG integro, dimensioni uguali ai meta, peso contenuto', () => {
  const file = path.join(RADICE, 'anteprima.png');
  assert.ok(fs.existsSync(file), 'anteprima.png assente');
  const b = fs.readFileSync(file);
  assert.deepEqual([...b.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(b.toString('ascii', 12, 16), 'IHDR');
  const larghezza = b.readUInt32BE(16);
  const altezza = b.readUInt32BE(20);
  assert.equal(larghezza, Number(meta('og:image:width')));
  assert.equal(altezza, Number(meta('og:image:height')));
  assert.ok(b.length < 600 * 1024, `troppo pesante: ${b.length} byte`);
  // Tutti i blocchi fino a IEND e dati immagine della lunghezza attesa (file non troncato).
  const idat = [];
  let pos = 8;
  let fine = false;
  while (pos + 12 <= b.length) {
    const lunghezza = b.readUInt32BE(pos);
    const tipo = b.toString('ascii', pos + 4, pos + 8);
    if (tipo === 'IDAT') idat.push(b.subarray(pos + 8, pos + 8 + lunghezza));
    pos += 12 + lunghezza;
    if (tipo === 'IEND') { fine = true; break; }
  }
  assert.equal(fine, true, 'manca IEND');
  assert.equal(pos, b.length, 'byte in più dopo IEND');
  const canali = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[b[25]];
  assert.equal(zlib.inflateSync(Buffer.concat(idat)).length, altezza * (1 + Math.ceil(larghezza * canali * b[24] / 8)));
});

test('CSP invariata e anteprima mai caricata dalla pagina', () => {
  assert.equal(una(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1], CSP);
  assert.equal((html.match(/http-equiv=/g) || []).length, 1, 'nessun altro meta http-equiv (per esempio refresh)');
  assert.doesNotMatch(html, /<(img|picture|source|iframe|frame|object|embed|video|audio|base)\b/i);
  assert.doesNotMatch(html.replace(/<meta\b[^>]*>/g, ''), /anteprima\.png/, 'anteprima.png va citata solo nei meta');
});

test('privacy: la pagina non può inviare dati e lo promette ancora', () => {
  assert.match(testo(html.slice(html.indexOf('<footer>'))), /I dati restano sul tuo dispositivo: la pagina non li invia a nessuno/);
  // Risorse caricate: solo i file locali.
  for (const m of html.matchAll(/\ssrc="([^"]*)"/g)) assert.match(m[1], /^[a-z]+\.js$/);
  for (const [tag] of html.matchAll(/<link\b[^>]*>/g)) assert.match(tag, /rel="(canonical|stylesheet)"/);
  assert.doesNotMatch(html, /\s(ping|action|formaction|srcset)=/i);
  assert.doesNotMatch(Object.values(sorgenti).join('\n'), /fetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|new Image|\.submit\(|location\s*(\.href)?\s*=|window\.open/);
  assert.doesNotMatch(leggi('style.css'), /url\s*\(|@import/);
});

// =====================================================================
// 4. README
// =====================================================================
function catalogoDelProgetto() {
  const window = {};
  vm.runInNewContext(leggi('catalogo.js'), { window });
  return window.CATALOGO;
}

test('README: sparite le frasi sul segnaposto e il catalogo è davvero popolato', () => {
  assert.doesNotMatch(readme, /segnaposto/i);
  assert.doesNotMatch(readme, /Quando il catalogo è stato generato/);
  assert.match(readme, /Nella pagina puoi anche cercare per nome o ISIN nel catalogo/);
  assert.match(readme, /Il file presente nel repository è già popolato/);
  const c = catalogoDelProgetto();
  assert.ok(c && c.dati.length >= 2000);
});

test('README: la pagina mostra davvero la data dei dati', () => {
  assert.match(readme, /la pagina mostra la data dei dati/);
  const data = catalogoDelProgetto().aggiornato.split('-').reverse().join('/');
  const p = avvia({ catalogoDalFile: true });
  assert.ok(p.nodi['#infoCatalogo'].textContent.includes(`dati del ${data}`), p.nodi['#infoCatalogo'].textContent);
});

// Nomi degli avvii dichiarati nel workflow (righe commentate escluse), come in test_catalogo.py.
function avviiDelWorkflow(yml) {
  const righe = yml.split('\n').filter(r => !/^\s*#/.test(r));
  const i = righe.findIndex(r => /^['"]?on['"]?\s*:/.test(r));
  assert.ok(i >= 0, 'manca "on:" nel workflow');
  const inLinea = righe[i].slice(righe[i].indexOf(':') + 1).split('#')[0].trim();
  if (inLinea) return inLinea.match(/[A-Za-z_]+/g);
  const nomi = [];
  for (const r of righe.slice(i + 1)) {
    if (r.trim() && !r.startsWith(' ')) break;
    const m = r.match(/^ {2}(?:- )?([A-Za-z_]+)\s*(?::|$)/);
    if (m) nomi.push(m[1]);
  }
  return nomi;
}

test('README: il workflow citato esiste e ciò che si dice sull\'aggiornamento corrisponde ai suoi avvii', t => {
  assert.match(readme, /workflow "Aggiorna catalogo ETF" \(scheda Actions\)/);
  const yml = leggi('.github/workflows/catalogo.yml');
  assert.match(yml, /^name: Aggiorna catalogo ETF$/m);
  const avvii = avviiDelWorkflow(yml);
  assert.ok(avvii.includes('workflow_dispatch'), 'deve restare avviabile a mano');
  for (const a of avvii) assert.ok(['workflow_dispatch', 'schedule'].includes(a), `avvio inatteso: ${a}`);
  assert.doesNotMatch(readme, /Si aggiorna solo/);
  if (!avvii.includes('schedule')) assert.match(readme, /Non si aggiorna in automatico/);
  else if (/Non si aggiorna in automatico/.test(readme)) {
    t.diagnostic('ATTENZIONE: il workflow è programmato ma il README dice ancora "Non si aggiorna in automatico"');
  }
});

test('README: le domande frequenti non contraddicono la pagina', () => {
  const faq = readme.slice(readme.indexOf('## Domande frequenti'), readme.indexOf('## Catalogo degli strumenti'));
  assert.match(faq, /indirizzando le nuove rate verso gli strumenti sottopesati/);
  assert.match(faq, /non riceve nuovi acquisti/);
  assert.match(faq, /Il nome utente non è cifrato/);
  assert.match(faq, /stessa origine/);
});
