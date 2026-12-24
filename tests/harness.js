'use strict';
// DOM, localStorage e finestre di dialogo simulati. Non è un file di test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const leggi = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const SCRIPT = ['core.js', 'app.js', 'vault.js', 'account.js', 'catalogo.js', 'ricerca.js'];
// catalogo.js sono dati generati, non codice: resta fuori dalle scansioni dei sorgenti.
const sorgenti = Object.fromEntries(SCRIPT.filter(f => f !== 'catalogo.js').map(f => [f, leggi(f)]));
const SCHEDA = 'https://www.justetf.com/it/etf-profile.html?isin=';
const html = leggi('index.html');
// ISIN reali con cifra di controllo corretta
const ISIN = ['IE00B4L5Y983', 'IE00BDBRDM35', 'IE00B579F325', 'US0378331005'];

class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.parent = null;
    this.listeners = {}; this.attributes = {}; this.value = ''; this.hidden = false;
    this.disabled = false; this._testo = '';
  }
  append(...n) { for (const x of n) { x.parent = this; this.children.push(x); } }
  add(n) { this.append(n); }
  replaceChildren(...n) { this.children = []; this._testo = ''; this.append(...n); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  click() { if (!this.disabled) this.ultimo = this.emit('click').fatto; }
  emit(t, extra = {}) {
    const evento = { ...extra, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    evento.fatto = Promise.all((this.listeners[t] || []).map(f => f(evento)));
    return evento;
  }
  get rows() { return this.children.filter(c => c.tagName === 'TR'); }
  querySelectorAll(sel) {
    const out = [];
    const visita = e => e.children.forEach(c => { if (c.tagName === sel.toUpperCase()) out.push(c); visita(c); });
    visita(this);
    return out;
  }
  get textContent() { return this._testo + this.children.map(c => c.textContent).join(' '); }
  set textContent(v) { this.children = []; this._testo = String(v); }
  set innerHTML(v) { throw new Error('innerHTML non deve essere usato con dati utente'); }
}

const valoreDefault = id => {
  const tag = html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`));
  assert.ok(tag, `input #${id} assente`);
  return (tag[0].match(/value="([^"]*)"/) || [, ''])[1];
};

function memoria() {
  const dati = new Map();
  return {
    dati, piena: false,
    getItem(k) { return dati.has(k) ? dati.get(k) : null; },
    setItem(k, v) { if (this.piena) throw new Error('QuotaExceededError'); dati.set(k, String(v)); },
    removeItem(k) { dati.delete(k); }
  };
}

// opzioni.memoria: localStorage condiviso fra più "aperture" della pagina.
// opzioni.picker: eventuale window.showSaveFilePicker.
// opzioni.catalogo: window.CATALOGO finto (predefinito null, così i test non dipendono
// dal catalogo vero). opzioni.catalogoDalFile: esegue invece il catalogo.js del progetto.
function avvia(opzioni = {}) {
  const nodi = {};
  const nodo = (sel, tag) => (nodi[sel] = new El(tag));
  nodo('#strumenti tbody', 'tbody');
  for (const m of html.matchAll(/<([a-z0-9]+)\b[^>]*?\sid="([^"]+)"[^>]*>/g)) {
    const n = nodo('#' + m[2], m[1]);
    n.hidden = /\shidden(\s|>|=)/.test(m[0]);
    if (m[1] === 'input') n.value = valoreDefault(m[2]);
  }
  const conto = html.slice(html.indexOf('id="conto"'), html.indexOf('</section>', html.indexOf('id="conto"')));
  const pulsantiConto = [...conto.matchAll(/<button[^>]*\sid="([^"]+)"/g)].map(m => nodi['#' + m[1]]);

  const registro = { download: [], blob: new Map(), ricariche: 0, conferme: [], risposta: true };
  class Ancora extends El {
    click() { registro.download.push({ nome: this.download, blob: registro.blob.get(this.href) }); }
  }
  const document = {
    querySelector: s => { assert.ok(nodi[s], `selettore sconosciuto ${s}`); return nodi[s]; },
    querySelectorAll: s => { assert.equal(s, '#conto button'); return pulsantiConto; },
    createElement: t => (t === 'a' ? new Ancora(t) : new El(t))
  };
  const localStorage = opzioni.memoria || memoria();
  let n = 0;
  const ctx = vm.createContext({
    document, localStorage, crypto: globalThis.crypto, TextEncoder, TextDecoder, btoa, atob, Blob,
    URL: { createObjectURL: b => { const u = `blob:${++n}`; registro.blob.set(u, b); return u; }, revokeObjectURL() {} },
    setTimeout: () => 0,
    window: opzioni.picker ? { showSaveFilePicker: opzioni.picker } : {},
    location: { reload: () => { registro.ricariche++; } },
    confirm: t => { registro.conferme.push(t); return registro.risposta; },
    Option: function (testo, valore) { const o = new El('option'); o.textContent = testo; o.value = valore; return o; }
  });
  for (const f of SCRIPT) {
    if (f !== 'catalogo.js') vm.runInContext(sorgenti[f], ctx, { filename: f });
    else if (opzioni.catalogoDalFile) vm.runInContext(leggi(f), ctx, { filename: f });
    else ctx.window.CATALOGO = 'catalogo' in opzioni ? opzioni.catalogo : null;
  }

  const corpo = nodi['#strumenti tbody'];
  const p = {
    nodi, corpo, registro, localStorage, pulsantiConto, ctx,
    link: i => corpo.rows[i].querySelectorAll('a')[0], // scheda justETF della riga
    digita(i, colonna, valore) { const x = p.input(i)[colonna]; x.value = valore; x.emit('input'); },
    cerca(testo) { nodi['#cerca'].value = testo; nodi['#cerca'].emit('input'); },
    voci: () => nodi['#risultatiRicerca'].children, // <li>: [pulsante, collegamento]
    esitoRicerca: () => nodi['#esitoRicerca'].textContent,
    input: i => corpo.rows[i].querySelectorAll('input'), // [isin, nome, originale, attuale]
    invia: () => nodi['#modulo'].emit('submit'),
    sintesi: () => nodi['#sintesi'].textContent,
    righe: () => nodi['#esito'].rows.map(tr => tr.children.map(c => c.textContent.replace(/\s/g, ' '))),
    conIsin() { corpo.rows.forEach((_, i) => { p.input(i)[0].value = ISIN[i]; }); return p; },
    stato: () => nodi['#stato'].textContent,
    clic: id => nodi[id].emit('click').fatto,
    elenco: () => nodi['#elenco'].children.map(o => o.value).filter(Boolean),
    modulo: () => ({
      righe: corpo.rows.map((_, i) => p.input(i).map(x => x.value)),
      dati: ['valore', 'rata', 'mesi', 'soglia'].map(k => nodi['#' + k].value)
    }),
    async credenziali(id, utente, password) {
      nodi['#utente'].value = utente;
      nodi['#password'].value = password;
      nodi['#password2'].value = id === '#crea' ? password : '';
      await p.clic(id);
    },
    crea: (u, pw) => p.credenziali('#crea', u, pw),
    accedi: (u, pw) => p.credenziali('#accedi', u, pw),
    async salva(nome) { nodi['#nomePortafoglio'].value = nome; await p.clic('#salva'); },
    async scegli(nome) { nodi['#elenco'].value = nome; await nodi['#elenco'].emit('change').fatto; },
    async carica(contenuto, utente, password) {
      nodi['#utente'].value = utente;
      nodi['#password'].value = password;
      nodi['#file'].files = [{ text: async () => contenuto }];
      await nodi['#file'].emit('change').fatto;
    },
    async esporta() {
      await p.clic('#esporta');
      const ultimo = registro.download.at(-1);
      return { nome: ultimo.nome, contenuto: await ultimo.blob.text() };
    },
    loggato: () => nodi['#area'].hidden === false && nodi['#accesso'].hidden === true
  };
  return p;
}

// Altera un byte reale (non solo un carattere) di un campo base64.
function altera(b64, posizione = 0) {
  const byte = Buffer.from(b64, 'base64');
  byte[(posizione + byte.length) % byte.length] ^= 1;
  return byte.toString('base64');
}

module.exports = { avvia, memoria, altera, html, sorgenti, leggi, ISIN, SCRIPT, SCHEDA };
