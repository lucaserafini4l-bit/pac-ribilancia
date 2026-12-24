"""Test di scripts/genera_catalogo.py. Nessuna chiamata di rete: apri è sempre finto."""
import contextlib
import datetime
import http.client
import importlib.util
import io
import json
import pathlib
import re
import runpy
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from unittest import mock
from xml.sax.saxutils import escape

sys.dont_write_bytecode = True
RADICE = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = RADICE / 'scripts' / 'genera_catalogo.py'
_spec = importlib.util.spec_from_file_location('genera_catalogo', SCRIPT)
G = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(G)

OGGI = datetime.date(2026, 12, 24)
# Le eccezioni che lo script, da riga di comando, traduce in "Catalogo non aggiornato".
GESTITE = (G.Errore, OSError, http.client.HTTPException, ValueError, KeyError, TypeError,
           zipfile.BadZipFile, ET.ParseError)


def cifra_di_controllo(corpo):
    """Implementazione di riferimento, indipendente da quella dello script."""
    cifre = ''.join(str(int(c, 36)) for c in corpo)
    somma = 0
    for i, c in enumerate(reversed(cifre)):
        n = int(c) * (2 if i % 2 == 0 else 1)
        somma += n // 10 + n % 10
    return str((10 - somma % 10) % 10)


def isin(n, paese='IE'):
    corpo = f'{paese}{n:09d}'
    return corpo + cifra_di_controllo(corpo)


def record(codice, nome='Fondo di prova', cfi='CEOGES', mic='XETA', fine=None):
    termine = f'<TermntnDt>{fine}</TermntnDt>' if fine else ''
    return ('<RefData><FinInstrmGnlAttrbts>'
            f'<Id>{codice}</Id><FullNm>{escape(nome)}</FullNm><ShrtNm>BREVE</ShrtNm>'
            f'<ClssfctnTp>{cfi}</ClssfctnTp><NtnlCcy>EUR</NtnlCcy></FinInstrmGnlAttrbts>'
            '<Issr>529900T8BM49AURSDO55</Issr>'
            f'<TradgVnRltdAttrbts><Id>{mic}</Id><IssrReq>true</IssrReq>'
            f'<FrstTradDt>2020-01-01T00:00:00Z</FrstTradDt>{termine}</TradgVnRltdAttrbts>'
            '<TechAttrbts><RlvntCmptntAuthrty>IT</RlvntCmptntAuthrty></TechAttrbts></RefData>')


def documento(records):
    return ('<?xml version="1.0" encoding="UTF-8"?>'
            '<BizData xmlns="urn:iso:std:iso:20022:tech:xsd:head.003.001.01">'
            '<Hdr><AppHdr xmlns="urn:iso:std:iso:20022:tech:xsd:head.001.001.01">'
            '<BizMsgIdr>prova</BizMsgIdr></AppHdr></Hdr>'
            '<Pyld><Document xmlns="urn:iso:std:iso:20022:tech:xsd:auth.017.001.02">'
            '<FinInstrmRptgRefDataRpt><RptHdr><RptgNtty><NtlCmptntAuthrty>EU</NtlCmptntAuthrty>'
            '</RptgNtty></RptHdr>' + ''.join(records) +
            '</FinInstrmRptgRefDataRpt></Document></Pyld></BizData>').encode('utf-8')


def zippa(*contenuti, estensione='xml', compressione=zipfile.ZIP_DEFLATED):
    flusso = io.BytesIO()
    with zipfile.ZipFile(flusso, 'w', compressione) as z:
        for i, c in enumerate(contenuti):
            z.writestr(f'file{i}.{estensione}', c)
    return flusso.getvalue()


class Esma:
    """apri finto: indice Solr paginato e file ZIP."""

    def __init__(self):
        self.documenti, self.file, self.richieste = [], {}, []

    def aggiungi(self, lettera, records=(), data='20261219', parte=1, totale=1,
                 url=None, contenuto=None, nome=None):
        nome = nome or f'FULINS_{lettera}_{data}_{parte:02d}of{totale:02d}.zip'
        url = url or f'https://firds.esma.europa.eu/firds/{nome}'
        self.documenti.append({'file_name': nome, 'download_link': url, 'file_type': 'FULINS',
                               'publication_date': f'{data[:4]}-{data[4:6]}-{data[6:]}T00:00:00Z'})
        self.file[url] = zippa(documento(records)) if contenuto is None else contenuto
        return url

    def __call__(self, url):
        self.richieste.append(url)
        if url.startswith(G.INDICE + '?'):
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            inizio, righe = int(q['start'][0]), int(q['rows'][0])
            corpo = {'response': {'numFound': len(self.documenti), 'start': inizio,
                                  'docs': self.documenti[inizio:inizio + righe]}}
            return io.BytesIO(json.dumps(corpo).encode())
        dati = self.file[url]
        if isinstance(dati, BaseException):
            raise dati
        return io.BytesIO(dati)

    def scaricati(self):
        return [u.rsplit('/', 1)[-1] for u in self.richieste if not u.startswith(G.INDICE)]


def base():
    """Una pubblicazione completa e piccola: un record per lettera."""
    e = Esma()
    e.aggiungi('C', [record(isin(1), 'ETF uno', 'CEOGES', 'ETFP')])
    e.aggiungi('D', [record(isin(2), 'ETC due', 'DEEEGR', 'ETFP')])
    e.aggiungi('E', [record(isin(3), 'Altro tre', 'ESVUFR', 'ETFP')])
    return e


def catalogo_finto(etf, etc=0, altro=0):
    tipi = ['E'] * etf + ['P'] * etc + ['A'] * altro
    dati = [[isin(i), f'Vecchio {i}', t, 1] for i, t in enumerate(tipi)]
    corpo = json.dumps({'aggiornato': '2026-11-28', 'fonte': 'ESMA FIRDS', 'dati': dati},
                       separators=(',', ':'))
    return f'// Generato\nwindow.CATALOGO={corpo};\n'.encode('ascii')


def leggi_catalogo(percorso):
    righe = percorso.read_text(encoding='ascii').splitlines()
    assert len(righe) == 2 and righe[0].startswith('//'), righe[:1]
    assert righe[1].startswith('window.CATALOGO=') and righe[1].endswith(';')
    return json.loads(righe[1][len('window.CATALOGO='):-1])


class Base(unittest.TestCase):
    SOGLIE_RIDOTTE = True

    def setUp(self):
        cartella = tempfile.TemporaryDirectory()
        self.addCleanup(cartella.cleanup)
        self.cartella = pathlib.Path(cartella.name)
        self.uscita = self.cartella / 'catalogo.js'
        self.applica(mock.patch.object(socket.socket, 'connect',
                                       side_effect=AssertionError('chiamata di rete nei test')))
        if self.SOGLIE_RIDOTTE:
            self.applica(mock.patch.object(G, 'MINIMO_TOTALE', 1))
            self.applica(mock.patch.object(G, 'MINIMO_ITALIA', 0))
            self.applica(mock.patch.object(G, 'MINIMO_ITALIA_NON_ETF', 0))

    def applica(self, patch):
        patch.start()
        self.addCleanup(patch.stop)

    def genera(self, esma):
        with contextlib.redirect_stdout(io.StringIO()):
            return G.genera(str(self.uscita), OGGI, esma)

    def righe(self, esma):
        self.genera(esma)
        return {r[0]: r[1:] for r in leggi_catalogo(self.uscita)['dati']}

    def intatto(self, esma, eccezioni=GESTITE, precedente=None, senza_tmp=True):
        precedente = catalogo_finto(1) if precedente is None else precedente
        self.uscita.write_bytes(precedente)
        with self.assertRaises(eccezioni):
            self.genera(esma)
        self.assertEqual(self.uscita.read_bytes(), precedente, 'catalogo modificato')
        if senza_tmp:
            self.assertEqual([p.name for p in self.cartella.iterdir()], ['catalogo.js'])


class Riferimento(unittest.TestCase):
    def test_isin_di_prova_e_validazione_dello_script(self):
        for vero in ('IE00B4L5Y983', 'US0378331005', 'DE0007164600', 'AU0000XVGZA3'):
            self.assertEqual(cifra_di_controllo(vero[:-1]), vero[-1])
            self.assertTrue(G.isin_valido(vero))
            for d in '0123456789':
                self.assertEqual(G.isin_valido(vero[:-1] + d), d == vero[-1])
        for errato in ('', 'ie00b4l5y983', 'IE00B4L5Y98', 'IE00B4L5Y9833', '1E00B4L5Y983',
                       ' IE00B4L5Y983', 'IE00B4L5Y983\n'):
            self.assertFalse(G.isin_valido(errato), repr(errato))


class IndiceEScelta(Base):
    def test_interroga_gli_ultimi_giorni_e_legge_tutte_le_pagine(self):
        e = Esma()
        for i in range(250):  # riempitivo: i file veri finiscono in terza pagina
            e.aggiungi('X', nome=f'DLTINS_20261220_{i:03d}of250.zip', contenuto=b'')
        vero = base()
        e.documenti += vero.documenti
        e.file.update(vero.file)
        self.assertEqual(len(self.righe(e)), 3)
        indice = [u for u in e.richieste if u.startswith(G.INDICE)]
        parametri = [urllib.parse.parse_qs(urllib.parse.urlsplit(u).query) for u in indice]
        self.assertEqual([p['start'][0] for p in parametri], ['0', '100', '200'])
        self.assertEqual({p['wt'][0] for p in parametri}, {'json'})
        finestra = re.fullmatch(r'publication_date:\[(\S{10})T\S+ TO (\S{10})T23:59:59Z\]',
                                parametri[0]['fq'][0])
        self.assertIsNotNone(finestra, parametri[0]['fq'][0])
        inizio, fine = (datetime.date.fromisoformat(g) for g in finestra.groups())
        self.assertEqual(fine, OGGI)
        # Le FULINS sono settimanali: servono almeno 8 giorni per trovarne sempre una completa.
        self.assertTrue(8 <= (fine - inizio).days <= 31, (fine - inizio).days)
        self.assertEqual(len(e.scaricati()), 3)

    def test_prende_solo_l_ultima_pubblicazione(self):
        e = base()
        for lettera in 'CDE':
            e.aggiungi(lettera, [record(isin(99), 'Vecchio', mic='ETFP')], data='20261212')
        self.assertNotIn(isin(99), self.righe(e))
        self.assertTrue(all('20261219' in n for n in e.scaricati()), e.scaricati())

    def test_pubblicazione_recente_incompleta_usa_la_precedente_completa(self):
        e = base()
        e.documenti = [d for d in e.documenti if not d['file_name'].startswith('FULINS_D')]
        e.aggiungi('D', [record(isin(10), mic='ETFP')], data='20261219', parte=1, totale=3)
        e.aggiungi('D', [record(isin(11), mic='ETFP')], data='20261219', parte=3, totale=3)
        e.aggiungi('D', [record(isin(12), mic='ETFP')], data='20261212', parte=2, totale=2)
        e.aggiungi('D', [record(isin(13), mic='ETFP')], data='20261212', parte=1, totale=2)
        righe = self.righe(e)
        self.assertEqual(set(righe), {isin(1), isin(3), isin(12), isin(13)})
        self.assertEqual(leggi_catalogo(self.uscita)['aggiornato'], '2026-12-12')

    def test_scarica_tutte_le_parti(self):
        e = base()
        e.documenti = [d for d in e.documenti if not d['file_name'].startswith('FULINS_D')]
        for parte in (3, 1, 4, 2):
            e.aggiungi('D', [record(isin(20 + parte), mic='ETFP')], parte=parte, totale=4)
        righe = self.righe(e)
        self.assertEqual(set(righe), {isin(1), isin(3)} | {isin(20 + p) for p in range(1, 5)})

    def test_tutti_gli_xml_di_uno_zip(self):
        e = base()
        e.file[e.documenti[0]['download_link']] = zippa(
            documento([record(isin(30), mic='ETFP')]), documento([record(isin(31), mic='ETFP')]))
        self.assertLessEqual({isin(30), isin(31)}, set(self.righe(e)))

    def test_zip_oltre_1_mib_letto_per_intero_anche_a_blocchi_corti(self):
        records = [record(isin(1000 + i), f'Fondo {i} ' + 'x' * 300, mic='ETFP') for i in range(2500)]
        grande = zippa(documento(records), compressione=zipfile.ZIP_STORED)
        self.assertGreater(len(grande), 1 << 20)

        class ACorto(io.BytesIO):
            def read(self, n=-1):  # come una rete lenta: meno byte di quelli chiesti
                return super().read(min(n, 50_000) if n is not None and n >= 0 else n)

        for tipo in (io.BytesIO, ACorto):
            with self.subTest(tipo.__name__):
                e = base()
                e.file[e.documenti[0]['download_link']] = grande

                def apri(url, e=e, tipo=tipo):
                    risposta = e(url)
                    return risposta if url.startswith(G.INDICE) else tipo(risposta.getvalue())

                self.assertEqual(len(self.genera(apri)), 2502)

    def test_ignora_altre_lettere_e_altri_tipi_di_file(self):
        e = base()
        e.aggiungi('F', [record(isin(40), mic='ETFP')])
        e.aggiungi('O', [record(isin(41), mic='ETFP')])
        e.aggiungi('C', nome='DLTINS_20261220_01of01.zip')
        e.aggiungi('C', nome='FULCAN_20261220_01of01.zip')
        self.assertEqual(set(self.righe(e)), {isin(1), isin(2), isin(3)})
        self.assertEqual(len(e.scaricati()), 3)

    def test_manca_una_lettera_nessuna_modifica(self):
        for lettera in 'CDE':
            with self.subTest(lettera=lettera):
                e = base()
                e.documenti = [d for d in e.documenti
                               if not d['file_name'].startswith(f'FULINS_{lettera}')]
                self.intatto(e, G.Errore)

    def test_indice_vuoto(self):
        self.intatto(Esma(), G.Errore)


class IndirizziDiDownload(Base):
    def test_accetta_solo_https_dal_server_esma(self):
        for url in ('http://firds.esma.europa.eu/firds/x.zip',
                    'https://esempio.invalid/x.zip',
                    'https://firds.esma.europa.eu.esempio.invalid/x.zip',
                    'https://firds.esma.europa.eu@esempio.invalid/x.zip',
                    'https://sub.firds.esma.europa.eu/x.zip',
                    'ftp://firds.esma.europa.eu/x.zip',
                    'file:///etc/passwd',
                    '//firds.esma.europa.eu/x.zip'):
            with self.subTest(url=url):
                e = base()
                e.documenti[-1]['download_link'] = url
                e.file[url] = zippa(documento([record(isin(50), mic='ETFP')]))
                self.intatto(e, G.Errore)
                self.assertNotIn(url, e.richieste)


class FiltroERighe(Base):
    def con(self, *records):
        e = base()
        e.file[e.documenti[0]['download_link']] = zippa(documento(records))
        return e

    def test_tiene_gli_etf_ovunque_e_tutto_etfplus(self):
        righe = self.righe(self.con(
            record(isin(101), cfi='CEOGES', mic='XETA'),
            record(isin(102), cfi='CEOIBS', mic='ETFP'),
            record(isin(103), cfi='DEEEGR', mic='ETFP'),
            record(isin(104), cfi='ESVUFR', mic='ETFP'),
            record(isin(105), cfi='DBFUFR', mic='XETA'),
            record(isin(106), cfi='ESVUFR', mic='XAMS'),
            record(isin(107), cfi='CIOGEU', mic='XPAR')))
        self.assertEqual({k: v[1:] for k, v in righe.items() if k not in (isin(2), isin(3))},
                         {isin(101): ['E', 0], isin(102): ['E', 1],
                          isin(103): ['P', 1], isin(104): ['A', 1]})

    def test_scarta_i_terminati(self):
        righe = self.righe(self.con(
            record(isin(111), fine='2026-12-23T23:59:59Z'),
            record(isin(112), fine='2019-01-01T00:00:00Z'),
            record(isin(113), fine='2027-06-30T00:00:00Z'),
            record(isin(114))))
        self.assertNotIn(isin(111), righe)
        self.assertNotIn(isin(112), righe)
        self.assertIn(isin(113), righe)
        self.assertIn(isin(114), righe)

    def test_chi_termina_oggi_resta_incluso(self):
        righe = self.righe(self.con(
            record(isin(115), fine='2026-12-24T00:00:00Z'),
            record(isin(116), fine='2026-12-24T23:59:59Z'),
            record(isin(117), fine='2026-12-24'),
            record(isin(118), fine='2026-12-23T23:59:59Z')))
        self.assertLessEqual({isin(115), isin(116), isin(117)}, set(righe))
        self.assertNotIn(isin(118), righe)

    def test_terminato_su_etfplus_ma_attivo_altrove(self):
        righe = self.righe(self.con(
            record(isin(120), 'Nome ETFP', mic='ETFP', fine='2025-01-01T00:00:00Z'),
            record(isin(120), 'Nome Xetra', mic='XETA')))
        self.assertEqual(righe[isin(120)], ['Nome Xetra', 'E', 0])

    def test_scarta_isin_non_validi_e_nomi_vuoti(self):
        buono = isin(130)
        errato = buono[:-1] + str((int(buono[-1]) + 1) % 10)
        righe = self.righe(self.con(
            record(errato), record(isin(131).lower()), record(''), record('ABC'),
            record(isin(132), nome=''), record(isin(133), nome='   ')))
        self.assertEqual(set(righe), {isin(2), isin(3)})

    def test_una_riga_per_isin_in_ordine(self):
        e = base()
        e.file[e.documenti[0]['download_link']] = zippa(documento(
            [record(isin(n), mic=m) for n in (9, 4, 7) for m in ('XETA', 'XAMS', 'ETFP')]))
        e.file[e.documenti[2]['download_link']] = zippa(documento(
            [record(isin(4), cfi='ESVUFR', mic='ETFP')]))
        self.genera(e)
        codici = [r[0] for r in leggi_catalogo(self.uscita)['dati']]
        self.assertEqual(codici, sorted(set(codici)))
        riga = next(r for r in leggi_catalogo(self.uscita)['dati'] if r[0] == isin(4))
        self.assertEqual(riga[2:], ['E', 1], 'basta un record CE per essere ETF')

    def test_nome_preso_dalla_sede_con_priorita(self):
        sedi = ['AAAA', 'ETFP', 'XETA', 'XAMS', 'XPAR', 'ZZZZ']
        casi = {1: 'ETFP', 2: 'XETA', 3: 'XAMS', 4: 'XPAR'}
        records = []
        for k, attesa in casi.items():
            escluse = ['ETFP', 'XETA', 'XAMS', 'XPAR'][:k - 1]
            records += [record(isin(140 + k), f'Nome {m}', mic=m) for m in sedi if m not in escluse]
        righe = self.righe(self.con(*records))
        for k, attesa in casi.items():
            self.assertEqual(righe[isin(140 + k)][0], f'Nome {attesa}')

    def test_nomi_ripuliti_e_conservati_in_un_file_ascii(self):
        nome = 'Société "Générale" & <Co> </script> € \u2028fine\\'
        righe = self.righe(self.con(record(isin(150), nome=f'  {nome}\n\t  ETF ')))
        self.assertEqual(righe[isin(150)][0], ' '.join(f'{nome} ETF'.split()))
        self.assertTrue(self.uscita.read_bytes().isascii())


class FormatoDelFile(Base):
    def test_struttura_e_nessun_file_provvisorio(self):
        restituite = self.genera(base())
        catalogo = leggi_catalogo(self.uscita)
        self.assertEqual(set(catalogo), {'aggiornato', 'fonte', 'dati'})
        self.assertEqual(catalogo['aggiornato'], '2026-12-19')
        self.assertEqual(catalogo['fonte'], 'ESMA FIRDS')
        self.assertEqual(catalogo['dati'], restituite)
        for riga in catalogo['dati']:
            self.assertEqual(len(riga), 4)
            self.assertIn(riga[2], ('E', 'P', 'A'))
            self.assertIn(riga[3], (0, 1))
        self.assertEqual([p.name for p in self.cartella.iterdir()], ['catalogo.js'])

    def test_data_del_catalogo_e_la_piu_vecchia(self):
        e = base()
        e.documenti = [d for d in e.documenti if not d['file_name'].startswith('FULINS_D')]
        e.aggiungi('D', [record(isin(2), mic='ETFP')], data='20261212')
        self.genera(e)
        self.assertEqual(leggi_catalogo(self.uscita)['aggiornato'], '2026-12-12')

    @unittest.skipUnless(shutil.which('node'), 'node non disponibile')
    def test_il_sito_legge_e_cerca_nel_file_generato(self):
        e = base()
        e.file[e.documenti[0]['download_link']] = zippa(documento(
            [record(isin(1), 'Société Générale ETF', mic='ETFP')]))
        self.genera(e)
        codice = ('const vm=require("vm"),fs=require("fs"),window={};'
                  'vm.runInNewContext(fs.readFileSync(process.argv[1],"utf8"),{window});'
                  'const PAC=require(process.argv[2]);'
                  'process.stdout.write(JSON.stringify('
                  'PAC.cercaStrumenti(window.CATALOGO.dati,"societe generale")));')
        uscita = subprocess.run(['node', '-e', codice, str(self.uscita), str(RADICE / 'core.js')],
                                capture_output=True, check=True, timeout=60).stdout
        self.assertEqual(json.loads(uscita),
                         {'trovati': [[isin(1), 'Société Générale ETF', 'E', 1]], 'totale': 1})


class GuastiNonToccanoIlCatalogo(Base):
    def rotto(self, contenuto, indice=1):
        e = base()
        e.file[e.documenti[indice]['download_link']] = contenuto
        return e

    def test_indice_irraggiungibile_o_illeggibile(self):
        def giu(url):
            raise urllib.error.URLError('rete assente')
        self.intatto(giu)
        for corpo in (b'<html>manutenzione</html>', b'', b'{"errore": 1}', b'{"response": {}}'):
            with self.subTest(corpo=corpo):
                self.intatto(lambda url, c=corpo: io.BytesIO(c))

    def test_download_o_archivio_guasto(self):
        buono = zippa(documento([record(isin(1), mic='ETFP')]))
        casi = {
            'errore di rete': urllib.error.URLError('interrotto'),
            'timeout': TimeoutError(),
            'non è uno zip': b'<html>errore</html>',
            'vuoto': b'',
            'zip troncato': buono[:len(buono) // 2],
            'zip senza xml': zippa(b'ciao', estensione='txt'),
            'xml troncato': zippa(documento([record(isin(1), mic='ETFP')])[:-40]),
            'non xml': zippa(b'questo non e xml'),
        }
        for nome, contenuto in casi.items():
            for indice in (0, 2):
                with self.subTest(caso=nome, file=indice):
                    self.intatto(self.rotto(contenuto, indice))

    def test_risposta_http_interrotta(self):
        self.intatto(self.rotto(http.client.IncompleteRead(b'')))

    def test_errore_nella_sostituzione_del_file(self):
        with mock.patch.object(G.os, 'replace', side_effect=OSError('disco pieno')):
            self.intatto(base(), OSError, senza_tmp=False)

    def test_nessun_file_creato_se_non_esisteva(self):
        with self.assertRaises(GESTITE):
            self.genera(self.rotto(b'rotto'))
        self.assertFalse(self.uscita.exists())


class SoglieDiSicurezza(Base):
    SOGLIE_RIDOTTE = False

    def quanti(self, etf_italia, etf_estero, etc_italia, altro_italia=0):
        gruppi = {'C': [('CEOGES', 'ETFP', etf_italia), ('CEOGES', 'XETA', etf_estero)],
                  'D': [('DEEEGR', 'ETFP', etc_italia)],
                  'E': [('ESVUFR', 'ETFP', altro_italia)]}
        e, n = Esma(), 0
        for lettera, parti in gruppi.items():
            records = []
            for cfi, mic, quanti in parti:
                records += [record(isin(i), cfi=cfi, mic=mic) for i in range(n, n + quanti)]
                n += quanti
            e.aggiungi(lettera, records)
        return e

    def test_minimi_esatti_accettati(self):
        # 2000 in tutto, 1500 su ETFplus, di cui 200 non ETF (ETC/ETN e altro).
        self.assertEqual(len(self.genera(self.quanti(1300, 500, 200))), 2000)
        self.uscita.unlink()  # altrimenti il dimezzamento degli ETC/ETN sarebbe un calo anomalo
        self.assertEqual(len(self.genera(self.quanti(1300, 500, 100, 100))), 2000)

    def test_sotto_i_minimi_nessuna_modifica(self):
        casi = {'totale 1999': (1300, 499, 200), 'ETFplus 1499': (1299, 501, 200),
                'non ETF 199': (1301, 500, 199), 'nessun non ETF': (3000, 0, 0),
                'vuoto': (0, 0, 0)}
        for nome, numeri in casi.items():
            with self.subTest(nome):
                self.intatto(self.quanti(*numeri), G.Errore)

    def test_calo_del_totale(self):
        # ETF ed ETC/ETN restano entro il 20%: cala solo il totale (mancano gli "altri").
        self.uscita.write_bytes(catalogo_finto(2000, 300, 200))
        self.assertEqual(len(self.genera(self.quanti(1300, 400, 300))), 2000)
        self.intatto(self.quanti(1300, 400, 300), G.Errore, precedente=catalogo_finto(2000, 300, 201))

    def test_calo_degli_etf(self):
        precedente = catalogo_finto(2000, 300)
        self.intatto(self.quanti(1300, 299, 700), G.Errore, precedente=precedente)
        self.uscita.write_bytes(precedente)
        self.assertEqual(len(self.genera(self.quanti(1300, 300, 700))), 2300)

    def test_calo_di_etc_ed_etn(self):
        precedente = catalogo_finto(2000, 500)
        self.intatto(self.quanti(1300, 900, 399), G.Errore, precedente=precedente)
        self.uscita.write_bytes(precedente)
        self.assertEqual(len(self.genera(self.quanti(1300, 900, 400))), 2600)

    def test_riconosce_il_catalogo_scritto_dallo_script(self):
        self.genera(self.quanti(1600, 700, 300))
        primo = self.uscita.read_bytes()
        self.intatto(self.quanti(1300, 400, 300), G.Errore, precedente=primo)

    def test_il_segnaposto_del_progetto_non_blocca_la_prima_generazione(self):
        for segnaposto in ('window.CATALOGO = null;', 'window.CATALOGO=null;'):
            with self.subTest(segnaposto):
                self.uscita.write_text(f'// Segnaposto\n{segnaposto}\n', encoding='utf-8')
                self.assertEqual(G.righe_precedenti(str(self.uscita)), [])
                self.assertEqual(len(self.genera(self.quanti(1300, 500, 200))), 2000)

    def test_righe_precedenti(self):
        self.assertEqual(G.righe_precedenti(str(self.uscita)), [])
        self.uscita.write_bytes(catalogo_finto(2, 1))
        self.assertEqual([r[2] for r in G.righe_precedenti(str(self.uscita))], ['E', 'E', 'P'])

    def test_catalogo_precedente_non_riconosciuto_non_viene_sovrascritto(self):
        casi = (b'', b'// solo un commento\n', b'<<<<<<< conflitto\n',
                b'window.CATALOGO = {"dati":[]};\n',  # riformattato: il controllo del calo salterebbe
                b'window.CATALOGO={"dati":[\n', b'window.CATALOGO={};\n',
                b'window.CATALOGO=[1];\n', b'window.CATALOGO={"dati":null};\n')
        for guasto in casi:
            with self.subTest(guasto=guasto):
                self.intatto(self.quanti(1300, 500, 200), precedente=guasto)


class Risposta(io.BytesIO):
    """Come la risposta di urlopen: contenuto e indirizzo finale."""

    def __init__(self, url, dati=b''):
        super().__init__(dati)
        self.url = url

    def geturl(self):
        return self.url


class DownloadERigaDiComando(Base):
    URL = 'https://firds.esma.europa.eu/x.zip'

    def test_riprova_e_poi_riesce(self):
        risposta = Risposta(self.URL)
        with mock.patch.object(urllib.request, 'urlopen',
                               side_effect=[OSError(), OSError(), risposta]) as apri, \
                mock.patch.object(G.time, 'sleep'):
            self.assertIs(G.apri_url(self.URL), risposta)
        self.assertEqual(apri.call_count, 3)
        richiesta = apri.call_args.args[0]
        self.assertNotIn('@', richiesta.get_header('User-agent'), 'nessun dato personale')
        self.assertTrue(apri.call_args.kwargs.get('timeout'))

    def test_accetta_l_indirizzo_finale_sui_due_server_esma(self):
        for finale in (G.INDICE + '?q=*', 'https://firds.esma.europa.eu/firds/altro.zip'):
            risposta = Risposta(finale)
            with mock.patch.object(urllib.request, 'urlopen', return_value=risposta):
                self.assertIs(G.apri_url(self.URL), risposta)
            self.assertFalse(risposta.closed)

    def test_rifiuta_i_reindirizzamenti_altrove_o_senza_https(self):
        for finale in ('http://firds.esma.europa.eu/x.zip', 'https://esempio.invalid/x.zip',
                       'https://www.esma.europa.eu/x.zip',
                       'https://firds.esma.europa.eu.esempio.invalid/x.zip',
                       'https://firds.esma.europa.eu@esempio.invalid/x.zip',
                       'ftp://firds.esma.europa.eu/x.zip'):
            with self.subTest(finale=finale):
                risposta = Risposta(finale)
                with mock.patch.object(urllib.request, 'urlopen', return_value=risposta) as apri, \
                        mock.patch.object(G.time, 'sleep'):
                    with self.assertRaises(G.Errore):
                        G.apri_url(self.URL)
                self.assertEqual(apri.call_count, 1)
                self.assertTrue(risposta.closed)

    def test_un_download_reindirizzato_non_tocca_il_catalogo(self):
        e = base()

        def urlopen(richiesta, timeout):
            url = richiesta.full_url
            finale = url if url.startswith(G.INDICE) else 'https://esempio.invalid/x.zip'
            return Risposta(finale, e(url).getvalue())

        with mock.patch.object(urllib.request, 'urlopen', urlopen):
            self.intatto(G.apri_url, G.Errore)

    def test_si_arrende_dopo_tre_tentativi(self):
        with mock.patch.object(urllib.request, 'urlopen', side_effect=OSError('giù')) as apri, \
                mock.patch.object(G.time, 'sleep'):
            with self.assertRaises(OSError):
                G.apri_url('https://firds.esma.europa.eu/x.zip')
        self.assertEqual(apri.call_count, 3)

    def test_da_riga_di_comando_un_errore_esce_con_messaggio(self):
        # Copia in una cartella temporanea: lo script scrive accanto a se stesso.
        (self.cartella / 'scripts').mkdir()
        copia = self.cartella / 'scripts' / 'genera_catalogo.py'
        shutil.copy(SCRIPT, copia)
        precedente = catalogo_finto(3)
        self.uscita.write_bytes(precedente)
        for guasto in (OSError('rete assente'), http.client.IncompleteRead(b''),
                       http.client.BadStatusLine('x')):
            with self.subTest(guasto=type(guasto).__name__), \
                    mock.patch.object(urllib.request, 'urlopen', side_effect=guasto), \
                    mock.patch('time.sleep'):
                with self.assertRaises(SystemExit) as uscita:
                    runpy.run_path(str(copia), run_name='__main__')
                self.assertIn('Catalogo non aggiornato', str(uscita.exception.code))
                self.assertEqual(self.uscita.read_bytes(), precedente)


    def test_da_riga_di_comando_anche_un_type_error_esce_con_messaggio(self):
        (self.cartella / 'scripts').mkdir()
        copia = self.cartella / 'scripts' / 'genera_catalogo.py'
        shutil.copy(SCRIPT, copia)
        precedente = b'window.CATALOGO=[1];\n'
        self.uscita.write_bytes(precedente)
        e = base()

        def urlopen(richiesta, timeout):
            return Risposta(richiesta.full_url, e(richiesta.full_url).getvalue())

        with mock.patch.object(urllib.request, 'urlopen', urlopen), \
                contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaises(SystemExit) as uscita:
                runpy.run_path(str(copia), run_name='__main__')
        self.assertIn('Catalogo non aggiornato', str(uscita.exception.code))
        self.assertEqual(self.uscita.read_bytes(), precedente)


def zip_corrotto():
    # Indice dello zip integro, dati compressi alterati (30 byte di intestazione + nome).
    b = bytearray(zippa(documento([record(isin(1), mic='ETFP')])))
    inizio = 30 + len('file0.xml')
    for i in range(inizio, inizio + 20):
        b[i] ^= 0xFF
    return bytes(b)


class GuastiDaRigaDiComando(Base):
    def esegui(self, urlopen):
        # Copia in una cartella temporanea: lo script scrive accanto a se stesso.
        (self.cartella / 'scripts').mkdir(exist_ok=True)
        copia = self.cartella / 'scripts' / 'genera_catalogo.py'
        shutil.copy(SCRIPT, copia)
        precedente = catalogo_finto(1)
        self.uscita.write_bytes(precedente)
        with mock.patch.object(urllib.request, 'urlopen', urlopen), mock.patch('time.sleep'), \
                contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaises(SystemExit) as uscita:
                runpy.run_path(str(copia), run_name='__main__')
        self.assertRegex(str(uscita.exception.code), r'^Catalogo non aggiornato: \w+: ')
        self.assertEqual(self.uscita.read_bytes(), precedente)
        self.assertEqual(sorted(p.name for p in self.cartella.iterdir()), ['catalogo.js', 'scripts'])

    def servi(self, esma):
        def urlopen(richiesta, timeout):
            return Risposta(richiesta.full_url, esma(richiesta.full_url).getvalue())
        return urlopen

    def test_zip_o_xml_guasti(self):
        casi = {'zip corrotto': zip_corrotto(),
                'non è uno zip': b'<html>errore</html>',
                'xml malformato': zippa(b'<a><b></a>'),
                'xml troncato': zippa(documento([record(isin(1))])[:-40])}
        for nome, contenuto in casi.items():
            with self.subTest(nome):
                e = base()
                e.file[e.documenti[1]['download_link']] = contenuto
                self.esegui(self.servi(e))

    def test_indice_non_json_o_con_struttura_inattesa(self):
        def risposta(docs, totale='1'):
            return f'{{"response": {{"numFound": {totale}, "docs": {docs}}}}}'.encode()
        casi = [b'', b'<html>manutenzione</html>', b'{"response":', b'[]', b'null',
                b'{"response": null}', risposta('null'), risposta('["x"]'), risposta('[null]'),
                risposta('{"a": 1}'), risposta('[]', '"1"'), risposta('[{"file_name": 5}]'),
                risposta('[{"file_name": "FULINS_C_20261219_01of01.zip"}]')]
        for corpo in casi:
            with self.subTest(corpo=corpo):
                self.esegui(lambda r, timeout, c=corpo: Risposta(r.full_url, c))

    def test_link_di_download_non_testuale(self):
        for valore in (5, None, ['x']):
            with self.subTest(valore=valore):
                e = base()
                e.documenti[0]['download_link'] = valore
                self.esegui(self.servi(e))


FLUSSO = RADICE / '.github' / 'workflows' / 'catalogo.yml'


@unittest.skipUnless(FLUSSO.exists(), 'workflow non presente')
class Workflow(unittest.TestCase):
    def setUp(self):
        self.tutto = FLUSSO.read_text(encoding='utf-8')
        self.righe = [r for r in self.tutto.splitlines() if not r.lstrip().startswith('#')]
        self.testo = '\n'.join(self.righe)

    def trigger(self):
        i = next(i for i, r in enumerate(self.righe) if re.match(r'''['"]?on['"]?\s*:''', r))
        in_linea = self.righe[i].split(':', 1)[1].split('#')[0].strip()
        if in_linea:
            return set(re.findall(r'[A-Za-z_]+', in_linea))
        nomi = set()
        for r in self.righe[i + 1:]:
            if r.strip() and not r.startswith(' '):
                break
            m = re.match(r'^  (?:- )?([A-Za-z_]+)\s*(?::|$)', r)
            if m:
                nomi.add(m[1])
        return nomi

    def test_solo_avvio_manuale_o_programmato(self):
        self.assertIn('workflow_dispatch', self.trigger())
        self.assertLessEqual(self.trigger(), {'workflow_dispatch', 'schedule'})

    def test_cadenza_al_massimo_mensile_anche_se_commentata(self):
        # Si leggono anche le righe commentate: è ciò che partirà togliendo il commento.
        crons = re.findall(r'''cron:[ \t]*['"]?([^'"#\n]+)''', self.tutto)
        self.assertTrue(crons, 'nessuna pianificazione, neppure commentata')
        for cron in crons:
            campi = cron.split()
            self.assertEqual(len(campi), 5, cron)
            minuto, ora, giorno, mese, settimana = campi
            self.assertTrue(minuto.isdigit() and ora.isdigit() and giorno.isdigit(), cron)
            self.assertRegex(mese, r'^(\*|\*/\d+|\d+(,\d+)*)$', cron)
            self.assertEqual(settimana, '*', cron)

    def test_permessi_limitati(self):
        blocco = re.search(r'^permissions:\n((?:  .*\n)+)', self.testo, re.M)
        self.assertIsNotNone(blocco)
        permessi = {r.split('#')[0].strip() for r in blocco[1].splitlines()}
        self.assertEqual(permessi, {'contents: write', 'pages: write'})
        self.assertNotIn('write-all', self.testo)
        dichiarazioni = [r for r in self.righe if re.search(r'\bpermissions\s*:', r)]
        self.assertEqual(dichiarazioni, ['permissions:'], 'nessun permesso a livello di job')

    def posizione(self, comando):
        trovate = [i for i, r in enumerate(self.righe) if comando in r.split(' #')[0]]
        self.assertEqual(len(trovate), 1, comando)
        return trovate[0]

    def test_genera_prova_salva_e_ripubblica_in_quest_ordine(self):
        ordine = [self.posizione(c) for c in ('python3 scripts/genera_catalogo.py', 'node --test',
                                              'git commit', 'git push', 'pages/builds')]
        self.assertEqual(ordine, sorted(ordine))
        # Se la generazione o i test falliscono, non si deve salvare nulla.
        self.assertNotIn('continue-on-error', self.testo)
        self.assertNotRegex(self.testo, r'(genera_catalogo\.py|node --test).*(\|\||;)')
        self.assertNotRegex(self.testo, r'\b(always|failure)\(\)')

    def test_salva_solo_il_catalogo(self):
        self.assertNotIn('git add', self.testo)
        commit = self.righe[self.posizione('git commit')].strip()
        self.assertTrue(commit.endswith('-- catalogo.js'), commit)


if __name__ == '__main__':
    unittest.main()
