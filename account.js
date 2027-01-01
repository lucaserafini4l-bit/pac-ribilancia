/* Interfaccia di accesso e salvataggio. Usa funzioni di app.js e vault.js. */
'use strict';
(function () {
  const $ = id => document.querySelector(id);
  const chiaveMemoria = u => 'pac:' + u;
  let sessione = null;
  let portafogli = Object.create(null);
  // Ultima copia letta o scritta da questa scheda: se cambia, ha scritto un'altra scheda.
  let ultimaCopia = null;
  const leggiGrezzo = u => {
    try { return localStorage.getItem(chiaveMemoria(u)); } catch { return null; }
  };

  const messaggio = t => { $('#stato').textContent = t; };
  const leggiMemoria = u => {
    try { return JSON.parse(localStorage.getItem(chiaveMemoria(u))); } catch { return null; }
  };

  async function scriviMemoria() {
    const c = await Cassaforte.chiudi(sessione, { portafogli: { ...portafogli } });
    if (leggiGrezzo(sessione.utente) !== ultimaCopia) {
      throw new Error('I dati sono cambiati in un’altra scheda: premi Esci e accedi di nuovo. Non ho sovrascritto nulla.');
    }
    const copia = JSON.stringify(c);
    try { localStorage.setItem(chiaveMemoria(sessione.utente), copia); ultimaCopia = copia; return { c, ok: true }; }
    catch { return { c, ok: false }; }
  }

  function aggiornaElenco(scelto) {
    const elenco = $('#elenco');
    elenco.replaceChildren(new Option('— scegli un portafoglio —', ''));
    Object.keys(portafogli).sort().forEach(n => elenco.add(new Option(n, n)));
    elenco.value = scelto || '';
  }

  function entra(s, dati) {
    sessione = s;
    ultimaCopia = leggiGrezzo(s.utente);
    $('#password2').value = '';
    portafogli = Object.assign(Object.create(null), dati.portafogli);
    $('#password').value = '';
    $('#accesso').hidden = true;
    $('#area').hidden = false;
    $('#chi').textContent = s.utente;
    aggiornaElenco();
  }

  // Disattiva i pulsanti mentre si cifra, per evitare doppi invii.
  function azione(id, fn) {
    $(id).addEventListener('click', async () => {
      const pulsanti = document.querySelectorAll('#conto button');
      pulsanti.forEach(b => { b.disabled = true; });
      try { await fn(); }
      catch (e) { messaggio(e.message); }
      finally { pulsanti.forEach(b => { b.disabled = false; }); }
    });
  }

  azione('#crea', async () => {
    const utente = $('#utente').value;
    const password = $('#password').value;
    const errore = Cassaforte.controllaCredenziali(utente, password);
    if (errore) throw new Error(errore);
    if (password !== $('#password2').value) throw new Error('Le due password non coincidono.');
    let esistente = null;
    try { esistente = localStorage.getItem(chiaveMemoria(Cassaforte.normalizzaUtente(utente))); } catch { /* memoria non disponibile */ }
    if (esistente !== null) throw new Error('Questo nome utente esiste già in questo browser: usa Accedi.');
    entra(await Cassaforte.nuovaSessione(utente, password), { portafogli: {} });
    const { ok } = await scriviMemoria();
    messaggio(ok ? 'Account creato. Se perdi la password i portafogli non si possono recuperare.'
      : 'Questo browser non permette di conservare i dati: usa "Salva in cartella".');
  });

  azione('#accedi', async () => {
    const utente = $('#utente').value;
    const salvata = leggiMemoria(Cassaforte.normalizzaUtente(utente));
    if (!salvata) throw new Error('Nessun account con questo nome in questo browser: creane uno o carica il tuo file.');
    const { sessione: s, dati } = await Cassaforte.apri(salvata, utente, $('#password').value);
    entra(s, dati);
    messaggio('Accesso eseguito.');
  });

  azione('#salva', async () => {
    const nome = $('#nomePortafoglio').value.trim();
    if (!nome) throw new Error('Scrivi un nome per il portafoglio.');
    const p = leggiModulo();
    const errori = PAC.controllaIsin(p.assets);
    if (errori.length) throw new Error(errori.join(' '));
    if (nome in portafogli && !confirm(`Sovrascrivere "${nome}"?`)) return;
    portafogli[nome] = p;
    const { ok } = await scriviMemoria();
    aggiornaElenco(nome);
    messaggio(ok ? `Portafoglio "${nome}" salvato.` : 'Salvataggio nel browser non riuscito: usa "Salva in cartella".');
  });

  azione('#elimina', async () => {
    const nome = $('#elenco').value;
    if (!nome || !confirm(`Eliminare "${nome}"?`)) return;
    delete portafogli[nome];
    const { ok } = await scriviMemoria();
    aggiornaElenco();
    messaggio(ok ? `Portafoglio "${nome}" eliminato.` : 'Eliminazione non conservata nel browser.');
  });

  azione('#esporta', async () => {
    const { c } = await scriviMemoria();
    const contenuto = JSON.stringify(c);
    const nomeFile = `pac-${sessione.utente.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.json`;
    if (window.showSaveFilePicker) {
      let file;
      try { file = await window.showSaveFilePicker({ suggestedName: nomeFile }); }
      catch (e) { if (e.name === 'AbortError') return; }
      if (file) {
        const w = await file.createWritable();
        await w.write(contenuto);
        await w.close();
        messaggio('File cifrato salvato nella cartella scelta.');
        return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([contenuto], { type: 'application/json' }));
    a.download = nomeFile;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    messaggio('File cifrato scaricato: spostalo nella cartella che preferisci.');
  });

  $('#file').addEventListener('change', async () => {
    const file = $('#file').files[0];
    if (!file) return;
    try {
      let c;
      try { c = JSON.parse(await file.text()); } catch { throw new Error('Il file non è un salvataggio valido di questo strumento.'); }
      const { sessione: s, dati } = await Cassaforte.apri(c, $('#utente').value, $('#password').value);
      if (leggiMemoria(s.utente) && !confirm('Sostituire i portafogli e la password già presenti in questo browser con quelli del file?')) return;
      entra(s, dati);
      const { ok } = await scriviMemoria();
      messaggio(ok ? 'Portafogli caricati dal file.' : 'Portafogli caricati; il browser non permette di conservarli.');
    } catch (e) {
      messaggio(e.message);
    } finally {
      $('#file').value = '';
    }
  });

  azione('#rimuovi', async () => {
    const utente = Cassaforte.normalizzaUtente($('#utente').value);
    if (!utente || leggiGrezzo(utente) === null) throw new Error('Scrivi il nome utente dell’account da eliminare.');
    if (!confirm(`Eliminare l’account "${utente}" e tutti i suoi portafogli da questo browser? Non si può annullare.`)) return;
    localStorage.removeItem(chiaveMemoria(utente));
    messaggio(`Account "${utente}" eliminato da questo browser.`);
  });

  ['#utente', '#password', '#password2'].forEach(id => $(id).addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    $($('#password2').value ? '#crea' : '#accedi').click();
  }));

  $('#elenco').addEventListener('change', () => {
    const nome = $('#elenco').value;
    if (!nome) return;
    $('#nomePortafoglio').value = nome;
    scriviModulo(portafogli[nome]);
    messaggio(`Portafoglio "${nome}" caricato nel calcolatore qui sopra.`);
  });

  $('#esci').addEventListener('click', () => {
    sessione = null;
    portafogli = Object.create(null);
    location.reload();
  });
})();
