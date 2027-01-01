'use strict';
const corpo = document.querySelector('#strumenti tbody');
const eur = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
const pct = v => v.toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';

function campo(valore, etichetta, numerico) {
  const td = document.createElement('td');
  const input = document.createElement('input');
  input.value = valore;
  input.placeholder = { 'ISIN': 'ISIN', 'Nome strumento': 'Nome strumento' }[etichetta] || '';
  input.setAttribute('aria-label', etichetta);
  if (numerico) input.inputMode = 'decimal';
  td.append(input);
  return td;
}

function linkScheda() {
  const a = document.createElement('a');
  a.className = 'scheda';
  a.textContent = 'Scheda justETF ↗';
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

// Mostra il collegamento solo se l'ISIN è valido.
function aggiornaLink(a, isin) {
  const url = PAC.urlScheda(isin);
  a.hidden = !url;
  if (url) a.href = url;
}

function aggiungiRiga(isin = '', nome = '', target = '0', attuale = '0') {
  const tr = document.createElement('tr');
  const cellaIsin = campo(isin, 'ISIN');
  const campoIsin = cellaIsin.children[0];
  const link = linkScheda();
  campoIsin.aggiorna = () => aggiornaLink(link, campoIsin.value);
  campoIsin.addEventListener('input', campoIsin.aggiorna);
  campoIsin.aggiorna();
  cellaIsin.append(link);
  tr.append(cellaIsin, campo(nome, 'Nome strumento'), campo(target, 'Percentuale originale', true), campo(attuale, 'Percentuale attuale', true));
  const td = document.createElement('td');
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = '×';
  b.setAttribute('aria-label', 'Rimuovi strumento');
  b.addEventListener('click', () => { tr.remove(); nascondi(); });
  td.append(b);
  tr.append(td);
  corpo.append(tr);
}

function nascondi() { document.querySelector('#risultato').hidden = true; }

// Toglie le righe d'esempio o vuote mai toccate (quei pesi non sono dell'utente),
// poi scrive lo strumento nella prima riga senza ISIN o ne aggiunge una.
// Restituisce il numero della riga (da 1), oppure 0 se l'ISIN è già presente.
function inserisciStrumento(isin, nome) {
  const campi = tr => [...tr.querySelectorAll('input')];
  if ([...corpo.rows].some(tr => campi(tr)[0].value.trim().toUpperCase() === isin)) return 0;
  [...corpo.rows]
    .filter(tr => [...ESEMPIO, RIGA_VUOTA].some(e => campi(tr).every((x, j) => x.value === e[j])))
    .forEach(tr => tr.remove());
  const righe = [...corpo.rows].map(campi);
  const libera = righe.findIndex(x => !x[0].value.trim());
  if (libera >= 0) {
    righe[libera][0].value = isin;
    righe[libera][1].value = nome;
    righe[libera][0].aggiorna();
  } else aggiungiRiga(isin, nome);
  nascondi();
  return libera >= 0 ? libera + 1 : corpo.rows.length;
}

function leggiDati() {
  const n = (id, importo) => PAC.leggiNumero(document.querySelector(id).value, importo);
  return {
    assets: [...corpo.rows].map((tr, i) => {
      const [isin, nome, target, attuale] = [...tr.querySelectorAll('input')].map(x => x.value);
      return { isin: isin.trim().toUpperCase(), nome: nome.trim() || `Strumento ${i + 1}`, target: PAC.leggiNumero(target), attuale: PAC.leggiNumero(attuale) };
    }),
    valore: n('#valore', true), rata: n('#rata', true), mesi: /^\s*\d+\s*$/.test(document.querySelector('#mesi').value) ? n('#mesi') : NaN, soglia: n('#soglia')
  };
}

function cella(testo, tag = 'td') {
  const el = document.createElement(tag);
  el.textContent = testo;
  return el;
}

function mostra(r, d) {
  const box = document.querySelector('#risultato');
  const sintesi = document.querySelector('#sintesi');
  const tabella = document.querySelector('#esito');
  box.hidden = false;
  tabella.replaceChildren();
  sintesi.replaceChildren();
  const paragrafo = t => sintesi.append(cella(t, 'p'));
  if (r.errori.length) { r.errori.forEach(paragrafo); return; }

  const mesi = m => m === 1 ? '1 mese' : `${m} mesi`;
  if (!r.daModificare) {
    paragrafo(`Non serve modificare le rate: lo scostamento massimo è ${pct(r.scostamentoMax)}, entro la soglia che hai scelto.`);
  } else if (r.raggiunto) {
    paragrafo(`Modifica le rate come sotto per ${mesi(d.mesi)}: torni all’allocazione originale senza vendere. Poi ripristina le rate originali.`);
  } else {
    paragrafo(`In ${mesi(d.mesi)} non torni del tutto all’allocazione originale: lo scostamento massimo scende da ${pct(r.scostamentoMax)} a ${pct(r.scostamentoFinale)}.`);
    paragrafo(r.mesiMinimi === null
      ? 'Uno strumento ha peso originale 0% ma è ancora in portafoglio: senza vendere non può arrivare a 0%.'
      : `Per tornare all’originale senza vendere servono almeno ${mesi(r.mesiMinimi)} con la stessa rata totale.`);
  }

  paragrafo(`Calcolo su ${eur.format(d.valore)} di portafoglio e ${eur.format(d.rata)} di rata al mese.`);

  const testa = document.createElement('tr');
  const titoli = ['Strumento', 'Rata attuale', 'Nuova rata', 'Differenza', `Peso dopo ${mesi(d.mesi)}`, 'Originale'];
  titoli.forEach(t => testa.append(cella(t, 'th')));
  tabella.append(testa);
  r.righe.forEach((x, i) => {
    const tr = document.createElement('tr');
    const segno = x.differenza > 0 ? '+' : '';
    [`${x.nome} (${d.assets[i].isin})`, eur.format(x.rataOriginale), eur.format(x.rataNuova), segno + eur.format(x.differenza), pct(x.pesoFinale), pct(x.target)]
      .forEach((t, j) => {
        const td = cella(t);
        td.setAttribute('data-label', titoli[j]); // su telefono fa da intestazione della cella
        tr.append(td);
      });
    tabella.append(tr);
  });
}

const ESEMPIO = [['', 'ETF azionario globale', '70', '78'], ['', 'ETF obbligazionario', '20', '14'], ['', 'ETC oro', '10', '8']];
const RIGA_VUOTA = ['', '', '0', '0'];
ESEMPIO.forEach(r => aggiungiRiga(...r));
// Testi del modulo così come scritti, per salvarli e ricaricarli.
function leggiModulo() {
  const v = id => document.querySelector(id).value;
  return {
    assets: [...corpo.rows].map(tr => {
      const [isin, nome, target, attuale] = [...tr.querySelectorAll('input')].map(x => x.value);
      return { isin: isin.trim().toUpperCase(), nome, target, attuale };
    }),
    valore: v('#valore'), rata: v('#rata'), mesi: v('#mesi'), soglia: v('#soglia')
  };
}

function scriviModulo(p) {
  corpo.replaceChildren();
  p.assets.forEach(a => aggiungiRiga(a.isin, a.nome, a.target, a.attuale));
  ['valore', 'rata', 'mesi', 'soglia'].forEach(k => { document.querySelector('#' + k).value = p[k]; });
  nascondi();
}

document.querySelector('#aggiungi').addEventListener('click', () => { aggiungiRiga(); nascondi(); });
document.querySelector('#modulo').addEventListener('input', nascondi);
document.querySelector('#modulo').addEventListener('submit', e => {
  e.preventDefault();
  const d = leggiDati();
  const isin = PAC.controllaIsin(d.assets);
  mostra(isin.length ? { errori: isin } : PAC.calcola(d), d);
});
