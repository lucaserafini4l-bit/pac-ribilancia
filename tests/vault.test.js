'use strict';
// Cifratura dei portafogli (vault.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../vault.js');
const { altera } = require('./harness.js');

const PW = 'password-segreta-1';
const DATI = { portafogli: { 'Pensione SegretoNome': { assets: [{ isin: 'IE00B4L5Y983', nome: 'AzionarioSegreto', target: '70', attuale: '78' }], valore: '123.456,78', rata: '987,65', mesi: '12', soglia: '2' } } };
const copia = o => JSON.parse(JSON.stringify(o));
const ERRATE = /Nome utente o password errati/;
const NON_VALIDO = /non è un salvataggio valido/;

let sessione, file;
test.before(async () => {
  sessione = await V.nuovaSessione('Mario', PW);
  file = copia(await V.chiudi(sessione, DATI));
});

test('credenziali: lunghezze minime e massime', async () => {
  for (const [u, p] of [['', PW], ['   ', PW], ['a'.repeat(41), PW], ['mario', ''], ['mario', '1234567']]) {
    assert.ok(V.controllaCredenziali(u, p), `${u}/${p}`);
    await assert.rejects(V.nuovaSessione(u, p));
  }
  for (const [u, p] of [['m', '12345678'], ['a'.repeat(40), PW]]) assert.equal(V.controllaCredenziali(u, p), null);
});

test('giro completo: stessi dati, utente senza distinzione di maiuscole e spazi', async () => {
  for (const u of ['Mario', 'mario', '  MARIO ']) {
    const r = await V.apri(file, u, PW);
    assert.deepEqual(r.dati, DATI);
    assert.equal(r.sessione.utente, 'mario');
  }
});

test('password scritta in forma Unicode diversa (NFC/NFD) resta valida', async () => {
  const s = await V.nuovaSessione('Nicolò', 'perché-così'.normalize('NFC'));
  const c = copia(await V.chiudi(s, DATI));
  const r = await V.apri(c, 'Nicolò'.normalize('NFD'), 'perché-così'.normalize('NFD'));
  assert.deepEqual(r.dati, DATI);
});

test('password errata o utente errato: rifiutati', async () => {
  for (const p of ['password-segreta-2', PW + ' ', PW.toUpperCase(), '', 'x']) await assert.rejects(V.apri(file, 'mario', p), ERRATE, p);
  await assert.rejects(V.apri(file, 'luigi', PW), ERRATE);
});

test('isolamento: con la stessa password due utenti non si scambiano i dati', async () => {
  const altro = await V.nuovaSessione('luigi', PW);
  const f2 = copia(await V.chiudi(altro, { portafogli: {} }));
  assert.notEqual(f2.kdf.sale, file.kdf.sale);
  await assert.rejects(V.apri(file, 'luigi', PW), ERRATE);
  await assert.rejects(V.apri(f2, 'mario', PW), ERRATE);
  await assert.rejects(V.apri({ ...f2, iv: file.iv, dati: file.dati }, 'luigi', PW), ERRATE);
});

test('nome utente cambiato nel file: rifiutato anche con la password giusta', async () => {
  await assert.rejects(V.apri({ ...file, utente: 'luigi' }, 'luigi', PW), ERRATE);
});

test('file manomesso: dati, iv o sale alterati, troncati o non base64', async () => {
  const casi = {
    'primo byte dati': { ...file, dati: altera(file.dati, 0) },
    'ultimo byte (tag)': { ...file, dati: altera(file.dati, -1) },
    'dati troncati': { ...file, dati: Buffer.from(file.dati, 'base64').subarray(0, -1).toString('base64') },
    'dati vuoti': { ...file, dati: '' },
    'dati non base64': { ...file, dati: '***' },
    iv: { ...file, iv: altera(file.iv) },
    sale: { ...file, kdf: { ...file.kdf, sale: altera(file.kdf.sale) } }
  };
  for (const [nome, c] of Object.entries(casi)) await assert.rejects(V.apri(c, 'mario', PW), ERRATE, nome);
});

test('file estraneo o intestazione alterata: non è un salvataggio valido', async () => {
  for (const c of [null, 1, 'testo', [], {}, { ...file, app: 'altro' }, { ...file, versione: 2 }, { ...file, kdf: undefined },
    { ...file, kdf: { ...file.kdf, iterazioni: 1 } }, { ...file, kdf: { ...file.kdf, iterazioni: 1e12 } }]) {
    await assert.rejects(V.apri(c, 'mario', PW), NON_VALIDO, JSON.stringify(c));
  }
});

test('nessun dato in chiaro nel file e parametri di cifratura robusti', () => {
  const grezzo = JSON.stringify(file) + Buffer.from(file.dati, 'base64').toString('utf8');
  for (const s of [PW, 'SegretoNome', 'AzionarioSegreto', 'IE00B4L5Y983', '123.456,78', '987,65', 'portafogli', 'assets']) {
    assert.ok(!grezzo.includes(s), `"${s}" in chiaro`);
  }
  assert.equal(V.ITERAZIONI, 600000);
  assert.equal(file.kdf.iterazioni, 600000);
  assert.equal(Buffer.from(file.kdf.sale, 'base64').length, 16);
  assert.equal(Buffer.from(file.iv, 'base64').length, 12);
  assert.equal(sessione.chiave.extractable, false);
});

test('ogni salvataggio usa un iv nuovo', async () => {
  const ivs = new Set(), cifrati = new Set();
  for (let i = 0; i < 20; i++) {
    const c = await V.chiudi(sessione, DATI);
    ivs.add(c.iv); cifrati.add(c.dati);
  }
  assert.equal(ivs.size, 20);
  assert.equal(cifrati.size, 20);
});

test('portafogli grandi: nessun errore di dimensione', async () => {
  const grande = { portafogli: { g: 'x'.repeat(1_000_000) } };
  const r = await V.apri(copia(await V.chiudi(sessione, grande)), 'mario', PW);
  assert.deepEqual(r.dati, grande);
});
