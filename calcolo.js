// CT Radar Fornitori — calcolo.js
// Funzioni PURE (niente pagina, niente database): calcolo del netto, sconti,
// arrotondamenti, codici, unità, testi. Si provano da sole con
// test/prova_calcolo.js (node).
//
// Il netto lo calcola SEMPRE il programma, mai l'AI:
//   netto = listino × (1 − sconto1) × (1 − sconto2) × (1 + rincaro) + extra
// Il database fa lo stesso conto (colonna netto_base): questo file serve per
// mostrare il prezzo nuovo PRIMA di salvarlo.

'use strict'

var RFC = (function () {

  // ── Arrotondamento decimale esatto ─────────────────────────────────────────
  // 3.525 in virgola mobile è 3.52499999…: toFixed(2) darebbe 3.52. Qui si
  // sposta la virgola con la notazione esponenziale, che è esatta.
  function arrotonda(x, decimali) {
    if (x == null || !isFinite(x)) return null
    var d = decimali == null ? 2 : decimali
    var segno = x < 0 ? -1 : 1
    var v = Math.round(Number(Math.abs(x) + 'e' + d))
    return segno * Number(v + 'e-' + d)
  }

  // ── Numeri scritti come capita: 1'390.00 · 22,75 · 1.234,56 · "32.50" ─────
  function numero(s) {
    if (s == null || s === '') return null
    if (typeof s === 'number') return isFinite(s) ? s : null
    var t = String(s).trim().replace(/[\s'’`]/g, '').replace(/^(chf|eur|fr\.?|€)/i, '').replace(/(chf|eur|fr\.?|€|%)$/i, '')
    if (!t) return null
    var neg = /^\(.*\)$/.test(t)               // (37.75) → 37.75 (variante, non negativo)
    t = t.replace(/^\(|\)$/g, '')
    var haVirgola = t.indexOf(',') >= 0, haPunto = t.indexOf('.') >= 0
    if (haVirgola && haPunto) {
      // l'ultimo dei due è il separatore decimale
      if (t.lastIndexOf(',') > t.lastIndexOf('.')) t = t.replace(/\./g, '').replace(',', '.')
      else t = t.replace(/,/g, '')
    } else if (haVirgola) {
      t = t.replace(',', '.')
    }
    var n = Number(t)
    if (!isFinite(n)) return null
    return neg ? Math.abs(n) : n
  }

  // ── Conto in decimale ESATTO, come numeric del database (v8.3, D3 delle prove di base 27.11.2026) ──
  // In virgola mobile 0.947 × 0.85 = 0.80494999…: a 4 decimali 0.8049, a schermo 0.80. Il database fa il conto esatto:
  // 0.80495 → 0.8050 → a schermo 0.81. L'anteprima prima del Salva diceva quindi 1 centesimo in meno di quello salvato.
  // Qui ogni numero si prende come l'app lo manda al database (String(x), la cifra scritta: «0.947»), entra con la scala
  // della sua colonna (listino, sconti, rincaro, extra, netto: 4 decimali; fattore: 6) e il conto si fa con interi grandi (BigInt).
  // Arrotondamento: metà lontano da zero, come round() di Postgres.
  // NIENTE numeri BigInt scritti («10n»): in un browser senza BigInt tutto calcolo.js non si caricherebbe. Lì resta il conto di prima.
  var ESATTO = typeof BigInt === 'function'
  var B0 = ESATTO ? BigInt(0) : 0, B1 = ESATTO ? BigInt(1) : 1, B2 = ESATTO ? BigInt(2) : 2
  function dieci(k) { return BigInt('1' + new Array(k + 1).join('0')) }        // 10^k
  function tonda(a, b) {                                                     // a / b arrotondato, metà lontano da zero (b > 0)
    var neg = a < B0
    if (neg) a = -a
    var q = (B2 * a + b) / (B2 * b)
    return neg ? -q : q
  }
  function inColonna(x, scala) {                                             // numero → intero × 10^scala (come il cast a numeric(…,scala))
    var m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(Number(x) || 0))
    if (!m) return null
    var dec = m[3] || '', esp = (m[4] ? Number(m[4]) : 0) - dec.length + scala   // valore × 10^scala = cifre × 10^esp
    var n = BigInt(m[2] + dec)
    n = esp >= 0 ? n * dieci(esp) : tonda(n, dieci(-esp))
    return m[1] ? -n : n
  }
  function numeroDa(q, scala) { return Number(q.toString() + 'e-' + scala) }   // intero × 10^-scala → numero (il più vicino)

  // ── Il netto ───────────────────────────────────────────────────────────────
  // netto_base = round(listino × (1 − s1/100) × (1 − s2/100) × (1 + r/100) + extra, 4)   (03_SCHEMA_RADAR, colonna calcolata)
  function nettoBase(listino, sconto1, sconto2, rincaro, extra) {
    if (!ESATTO) {
      var l = Number(listino) || 0
      var v = l * (1 - (Number(sconto1) || 0) / 100) * (1 - (Number(sconto2) || 0) / 100) *
              (1 + (Number(rincaro) || 0) / 100) + (Number(extra) || 0)
      return arrotonda(v, 4)
    }
    // tutto × 10^4; (1 − s/100) = (10^6 − s×10^4) / 10^6: il prodotto ha 4 + 18 decimali
    var C = dieci(6)
    var num = inColonna(listino, 4) * (C - inColonna(sconto1, 4)) * (C - inColonna(sconto2, 4)) * (C + inColonna(rincaro, 4)) +
              inColonna(extra, 4) * dieci(18)
    return numeroDa(tonda(num, dieci(18)), 4)
  }

  // netto per unità dell'articolo, nella valuta del prezzo: rf_v_prezzi_attuali.netto_unita = round(netto / fattore, 4)
  // (prima a 4 decimali, poi a schermo a 2: 0.0099 ÷ 2 = 0.00495 → 0.0050 → 0.01, come il database; mai 0.00)
  function nettoUnita(netto, fattore) {
    if (netto == null || netto === '' || !isFinite(netto) || !fattore || !isFinite(fattore)) return null
    if (!ESATTO) return arrotonda(Number(netto) / Number(fattore), 4)
    var F = inColonna(fattore, 6)
    if (!(F > B0)) return null
    // (N / 10^4) / (F / 10^6) a 4 decimali = N × 10^6 / F
    return numeroDa(tonda(inColonna(netto, 4) * dieci(6), F), 4)
  }

  // Dalla lista «modifiche» dell'AI (sconti e supplementi nell'ordine scritto)
  // ai tre campi del prezzo:
  //   1° sconto → sconto1; dal 2° in poi → sconto2 (composti: 1−(1−a)(1−b));
  //   supplementi → rincaro (composti: (1+a)(1+b)−1).
  function modificheInCampi(modifiche) {
    var sconti = [], suppl = []
    ;(modifiche || []).forEach(function (m) {
      var p = Number(m && m.percentuale)
      if (!isFinite(p) || p === 0) return
      if (m.tipo === 'sconto') sconti.push(Math.abs(p))
      else suppl.push(p)
    })
    var s1 = sconti.length ? sconti[0] : 0
    var resto = sconti.slice(1).reduce(function (acc, s) { return acc * (1 - s / 100) }, 1)
    var s2 = arrotonda((1 - resto) * 100, 4)
    var r = arrotonda((suppl.reduce(function (acc, s) { return acc * (1 + s / 100) }, 1) - 1) * 100, 4)
    return { sconto1: s1, sconto2: s2, rincaro: r }
  }

  // «Il netto del fornitore non torna»: differenza oltre 0.02 E oltre lo 0.5%.
  // Il fornitore può dichiarare il netto con o senza l'extra (es. Edilgroup
  // scrive la tassa CO2 su una riga a parte): va bene se torna uno dei due.
  function nettoNonTorna(dichiarato, calcolato, extra) {
    if (dichiarato == null || calcolato == null) return false
    function lontano(a, b) { return Math.abs(a - b) > 0.02 && Math.abs(a - b) > Math.abs(b) * 0.005 }
    var e = Number(extra) || 0
    if (!lontano(dichiarato, calcolato)) return false
    if (e !== 0 && !lontano(dichiarato, calcolato - e)) return false
    return true
  }

  function variazionePct(vecchio, nuovo) {
    if (vecchio == null || nuovo == null || !isFinite(vecchio) || !isFinite(nuovo) || vecchio === 0) return null
    return (nuovo - vecchio) / vecchio * 100
  }

  // ── Testi ──────────────────────────────────────────────────────────────────
  function senzaAccenti(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '')
  }
  // Per la ricerca: «3strati_abete_19mm_BC» → «3strati abete 19mm bc».
  function perRicerca(s) {
    return senzaAccenti(s).toLowerCase().replace(/[_/\\+]/g, ' ').replace(/[^a-z0-9.,\- ]+/g, ' ')
      .replace(/\s+/g, ' ').trim()
  }
  // «abete 19» trova «3strati_abete_19mm_BC»: ogni parola cercata deve esserci.
  function corrisponde(testoNorm, ricerca) {
    var parole = perRicerca(ricerca).split(' ').filter(Boolean)
    for (var i = 0; i < parole.length; i++) if (testoNorm.indexOf(parole[i]) < 0) return false
    return true
  }
  // Per la memoria degli abbinamenti: minuscolo, solo lettere e numeri.
  function descrizioneNorm(s) {
    return senzaAccenti(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)
  }
  // Nome di una ditta per il confronto (come nei file SQL 01/02).
  function nomeNorm(s) {
    var t = ' ' + senzaAccenti(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' '
    for (var k = 0; k < 2; k++) {
      t = t.replace(/ (sagl|sa|ag|gmbh|srl|s r l|spa|s p a|snc|sas|ltd|sarl|kg|inc|bv) /g, ' ')
    }
    return t.replace(/\s+/g, '')
  }

  // ── Codici articolo ────────────────────────────────────────────────────────
  // Parti separate da _, solo lettere, numeri, punto e trattino.
  var RE_CODICE = /^[A-Za-z0-9.-]+(_[A-Za-z0-9.-]+)*$/
  function codiceValido(c) { return RE_CODICE.test(String(c || '')) }
  function perchéCodiceNonValido(c) {
    var s = String(c || '')
    if (!s) return 'Il codice è vuoto.'
    if (/\s/.test(s)) return 'Niente spazi: usa _ fra le parti.'
    if (/[àèéìòùÀÈÉÌÒÙçñ]/.test(s)) return 'Niente lettere accentate.'
    if (/[\/+]/.test(s)) return 'Niente / e niente +.'
    if (/^_|_$|__/.test(s)) return 'Il _ separa due parti: non all\'inizio, non alla fine, non doppio.'
    if (!RE_CODICE.test(s)) return 'Solo lettere, numeri, punto, trattino e _.'
    return ''
  }
  // Proposta di codice da una descrizione: «3 strati abete 19 B/C» → «3strati_abete_19_BC».
  function proponiCodice(descrizione) {
    var t = senzaAccenti(descrizione).replace(/\//g, '').replace(/\+/g, '').replace(/[^A-Za-z0-9.\- ]+/g, ' ')
    var parti = t.split(/\s+/).filter(Boolean).slice(0, 7)
    // «3 strati» → «3strati»: un numero da solo si unisce alla parola dopo
    var out = []
    for (var i = 0; i < parti.length; i++) {
      if (/^\d+$/.test(parti[i]) && parti[i + 1] && /^[a-z]/i.test(parti[i + 1]) && out.length === 0) {
        out.push(parti[i] + parti[i + 1]); i++
      } else out.push(parti[i])
    }
    return out.join('_').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60)
  }

  // ── Unità di misura ────────────────────────────────────────────────────────
  // L'unità scritta dal fornitore → la sigla del Radar (rf_unita), se si capisce.
  // v7.7 (Umberto 13.11, punto 51): abbreviazioni uguali lette dai dati veri (17.11): RT = rotolo, BI = bidone, SC = scatola,
  // QL / q.li = 100 kg, gl = a corpo, M1 = ml… Elenco completo in UNITA_ABBREVIAZIONI.md. Se l'unità è la stessa, niente domanda.
  var UNITA = [
    [/^(m2|mq|m²|qm|sqm|metri? quadr\w*)$/, 'm²'],
    [/^(m2|mq|m²) ?(al|\/) ?mese$/, 'm² al mese'],
    [/^(m3|mc|m³|metri? cub\w*)$/, 'm³'],
    [/^(m|m1|ml|mt|lfm|metri? line\w*|metro)$/, 'ml'],
    [/^(pz|pz\.|pc|pce|pcs|st|stk|stk\.|stück|n|nr|no|pezz\w*|cad|cad\.)$/, 'pz'],
    [/^(kg|kilo|chil\w*)$/, 'kg'],
    [/^(100 ?kg|q|ql|q\.? ?li|qli|quintal\w*)$/, '100 kg'],
    [/^(t|to|ton|tonn\w*)$/, 't'],
    [/^(l|lt|litr\w*)$/, 'l'],
    [/^(h|ora|ore|std)$/, 'ora'],
    [/^(gg|giorn\w*|g)$/, 'giorno'],
    [/^(mese|mesi)$/, 'mese'],
    [/^(km|chilometr\w*)$/, 'km'],
    [/^(viaggi\w*|corsa)$/, 'viaggio'],
    [/^(a ?corpo|ac|forfait|pauschal|corpo|gl|glob\w*)$/, 'a corpo'],
    [/^(pac|pacc\w*|pack|pa|confezione|conf)$/, 'pacco'],
    [/^(rt|rot|rot\.|rotol\w*|roll|rl)$/, 'rotolo'],
    [/^(bi|bid|bid\.|bidon\w*)$/, 'bidone'],
    [/^(sa|sacc\w*|sack)$/, 'sacco'],
    [/^(sc|scat\w*|box|ct|cartone)$/, 'scatola'],
    [/^(set|kit)$/, 'set'],
    [/^(paio|paia|pa\.)$/, 'paio']
  ]
  // elenco = le unità del Radar (rf_unita: sigla, nome): «pezzo», «tonnellata», «consegna»… si riconoscono anche così.
  function siglaUnita(u, elenco) {
    var t = String(u == null ? '' : u).trim().toLowerCase().replace(/\s+/g, ' ')
      .replace(/\s*\(.*\)$/, '').replace(/[?!]+$/, '').trim()      // «a corpo (quantità 1.00)», «ordine?»
    if (!t) return null
    for (var i = 0; i < UNITA.length; i++) if (UNITA[i][0].test(t)) return UNITA[i][1]
    var l = elenco || []
    for (var k = 0; k < l.length; k++) {
      if (String(l[k].sigla || '').toLowerCase() === t || String(l[k].nome || '').toLowerCase() === t) return l[k].sigla
    }
    return null
  }
  // L'unità del documento è la stessa dell'articolo? (alias compresi) → conversione 1, nessuna domanda.
  function stessaUnita(uDocumento, uArticolo, elenco) {
    if (uDocumento == null || String(uDocumento).trim() === '') return true      // il documento non dice l'unità: vale quella dell'articolo
    var a = siglaUnita(uDocumento, elenco)
    return a != null && a === (siglaUnita(uArticolo, elenco) || uArticolo)
  }

  // ── Proposta di conversione letta nella descrizione (v7.7, punto 50) ───────
  // Solo una PROPOSTA: la persona la vede e la conferma. Ritorna { fattore, perche } o null.
  // fattore = quanti <unità dell'articolo> in 1 <unità del documento>.
  function numeroIn(s) { return numero(String(s).replace(',', '.')) }
  function proponiFattore(descrizione, uDocumento, uArticolo, elenco) {
    var d = String(descrizione || '').replace(/\s+/g, ' ')
    var uf = siglaUnita(uDocumento, elenco), ua = siglaUnita(uArticolo, elenco) || uArticolo
    if (!uf || !ua || uf === ua) return null
    var m
    // altezza della rete / del rotolo: «H cm 100», «h 100 cm», «altezza cm 150»
    function altezza() {
      var x = /\b(?:h|altezza)\.? ?(?:cm ?)?(\d+(?:[.,]\d+)?) ?(cm|mm|m)?\b/i.exec(d)
      if (!x) return null
      var v = numeroIn(x[1]), u = (x[2] || 'cm').toLowerCase()
      if (!v) return null
      return { m: u === 'mm' ? v / 1000 : u === 'm' ? v : v / 100, testo: x[0].trim() }
    }
    // lunghezza del rotolo: «rotolo da ml 25», «ml 5.0», «25 m/rotolo»
    function lunghezza() {
      var x = /rotol\w* da (?:ml|m) ?(\d+(?:[.,]\d+)?)/i.exec(d) || /\bml ?(\d+(?:[.,]\d+)?)\b/i.exec(d) || /(\d+(?:[.,]\d+)?) ?(?:ml|m) ?\/ ?(?:rt|rotolo)/i.exec(d)
      return x ? { m: numeroIn(x[1]), testo: x[0] } : null
    }
    if (uf === 'rotolo' && ua === 'ml' && (m = lunghezza())) return { fattore: m.m, perche: '«' + m.testo + '»' }
    if (uf === 'rotolo' && ua === 'm²') {
      var mq = /(\d+(?:[.,]\d+)?) ?(?:m2|mq|m²) ?\/ ?(?:rt|rotolo)/i.exec(d)
      if (mq) return { fattore: numeroIn(mq[1]), perche: '«' + mq[0] + '»' }
      var L = lunghezza(), H = altezza()
      if (L && H) return { fattore: arrotonda(L.m * H.m, 4), perche: '«' + H.testo + '» × «' + L.testo + '»' }
    }
    if (uf === 'm²' && ua === 'ml' && (m = altezza())) return { fattore: arrotonda(1 / m.m, 6), perche: '«' + m.testo + '»: 1 m² = ' + fmt(1 / m.m, 2) + ' ml' }
    if (uf === 'ml' && ua === 'm²' && (m = altezza())) return { fattore: m.m, perche: '«' + m.testo + '»: 1 ml = ' + fmt(m.m, 2) + ' m²' }
    if (ua === 'pz' && /^(rotolo|pacco|scatola|sacco|set)$/.test(uf)) {
      m = /(\d+) ?(?:pz|pezzi|st)\.? ?\/ ?\w+/i.exec(d) || /(?:da|con) (\d+) ?(?:pz|pezzi)\b/i.exec(d)
      if (m) return { fattore: numeroIn(m[1]), perche: '«' + m[0] + '»' }
    }
    if (ua === 'l' && /^(bidone|scatola|pacco)$/.test(uf) && (m = /(\d+(?:[.,]\d+)?) ?(?:lt|l|litri)\b/i.exec(d))) return { fattore: numeroIn(m[1]), perche: '«' + m[0] + '»' }
    if (ua === 'kg' && /^(bidone|sacco|scatola|pacco)$/.test(uf) && (m = /(\d+(?:[.,]\d+)?) ?kg\b/i.exec(d))) return { fattore: numeroIn(m[1]), perche: '«' + m[0] + '»' }
    return null
  }

  // ── EUR → CHF sempre PER ECCESSO (Umberto 16.11) ───────────────────────────
  // Il passo vero sta in UN posto: rf_impostazioni.passo_chf_eur (RF_21), di base 0.05. Qui solo il conto, uguale al database:
  //   ceil(round(x / passo, 9)) × passo   (il round a 9 decimali toglie il «3.4999999…» della virgola mobile)
  // passo 0 o vuoto = come prima della v7.7 (nessun arrotondamento, 4 decimali).
  var PASSO_CHF_DI_BASE = 0.05
  function perEccesso(x, passo) {
    if (x == null || !isFinite(x)) return null
    var p = Number(passo)
    if (!(p > 0)) return arrotonda(x, 4)
    return arrotonda(Math.ceil(arrotonda(x / p, 9)) * p, 4)
  }
  // netto per unità dell'articolo in CHF, come rf_v_prezzi_attuali.netto_chf
  // v8.3: in decimale esatto come la vista (round(netto / fattore, 4); EUR: rf_chf_da_eur(netto / fattore × cambio, passo)).
  function nettoChf(netto, fattore, valuta, cambio, passo) {
    if (netto == null || !fattore) return null
    if (!ESATTO) {
      if (valuta === 'EUR') return perEccesso(netto / fattore * (Number(cambio) || 1), passo)
      return arrotonda(netto / fattore, 4)
    }
    if (valuta !== 'EUR') return nettoUnita(netto, fattore)
    var F = inColonna(fattore, 6)
    if (!(F > B0)) return null
    // x = (N / 10^4) / (F / 10^6) × (K / 10^12) = N × K / (F × 10^10)   (cambio con 12 decimali: la colonna ne ha 6)
    var num = inColonna(netto, 4) * inColonna(Number(cambio) || 1, 12), den = F * dieci(10)
    var p = Number(passo)
    if (!(p > 0)) return numeroDa(tonda(num * dieci(4), den), 4)
    // ceil(round(x / passo, 9)) × passo, a 4 decimali (passo con 12 decimali: la colonna ne ha 2)
    var P = inColonna(p, 12)
    var t = tonda(num * dieci(12) * dieci(9), den * P)                          // round(x / passo, 9) × 10^9
    var D9 = dieci(9), c = t / D9
    if (t % D9 !== B0 && t > B0) c = c + B1                                      // ceil
    return numeroDa(tonda(c * P, dieci(8)), 4)                                   // c × P / 10^12, a 4 decimali
  }

  // ── Righe dell'AI → righe del programma (regole fisse) ─────────────────────
  // v8.0 (Umberto 20.11.2026): anche RPLP / TTPCP / LSVA (traffico pesante), VRG (riciclaggio), CONAI, eco-contributo.
  // NON sono tasse: «tassa d'uso» delle palette (deposito), «smaltimento …» venduto come servizio (prezzo proprio).
  // TASSA SICURA (correzioni del Fable e del controllo separato, 23.11.2026 — «mai indovinare»): la riga si somma da sola SOLO se la
  // descrizione è SOLO una tassa: COMINCIA con una parola di tassa o con la sigla (anche dopo «Supplemento / Suppl. / Zuschlag / Supplément /
  // Sovrapprezzo / Vorgezogene») e DOPO ci sono solo: altre parole di tassa, il tema (CO2, ambiente, smaltimento, riciclaggio…), numeri,
  // unità, percentuali e parole di legame (di, per, e, und…). Esempi sicuri: «Tassa CO2 / Ambiente» (Edilgroup), «VRG», «RPLP 0.15»,
  // «Supplemento TTPCP», «Zuschlag LSVA», «Contributo ambientale CO2», «Ecocontributo RAEE».
  // NON sicura (riga che resta ARTICOLO, NON sommata, con avviso giallo «controlla»): parola o sigla in mezzo («Frigorifero inkl. VRG»,
  // «Lastra, tassa CO2 compresa»), sigla seguita da altre parole («VRG-Rohr DN100», «CONAI Kit raccolta»), tassa:true dell'AI su un testo
  // che non è una tassa («Viti 4x40»). Le righe senza nessun segno di tassa restano come prima (niente avviso).
  // NON sono tasse (niente avviso): «tassa d'uso» delle palette (deposito), «smaltimento …» venduto come servizio (prezzo proprio).
  var RE_TASSA = /(tassa|tasse|contributo|tax|taxe|abgabe|geb(ü|ue)hr).{0,20}(co2|ambient|smaltim|raee|vrg|recycl|riciclag|rplp|ttpcp|lsva)|(co2|ambient).{0,10}(tassa|contributo)|eco-?contribut/i   // segno di tassa (anche in mezzo)
  var RE_SIGLA = /\b(rplp|ttpcp|lsva|vrg|conai)\b/i
  var T_PREFISSO = /^(supplemento|suppl|zuschlag|suppl[ée]ment|sovrapprezzo|vorgezogene)$/
  var T_TASSA = /^(tassa|tasse|tax|taxe|taxes|contribut[oi]|ecocontribut[oi]|\S*geb(ü|ue)hr(en)?|\S*abgabe(n)?|rplp|ttpcp|lsva|vrg|conai|raee)$/
  var T_TEMA = /^(co2|ambiente|ambientale|ambientali|umwelt|environnement|environnementale?|smaltimento|entsorgung|riciclaggio|recycling|recyclage|traffico|pesante|anticipat[ao])$/
  var T_LEGAME = /^(di|del|della|dello|dei|delle|d|per|e|ed|und|et|de|du|des|la|le|il|lo|l|al|alla|sul|sulla|su|auf|für|pour|sur|of|a|à)$/
  var T_UNITA = /^(pz|pce|pc|st|stk|stück|kg|t|to|m|ml|m2|m²|m3|m³|l|lt|cad|pezzo|pezzi|unità|chf|eur|fr|%)$/
  var T_NUMERO = /^[-+−]?\d[\d'’.,]*%?$/
  function parole(desc) {
    return String(desc || '').toLowerCase().replace(/eco-contribut/g, 'ecocontribut')
      .split(/[\s\/(),;:«»"+=*•–\-\[\]]+|['’]/).map(function (t) { return t.replace(/^\.+|\.+$/g, '') }).filter(Boolean)
  }
  function tassaSicura(desc) {
    var t = parole(desc), i = 0
    while (i < t.length && T_PREFISSO.test(t[i])) i++
    if (i >= t.length || !T_TASSA.test(t[i])) return false
    for (i++; i < t.length; i++) if (!(T_TASSA.test(t[i]) || T_TEMA.test(t[i]) || T_NUMERO.test(t[i]) || T_UNITA.test(t[i]) || T_LEGAME.test(t[i]))) return false
    // e deve dire QUALE tassa (tema o sigla): «Contributo 5.00» o «Tassa» da soli NON sono tasse sicure (come prima: righe normali)
    return RE_TASSA.test(desc) || RE_SIGLA.test(desc)
  }
  // segno di tassa che NON è sicura → avviso giallo sulla riga (che resta articolo). null = nessun segno.
  function segnoTassaDubbia(desc, aiTassa) {
    if (tassaSicura(desc)) return null
    var m = RE_SIGLA.exec(desc) || RE_TASSA.exec(desc)
    if (m) return '«' + m[0] + '»'
    return aiTassa ? 'per l\'AI è una tassa' : null
  }
  function eTassaTesto(desc) { return tassaSicura(desc) }
  // v8.0: righe che NON sono un articolo (anche se hanno una cifra): una tassa sotto di loro resta gialla
  var NON_ARTICOLO = /^\s*(sub\s*-?\s*totale|totale|subtotal|total|zwischensumme|summe|sconto|ribasso|abzug|rabatt|skonto|iva\b|mwst|tva\b|arrotondamento)/i
  // (tassa:true dell'AI da solo NON basta più: conta il testo)
  function eTassa(r) {
    var desc = String((r && r.descrizione) || '').replace(/\s+/g, ' ').trim()
    return eTassaTesto(desc)
  }

  // righeAI: come le restituisce il Worker. Ritorna righe con:
  //   codice, descrizione, marca, unita, quantita, listino, sconto1, sconto2,
  //   rincaro, extra, sconto_noto, netto_dichiarato, netto, variante, nota,
  //   avvisi[] (testo), unita_sigla
  // opz.tasseNuove (v8.0, con RF_31): la riga della tassa NON si somma qui. Resta una riga con r.tassa = { descrizione, importo }
  // e la decide applicaTasse quando si sa il fornitore (regola controllata «la riga sopra», se no «tassa da assegnare»).
  function preparaRighe(righeAI, opz) {
    var nuove = !!(opz && opz.tasseNuove)
    var out = []
    var saltata = false   // v8.0: la riga del documento subito prima non è entrata (testo, subtotale senza prezzo…)
    ;(righeAI || []).forEach(function (r) {
      var desc = String(r.descrizione || '').replace(/\s+/g, ' ').trim()
      var eTassa = eTassaTesto(desc)   // controllo separato 23.11: r.tassa === true dell'AI da solo non basta (avviso sotto)
      if (eTassa && !nuove && out.length) {
        // La tassa CO2 / Ambiente si somma come extra alla riga sopra.
        var sopra = out[out.length - 1]
        var importo = numero(r.listino != null ? r.listino : r.netto_dichiarato)
        if (importo != null) {
          sopra.extra = arrotonda((sopra.extra || 0) + importo, 4)
          sopra.netto = nettoBase(sopra.listino, sopra.sconto1, sopra.sconto2, sopra.rincaro, sopra.extra)
          sopra.info.push('Tassa aggiunta come extra: ' + desc + ' ' + fmt(importo))
          sopra.tasse.push({ descrizione: desc, importo: importo })
        }
        return
      }
      var listino = numero(r.listino)
      var dich = numero(r.netto_dichiarato)
      var campi = modificheInCampi(r.modifiche)
      var scontoNoto = true
      var avvisi = []
      // Fable + controllo separato 23.11: segno di tassa NON sicuro (sigla o parola in mezzo, sigla seguita da altre parole, tassa:true dell'AI
      // su un testo che non è una tassa): NON si somma, la riga resta un articolo con l'avviso giallo (nel dubbio, gialla)
      var dubbia = !eTassa && segnoTassaDubbia(desc, r.tassa === true)
      if (dubbia) avvisi.push('Possibile tassa (' + dubbia + '), ma la riga non è solo una tassa: trattata come articolo, NON come tassa e NON sommata. Controlla il documento')
      if (listino == null && dich != null) {
        // Solo il netto: listino = netto, sconto 0, «sconto non noto».
        listino = dich
        campi = { sconto1: 0, sconto2: 0, rincaro: 0 }
        scontoNoto = false
        avvisi.push('Sconto non noto: il documento dà solo il netto')
      }
      if (listino == null) {                            // nessun prezzo: la riga non entra
        // v8.0: una tassa senza importo letto non sparisce in silenzio: avviso sulla riga sopra (che allora non si conferma «in blocco»)
        if (nuove && eTassa && out.length) out[out.length - 1].avvisi.push('Sotto questa riga c\'è una tassa («' + desc + '») senza importo letto: controlla il documento')
        // v8.0 (Umberto 21.11): se la riga sopra è anch'essa una tassa, sono due tasse di fila → anche quella resta gialla (e l'avviso non si perde)
        if (nuove && eTassa && out.length && out[out.length - 1].tassa) out[out.length - 1].tassaSotto = true
        saltata = true
        return
      }
      var extra = numero(r.extra) || 0
      var netto = nettoBase(listino, campi.sconto1, campi.sconto2, campi.rincaro, extra)
      var codice = r.codice ? String(r.codice).replace(/^\[|\]$/g, '').trim() : null
      var variante = r.variante === true || /^VAR\b/i.test(codice || '') || /^VAR\b/i.test(desc)
      if (codice && /^VAR$/i.test(codice)) codice = null
      out.push({
        codice: codice || null,
        descrizione: desc,
        marca: r.marca ? String(r.marca).trim() : null,
        unita: r.unita ? String(r.unita).trim() : null,
        unita_sigla: siglaUnita(r.unita),
        tassa: eTassa && nuove ? { descrizione: desc, importo: listino } : null,   // v8.0: riga di tassa, la decide applicaTasse
        tasse: [],                           // v8.0: tasse sommate in questo prezzo (dentro l'extra)
        dopoRigaSaltata: saltata,            // v8.0: subito sopra, nel documento, c'era una riga senza prezzo
        quantita: numero(r.quantita),
        listino: listino,
        sconto1: campi.sconto1, sconto2: campi.sconto2, rincaro: campi.rincaro,
        extra: extra,
        sconto_noto: scontoNoto,
        netto_dichiarato: scontoNoto ? dich : null,
        netto: netto,
        variante: variante,
        nota: r.nota || null,
        codice_ct: r.codice_ct || null,      // solo dalla nostra scheda di richiesta
        avvisi: avvisi,                      // avvisi veri: bloccano «Conferma tutte»
        info: []                             // informazioni (es. tassa sommata)
      })
      saltata = false
    })
    // il controllo del netto dichiarato si fa DOPO aver sommato le tasse
    out.forEach(function (x) {
      if (x.sconto_noto && nettoNonTorna(x.netto_dichiarato, x.netto, x.extra)) {
        x.avvisi.push('Il netto del fornitore non torna: lui scrive ' + fmt(x.netto_dichiarato) +
                      ', il calcolo dà ' + fmt(x.netto))
        x.netto_non_torna = true
      }
    })
    return out
  }

  // ── Tasse dei fornitori (v8.0, Umberto 20.11.2026) ─────────────────────────
  // La riga di una tassa va all'articolo a cui si riferisce = la riga subito PRIMA nell'offerta (rf_fornitori.tasse_riga_prima: con RF_33
  // accesa per tutti; il titolare la può spegnere per un fornitore). Giallo «tassa da assegnare», sceglie il titolare, SOLO se non è chiaro:
  // sopra non c'è un articolo (prima riga, riga senza prezzo, subtotale, sconto…), due tasse di fila, unità diversa o che manca, tassa in % (anche solo nella nota o come supplemento) o con sconto, unità con la parentesi, importo mancante.
  function nomeTassa(desc) {
    var d = String(desc || '')
    if (/co2/i.test(d)) return 'tassa CO2'
    if (/rplp|ttpcp|lsva|traffico pesante/i.test(d)) return 'tassa RPLP'
    if (/smaltim/i.test(d)) return 'tassa smaltimento'
    if (/vrg|recycl|riciclag|raee|conai/i.test(d)) return 'tassa riciclaggio'
    if (/ambient/i.test(d)) return 'tassa ambiente'
    // 8.1.4 (QUADRO 25.11): mai «tassa» da sola. Se il tipo non si riconosce si scrive il nome che dà il fornitore,
    // senza l'importo e l'unità in fondo («VOC-Abgabe 0.05 CHF/kg» → «VOC-Abgabe»), al massimo 40 caratteri.
    // «tassa» da sola solo se la descrizione è vuota o è soltanto la parola tassa.
    var n = nomeRigaTassa(d)
    if (!n) return 'tassa'
    return /^tass/i.test(n) ? n.charAt(0).toLowerCase() + n.slice(1) : 'tassa «' + n + '»'
  }
  // 8.1.4 (controllo separato 10.12): la descrizione del fornitore SENZA l'importo e l'unità in fondo («VOC-Abgabe 0.50» → «VOC-Abgabe»),
  // al massimo 40 caratteri. '' se è vuota o è soltanto la parola tassa (allora la domanda dice «Tassa», senza un nome inventato).
  function nomeRigaTassa(desc) {
    var n = String(desc || '').replace(/\s+/g, ' ').trim()
      .replace(/(\s|^)[-+]?\d[\d'’.,]*\s*(%|chf|eur|euro|fr\.?|sfr\.?)?(\s*(\/|per)\s*\S+)?\s*$/i, '').replace(/[\s:;,.\-–—]+$/, '').trim()
    if (!n || /^(tassa|tasse)$/i.test(n)) return ''
    if (n.length > 40) n = n.slice(0, 39).replace(/\s+\S*$/, '') + '…'
    return n
  }
  // ── L'unità della tassa (controllo separato 24.11.2026, «mai indovinare»): UNA regola sola, per la somma da sola e per quella a mano.
  // La tassa si somma solo se tassa e articolo hanno la STESSA unità scritta (con le abbreviazioni) e la tassa non è in percento.
  // Unità che manca (tassa a corpo? per consegna?) o diversa, o «%» nel testo o nell'unità → il perché in parole, e resta gialla.
  // null = si può sommare. Non si calcola niente da quantità e totale.
  var RE_PERCENTO = /[%‰％]|\bper\s?cento\b|\bpercent|\bprozent|\bpour\s?cent/i
  var RE_MONETA = /(^|[^a-zà-ÿ])(chf|eur|euro|s?fr|frs|franchi|franco|franken|francs)(?![a-zà-ÿ])\.?/gi   // 25.11: la moneta non è un'unità
  function unitaScritta(u) {   // «», «-», «?», «1», «CHF», «EUR», «Fr.» = non scritta
    var t = String(u == null ? '' : u).trim()
    return /[a-zà-ÿ]/i.test(t.replace(RE_MONETA, '$1')) ? t : ''
  }
  var RE_PARENTESI = /[()\[\]{}]/   // 25.11: «Stk (per 1000)», «kg (per consegna)»: unità non chiara
  // Il perché che dipende SOLO dalla tassa (nessuna riga va bene: «➕ Somma la tassa» non si mostra). null = si guarda l'articolo.
  function motivoTassa(t) {
    if (RE_PERCENTO.test([t.descrizione, t.tassa && t.tassa.descrizione, t.unita].join(' '))) return 'la tassa è in percento (%): non è un importo per unità'
    if (RE_PERCENTO.test(String(t.nota || ''))) return 'percentuale trovata solo nella nota: controlla'
    if (Number(t.rincaro)) return 'la riga della tassa ha un supplemento in percento (' + fmt(t.rincaro) + ' %): controlla'
    if (Number(t.sconto1) || Number(t.sconto2)) return 'la riga della tassa ha uno sconto: controlla'
    var imp = numero(t.tassa ? t.tassa.importo : null), netto = numero(t.netto)
    if (imp > 0 && netto != null && Math.abs(imp - netto) > 0.0001) return 'l\'importo della tassa (' + fmt(imp, 4) + ') è diverso dal prezzo della sua riga (' + fmt(netto, 4) + '): controlla'
    var ut = unitaScritta(t.unita)
    if (!ut) return 'manca l\'unità della tassa: non si sa se è per unità, a corpo o per consegna'
    if (RE_PARENTESI.test(ut)) return 'l\'unità della tassa «' + ut + '» non è chiara'
    return null
  }
  function motivoUnitaTassa(t, sopra, elenco) {
    var no = motivoTassa(t)
    if (no) return no
    var ut = unitaScritta(t.unita), ua = unitaScritta(sopra.unita)
    if (!ua) return 'manca l\'unità dell\'articolo' + (sopra.descrizione ? ' «' + sopra.descrizione + '»' : '') + ': la tassa è per ' + ut
    if (RE_PARENTESI.test(ua)) return 'l\'unità dell\'articolo «' + ua + '» non è chiara'
    if (ut.toLowerCase() === ua.toLowerCase() || stessaUnita(ut, ua, elenco)) return null
    return 'unità diverse (tassa per ' + ut + ', articolo per ' + ua + ')'
  }
  // somma la tassa (riga t) al prezzo della riga «sopra»: extra + importo, netto di nuovo, la tassa ricordata in sopra.tasse.
  // false (niente sommato) se l'importo non è > 0 o se l'unità non è la stessa (motivoUnitaTassa): chi chiama lascia la riga della tassa.
  function sommaTassa(sopra, t, motivo, elenco) {
    if (motivoUnitaTassa(t, sopra, elenco)) return false
    var importo = numero(t.tassa ? t.tassa.importo : t.listino)
    if (importo == null || !(importo > 0)) return false
    sopra.extra = arrotonda((Number(sopra.extra) || 0) + importo, 4)
    sopra.netto = nettoBase(sopra.listino, sopra.sconto1, sopra.sconto2, sopra.rincaro, sopra.extra)
    sopra.tasse = (sopra.tasse || []).concat([{ descrizione: t.tassa ? t.tassa.descrizione : t.descrizione, importo: importo, motivo: motivo || null }])
    sopra.info = (sopra.info || []).filter(function (x) { return !/^Tassa sommata:/.test(x) })
    sopra.info.push('Tassa sommata: ' + testoTasse(sopra.netto, sopra.tasse, 1) +
      (siglaUnita(t.unita, elenco) ? '' : ', per ' + unitaScritta(t.unita)))   // 25.11: unità che l'app non conosce ma scritta uguale: si vede
    // il netto del fornitore si controlla di nuovo con la tassa dentro
    sopra.avvisi = (sopra.avvisi || []).filter(function (x) { return !/^Il netto del fornitore non torna/.test(x) })
    sopra.netto_non_torna = false
    if (sopra.sconto_noto && nettoNonTorna(sopra.netto_dichiarato, sopra.netto, sopra.extra)) {
      sopra.avvisi.push('Il netto del fornitore non torna: lui scrive ' + fmt(sopra.netto_dichiarato) + ', il calcolo dà ' + fmt(sopra.netto))
      sopra.netto_non_torna = true
    }
    return true
  }
  // opz.rigaPrima = true se per questo fornitore è controllato che la tassa va alla riga sopra; opz.unita = unità dell'app (alias).
  // Ritorna le righe SENZA le tasse sommate; le altre tasse restano con r.tassaDaAssegnare e un avviso giallo.
  function applicaTasse(righe, opz) {
    var rigaPrima = !!(opz && opz.rigaPrima), unita = opz && opz.unita
    var out = []
    ;(righe || []).forEach(function (r, i) {
      if (!r.tassa || r.tassaValutata) { out.push(r); return }
      r.tassaValutata = true
      // la riga SUBITO prima nel documento (anche se era una tassa già sommata: allora non si sa, resta gialla)
      var prima = i > 0 ? righe[i - 1] : null
      var dopo = i + 1 < righe.length ? righe[i + 1] : null   // la riga subito DOPO nel documento (senza righe saltate in mezzo)
      var sopra = prima && !prima.tassa ? prima : null
      var importo = numero(r.tassa.importo)
      // Fable 23.11: importo 0 o negativo → non si somma e NON va «da assegnare» (il registro rf_tasse vuole importo > 0: l'import intero
      // fallirebbe). Resta una riga normale, con un avviso che ferma «Conferma tutte»: la guarda il titolare.
      if (importo == null || !(importo > 0)) {
        r.avvisi = (r.avvisi || []).concat(['Riga di tassa con importo ' + (importo == null ? 'che non si legge' : fmt(importo)) +
          ': non si somma a nessun articolo e non va fra le tasse da assegnare. Controlla il documento; se non serve, «🚫 Ignora»'])
        out.push(r); return
      }
      var perche = null
      // Umberto 20.11 notte: regola per TUTTI i fornitori; giallo SOLO se non è chiaro: (a) sopra non c'è un articolo (prima riga,
      // riga senza prezzo, subtotale, sconto, testo); (b) due tasse di fila (Umberto 21.11: gialle tutte e due); (c) unità diversa o che manca, tassa in % (24.11). La quantità non conta.
      if (!rigaPrima) perche = (opz && opz.motivoNo) || 'per questo fornitore il titolare ha spento la regola «la tassa va all\'articolo sopra»'
      else if (!prima) perche = 'è la prima riga: sopra non c\'è un articolo'
      else if (r.dopoRigaSaltata) perche = 'subito sopra, nel documento, c\'è una riga senza prezzo (testo, subtotale…): non un articolo'
      else if (prima.tassa) perche = 'due tasse di fila: sopra c\'è un\'altra tassa, non un articolo'
      // Umberto 21.11: due tasse di fila sotto lo stesso articolo → gialle TUTTE E DUE (anche la prima, che è subito sotto l'articolo)
      else if (r.tassaSotto || (dopo && dopo.tassa && !dopo.dopoRigaSaltata)) perche = 'due tasse di fila: sotto questa c\'è un\'altra tassa (gialle tutte e due)'
      else if (NON_ARTICOLO.test(prima.descrizione || '')) perche = 'subito sopra c\'è «' + prima.descrizione + '» (subtotale, sconto, totale…): non un articolo'
      else perche = motivoUnitaTassa(r, sopra, unita)   // unità diversa o che manca, tassa in percento
      if (perche && (prima && prima.tassa || r.dopoRigaSaltata || (prima && NON_ARTICOLO.test(prima.descrizione || '')))) sopra = null   // niente proposta se sopra non è un articolo
      if (!perche) { sommaTassa(sopra, r, 'regola: la riga subito sopra', unita); return }
      r.tassaDaAssegnare = { descrizione: r.tassa.descrizione, importo: importo, motivo: perche, proposta: sopra ? out.indexOf(sopra) : null, propostaRiga: sopra }   // propostaRiga: la riga stessa (gli indici cambiano quando una tassa si somma)
      r.avvisi = (r.avvisi || []).concat(['Tassa da assegnare: ' + perche])
      out.push(r)
    })
    return out
  }
  // «senza tassa 3.38 + tassa CO2 0.15 = netto 3.53»: netto = prezzo CON le tasse per unità del fornitore; fattore = conversione all'unità dell'articolo.
  // Se i centesimi arrotondati non tornano a vista, si scrivono 4 decimali: la somma scritta deve sempre tornare.
  function testoTasse(netto, tasse, fattore) {
    if (netto == null || !tasse || !tasse.length) return ''
    var f = Number(fattore) || 1
    var tot = Number(netto) / f
    var parti = tasse.map(function (x) { return { nome: nomeTassa(x.descrizione), v: Number(x.importo) / f } })
    var senza = tot - parti.reduce(function (s, x) { return s + x.v }, 0)
    // 8.1.3 (controllo di tutto, riga 7): «netto» ha UN significato solo = prezzo del fornitore dopo gli sconti, con tasse ed extra dentro
    // (come nel database). La parte senza la tassa si chiama «senza tassa»: «senza tassa 3.38 + tassa CO2 0.15 = netto 3.53».
    function testo(d) { return (parti.length > 1 ? 'senza tasse ' : 'senza tassa ') + fmt(senza, d) + parti.map(function (x) { return ' + ' + x.nome + ' ' + fmt(x.v, d) }).join('') + ' = netto ' + fmt(tot, d) }
    function cent(x) { return Math.round(arrotonda(x, 2) * 100) }
    var torna = cent(senza) + parti.reduce(function (s, x) { return s + cent(x.v) }, 0) === cent(tot)
    return testo(torna ? 2 : 4)
  }

  // ── Formati svizzeri ───────────────────────────────────────────────────────
  // 1234.5 → «1'234.50»
  function fmt(n, decimali) {
    if (n == null || n === '' || !isFinite(n)) return '–'
    var d = decimali == null ? 2 : decimali
    var v = arrotonda(Number(n), d)
    var parti = Math.abs(v).toFixed(d).split('.')
    parti[0] = parti[0].replace(/\B(?=(\d{3})+(?!\d))/g, "'")
    return (v < 0 ? '−' : '') + parti.join('.')
  }
  function fmtPct(n, decimali) {
    if (n == null || !isFinite(n)) return '–'
    var v = arrotonda(n, decimali == null ? 1 : decimali)
    return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(decimali == null ? 1 : decimali) + '%'
  }
  // Data e ora a Bellinzona, qualunque sia il fuso del telefono.
  function partiData(ts) {
    var d = ts instanceof Date ? ts : new Date(ts)
    if (isNaN(d)) return null
    var f = new Intl.DateTimeFormat('it-CH', {
      timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(d)
    var o = {}
    f.forEach(function (p) { o[p.type] = p.value })
    return o
  }
  // «2026-10-08» → «08.10.26»
  function fmtData(s) {
    if (!s) return '–'
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s))
    if (m && String(s).length <= 10) return m[3] + '.' + m[2] + '.' + m[1].slice(2)
    var o = partiData(s)
    return o ? o.day + '.' + o.month + '.' + o.year : '–'
  }
  // «UF · 08.10.26 14:08»
  function timbro(iniziali, ts) {
    // 8.1.3 (controllo di tutto, riga 9): i prezzi caricati in blocco hanno «SQL» come iniziali: per Umberto «caricato in blocco», mai «SQL»
    if (String(iniziali || '').trim().toUpperCase() === 'SQL') iniziali = 'caricato in blocco'
    var o = partiData(ts)
    if (!o) return iniziali || ''
    return (iniziali || '??') + ' · ' + o.day + '.' + o.month + '.' + o.year + ' ' + o.hour + ':' + o.minute
  }
  // Oggi in formato AAAA-MM-GG (fuso di Bellinzona)
  function oggiISO() {
    var f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' })
    return f.format(new Date())
  }
  // «08.10.2026» / «8.10.26» / «2026-10-08» → «2026-10-08»
  function dataISO(s) {
    if (!s) return null
    var t = String(s).trim()
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t)
    if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0')
    m = /^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})$/.exec(t)
    if (m) {
      var y = m[3].length === 2 ? '20' + m[3] : m[3]
      return y + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0')
    }
    return null
  }

  return {
    arrotonda: arrotonda, numero: numero, nettoBase: nettoBase, nettoUnita: nettoUnita, modificheInCampi: modificheInCampi,
    nettoNonTorna: nettoNonTorna, variazionePct: variazionePct,
    senzaAccenti: senzaAccenti, perRicerca: perRicerca, corrisponde: corrisponde,
    descrizioneNorm: descrizioneNorm, nomeNorm: nomeNorm,
    codiceValido: codiceValido, perchéCodiceNonValido: perchéCodiceNonValido, proponiCodice: proponiCodice,
    siglaUnita: siglaUnita, stessaUnita: stessaUnita, proponiFattore: proponiFattore, preparaRighe: preparaRighe,
    eTassa: eTassa, nomeTassa: nomeTassa, nomeRigaTassa: nomeRigaTassa, motivoTassa: motivoTassa, motivoUnitaTassa: motivoUnitaTassa, sommaTassa: sommaTassa, applicaTasse: applicaTasse, testoTasse: testoTasse,
    PASSO_CHF_DI_BASE: PASSO_CHF_DI_BASE, perEccesso: perEccesso, nettoChf: nettoChf,
    fmt: fmt, fmtPct: fmtPct, fmtData: fmtData, timbro: timbro, oggiISO: oggiISO, dataISO: dataISO
  }
})()

if (typeof module !== 'undefined' && module.exports) module.exports = RFC
