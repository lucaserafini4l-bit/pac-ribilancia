'use strict';
// Tabella del risultato: data-label per cella (app.js), usato dalla vista a schede su telefono (style.css).
const test = require('node:test');
const assert = require('node:assert/strict');
const PAC = require('../core.js');
const { avvia, html, leggi, ISIN } = require('./harness.js');

const eur = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
const euro = v => eur.format(v).replace(/\s/g, ' ');
const pct = v => v.toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
const titoliPer = mesi => ['Strumento', 'Rata attuale', 'Nuova rata', 'Differenza', `Peso dopo ${mesi}`, 'Originale'];

// ISIN inventati ma con cifra di controllo corretta, per tabelle con molte righe.
function isinFinto(i) {
  const base = 'IE' + String(i).padStart(9, '0');
  return [...'0123456789'].map(c => base + c).find(PAC.isinValido);
}

// righe: [nome, originale, attuale]; campi: valori di #valore, #rata, #mesi, #soglia.
function compila(righe, campi = {}) {
  const p = avvia();
  while (p.corpo.rows.length < righe.length) p.nodi['#aggiungi'].emit('click');
  while (p.corpo.rows.length > righe.length) p.corpo.rows.at(-1).querySelectorAll('button')[0].emit('click');
  righe.forEach((riga, i) => [isinFinto(i), ...riga].forEach((v, j) => { p.input(i)[j].value = v; }));
  for (const [k, v] of Object.entries(campi)) p.nodi['#' + k].value = v;
  return p;
}
const ESEMPIO = [['Azioni', '70', '78'], ['Obbligazioni', '20', '14'], ['Oro', '10', '8']];
const tabella = p => p.nodi['#esito'].children;

// Struttura completa: una riga di intestazioni, poi una riga per strumento con data-label = intestazione.
function controlla(p, mesi, nRighe) {
  assert.equal(tabella(p).length, nRighe + 1, 'intestazione più una riga per strumento');
  const [testa, ...righe] = tabella(p);
  // Le righe stanno direttamente nella tabella: il CSS nasconde "#esito tr:first-child".
  for (const tr of tabella(p)) assert.equal(tr.tagName, 'TR');
  for (const th of testa.children) {
    assert.equal(th.tagName, 'TH');
    assert.equal(th.attributes['data-label'], undefined);
  }
  assert.deepEqual(testa.children.map(th => th.textContent), titoliPer(mesi));
  for (const tr of righe) {
    assert.deepEqual(tr.children.map(td => td.tagName), Array(6).fill('TD'));
    assert.deepEqual(tr.children.map(td => td.attributes['data-label']), titoliPer(mesi));
  }
  return righe.map(tr => tr.children.map(td => td.textContent.replace(/\s/g, ' ')));
}

// Valori attesi dal motore, a partire dagli stessi testi scritti nel modulo.
function attese(p) {
  const n = (k, importo) => PAC.leggiNumero(p.nodi['#' + k].value, importo);
  const assets = p.corpo.rows.map((_, i) => {
    const [isin, nome, target, attuale] = p.input(i).map(x => x.value);
    return { isin, nome: nome.trim(), target: PAC.leggiNumero(target), attuale: PAC.leggiNumero(attuale) };
  });
  const r = PAC.calcola({ assets, valore: n('valore', true), rata: n('rata', true), mesi: n('mesi'), soglia: n('soglia') });
  assert.deepEqual(r.errori, []);
  return r.righe.map((x, i) => [`${x.nome} (${assets[i].isin})`, euro(x.rataOriginale), euro(x.rataNuova),
    (x.differenza > 0 ? '+' : '') + euro(x.differenza), pct(x.pesoFinale), pct(x.target)]);
}

test('risultato: ogni cella ha data-label uguale alla sua intestazione e contiene solo il valore', () => {
  const p = compila(ESEMPIO);
  p.invia();
  const celle = controlla(p, '12 mesi', 3);
  assert.deepEqual(celle, [
    [`Azioni (${isinFinto(0)})`, '210,00 €', '143,33 €', '-66,67 €', '70,0%', '70,0%'],
    [`Obbligazioni (${isinFinto(1)})`, '60,00 €', '110,00 €', '+50,00 €', '20,0%', '20,0%'],
    [`Oro (${isinFinto(2)})`, '30,00 €', '46,67 €', '+16,67 €', '10,0%', '10,0%']
  ]);
  // L'etichetta la disegna il CSS: se fosse anche nel testo, sul computer comparirebbe doppia.
  for (const riga of celle) for (const t of titoliPer('12 mesi').slice(1)) assert.ok(!riga.join(' ').includes(t), t);
});

test('etichetta del peso: singolare, plurale e aggiornata a ogni nuovo calcolo, senza residui', () => {
  const p = compila(ESEMPIO);
  for (const [scritto, mesi] of [['12', '12 mesi'], ['1', '1 mese'], ['600', '600 mesi'], ['2', '2 mesi'], ['12', '12 mesi']]) {
    p.nodi['#mesi'].value = scritto;
    p.invia();
    controlla(p, mesi, 3);
  }
});

test('stato "non serve modificare": le righe ci sono ancora, con etichette e differenza zero senza segno', () => {
  const p = compila(ESEMPIO, { soglia: '10' });
  p.invia();
  assert.match(p.sintesi(), /Non serve modificare/);
  const celle = controlla(p, '12 mesi', 3);
  assert.deepEqual(celle, attese(p));
  for (const c of celle) {
    assert.equal(c[1], c[2]);
    assert.equal(c[3], '0,00 €');
  }
});

test('orizzonte insufficiente e peso 0% ancora in portafoglio: etichette presenti anche qui', () => {
  const corto = compila(ESEMPIO, { mesi: '1' });
  corto.invia();
  assert.match(corto.sintesi(), /non torni del tutto/);
  assert.deepEqual(controlla(corto, '1 mese', 3), attese(corto));

  const zero = compila([['A', '80', '70'], ['B', '20', '14'], ['C', '0', '16']]);
  zero.invia();
  assert.match(zero.sintesi(), /non può arrivare a 0%/);
  const celle = controlla(zero, '12 mesi', 3);
  assert.deepEqual(celle, attese(zero));
  assert.equal(celle[2][2], '0,00 €');
  assert.equal(celle[2][5], '0,0%');
});

test('stati di errore: nessuna riga e nessun data-label, anche dopo un calcolo riuscito', () => {
  const casi = [
    ['ISIN non valido', p => { p.input(0)[0].value = 'IE00B4L5Y984'; }, /ISIN non valido/],
    ['ISIN mancante', p => { p.input(1)[0].value = ''; }, /inserisci l.ISIN/],
    ['ISIN ripetuto', p => { p.input(1)[0].value = p.input(0)[0].value; }, /ISIN ripetuto/],
    ['importo non riconosciuto', p => { p.nodi['#rata'].value = 'abc'; }, /Rata mensile/],
    ['somma diversa da 100', p => { p.input(0)[2].value = '50'; }, /somma/],
    ['mesi non interi', p => { p.nodi['#mesi'].value = '1,5'; }, /mesi/],
    ['valore oltre il limite', p => { p.nodi['#valore'].value = '2.000.000.000.000'; }, /1\.000 miliardi/]
  ];
  for (const [nome, guasta, atteso] of casi) {
    const p = compila(ESEMPIO);
    p.invia();
    controlla(p, '12 mesi', 3);
    guasta(p);
    p.invia();
    assert.match(p.sintesi(), atteso, nome);
    assert.equal(tabella(p).length, 0, `${nome}: la tabella deve restare vuota`);
    assert.equal(p.nodi['#esito'].querySelectorAll('td').length, 0, nome);
  }
});

test('dopo un errore il calcolo corretto ricrea le righe una sola volta', () => {
  const p = compila(ESEMPIO);
  p.nodi['#rata'].value = 'abc';
  p.invia();
  assert.equal(tabella(p).length, 0);
  p.nodi['#rata'].value = '300';
  p.invia();
  p.invia();
  controlla(p, '12 mesi', 3);
});

test('importi molto grandi, fino ai limiti accettati: valori completi, con migliaia e segno', () => {
  for (const [valore, rata, mesi] of [['10.000.000', '500.000', '12'], ['1.000.000.000.000', '1.000.000.000', '600'],
    ['1.000.000.000.000', '1.000.000.000', '1']]) {
    const p = compila(ESEMPIO, { valore, rata, mesi });
    p.invia();
    const celle = controlla(p, mesi === '1' ? '1 mese' : `${mesi} mesi`, 3);
    assert.deepEqual(celle, attese(p), `${valore} / ${rata} / ${mesi}`);
    assert.ok(celle.some(c => /^\+\d{1,3}(\.\d{3})+,\d\d €$/.test(c[3])), 'differenza positiva con migliaia');
  }
});

test('nomi molto lunghi o con HTML: testo intatto nella prima cella, etichette mai prese dai dati', () => {
  const nomi = ['ETF azionario globale '.repeat(30).trim(), 'A'.repeat(500), '<img src=x onerror=alert(1)>', 'Differenza'];
  const p = compila(nomi.map(n => [n, '25', '25']));
  p.invia();
  const celle = controlla(p, '12 mesi', 4); // controlla() confronta data-label con le sole intestazioni fisse
  celle.forEach((c, i) => assert.equal(c[0], `${nomi[i]} (${isinFinto(i)})`));
});

test('da 2 a 12 strumenti: una riga per strumento, tutte con le sei etichette', () => {
  for (let n = 2; n <= 12; n++) {
    const base = Math.floor(100 / n);
    const righe = Array.from({ length: n }, (_, i) => {
      const peso = String(i === 0 ? 100 - base * (n - 1) : base);
      return [`S${i}`, peso, peso];
    });
    const p = compila(righe);
    p.invia();
    assert.equal(controlla(p, '12 mesi', n).length, n);
  }
});

test('portafoglio caricato e ricalcolato: la tabella riparte pulita', async () => {
  const p = avvia().conIsin();
  await p.crea('mario', 'password-di-prova-1');
  await p.salva('Prova');
  p.input(0)[0].value = ISIN[3];
  p.invia();
  await p.scegli('Prova');
  p.invia();
  const celle = controlla(p, '12 mesi', 3);
  assert.ok(celle[0][0].endsWith(`(${ISIN[0]})`), celle[0][0]);
});

// ---------- style.css e index.html ----------
// [{media, selettori, corpo}] (il foglio non ha altre regole annidate oltre a @media).
function regole() {
  const css = leggi('style.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const media = [];
  for (const m of css.matchAll(/(@media[^{]*)\{|([^{}]+)\{([^{}]*)\}|\}/g)) {
    if (m[1]) media.push(m[1].trim());
    else if (m[2]) out.push({ media: media.join(' '), selettori: m[2].split(',').map(s => s.trim()), corpo: m[3] });
    else media.pop();
  }
  return out;
}
const telefono = r => /^@media \(max-width:\s*600px\)$/.test(r.media);
const corpoDi = selettore => regole().filter(r => telefono(r) && r.selettori.includes(selettore)).map(r => r.corpo).join(';');

test('CSS: la vista a schede esiste solo fino a 600 px (tabella invariata sul computer)', () => {
  const coinvolte = regole().filter(r => r.selettori.some(s => /#esito\b|data-label/.test(s)) || /data-label/.test(r.corpo));
  assert.ok(coinvolte.length > 0);
  for (const r of coinvolte) assert.ok(telefono(r), `fuori da max-width 600px: ${r.selettori.join(', ')}`);
});

test('CSS: intestazione nascosta, etichetta da data-label dalla seconda cella, nome che va a capo', () => {
  assert.match(corpoDi('#esito tr:first-child'), /display\s*:\s*none/);
  assert.match(corpoDi('#esito td:nth-child(n+2)::before'), /content\s*:\s*attr\(data-label\)/);
  assert.match(corpoDi('#esito td:first-child'), /overflow-wrap\s*:\s*anywhere/);
  assert.match(corpoDi('#esito td:first-child'), /min-width\s*:\s*0/);
  // La prima cella (il nome) non ripete "Strumento".
  const conEtichetta = regole().filter(r => /attr\(data-label\)/.test(r.corpo)).flatMap(r => r.selettori);
  assert.deepEqual(conEtichetta, ['#esito td:nth-child(n+2)::before']);
});

test('CSS: le regole per telefono che toccano tabelle indicano sempre quale', () => {
  for (const r of regole().filter(telefono)) {
    for (const s of r.selettori) {
      if (/(^|[\s>+~])(table|tbody|thead|tr|td|th)\b/.test(s)) assert.match(s, /^#[A-Za-z]/, s);
    }
  }
});

test('index.html: #esito parte vuota, quindi la prima riga creata è quella delle intestazioni', () => {
  assert.match(html, /<div class="scorri"><table id="esito"><\/table><\/div>/);
});
