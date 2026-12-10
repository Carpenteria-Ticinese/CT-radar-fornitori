// CT Radar Fornitori — importa.js
// «Importa offerta»: PDF (anche scansionato), Excel/CSV, foto, testo della mail.
//
//   1. Documento   → controllo dimensione (10 MB) e impronta (stesso file = bloccato)
//   2. Preparazione → Excel letto nel browser (solo fogli visibili), PDF come testo
//                     o come immagini se scansionato/rovinato; costo stimato
//   3. Lettura AI  → il Worker restituisce SOLO JSON (testata + righe)
//   4. Regole fisse → tassa CO2 come extra, varianti, netto calcolato dal programma
//   5. Abbinamento → memoria (codice) → AI propone fino a 3 articoli → MAI senza conferma
//   6. Conferma    → una riga per voce: vecchio → nuovo, stato, azioni
//   7. Salva       → documento nello Storage, nuove versioni dei prezzi, memoria

'use strict'

var IMP = null
var TESTO_PER_PARTE = 7000         // caratteri di testo per chiamata all'AI
var PAGINE_PER_PARTE = 2           // pagine-immagine per chiamata
var PARALLELE = 3                  // chiamate contemporanee
var LATO_PAGINA = 2000             // px del lato lungo delle pagine come immagine

function nuovoImport() {
  IMP = {
    passo: 1, file: null, testoMail: '', tipo: null, forzaImmagini: false,
    buffer: null, hash: null, fogli: null, foglio: null, schedaRichiesta: false,
    parti: [], descrizione: '', stimaUsd: 0,
    letto: null, usd: 0, righe: [], ignorate: '',
    contattoId: null, fornitoreId: null, fornitore: null,
    precedente: null, sostituisce: false, memoria: [], prezziAttivi: {}, tipoNuovi: 'Materiale'
  }
}

async function disegnaImporta() {
  // tasse non lette prima (errore): qui si riprova sempre, non si resta con l'errore di prima
  if (!(await caricaBase()) || !(await caricaArticoli()) || !(await caricaFornitori()) || !(await caricaTasse(!!(RF.tasse && RF.tasse.errore)))) return
  // si riprende solo la finestra di conferma (lettura già pagata); il resto riparte
  if (IMP && IMP.passo === 3) { await riapplicaTasseImport(); passoConferma() }
  else { nuovoImport(); passo1() }
}

function intestazioneImport(n) {
  var passi = ['1 Documento', '2 Lettura', '3 Controllo e conferma']
  return '<div class="intestazione"><h1>📥 Importa offerta</h1></div>' +
    '<div class="passi">' + passi.map(function (p, i) {
      return '<span class="tag"' + (i + 1 === n ? ' aria-current="step"' : '') + '>' + p + '</span>'
    }).join('') + '</div>'
}

// ── Registro delle tasse non letto (errore vero, NON «tabella che non c'è»): rosso in Importa con «🔄 Riprova» (controllo separato 24.11.2026).
// Finché non si legge: nessuna tassa si somma da sola (tutte gialle), niente «Somma la tassa», niente salvataggio se ci sono righe di tassa.
var MOTIVO_TASSE_NON_LETTE = 'il registro delle tasse non si legge (premi «🔄 Riprova» in cima)'
function tasseNonLette() { return !!(RF.tasse && RF.tasse.errore) }
function bannerTasseImport() {
  if (!tasseNonLette()) return ''
  return banner('err', '🔴 <strong>' + esc(RF.tasse.errore) + '</strong><br>In questo import nessuna tassa si somma da sola: restano tutte gialle. ' +
    'Un documento con righe di tassa non si salva finché le tasse non si leggono.' +
    '<div class="gruppo-btn" style="margin-top:6px"><button type="button" class="btn" id="i-tasse-riprova">🔄 Riprova</button></div>')
}
function mostraTasseImport() {
  html('i-tasse', bannerTasseImport())
  if (!tasseNonLette()) return
  el('i-tasse-riprova').addEventListener('click', async function () {
    el('i-tasse-riprova').disabled = true
    if (!(await caricaTasse(true))) return
    if (tasseNonLette()) { mostraTasseImport(); return toast('Le tasse non si leggono ancora: riprova fra un minuto.') }
    toast('🧾 Tasse lette.')
    if (IMP && IMP.passo === 3) { await riapplicaTasseImport(); passoConferma() } else mostraTasseImport()
  })
}

// ═════════════════════════════════════════════════════════════════════════════
// PASSO 1 — il documento
// ═════════════════════════════════════════════════════════════════════════════
function passo1() {
  var v = el('vista-importa')
  v.innerHTML = intestazioneImport(1) + '<div id="i-tasse"></div>' +
    (RF.imp && RF.imp.worker_url ? '' : banner('warn', 'La lettura con l\'AI non è attiva: il titolare deve scrivere l\'indirizzo del Worker in ⚙️ Impostazioni. Le schede di richiesta compilate (Excel con «Codice CT») si importano lo stesso.')) +
    '<div class="scheda">' +
      '<h2>Dai al programma l\'offerta così com\'è</h2>' +
      '<div class="zona-file" id="i-zona">' +
        '<p><strong>PDF, Excel (xlsx, xls, csv) o foto</strong> — massimo ' + LIMITE_FILE_MB + ' MB</p>' +
        '<div class="gruppo-btn" style="justify-content:center">' +
          '<label class="btn" for="i-file">📄 Scegli il file</label>' +
          '<input type="file" id="i-file" hidden accept=".pdf,.xlsx,.xls,.csv,image/*,application/pdf">' +
          '<label class="btn" for="i-foto">📷 Fotografa</label>' +
          '<input type="file" id="i-foto" hidden accept="image/*" capture="environment">' +
        '</div>' +
        '<p class="aiuto">Oppure trascina qui il file.</p>' +
        '<div id="i-nome" style="font-weight:600"></div>' +
      '</div>' +
      '<label class="scelta"><input type="checkbox" id="i-immagini"> Leggi il PDF come immagine (scansionato o con il testo rovinato). Il programma se ne accorge anche da solo.</label>' +
      '<label for="i-testo">…oppure incolla qui il testo della mail</label>' +
      '<textarea id="i-testo" rows="6" placeholder="Incolla il testo della mail con i prezzi"></textarea>' +
      '<div id="i-msg" aria-live="polite" style="margin-top:12px"></div>' +
    '</div>' +
    '<div class="barra-azioni"><button type="button" class="btn" id="i-annulla">Annulla</button>' +
      '<div class="spazio"></div><button type="button" class="btn btn-primario" id="i-avanti">Avanti →</button></div>'

  mostraTasseImport()
  function scelto(f) {
    if (!f) return
    IMP.file = f
    html('i-nome', '📎 ' + esc(f.name) + ' · ' + RFC.fmt(f.size / 1048576, 1) + ' MB')
    html('i-msg', '')
  }
  el('i-file').addEventListener('change', function () { scelto(this.files[0]) })
  el('i-foto').addEventListener('change', function () { scelto(this.files[0]) })
  var zona = el('i-zona')
  zona.addEventListener('dragover', function (e) { e.preventDefault(); zona.classList.add('sopra') })
  zona.addEventListener('dragleave', function () { zona.classList.remove('sopra') })
  zona.addEventListener('drop', function (e) { e.preventDefault(); zona.classList.remove('sopra'); scelto(e.dataTransfer.files[0]) })
  el('i-annulla').addEventListener('click', function () { nuovoImport(); vai('cerca') })
  el('i-avanti').addEventListener('click', function () { preparaDocumento().catch(function (e) {
    html('i-msg', banner('err', esc('Non riesco a leggere il documento: ' + spiegaErrore(e))))
    el('i-avanti').disabled = false
  }) })
}

function tipoFile(f) {
  var n = (f.name || '').toLowerCase()
  if (/\.pdf$/.test(n) || f.type === 'application/pdf') return 'pdf'
  if (/\.(xlsx|xls|csv)$/.test(n)) return 'excel'
  if (/^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|gif)$/.test(n)) return 'immagine'
  return null
}

async function preparaDocumento() {
  var msg = el('i-msg')
  IMP.testoMail = el('i-testo').value.trim()
  IMP.forzaImmagini = el('i-immagini').checked
  if (!IMP.file && !IMP.testoMail) return html(msg, banner('warn', 'Scegli un file oppure incolla il testo della mail.'))
  if (IMP.file && IMP.file.size > LIMITE_FILE_MB * 1048576) {
    return html(msg, banner('err', 'Il file pesa ' + RFC.fmt(IMP.file.size / 1048576, 1) + ' MB: il massimo è ' + LIMITE_FILE_MB + ' MB.'))
  }
  if (IMP.file) {
    IMP.tipo = tipoFile(IMP.file)
    if (!IMP.tipo) return html(msg, banner('err', 'Tipo di file non riconosciuto: servono PDF, Excel, CSV o foto.'))
  } else IMP.tipo = 'testo'
  el('i-avanti').disabled = true
  html(msg, banner('info', '⏳ Controllo il documento…'))
  if (!(await sessioneValida())) return

  // impronta: lo stesso file non entra due volte
  IMP.buffer = IMP.file ? await leggiBuffer(IMP.file) : new TextEncoder().encode(IMP.testoMail).buffer
  IMP.hash = await impronta(IMP.buffer)
  var g = await sb.from('rf_documenti').select('id,numero,creato_il,creato_iniziali,fornitore_id').eq('hash', IMP.hash).maybeSingle()
  if (g.error) throw g.error
  if (g.data) {
    var f = fornitoreDaId(g.data.fornitore_id)
    el('i-avanti').disabled = false
    return html(msg, banner('err', '🚫 <strong>Già importato il ' + esc(RFC.timbro(g.data.creato_iniziali, g.data.creato_il)) + '</strong>' +
      ' (' + esc((f ? f.nome : 'fornitore') + (g.data.numero ? ', n° ' + g.data.numero : '')) + '). Lo stesso file non si importa due volte.'))
  }

  if (IMP.tipo === 'excel') return preparaExcel()
  if (IMP.tipo === 'pdf') return preparaPdf()
  if (IMP.tipo === 'immagine') {
    html(msg, banner('info', '⏳ Preparo la foto…'))
    var c = await comprimiFoto(IMP.file, LATO_PAGINA, 0.85)
    IMP.parti = [{ pagine: 'foto', contenuto: [{ tipo: 'immagine', media_type: 'image/jpeg', dati: await blobInBase64(c.blob) }] }]
    IMP.descrizione = 'Foto, letta come immagine'
    return passoPronto()
  }
  // testo della mail
  IMP.parti = dividiTesto(IMP.testoMail.split(/\r?\n/), null).map(function (t, i, a) {
    return { pagine: 'parte ' + (i + 1) + ' di ' + a.length, contenuto: [{ tipo: 'testo', testo: t }] }
  })
  IMP.descrizione = 'Testo della mail (' + RFC.fmt(IMP.testoMail.length, 0) + ' caratteri)'
  passoPronto()
}

// Divide righe di testo in parti da ~TESTO_PER_PARTE caratteri. intestazione:
// righe da ripetere in cima a ogni parte (es. la riga dei titoli di colonna).
function dividiTesto(righe, intestazione) {
  var parti = [], cur = [], len = 0
  var testa = intestazione ? intestazione.join('\n') + '\n' : ''
  righe.forEach(function (r) {
    if (len + r.length > TESTO_PER_PARTE && cur.length) { parti.push(testa + cur.join('\n')); cur = []; len = 0 }
    cur.push(r); len += r.length + 1
  })
  if (cur.length) parti.push(testa + cur.join('\n'))
  return parti
}

// ── Excel: solo fogli visibili; se più di uno, si chiede quale ──────────────
async function preparaExcel() {
  await caricaLibreria('xlsx')
  var wb = XLSX.read(IMP.buffer, { type: 'array', cellDates: true })
  var info = (wb.Workbook && wb.Workbook.Sheets) || []
  var visibili = wb.SheetNames.filter(function (n, i) { return !(info[i] && info[i].Hidden) })
  IMP.fogli = visibili.map(function (n) {
    var righe = righeFoglio(wb.Sheets[n])
    var testo = righe.slice(0, 15).map(function (r) { return r.join(' ') }).join(' ').toLowerCase()
    return { nome: n, righe: righe, nostro: /carpenteria ticinese/.test(testo),
             conPrezzi: righe.filter(function (r) { return r.some(function (c) { return RFC.numero(c) != null && /\d/.test(c) }) }).length }
  })
  if (!IMP.fogli.length) return html('i-msg', banner('err', 'Il file Excel non ha fogli visibili.'))
  var nascosti = wb.SheetNames.length - visibili.length
  if (IMP.fogli.length === 1) return usaFoglio(IMP.fogli[0], nascosti)
  // più fogli visibili: si chiede, consigliando quello intestato a noi
  var consigliato = IMP.fogli.filter(function (f) { return f.nostro })[0] || IMP.fogli.slice().sort(function (a, b) { return b.conPrezzi - a.conPrezzi })[0]
  el('i-avanti').disabled = false
  apriFinestra({
    titolo: 'Quale foglio leggo?',
    html: '<p>Il file ha ' + IMP.fogli.length + ' fogli visibili' + (nascosti ? ' (e ' + nascosti + ' nascosti, ignorati)' : '') + '. Scegli quello con i prezzi per noi.</p>' +
      IMP.fogli.map(function (f) {
        return '<label class="scelta"><input type="radio" name="foglio" value="' + esc(f.nome) + '"' + (f === consigliato ? ' checked' : '') + '> ' +
          '<span><strong>' + esc(f.nome) + '</strong> — ' + f.righe.length + ' righe' +
          (f.nostro ? ' · ' + tag('ok', '✔️', 'intestato a Carpenteria Ticinese') : ' · ' + tag('warn', '⚠️', 'non intestato a noi')) +
          (f === consigliato ? ' · ' + tag('info', '👍', 'consigliato') : '') + '</span></label>'
      }).join(''),
    pulsanti: [
      { testo: 'Annulla', sinistra: true, azione: function (f) { f.chiudi() } },
      { testo: 'Usa questo foglio', classe: 'btn-primario', azione: function (fin) {
          var n = fin.q('input[name="foglio"]:checked').value
          fin.chiudi()
          usaFoglio(IMP.fogli.filter(function (f) { return f.nome === n })[0], nascosti)
        } }
    ]
  })
}

// Le celle del foglio come testo. Per i numeri:
//  • se il testo mostrato vale lo stesso numero (es. «2200.010» = 2200.01,
//    «1'390.00»), si tiene il testo mostrato: i codici non perdono gli zeri;
//  • altrimenti (es. mostrato «2.48», vero 2.47775) si tiene il valore vero,
//    senza il «rumore» della virgola mobile (0.43724999999999997 → 0.43725).
function righeFoglio(ws) {
  if (!ws || !ws['!ref']) return []
  var rg = XLSX.utils.decode_range(ws['!ref']), out = []
  for (var R = rg.s.r; R <= rg.e.r; R++) {
    var riga = []
    for (var C = rg.s.c; C <= rg.e.c; C++) {
      var c = ws[XLSX.utils.encode_cell({ r: R, c: C })]
      var s = ''
      if (c && c.v != null) {
        if (c.t === 'n') {
          var vero = String(Number(c.v.toFixed(8)))
          s = (c.w && RFC.numero(c.w) === c.v) ? c.w.trim() : vero
        } else if (c.t === 'd' || c.v instanceof Date) {
          s = RFC.fmtData(new Date(c.v).toISOString().slice(0, 10))
        } else s = String(c.w != null ? c.w : c.v)
      }
      riga.push(s.replace(/\s+/g, ' ').trim())
    }
    while (riga.length && riga[riga.length - 1] === '') riga.pop()
    if (riga.some(function (x) { return x !== '' })) out.push(riga)
  }
  return out
}

// La riga dei titoli di colonna: fra le prime 30, quella con più parole da
// titolo (codice, descrizione, prezzo, UM, sconto…). Non la prima che capita.
function rigaTitoli(righe) {
  var re = /codice|descri|prezzo|price|listino|^um$|unit|sconto|rincaro|netto|quantit|importo|finale/i
  var meglio = -1, punti = 1
  righe.slice(0, 30).forEach(function (r, i) {
    var p = r.filter(function (c) { return c && RFC.numero(c) == null && re.test(c) }).length
    if (p > punti) { punti = p; meglio = i }
  })
  return meglio
}

function usaFoglio(foglio, nascosti) {
  IMP.foglio = foglio.nome
  var righe = foglio.righe
  // Scheda di richiesta compilata dal fornitore: colonna «Codice CT» → senza AI
  var iTitoli = righe.findIndex(function (r) { return r.some(function (c) { return /^codice ct$/i.test(c) }) })
  if (iTitoli >= 0) return leggiSchedaRichiesta(righe, iTitoli)
  // riga dei titoli (si ripete in cima a ogni parte mandata all'AI)
  var iTit = rigaTitoli(righe)
  var testa = iTit >= 0 ? righe.slice(0, iTit + 1) : righe.slice(0, 1)
  var corpo = iTit >= 0 ? righe.slice(iTit + 1) : righe.slice(1)
  var testoRighe = corpo.map(function (r) { return r.join(' | ') })
  var intest = testa.map(function (r) { return r.filter(Boolean).join(' | ') })
  IMP.parti = dividiTesto(testoRighe, intest).map(function (t, i, a) {
    return { pagine: 'foglio «' + foglio.nome + '», parte ' + (i + 1) + ' di ' + a.length, contenuto: [{ tipo: 'testo', testo: t }] }
  })
  IMP.descrizione = 'Excel, foglio «' + foglio.nome + '»: ' + corpo.length + ' righe' + (nascosti ? ' (fogli nascosti ignorati: ' + nascosti + ')' : '')
  passoPronto()
}

// La NOSTRA scheda di richiesta, compilata dal fornitore: si abbina per codice, senza AI.
function leggiSchedaRichiesta(righe, iTit) {
  var t = righe[iTit].map(function (c) { return c.toLowerCase() })
  function col(re) { return t.findIndex(function (c) { return re.test(c) }) }
  var cCod = col(/^codice ct$/), cDesc = col(/descrizione/), cQ = col(/quantit/), cU = col(/^unit/),
      cP = col(/prezzo unitario/), cS = col(/sconto/), cN = col(/^netto/), cNote = col(/^note/)
  var testa = {}
  righe.slice(0, iTit).forEach(function (r) {
    var k = (r[0] || '').toLowerCase().replace(/:$/, '')
    if (/fornitore/.test(k)) testa.fornitore = r[1]
    if (/richiesta/.test(k)) testa.numero = r[1]
    if (/^data/.test(k)) testa.data = RFC.dataISO(r[1])
  })
  var righeAI = righe.slice(iTit + 1).filter(function (r) { return r[cCod] }).map(function (r) {
    var p = RFC.numero(r[cP]), s = RFC.numero(r[cS]), n = RFC.numero(r[cN])
    return { codice: null, codice_ct: r[cCod], descrizione: r[cDesc] || r[cCod], marca: null, unita: r[cU] || null,
             quantita: RFC.numero(r[cQ]), listino: p, modifiche: s ? [{ tipo: 'sconto', percentuale: s }] : [],
             netto_dichiarato: n, extra: null, variante: false, tassa: false, nota: cNote >= 0 ? (r[cNote] || null) : null }
  }).filter(function (r) { return r.listino != null || r.netto_dichiarato != null })
  IMP.schedaRichiesta = true
  IMP.letto = { nessun_prezzo: !righeAI.length, testata: { fornitore: testa.fornitore || null, numero: testa.numero || null,
                data: testa.data || null, valido_fino: null, valuta: null, condizioni: null, tipo: 'offerta', partita_iva: null },   // v8.1 giro 3: senza data → avviso e domanda (MAH-03), mai oggi in silenzio
                righe: righeAI, pagine_ignorate: null }
  IMP.descrizione = 'Scheda di richiesta compilata (' + righeAI.length + ' righe): abbinamento per «Codice CT», senza AI'
  dopoLettura()
}

// ── PDF: testo se è buono, immagini se è scansionato o rovinato ─────────────
async function preparaPdf() {
  html('i-msg', banner('info', '⏳ Apro il PDF…'))
  await caricaLibreria('pdf')
  var pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(IMP.buffer.slice(0)) }).promise
  if (pdf.numPages > 40) return html('i-msg', banner('err', 'Il PDF ha ' + pdf.numPages + ' pagine: dividilo (massimo 40).'))
  var pagine = [], pezzi = 0, sovrapposti = 0
  for (var i = 1; i <= pdf.numPages; i++) {
    var pg = await pdf.getPage(i)
    var tc = await pg.getTextContent()
    var s = sovrapposizioni(tc)
    pezzi += s.pezzi; sovrapposti += s.sovrapposti
    pagine.push(righeDaTesto(tc))
  }
  var testo = pagine.map(function (p) { return p.join('\n') }).join('\n')
  var q = qualitaTesto(testo, pdf.numPages, pezzi ? sovrapposti / pezzi : 0)
  var immagini = IMP.forzaImmagini || q.scarso
  if (immagini) {
    html('i-msg', banner('info', '⏳ ' + (IMP.forzaImmagini ? 'Leggo il PDF come immagine' : q.motivo + ': lo leggo come immagine') + '. Preparo le pagine…'))
    var img = []
    for (var j = 1; j <= pdf.numPages; j++) {
      var p = await pdf.getPage(j)
      var vp1 = p.getViewport({ scale: 1 })
      var scala = LATO_PAGINA / Math.max(vp1.width, vp1.height)
      var vp = p.getViewport({ scale: scala })
      var c = document.createElement('canvas')
      c.width = Math.round(vp.width); c.height = Math.round(vp.height)
      var ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
      // intent «print»: disegna senza aspettare l'animazione dello schermo, così
      // funziona anche se la pagina è in secondo piano (telefono, altra scheda).
      await p.render({ canvasContext: ctx, viewport: vp, intent: 'print' }).promise
      var blob = await new Promise(function (ok) { c.toBlob(ok, 'image/jpeg', 0.85) })
      img.push({ tipo: 'immagine', media_type: 'image/jpeg', dati: await blobInBase64(blob) })
    }
    IMP.parti = []
    for (var k = 0; k < img.length; k += PAGINE_PER_PARTE) {
      IMP.parti.push({ pagine: 'pagine ' + (k + 1) + '-' + Math.min(img.length, k + PAGINE_PER_PARTE) + ' di ' + img.length,
                       contenuto: img.slice(k, k + PAGINE_PER_PARTE) })
    }
    IMP.descrizione = 'PDF di ' + pdf.numPages + (pdf.numPages === 1 ? ' pagina' : ' pagine') + ', letto come IMMAGINE' + (IMP.forzaImmagini ? '' : ' (' + q.motivo + ')')
  } else {
    // Le parti si fanno per NUMERO DI PREZZI, non solo per lunghezza: una
    // pagina a griglia (Agrop) ha 100 e più prezzi in poco testo, e una
    // risposta troppo lunga l'AI la riassume. Massimo ~70 prezzi per parte.
    IMP.parti = partiPerPrezzi(pagine).map(function (t, i, a) {
      return { pagine: 'parte ' + (i + 1) + ' di ' + a.length, contenuto: [{ tipo: 'testo', testo: t }] }
    })
    IMP.descrizione = 'PDF di ' + pdf.numPages + (pdf.numPages === 1 ? ' pagina' : ' pagine') + ', letto come TESTO'
  }
  passoPronto()
}

var PREZZI_PER_PARTE = 110
function contaPrezzi(t) { return (String(t).match(/\d[\d']*[.,]\d{2}(?![\d])/g) || []).length }

// pagine: array di pagine, ognuna un array di righe. Ritorna i testi delle parti.
function partiPerPrezzi(pagine) {
  var parti = [], cur = [], prezzi = 0, car = 0
  function chiudi() { if (cur.length) parti.push(cur.join('\n')); cur = []; prezzi = 0; car = 0 }
  pagine.forEach(function (righe, i) {
    var intestazione = '=== PAGINA ' + (i + 1) + ' di ' + pagine.length + ' ==='
    var pp = contaPrezzi(righe.join('\n')), cc = righe.join('\n').length
    if (cur.length && (prezzi + pp > PREZZI_PER_PARTE || car + cc > TESTO_PER_PARTE)) chiudi()
    if (pp <= PREZZI_PER_PARTE && cc <= TESTO_PER_PARTE) {
      cur.push(intestazione); cur = cur.concat(righe); prezzi += pp; car += cc
      return
    }
    // pagina troppo piena: si divide per righe. Ogni pezzo ripete le ultime
    // righe SENZA prezzi che lo precedono (i titoli di colonna: «13 mm 16 mm…»),
    // altrimenti l'AI non saprebbe a che colonna corrisponde un prezzo.
    chiudi()
    var pezzo = [], pzP = 0, pzC = 0, n = 1, titoli = []
    righe.forEach(function (r) {
      var p = contaPrezzi(r)
      if (pezzo.length && (pzP + p > PREZZI_PER_PARTE || pzC + r.length > TESTO_PER_PARTE)) {
        parti.push(intestazione + ' (pezzo ' + n++ + ')\n' + pezzo.join('\n'))
        pezzo = titoli.slice(); pzP = 0; pzC = pezzo.join('\n').length
        if (pezzo.length) pezzo.unshift('(titoli ripetuti dalla parte sopra:)')
      }
      pezzo.push(r); pzP += p; pzC += r.length
      if (p === 0 && r.trim()) { titoli.push(r); if (titoli.length > 4) titoli.shift() }
    })
    if (pezzo.length) parti.push(intestazione + ' (pezzo ' + n + ')\n' + pezzo.join('\n'))
  })
  chiudi()
  return parti
}

// Ricostruisce le righe del PDF dalle posizioni dei pezzi di testo.
function righeDaTesto(tc) {
  var pezzi = tc.items.filter(function (it) { return it.str && it.str.trim() }).map(function (it) {
    return { x: it.transform[4], y: it.transform[5], s: it.str, w: it.width || 0 }
  })
  pezzi.sort(function (a, b) { return Math.abs(b.y - a.y) > 2.5 ? b.y - a.y : a.x - b.x })
  var righe = [], cur = null
  pezzi.forEach(function (p) {
    if (!cur || Math.abs(cur.y - p.y) > 2.5) { cur = { y: p.y, pz: [] }; righe.push(cur) }
    cur.pz.push(p)
  })
  return righe.map(function (r) {
    r.pz.sort(function (a, b) { return a.x - b.x })
    var out = '', fine = null
    r.pz.forEach(function (p) {
      if (fine != null) out += (p.x - fine > 12 ? ' | ' : ' ')
      out += p.s.trim(); fine = p.x + p.w
    })
    return out
  })
}

// Pezzi di testo che si sovrappongono sulla stessa riga: succede quando il PDF
// ha due strati di testo uno sopra l'altro (es. Lattonieri Abile: 34%; le
// offerte normali: 0%). Letto come testo, mescolerebbe voci diverse.
function sovrapposizioni(tc) {
  var pz = tc.items.filter(function (it) { return it.str && it.str.trim() }).map(function (it) {
    return { x: it.transform[4], y: it.transform[5], w: it.width || 0, h: Math.abs(it.transform[3]) || 8 }
  })
  var sopra = 0
  for (var a = 0; a < pz.length; a++) {
    for (var b = 0; b < pz.length; b++) {
      if (a === b) continue
      var A = pz[a], B = pz[b]
      if (Math.abs(A.y - B.y) < Math.min(A.h, B.h) * 0.5 && A.x < B.x + B.w - 2 && B.x < A.x + A.w - 2) { sopra++; break }
    }
  }
  return { pezzi: pz.length, sovrapposti: sopra }
}

// Testo «scarso»: poche lettere per pagina (scansione), testo a strati
// sovrapposti, o parole mescolate (es. «sRpimeoszsioonree»).
function qualitaTesto(t, pagine, quotaSovrapposta) {
  var parole = t.match(/[A-Za-zÀ-ÿ]{4,}/g) || []
  var strane = parole.filter(function (w) { return /[a-zà-ÿ][A-ZÀ-Ý]/.test(w) }).length
  var perPagina = t.replace(/\s/g, '').length / Math.max(1, pagine)
  if (perPagina < 150) return { scarso: true, motivo: 'Sembra scansionato (quasi niente testo)' }
  if ((quotaSovrapposta || 0) > 0.05) return { scarso: true, motivo: 'Il testo del PDF è rovinato (strati sovrapposti)' }
  if (parole.length && strane / parole.length > 0.03) return { scarso: true, motivo: 'Il testo del PDF è rovinato' }
  return { scarso: false }
}

// ═════════════════════════════════════════════════════════════════════════════
// PASSO 2 — pronto per la lettura, con il costo stimato
// ═════════════════════════════════════════════════════════════════════════════
function stimaCostoUsd(parti) {
  var input = 0, output = 0
  parti.forEach(function (p) {
    input += 2200
    p.contenuto.forEach(function (c) {
      // misurato sulle letture vere (ottobre 2026): ~1 token scritto per carattere
      // letto, e ~35 token per ogni prezzo nelle griglie fitte
      if (c.tipo === 'testo') { input += c.testo.length / 3.2; output += Math.max(c.testo.length * 1.1, contaPrezzi(c.testo) * 35) }
      else { input += 3600; output += 1800 }
    })
    output += 600
  })
  return (input * 4 + output * 20) / 1e6
}

function passoPronto() {
  IMP.stimaUsd = stimaCostoUsd(IMP.parti)
  var v = el('vista-importa')
  v.innerHTML = intestazioneImport(2) +
    '<div class="scheda"><h2>Pronto da leggere</h2>' +
      '<p>📄 ' + esc(IMP.descrizione) + '</p>' +
      '<p>🤖 Letture AI: <strong>' + IMP.parti.length + '</strong> · costo stimato <strong>circa ' + RFC.fmt(costoCHF(IMP.stimaUsd)) +
        ' CHF</strong> (' + RFC.fmt(IMP.stimaUsd, 3) + ' $), più l\'abbinamento.</p>' +
      '<p class="aiuto">L\'AI legge e propone. Non decide i prezzi e non salva niente: il netto lo calcola il programma e salvi tu.</p>' +
      '<div id="i-progresso" aria-live="polite"></div>' +
    '</div>' +
    '<div class="barra-azioni"><button type="button" class="btn" id="i-annulla">Annulla</button>' +
      '<div class="spazio"></div><button type="button" class="btn btn-primario" id="i-leggi">🤖 Leggi con l\'AI</button></div>'
  el('i-annulla').addEventListener('click', function () { nuovoImport(); passo1() })
  el('i-leggi').addEventListener('click', function () {
    el('i-leggi').disabled = true
    leggiConAI().catch(function (e) {
      html('i-progresso', banner('err', esc('Lettura non riuscita: ' + spiegaErrore(e))))
      el('i-leggi').disabled = false
    })
  })
}

async function leggiConAI() {
  var risultati = new Array(IMP.parti.length), fatte = 0, usd = 0
  function progresso() {
    html('i-progresso', banner('info', '⏳ Lettura ' + fatte + ' di ' + IMP.parti.length + ' completate… (' + RFC.fmt(costoCHF(usd)) + ' CHF finora)'))
  }
  progresso()
  async function leggiParte(contenuto, pagine) {
    try {
      var j = await chiamaWorker({ compito: 'offerta', parti: contenuto, pagine: pagine })
      usd += j.uso.costo_usd
      return [j.dati]
    } catch (e) {
      // risposta troppo lunga: si divide il testo a metà e si riprova (una volta)
      if (/troppo lunga/i.test(e.message) && contenuto.length === 1 && contenuto[0].tipo === 'testo') {
        var righe = contenuto[0].testo.split('\n'), meta = Math.ceil(righe.length / 2)
        var a = await leggiParte([{ tipo: 'testo', testo: righe.slice(0, meta).join('\n') }], pagine + ' (1ª metà)')
        var b = await leggiParte([{ tipo: 'testo', testo: righe[0] + '\n' + righe.slice(meta).join('\n') }], pagine + ' (2ª metà)')
        return a.concat(b)
      }
      throw e
    }
  }
  var coda = IMP.parti.map(function (p, i) { return i })
  async function lavoratore() {
    while (coda.length) {
      var i = coda.shift()
      risultati[i] = await leggiParte(IMP.parti[i].contenuto, IMP.parti[i].pagine)
      fatte++; progresso()
    }
  }
  var lav = []
  for (var k = 0; k < Math.min(PARALLELE, IMP.parti.length); k++) lav.push(lavoratore())
  await Promise.all(lav)
  IMP.usd = usd
  // unione: testata dalla prima parte che ce l'ha, righe in ordine
  var tutti = [].concat.apply([], risultati)
  var testata = {}
  tutti.forEach(function (d) {
    var t = d.testata || {}
    Object.keys(t).forEach(function (k) { if (testata[k] == null && t[k] != null) testata[k] = t[k] })
  })
  IMP.letto = {
    nessun_prezzo: tutti.every(function (d) { return d.nessun_prezzo || !(d.righe || []).length }),
    testata: testata,
    righe: [].concat.apply([], tutti.map(function (d) { return d.righe || [] })),
    pagine_ignorate: tutti.map(function (d) { return d.pagine_ignorate }).filter(Boolean).join(' · ')
  }
  dopoLettura()
}

// ═════════════════════════════════════════════════════════════════════════════
// Dopo la lettura: regole fisse, fornitore, abbinamento
// ═════════════════════════════════════════════════════════════════════════════
function dopoLettura() {
  var v = el('vista-importa')
  if (IMP.letto.nessun_prezzo) {
    v.innerHTML = intestazioneImport(2) +
      banner('info', '∅ <strong>Nessun prezzo trovato.</strong> Il documento non contiene prezzi d\'acquisto: non è stato salvato niente.' +
        (IMP.letto.pagine_ignorate ? '<br><span class="piccolo">' + esc(IMP.letto.pagine_ignorate) + '</span>' : '')) +
      (IMP.usd ? '<p class="dim">Costo della lettura: ' + RFC.fmt(costoCHF(IMP.usd)) + ' CHF.</p>' : '') +
      '<button type="button" class="btn btn-primario" id="i-nuovo">📥 Importa un altro documento</button>'
    el('i-nuovo').addEventListener('click', function () { nuovoImport(); passo1() })
    return
  }
  // Regola fissa (non dipende dall'AI): nel testo del documento, un codice
  // preceduto da «VAR» è una variante, anche se l'AI ha tolto la scritta.
  var testoDoc = IMP.parti.map(function (p) {
    return p.contenuto.filter(function (c) { return c.tipo === 'testo' }).map(function (c) { return c.testo }).join('\n')
  }).join('\n')
  // v8.0: con RF_31 la riga della tassa resta da decidere (applicaTasse, quando si sa il fornitore); senza RF_31 come prima.
  // Registro che non si legge (errore): come con RF_31, così nessuna tassa si somma da sola (tutte gialle).
  IMP.righe = RFC.preparaRighe(IMP.letto.righe, { tasseNuove: !!(RF.tasse && RF.tasse.attive) || tasseNonLette() }).map(function (r, i) {
    r.i = i; r.articoloId = null; r.fonte = null; r.sicura = false; r.candidati = []
    r.confermata = false; r.ignorata = false; r.fattoreManuale = null
    if (!r.variante && r.codice && testoDoc &&
        new RegExp('(^|[\\s|])VAR[\\s|]+' + r.codice.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w.])', 'm').test(testoDoc)) {
      r.variante = true
      r.info.push('Variante: nel documento la riga è segnata «VAR»')
    }
    return r
  })
  IMP.ignorate = IMP.letto.pagine_ignorate || ''
  // fornitore: per nome normalizzato o per partita IVA
  var t = IMP.letto.testata || {}
  var trovato = indovinaFornitore(t.fornitore, t.partita_iva)
  IMP.contattoId = trovato ? trovato.contatto.id : null
  sceltaFornitore()
}

function indovinaFornitore(nome, piva) {
  var cifre = String(piva || '').replace(/\D/g, '')
  if (cifre.length >= 6) {
    var perIva = RF.fornitori.filter(function (f) { return f.contatto && String(f.contatto.uid_partita_iva || '').replace(/\D/g, '') === cifre })[0]
    if (perIva) return perIva
  }
  var n = RFC.nomeNorm(nome || '')
  if (n.length < 3) return null
  var esatto = RF.fornitori.filter(function (f) { return f.contatto && f._norm === n })[0]
  if (esatto) return esatto
  return RF.fornitori.filter(function (f) {
    return f.contatto && f._norm.length >= 4 && (f._norm.indexOf(n) >= 0 || n.indexOf(f._norm) >= 0)
  })[0] || null
}

function sceltaFornitore() {
  var t = IMP.letto.testata || {}
  var v = el('vista-importa')
  v.innerHTML = intestazioneImport(3) + '<div id="i-tasse"></div>' +
    '<div class="scheda"><h2>🏭 Fornitore</h2>' +
      '<p>Nel documento: <strong>' + esc(t.fornitore || '(non scritto)') + '</strong>' + (t.partita_iva ? ' · ' + esc(t.partita_iva) : '') +
        (t.numero ? ' · n° <strong>' + esc(t.numero) + '</strong>' : '') + (t.data ? ' · del ' + esc(dataQuattro(RFC.dataISO(t.data) || t.data)) : '') + '</p>' +
      '<label for="i-forn">Fornitore in Anagrafiche</label><select id="i-forn">' + opzioniFornitori(IMP.contattoId, true) + '</select>' +
      (IMP.contattoId ? '' : banner('warn', 'Non trovo questo fornitore in Anagrafiche. Crealo lì (categoria «Fornitori»), poi premi «🔄 Ricarica fornitori».')) +
      '<div class="gruppo-btn" style="margin-top:10px">' +
        '<a class="btn" href="' + URL_RUBRICA + '#nuovo-contatto-rubrica" target="_blank" rel="noopener">📇 Crea in Anagrafiche</a>' +   // = URL_ANAG_NUOVO (base.js): scritto così per la prova delle tasse in node
        (t.fornitore ? '<button type="button" class="btn" id="i-copia-nome">📋 Copia il nome</button>' : '') +
        '<button type="button" class="btn" id="i-ricarica">🔄 Ricarica fornitori</button>' +
      '</div>' +
      '<div id="i-msg" style="margin-top:12px"></div>' +
    '</div>' +
    '<div class="barra-azioni"><button type="button" class="btn" id="i-annulla">Annulla</button>' +
      '<div class="info">' + IMP.righe.length + ' voci lette · ' + RFC.fmt(costoCHF(IMP.usd)) + ' CHF</div>' +
      '<button type="button" class="btn btn-primario" id="i-avanti">Avanti →</button></div>'
  mostraTasseImport()
  el('i-annulla').addEventListener('click', annullaImport)
  if (el('i-copia-nome')) el('i-copia-nome').addEventListener('click', function () { copiaTesto(t.fornitore) })
  el('i-ricarica').addEventListener('click', async function () {
    await caricaFornitori(true)
    var f = indovinaFornitore(t.fornitore, t.partita_iva)
    if (f && !IMP.contattoId) IMP.contattoId = f.contatto.id
    sceltaFornitore()
  })
  el('i-avanti').addEventListener('click', async function () {
    var c = el('i-forn').value
    if (!c) return html('i-msg', banner('warn', 'Scegli il fornitore.'))
    el('i-avanti').disabled = true
    try { IMP.contattoId = c; await preparaAbbinamento() }
    catch (e) { el('i-avanti').disabled = false; html('i-msg', banner('err', esc(spiegaErrore(e)))) }
  })
}

async function annullaImport() {
  if (IMP && IMP.righe.length && !(await conferma('Annulla l\'import', 'Le righe lette non vengono salvate. La lettura AI è già stata pagata (' + RFC.fmt(costoCHF(IMP.usd)) + ' CHF).', 'Annulla l\'import', true))) return
  nuovoImport(); passo1()
}

// v8.0: le tasse. Regola «la riga sopra» se per questo fornitore è accesa (con RF_33 per tutti, anche i fornitori appena creati);
// si legge dal database ADESSO (il fornitore può essere nato in questo import). Se non si legge: tutte gialle, mai indovinare.
async function applicaTasseImport() {
  var T = RF.tasse || {}, regola = false, motivo = null
  if (!T.attive && !T.errore && !IMP.righe.some(function (r) { return r.tassa })) return     // senza RF_31: come la v7.9
  IMP.tasseNonLette = !!T.errore
  if (T.errore) motivo = MOTIVO_TASSE_NON_LETTE
  else if (!T.attive) motivo = 'il registro delle tasse non c\'è sul database'
  else {
    var rr = await conRiprova(function () { return sb.from('rf_fornitori').select('id,tasse_riga_prima').eq('id', IMP.fornitoreId) })
    var letta = !rr.error && rr.data && rr.data.length === 1
    regola = letta ? rr.data[0].tasse_riga_prima === true : false
    RF.tasse.rigaPrima[IMP.fornitoreId] = regola
    if (!letta) motivo = 'la regola delle tasse di questo fornitore non si legge (esci e rientra; se continua, avvisa il titolare)'
    // tasse rimaste gialle SOLO perché il registro non si leggeva: ora si decidono davvero (non quelle già confermate o ignorate)
    IMP.righe.forEach(function (r) {
      if (!r.tassaDaAssegnare || r.tassaDaAssegnare.motivo !== MOTIVO_TASSE_NON_LETTE || r.confermata || r.ignorata) return
      r.tassaDaAssegnare = null; r.tassaValutata = false
      r.avvisi = (r.avvisi || []).filter(function (x) { return !/^Tassa da assegnare/.test(x) })
    })
  }
  IMP.righe = RFC.applicaTasse(IMP.righe, { rigaPrima: regola, unita: RF.unita, motivoNo: motivo })
  IMP.righe.forEach(function (r, i) { r.i = i })
}
// registro letto di nuovo (🔄 Riprova, o rientrando in Importa) mentre la finestra di conferma è aperta
async function riapplicaTasseImport() {
  if (!IMP.tasseNonLette || tasseNonLette()) return
  var prima = IMP.righe.map(function (r) { return [r, (r.tasse || []).length] })
  await applicaTasseImport()
  prima.forEach(function (x) { if ((x[0].tasse || []).length !== x[1]) x[0].confermata = false })     // prezzo cambiato: si riconferma
  IMP.righe.forEach(calcolaRiga)
}

async function preparaAbbinamento() {
  html('i-msg', banner('info', '⏳ Preparo l\'abbinamento…'))
  if (!(await sessioneValida())) return
  IMP.fornitoreId = await assicuraFornitoreRadar(IMP.contattoId)
  IMP.fornitore = fornitoreDaId(IMP.fornitoreId)
  var rad = IMP.fornitore.radar || {}
  await applicaTasseImport()   // v8.0: le tasse
  IMP.tipoNuovi = (rad.attivita || []).indexOf('Subappalti') >= 0 ? 'Subappalto' : 'Materiale'
  var t = IMP.letto.testata || {}
  var q = await Promise.all([
    sb.from('rf_abbinamenti').select('*').eq('fornitore_id', IMP.fornitoreId),
    // v8.1 giro 3: a pagine (il server ne dà al massimo 1000 per volta): un fornitore grande non perde prezzi, avvisi e variazioni
    leggiAPagine(function () { return sb.from('rf_v_prezzi_attuali').select('*').eq('fornitore_id', IMP.fornitoreId).order('id') })
      .then(function (x) { return { data: x } }, function (e) { return { error: e } }),
    t.numero ? sb.from('rf_documenti').select('id,numero,versione,data_documento,creato_il,creato_iniziali').eq('fornitore_id', IMP.fornitoreId).eq('numero', t.numero).order('versione', { ascending: false }).limit(1)
             : Promise.resolve({ data: [] })
  ])
  q.forEach(function (x) { if (x.error) throw x.error })
  IMP.memoria = (q[0].data || []).filter(function (m) { var a = articoloDaId(m.articolo_id); return !(a && a.nel_cestino) })   // v8.1: mai un articolo nel 🗑️ Cestino
  IMP.prezziAttivi = {}
  ;(q[1].data || []).forEach(function (p) { (IMP.prezziAttivi[p.articolo_id] = IMP.prezziAttivi[p.articolo_id] || []).push(p) })
  IMP.precedente = (q[2].data || [])[0] || null
  IMP.sostituisce = false
  if (IMP.precedente) {
    IMP.sostituisce = await conferma('Nuova versione?',
      'C\'è già l\'offerta n° <strong>' + esc(IMP.precedente.numero) + '</strong> di questo fornitore (versione ' + IMP.precedente.versione +
      ', importata il ' + esc(RFC.timbro(IMP.precedente.creato_iniziali, IMP.precedente.creato_il)) + ').<br><br>' +
      '<strong>Nuova versione: sostituisce la precedente?</strong><br><span class="dim">Sì: i prezzi della versione vecchia che non ci sono più vengono chiusi (restano nello storico).</span>',
      'Sì, sostituisce la precedente')
  }

  // a) memoria (+ «Codice CT» della nostra scheda)
  IMP.righe.forEach(function (r) {
    if (r.codice_ct) {
      var a = articoloDaCodice(r.codice_ct)
      if (a) { r.articoloId = a.id; r.fonte = 'Codice CT'; r.sicura = true }
      // v8.1 (Fable 23.11): il «Codice CT» è di un articolo nel 🗑️ Cestino → messaggio chiaro (mai l'errore generico del codice doppio)
      else if (codiceNelCestino(r.codice_ct)) r.avvisi.push('Il «Codice CT» ' + r.codice_ct + ' è di un articolo nel 🗑️ Cestino: rimettilo con Cerca → 🗑️ Cestino → ♻️ Recupera, poi abbina la riga.')
      return
    }
    var cod = (r.codice || '').trim().toLowerCase(), desc = RFC.descrizioneNorm(r.descrizione)
    var esatte = IMP.memoria.filter(function (m) { return (m.codice_fornitore || '').toLowerCase() === cod && m.descrizione_norm === desc })
    if (esatte.length && (cod || !rad.abbina_solo_codice)) {
      r.articoloId = esatte[0].articolo_id; r.fattoreMemoria = esatte[0].fattore
      r.fonte = cod ? 'memoria (codice)' : 'memoria (descrizione)'; r.sicura = !!cod
      return
    }
    // Stesso codice ma descrizione diversa: SOLO una proposta. Alcuni fornitori
    // usano lo stesso codice per prodotti diversi (Somazzi: 24209999 per tegole
    // e lucernari), quindi non è mai un abbinamento sicuro.
    if (cod) {
      var perCodice = IMP.memoria.filter(function (m) { return (m.codice_fornitore || '').toLowerCase() === cod })
      var articoli = Array.from(new Set(perCodice.map(function (m) { return m.articolo_id })))
      if (articoli.length === 1) {
        r.articoloId = articoli[0]; r.fattoreMemoria = perCodice[0].fattore
        r.fonte = 'memoria (stesso codice, descrizione diversa: controlla)'; r.sicura = false
      }
    }
  })
  // b) l'AI propone fino a 3 candidati per le righe rimaste
  var daAbbinare = IMP.righe.filter(function (r) { return !r.articoloId })
  if (daAbbinare.length && !IMP.schedaRichiesta && RF.imp.worker_url) {
    var articoli = RF.articoli.filter(function (a) { return !a.archiviato }).map(function (a) {
      return { c: a.codice, d: a.descrizione, u: a.unita, k: a.categoria }
    })
    for (var k = 0; k < daAbbinare.length; k += 60) {
      var gruppo = daAbbinare.slice(k, k + 60)
      html('i-msg', banner('info', '⏳ L\'AI cerca gli articoli candidati (' + Math.min(k + 60, daAbbinare.length) + ' di ' + daAbbinare.length + ')…'))
      try {
        var j = await chiamaWorker({ compito: 'abbina', articoli: articoli,
          righe: gruppo.map(function (r) { return { i: r.i, codice: r.codice, descrizione: r.descrizione + (r.marca ? ' (' + r.marca + ')' : ''), unita: r.unita } }) })
        IMP.usd += j.uso.costo_usd
        ;(j.dati.risultati || []).forEach(function (x) {
          var r = IMP.righe[x.i]
          if (!r) return
          r.candidati = (x.candidati || []).map(function (c) { var a = articoloDaCodice(c.codice); return a ? { id: a.id, motivo: c.motivo } : null }).filter(Boolean).slice(0, 3)
          if (r.candidati.length) { r.articoloId = r.candidati[0].id; r.fonte = 'proposta AI'; r.sicura = false }
        })
      } catch (e) {
        html('i-msg', banner('warn', esc('Proposte AI non disponibili: ' + spiegaErrore(e) + '. Abbina a mano.')))
      }
    }
  }
  IMP.righe.forEach(calcolaRiga)
  IMP.passo = 3
  passoConferma()
}

// Prezzo nuovo per unità dell'articolo, prezzo vecchio, stato, avvisi della riga
function calcolaRiga(r) {
  var a = r.articoloId ? articoloDaId(r.articoloId) : null
  r.avvisiRiga = r.avvisi.slice()
  r.stato = null; r.vecchio = null; r.var = null; r.nuovoUnita = null; r.fattore = null; r.oltreSoglia = false
  if (r.ignorata) { r.stato = 'ignora'; return }
  if (!a) { r.stato = 'da_abbinare'; return }
  // v7.7 (punti 50 e 51): stessa unità anche con le abbreviazioni (RT = rotolo, BI = bidone…) → 1, nessuna domanda.
  // Unità diverse: si chiede sempre, con la proposta letta nella descrizione. La conversione resta SEMPRE cambiabile (📏 Cambia conversione).
  r.stessaUnita = RFC.stessaUnita(r.unita, a.unita, RF.unita)
  r.fonteFattore = null
  r.fattoreProposto = r.stessaUnita ? null : RFC.proponiFattore(r.descrizione, r.unita, a.unita, RF.unita)
  if (r.fattoreManuale) { r.fattore = r.fattoreManuale; r.fonteFattore = 'scritta da te' }
  else if (r.stessaUnita) { r.fattore = 1; r.fonteFattore = 'stessa unità' }
  else if (r.fattoreMemoria) { r.fattore = Number(r.fattoreMemoria); r.fonteFattore = 'dalla memoria' }
  if (!r.fattore) r.avvisiRiga.push('Unità diversa (' + (r.unita || '?') + ' → ' + a.unita + '): manca la conversione')
  else if (r.fonteFattore === 'dalla memoria') {
    r.avvisiRiga.push('Controlla la conversione dalla memoria: 1 ' + (r.unita || '?') + ' = ' + RFC.fmt(r.fattore, 4) + ' ' + a.unita +
      (r.fattoreProposto && Math.abs(r.fattoreProposto.fattore - r.fattore) > 1e-6 ? ' (la descrizione dice ' + RFC.fmt(r.fattoreProposto.fattore, 4) + ')' : ''))
  } else if (r.stessaUnita && r.fattore !== 1) {
    r.avvisiRiga.push('Stessa unità (' + (r.unita || '?') + ' = ' + a.unita + ') ma conversione ' + RFC.fmt(r.fattore, 4) + ': controlla')
  }
  r.nuovoUnita = r.fattore ? RFC.nettoUnita(r.netto, r.fattore) : null   // v8.3: conto esatto, come netto_unita del database
  var vecchi = (IMP.prezziAttivi[a.id] || []).filter(function (p) { return p.variante === r.variante })
  var v = vecchi[0]
  if (!v) { r.stato = 'nuovo'; return }
  r.vecchio = v.netto_unita != null ? Number(v.netto_unita) : null
  r.vecchioValuta = v.valuta
  if (r.vecchio == null || r.nuovoUnita == null) { r.stato = 'nuovo'; return }
  r.var = RFC.variazionePct(r.vecchio, r.nuovoUnita)
  if (RFC.fmt(r.vecchio) === RFC.fmt(r.nuovoUnita)) r.stato = 'uguale'
  else r.stato = r.nuovoUnita > r.vecchio ? 'aumento' : 'calo'
  var soglia = Number(RF.imp.soglia_variazione_pct) || 15
  if (r.var != null && Math.abs(r.var) > soglia) {
    r.oltreSoglia = true
    r.avvisiRiga.push('Variazione oltre il ' + RFC.fmt(soglia, 0) + '%: controlla bene')
  }
}

// La riga «📏 conversione» di una voce: sempre visibile se le unità sono diverse o se la conversione non è 1, con il tasto per cambiarla.
function rigaConversione(r, a) {
  if (r.stessaUnita && r.fattore === 1 && !r.fattoreManuale) {
    return '<div class="conversione piccolo">📏 ' + esc(r.unita || a.unita) + ' = ' + esc(a.unita) + ' (stessa unità)</div>'
  }
  var testo = r.fattore
    ? '📏 1 ' + esc(r.unita || '?') + ' = <strong>' + RFC.fmt(r.fattore, 4) + ' ' + esc(a.unita) + '</strong> · ' + esc(r.fonteFattore || '')
    : '📏 <strong>Manca la conversione:</strong> 1 ' + esc(r.unita || '?') + ' = quanti ' + esc(a.unita) + '?' +
      (r.fattoreProposto ? '<br>Proposta: ' + RFC.fmt(r.fattoreProposto.fattore, 4) + ' ' + esc(a.unita) + ' (' + esc(r.fattoreProposto.perche) + ')' : '')
  return '<div class="conversione' + (r.fattore ? '' : ' manca') + '">' + testo +
    '<div><button type="button" class="btn btn-piccolo' + (r.fattore ? '' : ' btn-primario') + '" data-conversione="' + r.i + '">' +
    (r.fattore ? '📏 Cambia conversione' : '📏 Scrivi la conversione') + '</button></div></div>'
}

var STATI = {
  nuovo: ['info', '🆕', 'Nuovo'], aumento: ['warn', '▲', 'Aumento'], calo: ['ok', '▼', 'Calo'],
  uguale: ['', '＝', 'Uguale'], da_abbinare: ['err', '❓', 'Da abbinare'], ignora: ['', '🚫', 'Ignora']
}
function confermabileInBlocco(r) {
  return r.sicura && (r.fonte === 'memoria (codice)' || r.fonte === 'Codice CT') && r.articoloId && !r.ignorata && r.fattore && !r.avvisiRiga.length &&
    !doppiaDi(r)   // v8.1 (MAH-02): una riga doppia si decide a mano, mai con «Conferma tutte»
}

// v8.1 (MAH-02, controllo generale 26.11): RIGHE DOPPIE = due righe dello stesso documento sullo stesso articolo,
// con la stessa variante sì/no. Nel database (rf_t_prezzo_dopo, 03_SCHEMA_RADAR) ne resta attivo UN prezzo solo:
// prima si diceva «Salvati 2 prezzi» e uno spariva in silenzio. Ora: avviso sulle righe, «⭐ Tieni questa», e al Salva
// la scelta detta in chiaro. Avviso, non blocco.
function chiaveDoppia(r) { return r.articoloId + '|' + (r.variante ? 'variante' : 'base') }
// v8.1 giro 2 (R3, controllo separato 26.11): la riga che il Salva manda davvero. La finestra «Righe doppie» conta
// SOLO queste: prima contava anche una riga confermata senza conversione, che poi non partiva (si diceva «tengo» una riga mai salvata).
function salvabileImport(r) { return !!(r.confermata && r.articoloId && r.fattore) }
function righeDoppie(soloSalvabili) {
  var g = {}, ordine = []
  IMP.righe.forEach(function (r) {
    if (!r.articoloId || r.ignorata || (soloSalvabili && !salvabileImport(r))) return
    var k = chiaveDoppia(r)
    if (!g[k]) { g[k] = []; ordine.push(k) }
    g[k].push(r)
  })
  return ordine.map(function (k) { return g[k] }).filter(function (x) { return x.length > 1 })
}
function doppiaDi(r) {
  if (!r.articoloId || r.ignorata) return null
  var k = chiaveDoppia(r)
  var altre = IMP.righe.filter(function (x) { return x !== r && x.articoloId && !x.ignorata && chiaveDoppia(x) === k })
  return altre.length ? altre : null
}
function nomeRigaImport(r) {
  return (r.codice ? r.codice + ' · ' : '') + (r.descrizione || '') + ' (' + (r.nuovoUnita != null ? RFC.fmt(r.nuovoUnita) : RFC.fmt(r.netto)) + ' ' + valutaImport() + ')'
}

// v8.1 (MAH-03 / MAH-04, controllo generale 26.11): la data del documento è la data dei prezzi.
// Manca → prima diventava OGGI in silenzio (il prezzo vecchio passava per il più recente). Nel futuro → il prezzo
// diventava subito quello usato e i prezzi veri arrivati dopo (data più vecchia) entravano «sostituiti».
// Ora: campo «📅 Data del documento» al passo 3, avviso sotto, e al Salva la scelta detta in chiaro. Avvisi, non blocchi.
function dataDocImport() {
  if (IMP.dataDoc === undefined) IMP.dataDoc = RFC.dataISO((IMP.letto && IMP.letto.testata || {}).data) || ''
  var d = RFC.dataISO(IMP.dataDoc) || ''
  return dataEsiste(d) ? d : ''   // v8.1 giro 2 (R1): una data che non esiste vale come data che manca
}
function dataFutura(d) { return !!d && d > RFC.oggiISO() }

// v8.1 giro 2 (R1, controllo separato 26.11): RFC.dataISO (calcolo.js, comune a tutto il Radar: non si tocca) guarda solo
// la forma: «30.02.2026» diventava «2026-02-30», il database la rifiutava (::date) e l'import intero falliva con un errore
// tecnico. Qui si guarda anche il calendario (gregoriano, come PostgreSQL): mese 1–12, giorno che c'è in quel mese, 29.02 solo
// negli anni bisestili, anno da 0001 a 9999 (l'anno 0000 PostgreSQL non lo accetta).
function dataEsiste(d) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || ''))
  if (!m) return false
  var y = Number(m[1]), mese = Number(m[2]), g = Number(m[3])
  if (y < 1 || mese < 1 || mese > 12 || g < 1) return false
  var bis = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
  return g <= [31, bis ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mese - 1]
}
// la data letta (dall'AI) c'è ma non esiste nel calendario
function dataLettaNonEsiste() { var d = RFC.dataISO(IMP.dataDoc) || ''; return !!d && !dataEsiste(d) }
// «0026-10-05» → «05.10.0026»: con l'anno a 4 cifre (RFC.fmtData scrive «05.10.26» e nasconde proprio l'anno sbagliato)
function dataQuattro(d) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? m[3] + '.' + m[2] + '.' + m[1] : String(d || '') }

// v8.1 giro 2 (R2, controllo separato 26.11): data MOLTO VECCHIA = più di 12 mesi prima di oggi.
// Perché 12 mesi: prende l'anno scritto male (0026, 2016, 2025 al posto di 2026 quando la data è più di un anno fa) e il listino
// vecchio, che passerebbe per prezzo «nuovo»; è più largo di «Prezzo vecchio dopo (mesi)» delle Impostazioni (6 di base),
// così un listino di qualche mese non dà un avviso a ogni import. «Prima del 2020» da solo NON prende 2025 al posto di 2026.
function unAnnoFa() { var o = RFC.oggiISO(); return String(Number(o.slice(0, 4)) - 1).padStart(4, '0') + o.slice(4) }
function dataMoltoVecchia(d) { return !!d && d < unAnnoFa() }
// v8.1 giro 2 (R2): righe con un prezzo più nuovo dello stesso articolo (stessa variante) di QUESTO fornitore, già letto
// (rf_v_prezzi_attuali, IMP.prezziAttivi). Nel database (rf_t_prezzo_prima, 03_SCHEMA_RADAR) il prezzo nuovo con data più
// vecchia entra SUBITO «sostituito» e non viene usato: va detto prima del Salva, mai in silenzio.
function righePiuVecchie(righe, d) {
  var fuori = []
  righe.forEach(function (r) {
    if (!r.articoloId || r.ignorata || !d) return
    var piuNuovi = (IMP.prezziAttivi[r.articoloId] || []).filter(function (p) {
      return !!p.variante === !!r.variante && p.data_prezzo && String(p.data_prezzo).slice(0, 10) > d
    }).sort(function (a, b) { return String(a.data_prezzo) < String(b.data_prezzo) ? -1 : 1 })
    var p = piuNuovi[piuNuovi.length - 1]
    if (!p) return
    // giro 6 (G5-1 del ricontrollo): un articolo (+ variante) conta UNA volta, anche con due righe doppie: si mostra
    // l'ultima riga, quella che il Salva tiene se non si sceglie «⭐ Tieni questa». Prima: «2 articoli», lo stesso due volte.
    var x = { r: r, data: String(p.data_prezzo).slice(0, 10), doc: p.documento_id || null }, k = chiaveDoppia(r)
    var i = fuori.findIndex(function (y) { return chiaveDoppia(y.r) === k })
    if (i >= 0) fuori[i] = x; else fuori.push(x)
  })
  return fuori
}
// v8.1 giro 3 (A, controllo separato nuovo 27.11): con «Nuova versione: sostituisce la precedente», rf_salva_import (RF_31)
// PRIMA inserisce il prezzo nuovo (il trigger lo mette «sostituito», c'è un prezzo più nuovo) e POI rf_chiudi_documento
// (03_SCHEMA_RADAR) chiude TUTTI i prezzi ancora attivi della versione vecchia: anche quello più nuovo. Per l'articolo
// non resta NESSUN prezzo di questo fornitore. Queste righe sono «sparite»: il Salva si ferma (uscita che toglie prezzi:
// blocco ammesso dal Direttore 27.11) finché non si corregge la data o si toglie «Nuova versione».
// Proposta per il database (mai eseguita): sql\proposte\RF_36_proposta_nuova_versione.sql. Se si applica, questo blocco va tolto.
function divideSpariscono(l) {
  var id = IMP.sostituisce && IMP.precedente ? IMP.precedente.id : null
  return { spariscono: l.filter(function (x) { return id && x.doc === id }), restano: l.filter(function (x) { return !id || x.doc !== id }) }
}
function testoPiuVecchie(l) {
  return l.map(function (x) { return esc(nomeRigaImport(x.r)) + ': c\'è già un prezzo del <strong>' + esc(dataQuattro(x.data)) + '</strong>' }).join('<br>')
}
function testoSpariscono(l, d, conTasto) {
  return '⛔ <strong>Non salvo: ' + (l.length === 1 ? 'un articolo resterebbe' : l.length + ' articoli resterebbero') + ' SENZA prezzo di questo fornitore.</strong><br>' +
    'Con la nuova versione il prezzo della versione precedente sparisce, e quello nuovo (data ' + esc(dataQuattro(d)) + ', più vecchia) resta «sostituito»:<br>' +
    l.map(function (x) { return esc(nomeRigaImport(x.r)) + ': sparisce il prezzo del <strong>' + esc(dataQuattro(x.data)) + '</strong>' }).join('<br>') +
    '<br>Correggi la data in «📅 Data del documento», oppure salva come documento a parte (il prezzo della versione precedente resta)' +
    (conTasto ? ':<div class="gruppo-btn" style="margin-top:6px"><button type="button" class="btn" data-azione="non-versione">🔁 Non è una nuova versione</button></div>' : '.')
}
// v8.1 giro 3 (C): «valido fino» che non esiste (31.04) = come se mancasse, con avviso (come R1). Il database lo rifiuterebbe.
function validoFinoImport() { var d = RFC.dataISO((IMP.letto && IMP.letto.testata || {}).valido_fino) || ''; return dataEsiste(d) ? d : null }
function avvisoValidoFino() {
  var d = RFC.dataISO((IMP.letto && IMP.letto.testata || {}).valido_fino) || ''
  return d && !dataEsiste(d) ? banner('warn', '⚠️ <strong>La data «valido fino» letta nel documento (' + esc(dataQuattro(d)) + ') non esiste.</strong> ' +
    'Non la salvo: i prezzi restano senza scadenza. Controlla il documento.') : ''
}
// v8.1 giro 4 (punto 4, controllo giro 3): «valido fino» prima della data dei prezzi → il prezzo nasce già scaduto. Solo avviso.
// Giro 5 (nota N1 del ricontrollo): anche «valido fino» già passato rispetto a OGGI (ma dopo la data del documento) → nascono scaduti.
function avvisoGiaScaduto() {
  var vf = validoFinoImport(), d = dataDocImport() || RFC.oggiISO(), oggi = RFC.oggiISO()
  if (vf && vf < d) return banner('warn', '⚠️ <strong>Il «valido fino» (' + esc(dataQuattro(vf)) + ') è prima della data del documento (' + esc(dataQuattro(d)) + ').</strong> ' +
    'Se salvi così, questi prezzi nascono già scaduti. Controlla l\'anno nel documento.')
  if (vf && vf < oggi) return banner('warn', '⚠️ <strong>Il «valido fino» (' + esc(dataQuattro(vf)) + ') è già passato (oggi è il ' + esc(dataQuattro(oggi)) + ').</strong> ' +
    'Se salvi così, questi prezzi nascono già scaduti.')
  return ''
}
// v8.1 giro 4 (punto 2, controllo giro 3): con «Nuova versione: sì» rf_chiudi_documento chiude TUTTI i prezzi attivi della
// versione precedente. Se la riga di quell'articolo non parte (non confermata, ignorata, doppia scartata) o parte come
// «Variante» (variante diversa), l'articolo resta SENZA quel prezzo di questo fornitore. Solo avviso, il Salva va.
// Gli articoli della versione vecchia che non sono proprio nel documento nuovo si chiudono come detto alla domanda iniziale.
function righeSenzaPrezzoNuovaVersione() {
  if (!IMP.sostituisce || !IMP.precedente) return []
  var partono = {}
  IMP.righe.forEach(function (r) { if (salvabileImport(r) && !r.ignorata) partono[chiaveDoppia(r)] = true })
  var fuori = [], viste = {}
  IMP.righe.forEach(function (r) {
    if (!r.articoloId) return
    ;(IMP.prezziAttivi[r.articoloId] || []).forEach(function (p) {
      if (p.documento_id !== IMP.precedente.id) return
      var k = r.articoloId + '|' + (p.variante ? 'variante' : 'base')
      if (partono[k] || viste[k]) return
      viste[k] = true
      fuori.push({ r: r, data: String(p.data_prezzo || '').slice(0, 10), variante: !!p.variante })
    })
  })
  return fuori
}
function avvisoNuovaVersioneSenzaPrezzo() {
  var l = righeSenzaPrezzoNuovaVersione()
  return l.length ? banner('warn', '⚠️ <strong>Con la nuova versione ' + (l.length === 1 ? 'un articolo resta' : l.length + ' articoli restano') +
    ' SENZA il prezzo di questo fornitore</strong>: il prezzo della versione precedente si chiude e da questo documento non ne parte uno uguale ' +
    '(riga non confermata, oppure «Variante»):<br>' + l.map(function (x) {
      return esc(nomeRigaImport(x.r)) + ': si chiude il prezzo' + (x.variante ? ' variante' : '') + ' del <strong>' + esc(dataQuattro(x.data)) + '</strong>'
    }).join('<br>') + '<br>Per tenerlo: conferma la riga (senza «Variante»).') : ''
}
function avvisoDataImport() { return avvisoDataDoc() + avvisoValidoFino() + avvisoGiaScaduto() + avvisoNuovaVersioneSenzaPrezzo() }
// v8.1 giro 4 (punto 1, controllo giro 3): l'avviso si ridisegna SOLO se cambia. In WebKit il clic su un tasto dell'avviso
// toglie il cursore dal campo data, parte «change», e ridisegnare tutto toglieva il tasto sotto il dito: clic perso.
function aggiornaAvvisoData() {
  var x = avvisoDataImport()
  if (x === IMP.avvisoDataHtml) return
  IMP.avvisoDataHtml = x
  html('i-data-avviso', x)
}
function avvisoDataDoc() {
  var d = dataDocImport()
  if (!d && dataLettaNonEsiste()) return banner('warn', '⚠️ <strong>La data letta nel documento (' + esc(dataQuattro(RFC.dataISO(IMP.dataDoc))) + ') non esiste.</strong> ' +
    'Scrivi quella giusta in «📅 Data del documento». Se salvi senza, i prezzi prendono la data di OGGI e diventano i più recenti di questo fornitore, anche se il listino è vecchio.')
  if (!d) return banner('warn', '⚠️ <strong>Il documento non ha una data</strong> (non l\'ho trovata). Scrivila in «📅 Data del documento». ' +
    'Se salvi senza, i prezzi prendono la data di OGGI e diventano i più recenti di questo fornitore, anche se il listino è vecchio.')
  if (dataFutura(d)) return banner('warn', '⚠️ <strong>La data ' + esc(dataQuattro(d)) + ' è nel futuro.</strong> Se salvi così, questi prezzi diventano SUBITO quelli usati ' +
    'nelle offerte, e i prezzi che arrivano dopo con una data più vecchia NON li sostituiscono. Controlla la data del documento.')   // giro 3 (B): anno a 4 cifre
  // giro 5 (G4-1 del ricontrollo): rosso e giallo contano SOLO le righe che il Salva manda (salvabileImport), come il blocco al Salva.
  // Una riga non confermata non dà più «⛔ Non salvo» (il Salva salverebbe le altre): resta il giallo «resta SENZA il prezzo».
  var partono = IMP.righe.filter(salvabileImport)
  var parti = divideSpariscono(righePiuVecchie(partono, d)), vecchie = parti.restano
  return (dataMoltoVecchia(d) ? banner('warn', '⚠️ <strong>La data ' + esc(dataQuattro(d)) + ' è di più di un anno fa.</strong> Controlla l\'anno. ' +
      'Se il listino è davvero così vecchio, i suoi prezzi sono già vecchi.') : '') +
    (parti.spariscono.length ? banner('err', testoSpariscono(parti.spariscono, d, true)) : '') +
    (vecchie.length ? banner('warn', '⚠️ <strong>' + (vecchie.length === 1 ? 'Una riga ha' : vecchie.length + ' righe hanno') + ' già un prezzo più nuovo di questo fornitore.</strong> ' +
      'Con la data ' + esc(dataQuattro(d)) + ' il prezzo di questo documento entra come «sostituito» e NON viene usato nelle offerte:<br>' + testoPiuVecchie(vecchie)) : '')
}

// ═════════════════════════════════════════════════════════════════════════════
// PASSO 3 — la finestra di conferma
// ═════════════════════════════════════════════════════════════════════════════
function passoConferma() {
  var t = IMP.letto.testata || {}
  var v = el('vista-importa')
  var nBlocco = IMP.righe.filter(function (r) { return confermabileInBlocco(r) && !r.confermata }).length
  v.innerHTML = intestazioneImport(3) + '<div id="i-tasse"></div>' +
    '<div class="scheda">' +
      '<div class="intestazione"><h2>🏭 ' + esc(IMP.fornitore.nome) + '</h2></div>' +
      '<p>' + esc([t.tipo, t.numero ? 'n° ' + t.numero : '', dataDocImport() ? 'del ' + dataQuattro(dataDocImport()) : '',   // v8.1 giro 3: anno a 4 cifre
                   validoFinoImport() ? 'valida fino al ' + dataQuattro(validoFinoImport()) : ''].filter(Boolean).join(' · ')) +
        ' · valuta <strong>' + esc(valutaImport()) + '</strong>' +
        (IMP.sostituisce ? ' · ' + tag('info', '🔁', 'Nuova versione: sostituisce la n° ' + IMP.precedente.numero + ' v' + IMP.precedente.versione) : '') + '</p>' +
      (t.condizioni ? '<p class="dim">' + esc(t.condizioni) + '</p>' : '') +
      (IMP.ignorate ? '<p class="aiuto">Ignorato: ' + esc(IMP.ignorate) + '</p>' : '') +
      (IMP.fornitore.radar && IMP.fornitore.radar.solo_pacchi_interi ? banner('info', '📦 Questo fornitore vende solo pacchi interi: i suoi prezzi compaiono come «prezzo grandi quantità».') : '') +
      '<div class="griglia"><div><label for="i-data">📅 Data del documento</label><input type="date" id="i-data" value="' + esc(dataDocImport()) + '"></div>' +
        '<div><label for="i-tipo-nuovi">Tipo per i nuovi articoli creati da qui</label><select id="i-tipo-nuovi">' +
        ['Materiale', 'Servizio', 'Subappalto'].map(function (x) { return '<option' + (x === IMP.tipoNuovi ? ' selected' : '') + '>' + x + '</option>' }).join('') + '</select></div></div>' +
      '<div id="i-data-avviso">' + (IMP.avvisoDataHtml = avvisoDataImport()) + '</div>' +
      '<div class="gruppo-btn" style="margin-top:10px">' +
        '<button type="button" class="btn" id="i-tutte"' + (nBlocco ? '' : ' disabled') + '>✔️ Conferma tutte (' + nBlocco + ')</button>' +
        '<span class="aiuto">«Conferma tutte» vale solo per le righe abbinate dalla memoria e senza avvisi.</span>' +
      '</div>' +
      '<label for="i-filtro">Mostra</label><select id="i-filtro">' +
        [['tutte', 'Tutte le righe'], ['proposte', 'Con un articolo proposto, da confermare'], ['da_abbinare', 'Da abbinare'],
         ['avvisi', 'Con avvisi'], ['confermate', 'Confermate']].map(function (o) {
          return '<option value="' + o[0] + '"' + ((IMP.filtro || 'tutte') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'
        }).join('') + '</select>' +
    '</div>' +
    '<div id="i-righe"></div>' +
    '<div class="barra-azioni"><button type="button" class="btn" id="i-annulla">Annulla</button>' +
      '<div class="info" id="i-riepilogo"></div>' +
      '<button type="button" class="btn btn-primario" id="i-salva">💾 Salva</button></div>'
  mostraTasseImport()
  el('i-tipo-nuovi').addEventListener('change', function () { IMP.tipoNuovi = this.value })
  el('i-data').addEventListener('change', function () { IMP.dataDoc = this.value || ''; aggiornaAvvisoData() })
  // v8.1 giro 3 (A): «🔁 Non è una nuova versione» nell'avviso → si salva come documento a parte (come «Annulla» alla domanda iniziale)
  el('i-data-avviso').addEventListener('click', function (e) {
    if (!e.target.closest('[data-azione="non-versione"]')) return
    IMP.sostituisce = false; passoConferma()
  })
  el('i-filtro').addEventListener('change', function () { IMP.filtro = this.value; disegnaRigheImport() })
  el('i-annulla').addEventListener('click', annullaImport)
  el('i-tutte').addEventListener('click', function () {
    IMP.righe.forEach(function (r) { if (confermabileInBlocco(r)) r.confermata = true })
    passoConferma()
  })
  el('i-salva').addEventListener('click', function () { salvaImport().catch(function (e) {
    avvisa('err', esc('Salvataggio non riuscito: ' + spiegaErrore(e)))
    el('i-salva').disabled = false
  }) })
  disegnaRigheImport()
}

function valutaImport() {
  var t = IMP.letto.testata || {}
  return t.valuta || (IMP.fornitore.radar && IMP.fornitore.radar.valuta) || 'CHF'
}

function righeDaMostrare() {
  var f = IMP.filtro || 'tutte'
  return IMP.righe.filter(function (r) {
    if (f === 'proposte') return r.articoloId && !r.confermata && !r.ignorata
    if (f === 'da_abbinare') return !r.articoloId && !r.ignorata
    if (f === 'avvisi') return (r.avvisiRiga || []).length > 0 || !!doppiaDi(r)
    if (f === 'confermate') return r.confermata
    return true
  })
}

function disegnaRigheImport() {
  var box = el('i-righe')
  var mostrate = righeDaMostrare()
  box.innerHTML = (mostrate.length < IMP.righe.length ? '<p class="conteggio">' + mostrate.length + ' righe su ' + IMP.righe.length + '</p>' : '') +
    mostrate.map(function (r) {
    var st = STATI[r.stato] || STATI.da_abbinare
    var a = r.articoloId ? articoloDaId(r.articoloId) : null
    var val = valutaImport()
    var doppie = doppiaDi(r)   // v8.1 (MAH-02)
    var sconti = [r.sconto1 ? '−' + RFC.fmt(r.sconto1, 2) + '%' : '', r.sconto2 ? '−' + RFC.fmt(r.sconto2, 2) + '%' : '',
                  r.rincaro ? '+' + RFC.fmt(r.rincaro, 2) + '%' : '', r.extra ? '+' + RFC.fmt(r.extra) + ' extra' : ''].filter(Boolean).join(' ')
    return '<div class="voce' + (r.confermata ? ' confermata' : '') + (r.ignorata ? ' ignorata' : '') + '" data-i="' + r.i + '">' +
      '<div class="griglia-voce">' +
        '<div class="largo"><span class="et">Voce del fornitore</span>' +
          (r.codice ? '<span class="mono">' + esc(r.codice) + '</span> · ' : '') + '<strong>' + esc(r.descrizione) + '</strong>' +
          '<div class="piccolo">' + esc([r.marca, r.quantita != null ? 'q.tà ' + RFC.fmt(r.quantita, 2) : '', r.unita].filter(Boolean).join(' · ')) +
          ' · listino ' + RFC.fmt(r.listino) + ' ' + esc(val) + (sconti ? ' ' + esc(sconti) : '') + '</div></div>' +
        '<div class="largo"><span class="et">Mio articolo' + (r.fonte ? ' · ' + esc(r.fonte) : '') + '</span><div data-menu="' + r.i + '"></div>' +
          (r.candidati.length > 1 ? '<div class="piccolo" style="margin-top:4px">Altri candidati: ' + r.candidati.slice(1).map(function (c) {
            var x = articoloDaId(c.id); return '<button type="button" class="btn btn-piccolo" data-cand="' + c.id + '">' + esc(x ? x.codice : '') + '</button>'
          }).join(' ') + '</div>' : '') +
          (r.candidati.length && r.candidati[0].id === r.articoloId && r.candidati[0].motivo ? '<div class="piccolo dim">AI: ' + esc(r.candidati[0].motivo) + '</div>' : '') +
          (a ? rigaConversione(r, a) : '') +
        '</div>' +
        '<div><span class="et">Prezzo vecchio' + (a ? ' / ' + esc(a.unita) : '') + '</span>' + (r.vecchio != null ? prezzoTesto(r.vecchio, r.vecchioValuta) : '–') + '</div>' +
        '<div><span class="et">Prezzo nuovo' + (a ? ' / ' + esc(a.unita) : '') + '</span><strong>' + (r.nuovoUnita != null ? prezzoTesto(r.nuovoUnita, val) : prezzoTesto(r.netto, val) + ' / ' + esc(r.unita || '?')) + '</strong></div>' +
        '<div><span class="et">Variazione</span>' + (r.var != null ? RFC.fmtPct(r.var) : '–') + '</div>' +
      '</div>' +
      '<div class="tags" style="margin-top:8px">' + tag(st[0], st[1], st[2]) +
        (r.confermata ? tag('ok', '✔️', 'Confermata') : '') + (r.variante ? tag('', '🔀', 'Variante') : '') +
        (r.info || []).map(function (x) { return tag('info', 'ℹ️', x) }).join('') +
        (r.avvisiRiga || []).map(function (x) { return tag(/non torna|oltre|manca/i.test(x) ? 'err' : 'warn', /^Tassa da assegnare/.test(x) ? '🟡' : '⚠️', x) }).join('') +
        (doppie ? tag('warn', '👯', 'Riga doppia: anche ' + doppie.map(nomeRigaImport).join(' e ') + ' va su questo articolo' +
          (r.variante ? ' (variante)' : '') + '. Si salva UN prezzo solo: premi «⭐ Tieni questa» sulla riga giusta') : '') + '</div>' +
      (r.tassaDaAssegnare ? bloccoTassaImport(r) : '') +
      '<div class="gruppo-btn" style="margin-top:8px">' +
        (doppie ? '<button type="button" class="btn" data-azione="tieni">⭐ Tieni questa</button>' : '') +
        '<button type="button" class="btn ' + (r.confermata ? '' : 'btn-primario') + '" data-azione="conferma"' + (r.ignorata || !r.articoloId ? ' disabled' : '') + '>' + (r.confermata ? '↩️ Togli conferma' : '✔️ Conferma') + '</button>' +
        '<button type="button" class="btn" data-azione="cambia">🔁 Cambia articolo</button>' +
        '<button type="button" class="btn" data-azione="nuovo">＋ Nuovo articolo</button>' +
        '<button type="button" class="btn" data-azione="ignora">' + (r.ignorata ? '↩️ Non ignorare' : '🚫 Ignora') + '</button>' +
      '</div></div>'
  }).join('') + (mostrate.length ? '' : '<div class="vuoto">Nessuna riga da mostrare.</div>')

  IMP.righe.forEach(function (r) {
    var c = box.querySelector('[data-menu="' + r.i + '"]')
    if (c) menuArticolo(c, { valore: r.articoloId, alCambio: function (id) {
      r.articoloId = id; r.fonte = 'scelto a mano'; r.sicura = false; r.confermata = false; r.fattoreManuale = null; r.fattoreMemoria = null
      calcolaRiga(r); passoConferma()
    } })
  })
  box.querySelectorAll('[data-tassa-somma]').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = IMP.righe[b.dataset.tassaSomma], sel = box.querySelector('[data-tassa-scelta="' + b.dataset.tassaSomma + '"]')
      var dest = sel && sel.value !== '' ? IMP.righe[sel.value] : null
      if (!dest) return toast('Scegli a quale riga va la tassa.')
      // controllo separato 24.11: stessa regola della somma da sola: unità diversa, che manca, o % → NON si somma, si dice, resta gialla
      var no = RFC.motivoUnitaTassa(t, dest, RF.unita)
      if (no) {
        html(box.querySelector('[data-tassa-err="' + t.i + '"]'), banner('err', esc('Tassa NON sommata: ' + no + '. Resta gialla. ' + stradaTassa(no, 'importa'))))
        return toast('Tassa NON sommata: ' + no)
      }
      // Fable 23.11: la riga della tassa si toglie SOLO se la tassa è davvero sommata (sommaTassa dice no se l'importo non è > 0)
      if (!RFC.sommaTassa(dest, t, 'scelta del titolare all\'import', RF.unita)) return toast('Tassa NON sommata: il suo importo non è più grande di 0. La riga resta: controlla il documento.')
      IMP.righe.splice(IMP.righe.indexOf(t), 1)
      IMP.righe.forEach(function (r, i) { r.i = i })
      dest.confermata = false; calcolaRiga(dest); passoConferma()
    })
  })
  box.querySelectorAll('[data-tassa-no]').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = IMP.righe[b.dataset.tassaNo]
      t.tassaDaAssegnare = null; t.tassa = null
      t.avvisi = (t.avvisi || []).filter(function (x) { return !/^Tassa da assegnare/.test(x) })
      calcolaRiga(t); passoConferma()
    })
  })
  box.querySelectorAll('[data-cand]').forEach(function (b) {
    b.addEventListener('click', function () {
      var r = IMP.righe[b.closest('.voce').dataset.i]
      r.articoloId = b.dataset.cand; r.fonte = 'proposta AI'; r.confermata = false; r.fattoreManuale = null
      calcolaRiga(r); passoConferma()
    })
  })
  box.querySelectorAll('[data-conversione]').forEach(function (b) {
    b.addEventListener('click', function () {
      var r = IMP.righe[b.dataset.conversione], a = r && articoloDaId(r.articoloId)
      if (!a) return
      finestraConversione({ unitaDoc: r.unita, unitaArt: a.unita, attuale: r.fattore, proposta: r.fattoreProposto, descrizione: r.descrizione,
        alSalva: function (n) { r.fattoreManuale = n; r.confermata = false; calcolaRiga(r); passoConferma() } })
    })
  })
  box.querySelectorAll('[data-azione]').forEach(function (b) {
    b.addEventListener('click', function () {
      var r = IMP.righe[b.closest('.voce').dataset.i]
      var az = b.dataset.azione
      if (az === 'conferma') {
        if (!r.fattore) return toast('Prima scrivi la conversione dell\'unità: «📏 Scrivi la conversione».')
        r.confermata = !r.confermata
      }
      if (az === 'ignora') { r.ignorata = !r.ignorata; r.confermata = false; calcolaRiga(r) }
      // v8.1 (MAH-02): tiene questa riga, le altre righe doppie dello stesso articolo diventano «🚫 Ignora» (si possono riprendere)
      if (az === 'tieni') {
        (doppiaDi(r) || []).forEach(function (x) { x.ignorata = true; x.confermata = false; calcolaRiga(x) })
        toast('Tenuta questa riga: le altre righe dello stesso articolo sono su «🚫 Ignora».')
      }
      if (az === 'cambia') { var inp = b.closest('.voce').querySelector('.cerca-art input'); if (inp) { inp.focus(); return } }
      if (az === 'nuovo') {
        var unita = r.unita_sigla || 'pz'
        return finestraArticolo(null, function (a) {
          r.articoloId = a.id; r.fonte = 'nuovo articolo'; r.sicura = false; r.confermata = false
          calcolaRiga(r); passoConferma()
        }, false, { descrizione: r.descrizione, unita: unita, tipo: IMP.tipoNuovi })
      }
      passoConferma()
    })
  })
  var conf = IMP.righe.filter(function (r) { return r.confermata }).length
  var aperte = IMP.righe.filter(function (r) { return !r.confermata && !r.ignorata }).length
  html('i-riepilogo', '✔️ ' + conf + ' confermate · ' + aperte + ' da decidere · ' + RFC.fmt(costoCHF(IMP.usd)) + ' CHF di lettura')
}

// ═════════════════════════════════════════════════════════════════════════════
// SALVA
// ═════════════════════════════════════════════════════════════════════════════
async function salvaImport() {
  var conf = IMP.righe.filter(salvabileImport)
  var aperte = IMP.righe.filter(function (r) { return !r.confermata && !r.ignorata }).length
  // registro delle tasse non letto: salvare ora perderebbe le tasse (sommate e gialle). Ci si ferma finché non si legge.
  if (tasseNonLette() && IMP.righe.some(function (x) { return !x.ignorata && (x.tassa || (x.tasse || []).length) })) {
    return avvisa('err', esc(RF.tasse.errore) + ' <strong>Non ho salvato niente</strong>: nel documento ci sono righe di tassa e il registro andrebbe perso. Premi «🔄 Riprova» in cima alla pagina, poi salva.')
  }
  if (!conf.length) return toast('Nessuna riga confermata: premi ✔️ Conferma sulle righe da salvare.')
  if (aperte && !(await conferma('Righe non confermate', aperte + (aperte === 1 ? ' riga non è confermata e NON verrà salvata.' : ' righe non sono confermate e NON verranno salvate.') + ' Continuare?', 'Salva le confermate'))) return

  // v8.1 (MAH-02): righe doppie confermate sullo stesso articolo → resta UN prezzo: si dice quale, mai in silenzio
  var doppieVia = []
  var gruppi = righeDoppie(true)
  if (gruppi.length) {
    var testoDoppie = gruppi.map(function (g) {
      var a = articoloDaId(g[0].articoloId)
      return '<strong>' + esc(a ? a.codice + ' ' + a.descrizione : '') + '</strong>: ' + g.map(function (x, i) {
        return i === g.length - 1 ? '<strong>tengo ' + esc(nomeRigaImport(x)) + '</strong>' : 'NON salvo ' + esc(nomeRigaImport(x))
      }).join(' · ')
    }).join('<br>')
    if (!(await conferma('Righe doppie sullo stesso articolo', 'Per ogni articolo resta UN prezzo solo di questo fornitore. Se salvi così:<br>' + testoDoppie +
      '<br>Per scegliere tu: «Annulla», poi «⭐ Tieni questa» sulla riga giusta.', 'Salva così'))) return
    gruppi.forEach(function (g) { g.slice(0, -1).forEach(function (x) { doppieVia.push(x) }) })
    conf = conf.filter(function (x) { return doppieVia.indexOf(x) < 0 })
  }
  // v8.1 (MAH-03 / MAH-04): data del documento che manca o nel futuro → si dice cosa succede e si sceglie
  var dataScelta = dataDocImport()
  if (!dataScelta && !(await conferma('Manca la data del documento', (dataLettaNonEsiste()
      ? 'La data letta nel documento (' + esc(dataQuattro(RFC.dataISO(IMP.dataDoc))) + ') non esiste.'   // v8.1 giro 2 (R1)
      : 'Il documento non ha una data.') + ' Se salvi, i prezzi prendono la data di OGGI (' +
      esc(dataQuattro(RFC.oggiISO())) + ') e diventano i più recenti di questo fornitore, anche se il listino è vecchio.<br>Per scriverla: «Annulla», poi «📅 Data del documento».',
      'Salva con la data di oggi'))) return
  if (dataFutura(dataScelta) && !(await conferma('Data nel futuro', 'La data del documento è il ' + esc(dataQuattro(dataScelta)) + ', nel futuro. Se salvi così, questi prezzi ' +
      'diventano SUBITO quelli usati nelle offerte, e i prezzi che arrivano dopo con una data più vecchia NON li sostituiscono.<br>Per cambiarla: «Annulla», poi «📅 Data del documento».',
      'Salva con il ' + esc(dataQuattro(dataScelta))))) return
  // v8.1 giro 2 (R2): data di più di un anno fa (anno scritto male?) → si dice, con l'anno a 4 cifre
  if (dataMoltoVecchia(dataScelta) && !(await conferma('Data molto vecchia', 'La data del documento è il <strong>' + esc(dataQuattro(dataScelta)) +
      '</strong>, più di un anno fa. Controlla l\'anno.<br>Per cambiarla: «Annulla», poi «📅 Data del documento».',
      'Salva con il ' + esc(dataQuattro(dataScelta))))) return
  // v8.1 giro 2 (R2): prezzo più vecchio di quello che c'è già → il database lo mette SUBITO «sostituito»: si dice quali righe
  var parti = divideSpariscono(righePiuVecchie(conf, dataScelta || RFC.oggiISO())), piuVecchie = parti.restano
  // v8.1 giro 3 (A): nuova versione con data più vecchia del prezzo della versione precedente → l'articolo resterebbe senza
  // prezzo di questo fornitore. Non si salva: si dice la verità e si sceglie (data giusta, o documento a parte).
  if (parti.spariscono.length) {
    apriFinestra({
      titolo: 'C\'è già un prezzo più nuovo: non salvo', html: '<p>' + testoSpariscono(parti.spariscono, dataScelta || RFC.oggiISO(), false) + '</p>',
      pulsanti: [
        { testo: '🔁 Non è una nuova versione', sinistra: true, azione: function (f) { f.chiudi(); IMP.sostituisce = false; passoConferma() } },
        { testo: '📅 Correggo la data', classe: 'btn-primario', azione: function (f) { f.chiudi(); var c = el('i-data'); if (c) c.focus() } }
      ]
    })
    return
  }
  if (piuVecchie.length && !(await conferma('C\'è già un prezzo più nuovo', 'Con la data ' + esc(dataQuattro(dataScelta || RFC.oggiISO())) + ' ' +
      (piuVecchie.length === 1 ? 'questo prezzo entra' : 'questi ' + piuVecchie.length + ' prezzi entrano') + ' come «sostituito» e NON ' +
      (piuVecchie.length === 1 ? 'viene usato' : 'vengono usati') + ' nelle offerte: resta il prezzo più nuovo che c\'è già.<br>' + testoPiuVecchie(piuVecchie) +
      '<br>Se la data è sbagliata: «Annulla», poi «📅 Data del documento».', 'Salva lo stesso'))) return

  // Preferito: per gli articoli con più fornitori e prezzo cambiato, si chiede.
  var preferiti = await chiediPreferiti(conf)
  if (preferiti === null) return

  el('i-salva').disabled = true
  avvisa('info', '⏳ Salvo…')
  if (!(await sessioneValida())) return
  var t = IMP.letto.testata || {}
  var percorso = null
  if (IMP.file) {
    var est = (IMP.file.name.match(/\.([a-z0-9]{2,5})$/i) || [, 'bin'])[1].toLowerCase()
    var mime = IMP.file.type || ({ pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', csv: 'text/csv' })[est] || 'application/octet-stream'
    percorso = IMP.fornitoreId + '/' + IMP.hash.slice(0, 24) + '.' + est
    var up = await sb.storage.from(BUCKET_DOC).upload(percorso, IMP.file, { contentType: mime, upsert: false })
    if (up.error && !/exists|duplicate/i.test(up.error.message || '')) throw up.error
  }
  var val = valutaImport()
  var dataPrezzo = dataScelta || RFC.oggiISO()   // v8.1 (MAH-03/04): la data del campo «📅 Data del documento», già detta sopra
  var r = await sb.rpc('rf_salva_import', { p: {
    documento: {
      fornitore_id: IMP.fornitoreId,
      tipo: IMP.schedaRichiesta ? 'scheda_richiesta' : (t.tipo === 'listino' ? 'listino' : t.tipo === 'altro' ? 'altro' : 'offerta'),
      numero: t.numero || null, data_documento: dataPrezzo, valido_fino: validoFinoImport(),   // v8.1 giro 3 (C)
      versione: IMP.sostituisce ? (IMP.precedente.versione || 1) + 1 : 1,
      sostituisce_id: IMP.sostituisce ? IMP.precedente.id : null,
      percorso: percorso, nome_file: IMP.file ? IMP.file.name : null, mime: IMP.file ? IMP.file.type : 'text/plain',
      byte: IMP.file ? IMP.file.size : IMP.testoMail.length, hash: IMP.hash, testo: IMP.file ? null : IMP.testoMail,
      valuta: val, condizioni: t.condizioni || null, righe_lette: IMP.righe.length,
      costo_lettura_usd: RFC.arrotonda(IMP.usd, 4)
    },
    prezzi: conf.map(function (x) {
      return {
        articolo_id: x.articoloId, codice_fornitore: x.codice, descrizione_fornitore: x.descrizione, marca: x.marca,
        unita_fornitore: x.unita, fattore: x.fattore, quantita_offerta: x.quantita, listino: x.listino,
        sconto1: x.sconto1, sconto2: x.sconto2, rincaro: x.rincaro, extra: x.extra, sconto_noto: x.sconto_noto,
        netto_dichiarato: x.netto_dichiarato, valuta: val, data_prezzo: dataPrezzo, valido_fino: validoFinoImport(),
        variante: x.variante, nota: x.nota,
        // v8.0 (RF_31): tasse dentro l'extra di questo prezzo; riga di tassa non assegnata (resta gialla)
        tasse: RF.tasse && RF.tasse.attive && x.tasse && x.tasse.length ? x.tasse : undefined,
        // (Fable 23.11: solo con importo > 0, come vuole il registro; se no l'import intero fallirebbe)
        tassa_da_assegnare: RF.tasse && RF.tasse.attive && x.tassaDaAssegnare && Number(x.tassaDaAssegnare.importo) > 0 ? {
          descrizione: x.tassaDaAssegnare.descrizione, importo: x.tassaDaAssegnare.importo, motivo: x.tassaDaAssegnare.motivo,
          proposta: propostaSalvata(conf, x) } : undefined
      }
    }),
    abbinamenti: conf.filter(function (x) { return !x.codice_ct }).map(function (x) {
      return { codice_fornitore: x.codice || '', descrizione_norm: RFC.descrizioneNorm(x.descrizione), articolo_id: x.articoloId,
               unita_fornitore: x.unita, fattore: x.fattore }
    }),
    preferiti: preferiti,
    chiudi_vecchia_versione: IMP.sostituisce
  } })
  if (r.error) throw r.error
  // Fable 23.11: anche il registro delle tasse (riga della tassa in Cerca e «Assegna la tassa» giuste subito, nella stessa sessione)
  await Promise.all([caricaArticoli(true), caricaTasse(true)])
  var n = r.data.prezzi
  var v = el('vista-importa')
  avvisa('', '')
  v.innerHTML = intestazioneImport(3) +
    banner('ok', '💾 <strong>Salvati ' + n + (n === 1 ? ' prezzo' : ' prezzi') + '</strong> di ' + esc(IMP.fornitore.nome) +
      (r.data.chiusi ? ' · ' + r.data.chiusi + ' prezzi della versione precedente chiusi' : '') +
      (preferiti.length ? ' · ' + preferiti.length + ' preferiti aggiornati' : '') +
      (doppieVia.length ? ' · ' + doppieVia.length + (doppieVia.length === 1 ? ' riga doppia NON salvata' : ' righe doppie NON salvate') + ' (stesso articolo)' : '') + '. Costo della lettura: ' + RFC.fmt(costoCHF(IMP.usd)) + ' CHF.') +
    '<div class="elenco">' + conf.map(function (x) {
      var a = articoloDaId(x.articoloId)
      return '<button type="button" class="riga" data-id="' + x.articoloId + '"><div class="corpo"><div class="codice">' + esc(a ? a.codice : '') + '</div>' +
        '<div class="desc">' + esc(a ? a.descrizione : '') + '</div></div><div class="prezzo"><strong>' + prezzoTesto(x.nuovoUnita, val) + '</strong></div></button>'
    }).join('') + '</div>' +
    '<div class="barra-azioni"><div class="spazio"></div><button type="button" class="btn btn-primario" id="i-nuovo">📥 Importa un altro documento</button></div>'
  v.querySelectorAll('.riga').forEach(function (b) { b.addEventListener('click', function () { vai('articolo', b.dataset.id) }) })
  el('i-nuovo').addEventListener('click', function () { nuovoImport(); passo1() })
  IMP.passo = 4
}

// v8.0: blocco della riga di tassa da assegnare nella finestra di conferma
function bloccoTassaImport(r) {
  var t = r.tassaDaAssegnare
  var altre = IMP.righe.filter(function (x) { return x !== r && !x.tassa && !x.ignorata })
  var prop = t.propostaRiga || null
  var testa = '<div class="tassa-blocco"><strong>🟡 Tassa da assegnare:</strong> ' + esc(t.descrizione) + ' ' + RFC.fmt(t.importo, 4) + ' / ' + esc(r.unita || '?') +
    (prop ? '<br><span class="piccolo">Riga sopra nell\'offerta: ' + esc(prop.descrizione) + ' (solo una proposta: mai scelta da sola)</span>' : '')
  if (tasseNonLette()) return testa + '<br><span class="piccolo">Le tasse non si leggono: prima «🔄 Riprova» in cima, poi si sceglie.</span></div>'
  if (!RF.gestisce) return testa + '<br><span class="piccolo">La sceglie il titolare. Se la salvi così resta un prezzo a parte, giallo «tassa da assegnare».</span></div>'
  // 25.11: se nessuna riga può andare bene (manca l'unità…) niente tasto «Somma»: la strada vera è scritta
  function manca(x) { var no = RFC.motivoUnitaTassa(r, x, RF.unita); return /^manca l'unità dell'articolo/.test(no || '') ? no : null }
  var maiSomma = RFC.motivoTassa(r), senzaUnita = altre.filter(manca)
  if (!maiSomma && altre.length && senzaUnita.length === altre.length) maiSomma = manca(altre[0])
  if (maiSomma) {
    return testa + '<br><span class="piccolo">' + esc('Non si può sommare: ' + maiSomma + '. ' + stradaTassa(maiSomma, 'importa')) + '</span>' +
      '<div class="gruppo-btn" style="margin-top:6px"><button type="button" class="btn" data-tassa-no="' + r.i + '">🚫 Non è una tassa</button></div></div>'
  }
  return testa + '<div class="griglia" style="margin-top:6px"><div><label for="tx-' + r.i + '">Somma la tassa a</label>' +
    '<select id="tx-' + r.i + '" data-tassa-scelta="' + r.i + '"><option value="">— scegli la riga —</option>' +
    altre.map(function (x) { return '<option value="' + x.i + '"' + (manca(x) ? ' disabled' : '') + '>' + esc((x.codice ? x.codice + ' · ' : '') + x.descrizione + ' (per ' + (x.unita || '?') + ')') + '</option>' }).join('') + '</select></div></div>' +
    (senzaUnita.length ? '<span class="piccolo">' + esc('Le righe spente: ' + manca(senzaUnita[0]) + '. ' + stradaTassa(manca(senzaUnita[0]), 'importa')) + '</span>' : '') +
    '<div class="gruppo-btn" style="margin-top:6px"><button type="button" class="btn btn-primario" data-tassa-somma="' + r.i + '">➕ Somma la tassa</button>' +
    '<button type="button" class="btn" data-tassa-no="' + r.i + '">🚫 Non è una tassa</button></div><div data-tassa-err="' + r.i + '"></div></div>'
}
// la proposta (riga sopra) vale solo se anche quella riga si salva e viene PRIMA: indice nel salvataggio, se no niente
function propostaSalvata(conf, x) {
  var p = x.tassaDaAssegnare.propostaRiga || null
  var k = p ? conf.indexOf(p) : -1
  return k >= 0 && k < conf.indexOf(x) ? k : null
}

// «Vuoi cambiare il preferito?» — per gli articoli con più fornitori e prezzo
// cambiato; se l'articolo non ha nessun preferito, si propone questo fornitore
// (se non vende solo pacchi interi). Ritorna l'elenco, oppure null = annulla.
async function chiediPreferiti(conf) {
  var ids = Array.from(new Set(conf.map(function (r) { return r.articoloId })))
  var altri = {}
  for (var k = 0; k < ids.length; k += 100) {
    var q = await sb.from('rf_v_confronto').select('articolo_id,fornitore_id,fornitore_nome,netto_chf,arrivato_chf,preferito,posizione')
      .in('articolo_id', ids.slice(k, k + 100))
    if (q.error) throw q.error
    ;(q.data || []).forEach(function (p) { (altri[p.articolo_id] = altri[p.articolo_id] || []).push(p) })
  }
  var soloPacchi = IMP.fornitore.radar && IMP.fornitore.radar.solo_pacchi_interi
  var cambio = valutaImport() === 'EUR' ? Number(RF.imp.cambio_eur_chf) : 1
  var arrivo = 1 + (Number(IMP.fornitore.radar && IMP.fornitore.radar.costo_arrivo_pct) || 0) / 100
  var domande = []
  ids.forEach(function (id) {
    var a = articoloDaId(id)
    var r = conf.filter(function (x) { return x.articoloId === id && !x.variante })[0] || conf.filter(function (x) { return x.articoloId === id })[0]
    var concorrenti = (altri[id] || []).filter(function (p) { return p.fornitore_id !== IMP.fornitoreId })
    var pref = (altri[id] || []).filter(function (p) { return p.preferito })[0]
    var senzaPreferito = !a || !a.preferito_fornitore_id
    if (senzaPreferito) {
      domande.push({ id: id, a: a, r: r, concorrenti: concorrenti, pref: null, proposta: !soloPacchi })
    } else if (concorrenti.length && a.preferito_fornitore_id !== IMP.fornitoreId && (r.stato === 'aumento' || r.stato === 'calo' || r.stato === 'nuovo')) {
      domande.push({ id: id, a: a, r: r, concorrenti: concorrenti, pref: pref, proposta: false })
    } else if (concorrenti.length && a.preferito_fornitore_id === IMP.fornitoreId && r.stato === 'aumento') {
      domande.push({ id: id, a: a, r: r, concorrenti: concorrenti, pref: pref, proposta: false, giaPreferito: true })
    }
  })
  if (!domande.length) return []
  var semplici = domande.filter(function (d) { return !d.pref && !d.concorrenti.length })
  var vere = domande.filter(function (d) { return !(semplici.indexOf(d) >= 0) })
  // articoli senza nessun altro fornitore: questo diventa il preferito senza chiedere
  var risultato = semplici.filter(function (d) { return d.proposta }).map(function (d) { return { articolo_id: d.id, fornitore_id: IMP.fornitoreId } })
  if (!vere.length) return risultato
  return new Promise(function (ok) {
    apriFinestra({
      titolo: '⭐ Vuoi cambiare il preferito?', larga: true,
      html: '<p class="aiuto">Il preferito è il fornitore che consegna anche piccole quantità. Prezzi in CHF per unità dell\'articolo; «arrivato» comprende il costo di arrivo stimato.</p>' +
        vere.map(function (d) {
          // v7.7: EUR → CHF per eccesso, con il passo delle Impostazioni (come la vista del database, RF_21)
          // v8.3: dal netto, non dal netto per unità già arrotondato (il database non arrotonda due volte prima del passo)
          var nuovoChf = d.r.nuovoUnita != null ? (valutaImport() !== 'EUR' ? d.r.nuovoUnita : RFC.nettoChf(d.r.netto, d.r.fattore, 'EUR', cambio, RF.imp.passo_chf_eur)) : null
          return '<div class="voce"><strong>' + esc(d.a ? d.a.codice : '') + '</strong> — ' + esc(d.a ? d.a.descrizione : '') +
            '<ul style="margin:6px 0 6px 18px;padding:0">' +
              '<li><strong>' + esc(IMP.fornitore.nome) + '</strong> (questa offerta): ' + (nuovoChf != null ? RFC.fmt(nuovoChf) + ' CHF · arrivato ' + RFC.fmt(nuovoChf * arrivo) : '–') +
                (d.giaPreferito ? ' · ' + tag('ok', '⭐', 'è il preferito') + ' ' + tag('warn', '▲', 'aumenta') : '') + '</li>' +
              d.concorrenti.map(function (p) {
                return '<li>' + esc(p.fornitore_nome) + ': ' + (p.netto_chf != null ? RFC.fmt(p.netto_chf) + ' CHF · arrivato ' + RFC.fmt(p.arrivato_chf) : '–') +
                  (p.preferito ? ' · ' + tag('ok', '⭐', 'preferito') : '') + '</li>'
              }).join('') + '</ul>' +
            (d.giaPreferito ? '<p class="aiuto">Per scegliere un altro preferito apri la scheda dell\'articolo → ⭐ Cambia preferito.</p>'
              : '<label class="scelta"><input type="checkbox" data-pref="' + d.id + '"' + (d.proposta ? ' checked' : '') + '> Rendi preferito ' + esc(IMP.fornitore.nome) + '</label>') +
            '</div>'
        }).join(''),
      pulsanti: [
        { testo: 'Annulla', sinistra: true, azione: function (f) { f.chiudi(); ok(null) } },
        { testo: 'Continua e salva', classe: 'btn-primario', azione: function (f) {
            f.q('.contenuto').querySelectorAll('[data-pref]:checked').forEach(function (c) {
              risultato.push({ articolo_id: c.dataset.pref, fornitore_id: IMP.fornitoreId })
            })
            f.chiudi(); ok(risultato)
          } }
      ]
    })
  })
}
