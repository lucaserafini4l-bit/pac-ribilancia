/* Cassaforte dei portafogli: cifratura nel browser con Web Crypto (PBKDF2 + AES-GCM). */
(function (root) {
  'use strict';
  // OWASP Password Storage Cheat Sheet: 600.000 iterazioni per PBKDF2-HMAC-SHA256.
  const ITERAZIONI = 600000;
  const APP = 'pac-ribilancia';
  const testo = new TextEncoder();

  const b64 = byte => btoa(Array.from(new Uint8Array(byte), b => String.fromCharCode(b)).join(''));
  const daB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const normalizzaUtente = u => String(u).normalize('NFC').trim().toLowerCase();

  function controllaCredenziali(utente, password) {
    const u = normalizzaUtente(utente);
    if (u.length < 1 || u.length > 40) return 'Il nome utente deve avere da 1 a 40 caratteri.';
    if (String(password).length < 8) return 'La password deve avere almeno 8 caratteri.';
    return null;
  }

  async function derivaChiave(password, sale, iterazioni) {
    const base = await crypto.subtle.importKey('raw', testo.encode(String(password).normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: sale, iterations: iterazioni },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function nuovaSessione(utente, password) {
    const errore = controllaCredenziali(utente, password);
    if (errore) throw new Error(errore);
    const sale = crypto.getRandomValues(new Uint8Array(16));
    return { utente: normalizzaUtente(utente), sale, chiave: await derivaChiave(password, sale, ITERAZIONI) };
  }

  async function chiudi(sessione, dati) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cifrato = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: testo.encode(sessione.utente) },
      sessione.chiave, testo.encode(JSON.stringify(dati)));
    return {
      app: APP, versione: 1, utente: sessione.utente,
      kdf: { iterazioni: ITERAZIONI, sale: b64(sessione.sale) },
      iv: b64(iv), dati: b64(cifrato)
    };
  }

  async function apri(cassaforte, utente, password) {
    const c = cassaforte;
    if (!c || c.app !== APP || c.versione !== 1 || !c.kdf || c.kdf.iterazioni !== ITERAZIONI) {
      throw new Error('Il file non è un salvataggio valido di questo strumento.');
    }
    if (c.utente !== normalizzaUtente(utente)) throw new Error('Nome utente o password errati.');
    try {
      const sale = daB64(c.kdf.sale);
      const chiave = await derivaChiave(password, sale, ITERAZIONI);
      const chiaro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: daB64(c.iv), additionalData: testo.encode(c.utente) },
        chiave, daB64(c.dati));
      return { sessione: { utente: c.utente, sale, chiave }, dati: JSON.parse(new TextDecoder().decode(chiaro)) };
    } catch {
      throw new Error('Nome utente o password errati.');
    }
  }

  const api = { ITERAZIONI, normalizzaUtente, controllaCredenziali, nuovaSessione, chiudi, apri };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Cassaforte = api;
})(this);
