/* Ricerca nel catalogo di catalogo.js. Usa funzioni di core.js e app.js. */
'use strict';
(function () {
  const catalogo = window.CATALOGO;
  const $ = id => document.querySelector(id);
  if (!catalogo || !Array.isArray(catalogo.dati) || !catalogo.dati.length) {
    $('#ricerca').hidden = true;
    return;
  }
  const TIPI = { E: 'ETF', P: 'ETC/ETN', A: 'altro' };

  $('#infoCatalogo').textContent = `${catalogo.dati.length.toLocaleString('it-IT')} strumenti. `
    + `Fonte: ESMA FIRDS, dati del ${String(catalogo.aggiornato).split('-').reverse().join('/')}, filtrati da questo progetto. `
    + 'ESMA non approva né garantisce questo strumento.';

  function mostra() {
    const lista = $('#risultatiRicerca');
    lista.replaceChildren();
    const testo = $('#cerca').value;
    const { trovati, totale } = PAC.cercaStrumenti(catalogo.dati, testo);
    trovati.forEach(([isin, nome, tipo, italia]) => {
      const voce = document.createElement('li');
      const scegli = document.createElement('button');
      scegli.type = 'button';
      scegli.textContent = `${nome} · ${isin} · ${TIPI[tipo] || TIPI.A}${italia ? ' · Borsa Italiana' : ''}`;
      scegli.addEventListener('click', () => {
        const riga = inserisciStrumento(isin, nome);
        $('#esitoRicerca').textContent = riga
          ? `Inserito nella riga ${riga}: ${nome}. Controlla le percentuali.`
          : `${isin} è già nella tabella.`;
      });
      const link = linkScheda();
      aggiornaLink(link, isin);
      voce.append(scegli, link);
      lista.append(voce);
    });
    const corto = testo.replace(/\s/g, '').length < 3;
    $('#esitoRicerca').textContent = corto ? ''
      : totale === 0 ? 'Nessun risultato: prova con meno parole o cercalo su justETF.'
        : totale > trovati.length ? `Primi ${trovati.length} di ${totale}: aggiungi una parola per restringere.` : '';
  }

  $('#cerca').addEventListener('input', mostra);
})();
