# Ribilanciamento PAC senza vendere: calcolatore gratuito per ETF

Calcola come modificare le rate mensili del tuo piano di accumulo (PAC) per riportare il portafoglio all'asset allocation originale **senza vendere quote**.

- **Usa il calcolatore:** https://lucaserafini4l-bit.github.io/pac-ribilancia/
- **Altri progetti dell'autore:** https://github.com/lucaserafini4l-bit

## Istruzioni

### 1. Ti servono
- Per ogni strumento: ISIN, percentuale originale (quella che avevi deciso) e percentuale attuale.
- Il valore attuale del portafoglio e la rata mensile totale del PAC.

Percentuale attuale = valore dello strumento ÷ valore del portafoglio × 100.

### Trovare l'ISIN
- Ogni riga con un ISIN valido ha il collegamento **Scheda justETF** (costi, indice, composizione; sito esterno).
- "Cercalo su justETF" apre la loro ricerca.
- Nella pagina puoi anche cercare per nome o ISIN nel catalogo: un clic aggiunge lo strumento alla tabella.

### 2. Calcola
1. Inserisci gli strumenti; usa "+ Aggiungi strumento" se servono altre righe.
2. Controlla che le percentuali originali e quelle attuali sommino a 100.
3. Scegli in quanti mesi vuoi riequilibrare e la soglia sotto cui non intervenire.
4. Premi "Calcola le nuove rate".

### 3. Applica
1. Imposta le nuove rate nel PAC del tuo broker: il calcolatore non si collega al broker.
2. Alla fine dei mesi indicati, ripristina le rate originali.
3. Se i mercati si sono mossi molto, ripeti il calcolo.

### 4. Salva il portafoglio (facoltativo)
1. Scrivi nome utente e password (almeno 8 caratteri), ripeti la password e premi "Crea account".
2. Dai un nome al portafoglio e premi "Salva portafoglio".
3. La volta successiva premi "Accedi" e sceglilo dall'elenco.
4. "Salva in cartella" crea un file cifrato di riserva; si ricarica con lo stesso nome utente e password.

**La password non si può recuperare.**

## Domande frequenti
**Si può ribilanciare un PAC senza vendere?** Sì, indirizzando le nuove rate verso gli strumenti sottopesati. Se lo scostamento è grande rispetto alla rata servono più mesi, e il calcolatore dice quanti.

**Un ETF con peso originale 0% può uscire dal portafoglio senza venderlo?** No: non riceve nuovi acquisti e, a prezzi costanti, il suo peso diminuisce.

**Dove finiscono i miei dati?** Restano sul tuo dispositivo, cifrati con la tua password. Il nome utente non è cifrato. Chi usa lo stesso browser può cancellarli; altre pagine con la stessa origine (per esempio altri siti sotto lo stesso `utente.github.io`) possono leggere il testo cifrato o cancellarlo.

## Catalogo degli strumenti
`scripts/genera_catalogo.py` scarica i file ufficiali [ESMA FIRDS](https://registers.esma.europa.eu/publication/searchRegister?core=esma_registers_firds_files) e scrive `catalogo.js`:
- tutti gli ETF (codice CFI `CE…`) delle sedi di negoziazione UE;
- gli strumenti quotati su ETFplus di Borsa Italiana (MIC `ETFP`), quindi anche ETC ed ETN.

Lo script legge i file ESMA delle classi C, D ed E (prima lettera del codice CFI).

Il catalogo contiene solo ISIN, nome e tipo. I dati ESMA sono filtrati e riorganizzati da questo progetto; ESMA non lo approva né lo garantisce ([note legali](https://registers.esma.europa.eu/publication/legalNoticePage)). Il file presente nel repository è già popolato e la pagina mostra la data dei dati. Non si aggiorna in automatico: si avvia a mano il workflow "Aggiorna catalogo ETF" (scheda Actions).

Se il download fallisce, i numeri sono troppo bassi, o il totale, gli ETF o gli ETC/ETN calano di oltre il 20%, lo script non modifica il catalogo.

## Come calcola
- V = valore attuale, R = rata mensile, n = mesi, tᵢ = peso originale, cᵢ = peso attuale.
- Acquisto necessario per strumento: tᵢ × (V + n × R) − cᵢ × V.
- Se un valore è negativo, quello strumento riceve 0 e il budget è ripartito fra gli altri, minimizzando la somma dei quadrati degli scostamenti in euro.
- Mesi minimi per il ritorno esatto: V × (massimo di cᵢ/tᵢ − 1) / R, arrotondato per eccesso.

## Limiti
Prezzi costanti; niente commissioni, minimi d'ordine, quote intere o imposte. Dell'ISIN si controllano forma e cifra finale, non l'esistenza dello strumento. Il catalogo non comprende strumenti quotati solo fuori dall'UE. Strumento didattico, non è consulenza finanziaria.

## Test
`node --test` e `python3 -m unittest discover -s tests`

## Licenza
MIT
