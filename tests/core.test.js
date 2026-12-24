'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const PAC = require('../core.js');

// ---------- utilità ----------
const cent = v => Math.round(v * 100);
const sommaCent = a => a.reduce((s, v) => s + cent(v), 0);
const vicino = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} atteso ${b}, ottenuto ${a} (tol ${tol})`);

function dati(target, attuale, extra = {}) {
  return {
    assets: target.map((t, i) => ({ nome: `S${i}`, target: t, attuale: attuale[i] })),
    valore: 10000, rata: 300, mesi: 12, soglia: 0, ...extra
  };
}
function ok(d) {
  const r = PAC.calcola(d);
  assert.deepEqual(r.errori, [], `errori inattesi per ${JSON.stringify(d)}`);
  return r;
}
const nuove = r => r.righe.map(x => x.rataNuova);
const originali = r => r.righe.map(x => x.rataOriginale);

function rng(seed) { // mulberry32
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const intero = (r, min, max) => min + Math.floor(r() * (max - min + 1));
// n percentuali intere con somma 100 (possono esserci zeri)
function percentuali(r, n, pZero = 0) {
  const pesi = Array.from({ length: n }, () => (r() < pZero ? 0 : intero(r, 1, 100)));
  if (pesi.every(p => p === 0)) pesi[0] = 1;
  const tot = pesi.reduce((s, v) => s + v, 0);
  const out = pesi.map(p => Math.floor(p * 100 / tot));
  let resto = 100 - out.reduce((s, v) => s + v, 0);
  for (let i = 0; resto > 0; i = (i + 1) % n) if (pesi[i] > 0) { out[i]++; resto--; }
  return out;
}
function casoCasuale(r) {
  const n = intero(r, 2, 8);
  return dati(percentuali(r, n, 0.1), percentuali(r, n, 0.1), {
    valore: intero(r, 1, 500000), rata: intero(r, 1, 500000) / 100,
    mesi: intero(r, 1, 600), soglia: intero(r, 0, 10)
  });
}

// ---------- numeri in formato italiano ----------
test('leggiNumero: virgola decimale e punto delle migliaia', () => {
  assert.equal(PAC.leggiNumero('1234,5'), 1234.5);
  assert.equal(PAC.leggiNumero('1.234,50'), 1234.5);
  assert.equal(PAC.leggiNumero('1.234.567,89', true), 1234567.89);
  assert.equal(PAC.leggiNumero('10.000', true), 10000);
  assert.equal(PAC.leggiNumero('1.000.000', true), 1000000);
  assert.equal(PAC.leggiNumero('0,01', true), 0.01);
});

test('leggiNumero: spazi, simboli €/% e punto decimale semplice', () => {
  assert.equal(PAC.leggiNumero('  300 € ', true), 300);
  assert.equal(PAC.leggiNumero('€1.500,00', true), 1500);
  assert.equal(PAC.leggiNumero('33,3 %'), 33.3);
  assert.equal(PAC.leggiNumero('12.5'), 12.5);
  assert.equal(PAC.leggiNumero('1234.56', true), 1234.56);
  assert.equal(PAC.leggiNumero('70'), 70);
});

test('leggiNumero: testo non numerico diventa NaN', () => {
  for (const s of ['', '   ', 'abc', '12a', '1e3', 'Infinity', 'NaN', '0x10', '--5', '1,2,3', '€', '%', ',', '.']) {
    assert.ok(Number.isNaN(PAC.leggiNumero(s)), `"${s}" -> ${PAC.leggiNumero(s)}`);
    assert.ok(Number.isNaN(PAC.leggiNumero(s, true)), `"${s}" (importo) -> ${PAC.leggiNumero(s, true)}`);
  }
});

test('leggiNumero: formato anglosassone "1,234.50" non deve diventare silenziosamente 1,2345', () => {
  const v = PAC.leggiNumero('1,234.50', true);
  assert.ok(Number.isNaN(v) || v === 1234.5, `ottenuto ${v}`);
});

test('leggiNumero: separatori delle migliaia malformati non accettati come altro numero', () => {
  for (const s of ['1.2.3,4', '12.34,5']) {
    assert.ok(Number.isNaN(PAC.leggiNumero(s, true)), `"${s}" -> ${PAC.leggiNumero(s, true)}`);
  }
  const v = PAC.leggiNumero('0.500', true);
  assert.ok(Number.isNaN(v) || v === 0.5, `"0.500" -> ${v}`);
});

// ---------- validazione ----------
test('valida: input corretto non produce errori', () => {
  assert.deepEqual(PAC.valida(dati([60, 40], [50, 50])), []);
});

test('valida: meno di 2 strumenti', () => {
  for (const assets of [undefined, null, [], [{ nome: 'a', target: 100, attuale: 100 }]]) {
    assert.ok(PAC.valida({ ...dati([50, 50], [50, 50]), assets }).length > 0);
  }
});

test('valida: percentuali fuori intervallo o non numeriche', () => {
  for (const cattivo of [[-10, 110], [101, -1], [NaN, 100], [Infinity, 0], [undefined, 100]]) {
    assert.ok(PAC.valida(dati(cattivo, [50, 50])).some(e => /originale/i.test(e)), `target ${cattivo}`);
    assert.ok(PAC.valida(dati([50, 50], cattivo)).some(e => /attuale/i.test(e)), `attuale ${cattivo}`);
  }
});

test('valida: la somma deve essere 100, con piccola tolleranza per i decimali', () => {
  for (const s of [[50, 49], [50, 51], [0, 0], [30, 30]]) {
    assert.ok(PAC.valida(dati(s, [50, 50])).length > 0, `target ${s}`);
    assert.ok(PAC.valida(dati([50, 50], s)).length > 0, `attuale ${s}`);
  }
  assert.deepEqual(PAC.valida(dati([33.33, 33.33, 33.33], [33.34, 33.33, 33.33])), []);
});

test('valida: valore, rata, mesi e soglia', () => {
  const casi = {
    valore: [0, -1, NaN, Infinity],
    rata: [0, -100, 0.001, NaN, Infinity],
    mesi: [0, -1, 1.5, 601, NaN, Infinity],
    soglia: [-0.1, 100.1, NaN, Infinity]
  };
  for (const [campo, valori] of Object.entries(casi)) {
    for (const v of valori) {
      const d = dati([60, 40], [50, 50], { [campo]: v });
      assert.ok(PAC.valida(d).length > 0, `${campo}=${v} accettato`);
      const r = PAC.calcola(d);
      assert.ok(r.errori.length > 0);
      assert.equal(r.righe, undefined, 'con errori non deve produrre rate');
    }
  }
  for (const extra of [{ rata: 0.01 }, { mesi: 1 }, { mesi: 600 }, { soglia: 0 }, { soglia: 100 }]) {
    assert.deepEqual(PAC.valida(dati([60, 40], [50, 50], extra)), [], JSON.stringify(extra));
  }
});

// ---------- arrotondamento ----------
test('arrotondaCentesimi: terzi di 100 € senza perdere centesimi', () => {
  const q = PAC.arrotondaCentesimi([1, 1, 1], 100);
  assert.equal(sommaCent(q), 10000);
  assert.deepEqual(q.map(cent).sort(), [3333, 3333, 3334]);
});

test('arrotondaCentesimi: quote zero restano zero anche con rata minima', () => {
  const q = PAC.arrotondaCentesimi([0, 1, 1, 1, 0], 0.01);
  assert.equal(sommaCent(q), 1);
  assert.equal(q[0], 0);
  assert.equal(q[4], 0);
});

test('arrotondaCentesimi: casuale, somma esatta e scarto < 1 centesimo dalla quota', () => {
  const r = rng(101);
  for (let k = 0; k < 2000; k++) {
    const quote = Array.from({ length: intero(r, 2, 12) }, () => (r() < 0.2 ? 0 : r()));
    if (quote.every(q => q === 0)) quote[0] = 1;
    const totale = intero(r, 1, 10000000) / 100;
    const out = PAC.arrotondaCentesimi(quote, totale);
    const s = quote.reduce((a, b) => a + b, 0);
    assert.equal(sommaCent(out), cent(totale));
    out.forEach((v, i) => {
      assert.ok(v >= 0);
      vicino(v, quote[i] / s * totale, 0.01 + 1e-7);
      if (quote[i] === 0) assert.equal(v, 0);
      vicino(v * 100, Math.round(v * 100), 1e-6, 'non è al centesimo');
    });
  }
});

// ---------- distribuzione ottima ----------
test('distribuisci: esempi calcolati a mano', () => {
  const a = PAC.distribuisci([-500, 300, 800], 600);
  [0, 50, 550].forEach((v, i) => vicino(a[i], v, 1e-9));
  const b = PAC.distribuisci([100, 200, 300], 600);
  [100, 200, 300].forEach((v, i) => vicino(b[i], v, 1e-9));
  const c = PAC.distribuisci([-100, -200, 1000], 700);
  [0, 0, 700].forEach((v, i) => vicino(c[i], v, 1e-9));
});

test('distribuisci: casuale, non negatività, budget e condizioni di ottimalità (KKT)', () => {
  const r = rng(202);
  for (let k = 0; k < 2000; k++) {
    const f = Array.from({ length: intero(r, 2, 10) }, () => (r() - 0.4) * 10000);
    const budget = r() * 20000 + 0.01;
    const x = PAC.distribuisci(f, budget);
    x.forEach(v => assert.ok(v >= 0));
    vicino(x.reduce((s, v) => s + v, 0), budget, 1e-6);
    const attivi = f.map((v, i) => v - x[i]).filter((_, i) => x[i] > 1e-9);
    const soglia = attivi[0];
    attivi.forEach(g => vicino(g, soglia, 1e-6, 'residui diversi tra gli strumenti acquistati'));
    f.forEach((v, i) => { if (x[i] <= 1e-9) assert.ok(v <= soglia + 1e-6); });
  }
});

// ---------- scenari di calcola ----------
test('esempio a mano: ritorno esatto in 12 mesi', () => {
  // finale 13600: fabbisogni 1720, 1320, 560 su 3600
  const r = ok(dati([70, 20, 10], [78, 14, 8]));
  assert.deepEqual(originali(r), [210, 60, 30]);
  assert.deepEqual(nuove(r), [143.33, 110, 46.67]);
  assert.deepEqual(r.righe.map(x => cent(x.differenza)), [-6667, 5000, 1667]);
  assert.equal(r.daModificare, true);
  assert.equal(r.raggiunto, true);
  assert.equal(r.mesiMinimi, 4);
  vicino(r.scostamentoMax, 8, 1e-9);
  r.righe.forEach(x => vicino(x.pesoFinale, x.target, 0.001));
});

test('orizzonte insufficiente: tutto sullo strumento sottopesato', () => {
  const r = ok(dati([50, 50], [80, 20], { rata: 100, mesi: 6 }));
  assert.deepEqual(nuove(r), [0, 100]);
  assert.equal(r.raggiunto, false);
  assert.equal(r.mesiMinimi, 60);
  vicino(r.righe[0].pesoFinale, 8000 / 10600 * 100, 1e-6);
  vicino(r.scostamentoFinale, 8000 / 10600 * 100 - 50, 1e-6);
});

test('mesi minimi: esattamente al minimo si torna all\'originale, un mese prima no', () => {
  const base = { valore: 10000, rata: 100 };
  const al = ok(dati([50, 50], [60, 40], { ...base, mesi: 20 }));
  assert.equal(al.mesiMinimi, 20);
  assert.equal(al.raggiunto, true);
  assert.deepEqual(nuove(al), [0, 100]);
  vicino(al.scostamentoFinale, 0, 1e-6);
  const prima = ok(dati([50, 50], [60, 40], { ...base, mesi: 19 }));
  assert.equal(prima.raggiunto, false);
  assert.ok(prima.scostamentoFinale > 0);
});

test('mesiMinimi può superare 600 ed è comunque riportato', () => {
  const r = ok(dati([1, 99], [99, 1], { valore: 100000, rata: 10, mesi: 600 }));
  assert.equal(r.mesiMinimi, 980000);
  assert.equal(r.raggiunto, false);
});

test('strumento con originale 0% ancora in portafoglio: mai acquistato, ritorno impossibile', () => {
  for (const mesi of [1, 12, 600]) {
    const r = ok(dati([60, 40, 0], [50, 30, 20], { mesi }));
    assert.equal(r.righe[2].rataNuova, 0);
    assert.equal(r.righe[2].rataOriginale, 0);
    assert.equal(r.mesiMinimi, null);
    assert.equal(r.raggiunto, false);
    assert.equal(sommaCent(nuove(r)), 30000);
    assert.ok(r.righe[2].pesoFinale > 0);
    assert.ok(r.righe[2].pesoFinale < 20);
  }
});

test('originale 0% e attuale 0%: non impedisce il ritorno', () => {
  const r = ok(dati([60, 40, 0], [50, 50, 0], { mesi: 600 }));
  assert.equal(r.righe[2].rataNuova, 0);
  assert.ok(Number.isInteger(r.mesiMinimi));
  assert.equal(r.raggiunto, true);
});

test('strumento nuovo (attuale 0%) e portafoglio concentrato', () => {
  const r = ok(dati([50, 50], [100, 0], { valore: 1200, rata: 100, mesi: 12 }));
  assert.equal(r.mesiMinimi, 12);
  assert.deepEqual(nuove(r), [0, 100]);
  vicino(r.righe[1].pesoFinale, 50, 1e-9);
});

test('portafoglio già in linea: rate invariate, 0 mesi', () => {
  const r = ok(dati([60, 30, 10], [60, 30, 10]));
  assert.equal(r.daModificare, false);
  assert.equal(r.mesiMinimi, 0);
  assert.equal(r.raggiunto, true);
  assert.deepEqual(nuove(r), [180, 90, 30]);
  r.righe.forEach(x => assert.equal(x.differenza, 0));
});

test('soglia: scostamento uguale alla soglia è tollerato, appena sopra no', () => {
  for (const [att, soglia, atteso] of [
    [[52, 48], 2, false], [[48, 52], 2, false], [[52.01, 47.99], 2, true],
    [[51, 49], 2, false], [[55, 45], 2, true], [[50.5, 49.5], 0, true],
    [[100, 0], 50, false], [[100, 0], 49.9, true], [[100, 0], 100, false]
  ]) {
    const r = ok(dati([50, 50], att, { soglia }));
    assert.equal(r.daModificare, atteso, `${att} soglia ${soglia}`);
    if (!atteso) {
      assert.deepEqual(nuove(r), originali(r));
      r.righe.forEach(x => assert.equal(x.differenza, 0));
    }
  }
});

test('casi limite: rata di 1 centesimo, portafoglio enorme, molti strumenti', () => {
  const a = ok(dati([50, 50], [80, 20], { rata: 0.01, mesi: 1 }));
  assert.deepEqual(nuove(a), [0, 0.01]);
  const b = ok(dati([50, 50], [80, 20], { valore: 1e9, rata: 100000, mesi: 600 }));
  assert.equal(sommaCent(nuove(b)), 10000000);
  const c = ok(dati(Array(20).fill(5), [100, ...Array(19).fill(0)], { rata: 100, mesi: 600 }));
  assert.equal(sommaCent(nuove(c)), 10000);
  assert.ok(nuove(c).every(v => v >= 0));
});

test('nomi conservati, ordine conservato e input non modificato', () => {
  const d = dati([20, 80], [30, 70]);
  d.assets[0].nome = 'Oro';
  d.assets[1].nome = 'Azioni';
  const copia = structuredClone(d);
  const r = ok(d);
  assert.deepEqual(r.righe.map(x => x.nome), ['Oro', 'Azioni']);
  assert.deepEqual(d, copia);
});

// ---------- proprietà su dati casuali (seed fisso) ----------
test('casuale: rate >= 0, al centesimo, somma = rata, pesi finali coerenti', () => {
  const r = rng(303);
  for (let k = 0; k < 3000; k++) {
    const d = casoCasuale(r);
    const out = ok(d);
    const info = JSON.stringify(d);
    assert.equal(sommaCent(nuove(out)), cent(d.rata), info);
    assert.equal(sommaCent(originali(out)), cent(d.rata), info);
    const finale = d.valore + d.mesi * d.rata;
    let pesi = 0;
    out.righe.forEach((x, i) => {
      assert.ok(x.rataNuova >= 0 && x.rataOriginale >= 0, info);
      vicino(x.rataNuova * 100, Math.round(x.rataNuova * 100), 1e-6, info);
      vicino(x.rataOriginale, d.assets[i].target / 100 * d.rata, 0.01 + 1e-7, info);
      vicino(x.differenza, x.rataNuova - x.rataOriginale, 1e-6, info);
      vicino(x.pesoFinale, (d.assets[i].attuale / 100 * d.valore + x.rataNuova * d.mesi) / finale * 100, 1e-6, info);
      if (d.assets[i].target === 0) assert.equal(x.rataNuova, 0, info);
      pesi += x.pesoFinale;
    });
    vicino(pesi, 100, 1e-6, info);
  }
});

test('casuale: mesi minimi uguali al calcolo in aritmetica intera', () => {
  const r = rng(404);
  for (let k = 0; k < 3000; k++) {
    const n = intero(r, 2, 8);
    const t = percentuali(r, n, 0.15), c = percentuali(r, n, 0.15);
    const valore = intero(r, 1, 200000), rata = intero(r, 10, 3000);
    let atteso = 0;
    for (let i = 0; i < n; i++) {
      if (t[i] === 0) { if (c[i] > 0) { atteso = null; break; } continue; }
      // t(V + nR) >= cV  <=>  n >= V(c - t) / (tR)
      const num = valore * (c[i] - t[i]), den = t[i] * rata;
      if (num > 0) atteso = Math.max(atteso, Math.floor((num + den - 1) / den));
    }
    const out = ok(dati(t, c, { valore, rata }));
    assert.equal(out.mesiMinimi, atteso, JSON.stringify({ t, c, valore, rata }));
  }
});

test('casuale: con orizzonte sufficiente si torna all\'originale', () => {
  const r = rng(505);
  let provati = 0;
  for (let k = 0; k < 6000 && provati < 1000; k++) {
    const d = casoCasuale(r);
    d.soglia = 0;
    const min = ok(d).mesiMinimi;
    if (min === null || min > 600) continue;
    d.mesi = intero(r, Math.max(1, min), 600);
    const out = ok(d);
    assert.equal(out.raggiunto, true, JSON.stringify(d));
    if (!out.daModificare) continue;
    provati++;
    const tol = 100 * 0.01 * d.mesi / (d.valore + d.mesi * d.rata) + 1e-6;
    out.righe.forEach(x => vicino(x.pesoFinale, x.target, tol, JSON.stringify(d)));
    vicino(out.scostamentoFinale, 0, tol);
  }
  assert.ok(provati > 300, `solo ${provati} casi utili`);
});

test('casuale: orizzonte insufficiente, nessuna ripartizione alternativa è migliore', () => {
  const r = rng(606);
  let provati = 0;
  for (let k = 0; k < 4000 && provati < 500; k++) {
    const d = casoCasuale(r);
    d.soglia = 0;
    const out = ok(d);
    if (!out.daModificare || out.raggiunto) continue;
    provati++;
    const finale = d.valore + d.mesi * d.rata;
    // somma dei quadrati degli scostamenti in euro
    const costo = x => d.assets.reduce((s, a, i) =>
      s + (a.attuale / 100 * d.valore + x[i] * d.mesi - a.target / 100 * finale) ** 2, 0);
    const x = nuove(out);
    const ottimo = costo(x);
    const n = x.length;
    // margine dovuto all'arrotondamento al centesimo
    const scartoMax = Math.max(...d.assets.map((a, i) =>
      Math.abs(a.attuale / 100 * d.valore + x[i] * d.mesi - a.target / 100 * finale)));
    const margine = n * (2 * scartoMax * 0.01 * d.mesi + (0.01 * d.mesi) ** 2) + 1e-6 * (1 + ottimo);
    const controlla = y => assert.ok(costo(y) >= ottimo - margine, `${JSON.stringify(d)} migliore: ${y}`);
    for (let i = 0; i < n; i++) {
      controlla(x.map((_, j) => (j === i ? d.rata : 0)));
      for (let j = 0; j < n; j++) {
        if (i === j || x[i] === 0) continue;
        for (const q of [x[i], x[i] / 2, x[i] / 100]) {
          const y = [...x]; y[i] -= q; y[j] += q; controlla(y);
        }
      }
    }
    for (let p = 0; p < 30; p++) {
      const w = x.map(() => r());
      const s = w.reduce((a, b) => a + b, 0);
      controlla(w.map(v => v / s * d.rata));
    }
    assert.ok(out.scostamentoFinale <= out.scostamentoMax + 100 * 0.01 * d.mesi / finale + 1e-6, JSON.stringify(d));
  }
  assert.ok(provati > 200, `solo ${provati} casi utili`);
});

test('forza bruta su 3 strumenti: ottimo su griglia intera', () => {
  const r = rng(707);
  for (let k = 0; k < 200; k++) {
    const t = percentuali(r, 3), c = percentuali(r, 3);
    const d = dati(t, c, { valore: intero(r, 100, 20000), rata: 100, mesi: intero(r, 1, 24) });
    const finale = d.valore + d.mesi * d.rata;
    const costo = x => x.reduce((s, v, i) => s + (c[i] / 100 * d.valore + v * d.mesi - t[i] / 100 * finale) ** 2, 0);
    let migliore = Infinity;
    for (let a = 0; a <= 100; a++) for (let b = 0; a + b <= 100; b++) migliore = Math.min(migliore, costo([a, b, 100 - a - b]));
    const out = ok(d);
    if (!out.daModificare) continue;
    const costoOut = costo(nuove(out));
    // tolleranza relativa per l'arrotondamento al centesimo
    assert.ok(costoOut <= migliore + 0.01 * d.mesi * d.mesi * 100 + 1, `${JSON.stringify(d)}: ${costoOut} > ${migliore}`);
  }
});

// ---------- ISIN ----------
const ISIN_VERI = ['IE00B4L5Y983', 'US0378331005', 'IE00BDBRDM35', 'IE00B579F325', 'DE0007164600', 'AU0000XVGZA3', 'GB0002634946'];

// Implementazione di riferimento indipendente della cifra di controllo ISO 6166.
function cifraControllo(corpo) {
  const cifre = [...corpo].map(c => String(parseInt(c, 36))).join('').split('').reverse().map(Number);
  const somma = cifre.reduce((s, n, i) => {
    const m = i % 2 === 0 ? n * 2 : n;
    return s + Math.floor(m / 10) + (m % 10);
  }, 0);
  return (10 - (somma % 10)) % 10;
}

test('isinValido: ISIN reali, anche minuscoli o con spazi ai lati', () => {
  for (const s of ISIN_VERI) {
    assert.equal(PAC.isinValido(s), true, s);
    assert.equal(PAC.isinValido(`  ${s.toLowerCase()} `), true, s);
  }
});

test('isinValido: formato errato', () => {
  for (const s of ['', '   ', 'IE00B4L5Y98', 'IE00B4L5Y9833', '1E00B4L5Y983', 'I100B4L5Y983', 'IE00B4L5Y98A',
    'IE00 B4L5Y983', 'IE00-B4L5Y983', 'IE00B4L5Y98!', null, undefined, 123456789012]) {
    assert.equal(PAC.isinValido(s), false, String(s));
  }
});

test('isinValido: ogni singola cifra sbagliata viene rilevata', () => {
  for (const s of ISIN_VERI) {
    for (let i = 2; i < s.length; i++) {
      if (!/\d/.test(s[i])) continue;
      for (let d = 0; d <= 9; d++) {
        if (String(d) === s[i]) continue;
        const errato = s.slice(0, i) + d + s.slice(i + 1);
        assert.equal(PAC.isinValido(errato), false, errato);
      }
    }
  }
});

test('isinValido: casuale, una sola cifra di controllo è valida', () => {
  const r = rng(808);
  const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', A = '0123456789' + L;
  const scegli = s => s[Math.floor(r() * s.length)];
  for (let k = 0; k < 500; k++) {
    let corpo = scegli(L) + scegli(L);
    for (let i = 0; i < 9; i++) corpo += scegli(A);
    const giusta = cifraControllo(corpo);
    for (let d = 0; d <= 9; d++) assert.equal(PAC.isinValido(corpo + d), d === giusta, corpo + d);
  }
});

test('controllaIsin: obbligatorio, non valido, ripetuto', () => {
  const c = (...isin) => PAC.controllaIsin(isin.map(x => ({ isin: x })));
  assert.deepEqual(c(ISIN_VERI[0], ISIN_VERI[1]), []);
  assert.equal(c(undefined, '  ').length, 2);
  assert.match(c(ISIN_VERI[0], '')[0], /Strumento 2/);
  assert.match(c('IE00B4L5Y984', ISIN_VERI[1])[0], /Strumento 1.*non valido/);
  const doppio = c(ISIN_VERI[0], ` ${ISIN_VERI[0].toLowerCase()}`);
  assert.equal(doppio.length, 1);
  assert.match(doppio[0], /ripetuto/i);
});

// ---------- importi ambigui e limiti ----------
test('leggiNumero: importi con più di 2 decimali rifiutati, percentuali no', () => {
  for (const s of ['10,000', '1,500', '12.3456', '1.234,567']) assert.ok(Number.isNaN(PAC.leggiNumero(s, true)), s);
  assert.equal(PAC.leggiNumero('33,333'), 33.333);
});

test('valida: limiti massimi e un messaggio per ogni campo errato', () => {
  for (const extra of [{ valore: 1e12 }, { rata: 1e9 }]) assert.deepEqual(PAC.valida(dati([60, 40], [50, 50], extra)), []);
  for (const extra of [{ valore: 1e12 + 1 }, { rata: 1e9 + 1 }, { rata: 1e308 }, { valore: 1e308 }]) {
    assert.ok(PAC.valida(dati([60, 40], [50, 50], extra)).length > 0, JSON.stringify(extra));
  }
  const e = PAC.valida(dati([60, 30], [50, 50], { valore: NaN, rata: NaN, mesi: NaN }));
  assert.equal(e.length, 4);
  for (const re of [/valore/i, /rata/i, /mesi/i, /somma/i]) assert.ok(e.some(x => re.test(x)), String(re));
});

// ---------- scheda justETF ----------
const SCHEDA = 'https://www.justetf.com/it/etf-profile.html?isin=';

test('urlScheda: ISIN valido, anche minuscolo o con spazi, porta alla scheda con il solo ISIN', () => {
  for (const s of ISIN_VERI) {
    assert.equal(PAC.urlScheda(s), SCHEDA + s);
    assert.equal(PAC.urlScheda(` ${s.toLowerCase()}\t`), SCHEDA + s);
  }
});

test('urlScheda: ISIN errato o testo ostile non produce alcun indirizzo', () => {
  for (const s of ['', '   ', 'IE00B4L5Y984', 'IE00B4L5Y98', 'IE00B4L5Y983&x=1', 'IE00B4L5Y983#a',
    'javascript:alert(1)', 'https://example.com', null, undefined, 0]) {
    assert.equal(PAC.urlScheda(s), '', String(s));
  }
});

// ---------- ricerca nel catalogo ----------
const VOCI = [
  ['IE00B4L5Y983', 'Core MSCI World UCITS ETF', 'E', 1],
  ['IE00BDBRDM35', 'Global Aggregate Bond EUR Hedged', 'E', 1],
  ['IE00B579F325', 'Physical Gold ETC', 'P', 1],
  ['DE0007164600', 'Société Générale Énergie', 'A', 0]
];
const nomi = r => r.trovati.map(v => v[1]);

test('cercaStrumenti: servono almeno 3 caratteri, spazi esclusi', () => {
  for (const q of ['', '   ', 'co', 'c o', '  e  t  ']) {
    const r = PAC.cercaStrumenti(VOCI, q);
    assert.deepEqual(r, { trovati: [], totale: 0 }, JSON.stringify(q));
  }
  assert.ok(PAC.cercaStrumenti(VOCI, 'etc').totale > 0);
});

test('cercaStrumenti: tutte le parole, in qualsiasi ordine', () => {
  assert.deepEqual(nomi(PAC.cercaStrumenti(VOCI, 'world msci')), [VOCI[0][1]]);
  assert.deepEqual(nomi(PAC.cercaStrumenti(VOCI, '  MSCI   World ')), [VOCI[0][1]]);
  assert.equal(PAC.cercaStrumenti(VOCI, 'world bond').totale, 0);
  assert.equal(PAC.cercaStrumenti(VOCI, 'inesistente').totale, 0);
});

test('cercaStrumenti: maiuscole e accenti non contano', () => {
  for (const q of ['societe generale', 'SOCIÉTÉ', 'energie', 'Énergie', 'énergie'.normalize('NFD')]) {
    assert.deepEqual(nomi(PAC.cercaStrumenti(VOCI, q)), [VOCI[3][1]], q);
  }
  assert.deepEqual(nomi(PAC.cercaStrumenti(VOCI, 'wórld')), [VOCI[0][1]]);
});

test('cercaStrumenti: per ISIN, intero o parziale', () => {
  for (const q of ['IE00B579F325', 'ie00b579f325', 'b579f']) {
    assert.deepEqual(nomi(PAC.cercaStrumenti(VOCI, q)), [VOCI[2][1]], q);
  }
  assert.deepEqual(nomi(PAC.cercaStrumenti(VOCI, 'ie00 gold')), [VOCI[2][1]]);
});

test('cercaStrumenti: prima ETFplus, poi gli ETF, poi in ordine alfabetico', () => {
  const voci = [['1', 'Aaa fondo', 'E', 0], ['2', 'Bbb fondo', 'P', 1], ['3', 'Zzz fondo', 'E', 1],
    ['4', 'Ddd fondo', 'P', 0], ['5', 'ccc fondo', 'E', 1], ['6', 'Abc fondo', 'A', 0]];
  const copia = structuredClone(voci);
  assert.deepEqual(nomi(PAC.cercaStrumenti(voci, 'fondo')),
    ['ccc fondo', 'Zzz fondo', 'Bbb fondo', 'Aaa fondo', 'Abc fondo', 'Ddd fondo']);
  assert.deepEqual(voci, copia, 'il catalogo non va riordinato sul posto');
});

test('cercaStrumenti: al massimo 20 risultati, il totale li conta tutti; limite personalizzabile', () => {
  const voci = Array.from({ length: 50 }, (_, i) => [`X${i}`, `Fondo ${String(i).padStart(2, '0')}`, 'E', 0]);
  const r = PAC.cercaStrumenti(voci, 'fondo');
  assert.equal(r.trovati.length, 20);
  assert.equal(r.totale, 50);
  assert.equal(r.trovati[0][1], 'Fondo 00');
  assert.equal(r.trovati[19][1], 'Fondo 19');
  assert.equal(PAC.cercaStrumenti(voci, 'fondo', 5).trovati.length, 5);
});

test('cercaStrumenti: casuale, stessi risultati di un filtro di riferimento', () => {
  const r = rng(909);
  const parole = ['world', 'bond', 'gold', 'euro', 'small', 'cap', 'dist', 'acc'];
  const scegli = a => a[Math.floor(r() * a.length)];
  const voci = Array.from({ length: 300 }, (_, i) => [`IE${String(i).padStart(10, '0')}`,
    `${scegli(parole)} ${scegli(parole)} ${scegli(parole)}`.toUpperCase(), scegli(['E', 'P', 'A']), intero(r, 0, 1)]);
  for (let k = 0; k < 300; k++) {
    const q = [scegli(parole), scegli(parole)];
    const attesi = voci.filter(v => q.every(p => `${v[0]} ${v[1]}`.toLowerCase().includes(p)));
    const out = PAC.cercaStrumenti(voci, q.join(' '), 1000);
    assert.equal(out.totale, attesi.length, q.join(' '));
    assert.deepEqual(new Set(out.trovati), new Set(attesi), q.join(' '));
    for (let i = 1; i < out.trovati.length; i++) {
      const [a, b] = [out.trovati[i - 1], out.trovati[i]];
      assert.ok(a[3] >= b[3]);
      if (a[3] === b[3]) assert.ok((a[2] === 'E') >= (b[2] === 'E'));
    }
  }
});
