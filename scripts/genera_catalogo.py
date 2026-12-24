#!/usr/bin/env python3
"""Genera catalogo.js dai file ufficiali ESMA FIRDS (FULINS).

Tiene gli ETF (codice CFI "CE...") di tutte le sedi UE e ogni strumento
quotato su ETFplus di Borsa Italiana (MIC ETFP), così include ETC ed ETN.
Se qualcosa non torna esce con errore e non tocca il catalogo esistente.

Istruzioni ESMA: documento ESMA65-8-5014 (download dei file FIRDS).
"""
import datetime
import json
import os
import re
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import zipfile
import xml.etree.ElementTree as ET

INDICE = 'https://registers.esma.europa.eu/solr/esma_registers_firds_files/select'
HOST_FILE = 'firds.esma.europa.eu'
HOST_AMMESSI = ('registers.esma.europa.eu', HOST_FILE)
LETTERE = ('C', 'D', 'E')  # prima lettera del CFI: fondi, titoli di debito, azioni
MIC_ITALIA = 'ETFP'
PRIORITA_NOME = ('ETFP', 'XETA', 'XAMS', 'XPAR')
# Soglie di sicurezza. ETFplus aveva 2.540 strumenti al 31/10/2026 (statistiche Borsa Italiana).
MINIMO_TOTALE = 2000
MINIMO_ITALIA = 1500
# ETC, ETN e altro su ETFplus (867 al 31/10/2026): se mancano, un file non è stato letto.
MINIMO_ITALIA_NON_ETF = 200
QUOTA_MINIMA_PRECEDENTE = 0.8
NOME_FILE = re.compile(r'^FULINS_([A-Z])_(\d{8})_(\d+)of(\d+)\.zip$')
PREFISSO = 'window.CATALOGO='


class Errore(Exception):
    pass


def apri_url(url, tentativi=3):
    richiesta = urllib.request.Request(url, headers={'User-Agent': 'pac-ribilancia (catalogo ETF)'})
    for n in range(tentativi):
        try:
            risposta = urllib.request.urlopen(richiesta, timeout=600)
            # urlopen segue i reindirizzamenti: si controlla anche l'indirizzo finale.
            finale = urllib.parse.urlparse(risposta.geturl())
            if finale.scheme != 'https' or finale.hostname not in HOST_AMMESSI:
                risposta.close()
                raise Errore(f'Reindirizzamento inatteso: {risposta.geturl()}')
            return risposta
        except OSError:
            if n == tentativi - 1:
                raise
            time.sleep(10 * (n + 1))


def isin_valido(codice):
    if not re.fullmatch(r'[A-Z]{2}[A-Z0-9]{9}[0-9]', codice):
        return False
    cifre = ''.join(str(int(c, 36)) for c in codice)
    somma = 0
    for i, c in enumerate(reversed(cifre)):
        n = int(c) * (2 if i % 2 else 1)
        somma += n - 9 if n > 9 else n
    return somma % 10 == 0


def elenco_file(oggi, apri):
    inizio = oggi - datetime.timedelta(days=15)
    filtro = f'publication_date:[{inizio.isoformat()}T00:00:00Z TO {oggi.isoformat()}T23:59:59Z]'
    documenti, partenza = [], 0
    while True:
        parametri = {'q': '*', 'fq': filtro, 'wt': 'json', 'start': partenza, 'rows': 100}
        with apri(INDICE + '?' + urllib.parse.urlencode(parametri)) as r:
            risposta = json.load(r)['response']
        documenti += risposta['docs']
        partenza += 100
        if partenza >= risposta['numFound']:
            return documenti


def scegli_file(documenti):
    """Per ogni lettera l'ultima pubblicazione con tutte le parti: (link, data più vecchia)."""
    gruppi = {}
    for d in documenti:
        m = NOME_FILE.match(d.get('file_name', ''))
        if not m or m[1] not in LETTERE:
            continue
        gruppo = gruppi.setdefault(m[1], {}).setdefault(m[2], {'totale': int(m[4]), 'parti': {}})
        gruppo['parti'][int(m[3])] = d['download_link']
    link, date = [], []
    for lettera in LETTERE:
        complete = [data for data, g in gruppi.get(lettera, {}).items()
                    if sorted(g['parti']) == list(range(1, g['totale'] + 1))]
        if not complete:
            raise Errore(f'Nessuna pubblicazione completa FULINS_{lettera} negli ultimi 15 giorni.')
        data = max(complete)
        link += [gruppi[lettera][data]['parti'][i] for i in sorted(gruppi[lettera][data]['parti'])]
        date.append(data)
    for url in link:
        u = urllib.parse.urlparse(url)
        if u.scheme != 'https' or u.hostname != HOST_FILE:
            raise Errore(f'Indirizzo di download inatteso: {url}')
    data = min(date)
    return link, f'{data[:4]}-{data[4:6]}-{data[6:]}'


def nome_tag(elemento):
    return elemento.tag.rsplit('}', 1)[-1]


def figlio(elemento, nome):
    if elemento is not None:
        for c in elemento:
            if nome_tag(c) == nome:
                return c
    return None


def testo(elemento, nome):
    c = figlio(elemento, nome)
    return (c.text or '').strip() if c is not None else ''


def leggi_xml(flusso, oggi, trovati):
    """Aggiunge a trovati: isin -> {'nomi': {mic: nome}, 'cfi': set()}."""
    pila = []
    for evento, elemento in ET.iterparse(flusso, events=('start', 'end')):
        if evento == 'start':
            pila.append(elemento)
            continue
        pila.pop()
        if nome_tag(elemento) != 'RefData':
            continue
        generali = figlio(elemento, 'FinInstrmGnlAttrbts')
        sede = figlio(elemento, 'TradgVnRltdAttrbts')
        cfi, mic = testo(generali, 'ClssfctnTp'), testo(sede, 'Id')
        fine = testo(sede, 'TermntnDt')[:10]
        if (cfi.startswith('CE') or mic == MIC_ITALIA) and not (fine and fine < oggi.isoformat()):
            isin = testo(generali, 'Id')
            nome = ' '.join(testo(generali, 'FullNm').split())
            if nome and isin_valido(isin):
                voce = trovati.setdefault(isin, {'nomi': {}, 'cfi': set()})
                voce['nomi'][mic] = nome
                voce['cfi'].add(cfi)
        # Libera la memoria: i file contengono centinaia di migliaia di record.
        if pila:
            pila[-1].remove(elemento)


def leggi_zip(url, oggi, trovati, apri):
    with tempfile.TemporaryFile() as temporaneo:
        with apri(url) as r:
            while blocco := r.read(1 << 20):
                temporaneo.write(blocco)
        with zipfile.ZipFile(temporaneo) as archivio:
            interni = [n for n in archivio.namelist() if n.lower().endswith('.xml')]
            if not interni:
                raise Errore(f'Nessun XML in {url}')
            for interno in interni:
                with archivio.open(interno) as flusso:
                    leggi_xml(flusso, oggi, trovati)


def componi(trovati):
    """[[isin, nome, tipo, su ETFplus]] con tipo E = ETF, P = ETC/ETN, A = altro."""
    righe = []
    for isin, voce in sorted(trovati.items()):
        nomi = voce['nomi']
        sede = next((m for m in PRIORITA_NOME if m in nomi), min(nomi))
        if any(c.startswith('CE') for c in voce['cfi']):
            tipo = 'E'
        elif any(c.startswith('D') for c in voce['cfi']):
            tipo = 'P'
        else:
            tipo = 'A'
        righe.append([isin, nomi[sede], tipo, 1 if MIC_ITALIA in nomi else 0])
    return righe


def righe_precedenti(percorso):
    """Righe del catalogo esistente; [] se manca o è il segnaposto."""
    try:
        with open(percorso, encoding='utf-8') as f:
            contenuto = f.read()
    except FileNotFoundError:
        return []
    for riga in contenuto.splitlines():
        if riga.startswith(PREFISSO):
            catalogo = json.loads(riga[len(PREFISSO):].rstrip(';'))
            return [] if catalogo is None else catalogo['dati']
    if re.search(r'^window\.CATALOGO\s*=\s*null;', contenuto, re.MULTILINE):
        return []
    raise Errore('Catalogo esistente non riconosciuto: controllalo prima di sostituirlo.')


def controlla(righe, precedenti):
    italia = sum(r[3] for r in righe)
    italia_non_etf = sum(r[3] for r in righe if r[2] != 'E')
    if len(righe) < MINIMO_TOTALE or italia < MINIMO_ITALIA or italia_non_etf < MINIMO_ITALIA_NON_ETF:
        raise Errore(f'Troppo pochi strumenti ({len(righe)}; su ETFplus {italia}, di cui non ETF '
                     f'{italia_non_etf}): formato ESMA cambiato o file mancante?')
    for tipo, nome in ((None, 'strumenti'), ('E', 'ETF'), ('P', 'ETC/ETN')):
        prima = sum(tipo in (None, r[2]) for r in precedenti)
        ora = sum(tipo in (None, r[2]) for r in righe)
        if ora < prima * QUOTA_MINIMA_PRECEDENTE:
            raise Errore(f'Calo anomalo: {ora} {nome} contro i {prima} precedenti.')


def genera(uscita, oggi, apri=apri_url):
    link, data = scegli_file(elenco_file(oggi, apri))
    trovati = {}
    for url in link:
        print('Leggo', url.rsplit('/', 1)[-1], flush=True)
        leggi_zip(url, oggi, trovati, apri)
    righe = componi(trovati)
    controlla(righe, righe_precedenti(uscita))
    # ensure_ascii: il file resta ASCII qualunque carattere contengano i nomi.
    dati = json.dumps({'aggiornato': data, 'fonte': 'ESMA FIRDS', 'dati': righe},
                      ensure_ascii=True, separators=(',', ':'))
    provvisorio = uscita + '.tmp'
    with open(provvisorio, 'w', encoding='ascii') as f:
        f.write('// Generato da scripts/genera_catalogo.py da dati ESMA FIRDS (filtrati). Non modificare a mano.\n')
        f.write(f'{PREFISSO}{dati};\n')
    os.replace(provvisorio, uscita)
    tipi = {t: sum(r[2] == t for r in righe) for t in 'EPA'}
    print(f"Catalogo del {data}: {len(righe)} strumenti (ETF {tipi['E']}, ETC/ETN {tipi['P']}, "
          f"altro {tipi['A']}; su ETFplus {sum(r[3] for r in righe)}).")
    return righe


if __name__ == '__main__':
    radice = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    try:
        genera(os.path.join(radice, 'catalogo.js'), datetime.date.today())
    except Exception as e:  # qualunque guasto: messaggio chiaro, catalogo invariato
        sys.exit(f'Catalogo non aggiornato: {type(e).__name__}: {e}')
