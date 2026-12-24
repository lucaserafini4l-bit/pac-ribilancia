/* Motore di calcolo: funzioni pure, usate dalla pagina e dai test (Node). */
(function (root) {
  'use strict';

  // Accetta "1234,5", "1.234,50" e, solo per gli importi, "10.000" (punto = migliaia).
  function leggiNumero(testo, importo) {
    let s = String(testo).trim().replace(/[\s€%]/g, '');
    if (s.includes(',')) {
      if (!/^-?(\d*|[1-9]\d{0,2}(\.\d{3})+),\d*$/.test(s)) return NaN;
      s = s.replace(/\./g, '').replace(',', '.');
    } else if (importo && /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    // Gli importi hanno al massimo 2 decimali: "10,000" è ambiguo e va rifiutato.
    if (importo && /\.\d{3,}$/.test(s)) return NaN;
    return /^-?(\d+(\.\d*)?|\.\d+)$/.test(s) ? Number(s) : NaN;
  }

  // ISIN (ISO 6166): 2 lettere, 9 caratteri, 1 cifra di controllo (algoritmo di Luhn).
  function isinValido(codice) {
    const s = String(codice).trim().toUpperCase();
    if (!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(s)) return false;
    const cifre = [...s].map(c => parseInt(c, 36)).join('');
    let somma = 0;
    for (let i = 0; i < cifre.length; i++) {
      let n = Number(cifre[cifre.length - 1 - i]);
      if (i % 2 === 1) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
      somma += n;
    }
    return somma % 10 === 0;
  }

  function controllaIsin(assets) {
    const errori = [];
    const visti = new Set();
    assets.forEach((a, i) => {
      const isin = String(a.isin || '').trim().toUpperCase();
      if (!isin) errori.push(`Strumento ${i + 1}: inserisci l’ISIN.`);
      else if (!isinValido(isin)) errori.push(`Strumento ${i + 1}: ISIN non valido (${isin}).`);
      else if (visti.has(isin)) errori.push(`ISIN ripetuto: ${isin}.`);
      visti.add(isin);
    });
    return errori;
  }

  function valida(d) {
    const errori = [];
    if (!Array.isArray(d.assets) || d.assets.length < 2) return ['Inserisci almeno 2 strumenti.'];
    for (const campo of ['target', 'attuale']) {
      const valori = d.assets.map(a => a[campo]);
      const nome = campo === 'target' ? 'originale' : 'attuale';
      if (valori.some(v => !Number.isFinite(v) || v < 0 || v > 100)) {
        errori.push(`Allocazione ${nome}: ogni percentuale deve essere un numero tra 0 e 100.`);
      } else {
        const somma = valori.reduce((s, v) => s + v, 0);
        if (Math.abs(somma - 100) > 0.1 + 1e-9) {
          errori.push(`Allocazione ${nome}: la somma è ${somma.toFixed(2).replace('.', ',')}%, deve essere 100%.`);
        }
      }
    }
    if (Number.isNaN(d.valore)) errori.push('Valore del portafoglio: importo non riconosciuto, scrivi per esempio 10000 oppure 10.000,00.');
    else if (!Number.isFinite(d.valore) || d.valore <= 0 || d.valore > 1e12) errori.push('Il valore del portafoglio deve essere maggiore di 0 e non oltre 1.000 miliardi.');
    if (Number.isNaN(d.rata)) errori.push('Rata mensile: importo non riconosciuto, scrivi per esempio 10000 oppure 10.000,00.');
    else if (!Number.isFinite(d.rata) || d.rata < 0.01 || d.rata > 1e9) errori.push('La rata mensile deve essere tra 0,01 € e 1 miliardo.');
    if (!Number.isInteger(d.mesi) || d.mesi < 1 || d.mesi > 600) errori.push('L’orizzonte deve essere un numero intero di mesi tra 1 e 600.');
    if (!Number.isFinite(d.soglia) || d.soglia < 0 || d.soglia > 100) errori.push('La soglia deve essere tra 0 e 100 punti.');
    return errori;
  }

  // Divide la rata in centesimi interi senza perdere né creare centesimi.
  function arrotondaCentesimi(quote, totale) {
    const centesimi = Math.round(totale * 100);
    const somma = quote.reduce((s, q) => s + q, 0);
    const grezzi = quote.map(q => q / somma * centesimi);
    const interi = grezzi.map(g => Math.floor(g + 1e-7));
    let resto = centesimi - interi.reduce((s, v) => s + v, 0);
    grezzi.map((g, i) => [g - interi[i], i])
      .sort((a, b) => b[0] - a[0])
      .forEach(([, i]) => { if (resto > 0 && grezzi[i] > 0) { interi[i] += 1; resto -= 1; } });
    return interi.map(c => c / 100);
  }

  // Acquisti x_i >= 0 con somma = budget, il più vicini possibile ai fabbisogni
  // (minimi quadrati in euro): x_i = max(0, fabbisogno_i - soglia comune).
  function distribuisci(fabbisogni, budget) {
    const ordinati = [...fabbisogni].sort((a, b) => b - a);
    let cumulato = 0;
    let taglio = 0;
    for (let k = 0; k < ordinati.length; k++) {
      cumulato += ordinati[k];
      const candidato = (cumulato - budget) / (k + 1);
      if (ordinati[k] - candidato > 0) taglio = candidato;
    }
    return fabbisogni.map(f => Math.max(0, f - taglio));
  }

  // Mesi minimi per tornare esattamente all'originale senza vendere (null = impossibile).
  function mesiMinimi(target, attuale, valore, rata) {
    let rapporto = 1;
    for (let i = 0; i < target.length; i++) {
      if (target[i] === 0) {
        if (attuale[i] > 0) return null;
      } else {
        rapporto = Math.max(rapporto, attuale[i] / target[i]);
      }
    }
    return Math.max(0, Math.ceil(valore * (rapporto - 1) / rata - 1e-7));
  }

  function calcola(d) {
    const errori = valida(d);
    if (errori.length) return { errori };

    const normalizza = campo => {
      const somma = d.assets.reduce((s, a) => s + a[campo], 0);
      return d.assets.map(a => a[campo] / somma);
    };
    const target = normalizza('target');
    const attuale = normalizza('attuale');
    const { valore, rata, mesi, soglia } = d;

    const scostamentoMax = Math.max(...target.map((t, i) => Math.abs(attuale[i] - t))) * 100;
    const daModificare = scostamentoMax > soglia + 1e-9;
    const finale = valore + mesi * rata;

    const rateOriginali = arrotondaCentesimi(target, rata);
    let rateNuove = rateOriginali;
    if (daModificare) {
      const fabbisogni = target.map((t, i) => t * finale - attuale[i] * valore);
      rateNuove = arrotondaCentesimi(distribuisci(fabbisogni, mesi * rata), rata);
    }

    const minimi = mesiMinimi(target, attuale, valore, rata);
    const righe = d.assets.map((a, i) => ({
      nome: a.nome,
      target: target[i] * 100,
      attuale: attuale[i] * 100,
      rataOriginale: rateOriginali[i],
      rataNuova: rateNuove[i],
      differenza: Math.round((rateNuove[i] - rateOriginali[i]) * 100) / 100,
      pesoFinale: (attuale[i] * valore + rateNuove[i] * mesi) / finale * 100
    }));

    return {
      errori: [],
      daModificare,
      scostamentoMax,
      mesiMinimi: minimi,
      raggiunto: minimi !== null && mesi >= minimi,
      scostamentoFinale: Math.max(...righe.map(r => Math.abs(r.pesoFinale - r.target))),
      righe
    };
  }

  // Pagina dello strumento su justETF; '' se l'ISIN non è valido.
  function urlScheda(isin) {
    const s = String(isin).trim().toUpperCase();
    return isinValido(s) ? `https://www.justetf.com/it/etf-profile.html?isin=${s}` : '';
  }

  const semplifica = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  // voci: [isin, nome, tipo, 1 se quotato su ETFplus]. Tutte le parole devono comparire.
  function cercaStrumenti(voci, testo, limite = 20) {
    const parole = semplifica(testo).split(/\s+/).filter(Boolean);
    if (parole.join('').length < 3) return { trovati: [], totale: 0 };
    const trovati = voci.filter(v => {
      const s = semplifica(`${v[0]} ${v[1]}`);
      return parole.every(p => s.includes(p));
    });
    trovati.sort((a, b) => (b[3] - a[3]) || ((b[2] === 'E') - (a[2] === 'E')) || a[1].localeCompare(b[1], 'it'));
    return { trovati: trovati.slice(0, limite), totale: trovati.length };
  }

  const api = { urlScheda, cercaStrumenti, isinValido, controllaIsin, leggiNumero, valida, arrotondaCentesimi, distribuisci, mesiMinimi, calcola };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PAC = api;
})(this);
