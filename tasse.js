// Materiali — tasse.js (v8.0, Umberto 20.11.2026)
// Le tasse dei fornitori (CO2, ambiente, smaltimento, RPLP…) sommate all'articolo a cui si riferiscono.
// Tabella rf_tasse (RF_31): «sommata» (dentro l'extra di un prezzo), «già dentro», «da assegnare» (sceglie il titolare), «non è una tassa».
// Senza RF_31 sul database (tabella che non c'è) tutto resta come la v7.9: RF.tasse.attive = false.
// Preventivi NON legge questa tabella: legge rf_v_prezzi_attuali, che ha già la tassa dentro (extra).

'use strict'

RF.tasse = { attive: false, righe: [], errore: null, perPrezzo: {}, perTassaPrezzo: {}, daAssegnarePerArticolo: {}, perArticoloTassa: {}, rigaPrima: {} }

// «tabella mancante» = SOLO rf_tasse che non c'è sul database (RF_31 non applicato). Ogni altro errore (tempo scaduto, permesso, rete,
// colonna che manca) è un ERRORE DI LETTURA: non si tratta mai come «tabella che non c'è» (controllo separato 24.11.2026).
function tabellaTasseMancante(e) {
  if (!e) return false
  return /^(42P01|PGRST205)$/.test(String(e.code || '')) && /rf_tasse\b/.test(String(e.message || ''))
}

// Legge il registro delle tasse e la regola dei fornitori. Zero tasse è possibile: non è un errore. Zero FORNITORI no: con i permessi del
// database una lettura negata dà zero righe senza errore, e allora non vale neanche «zero tasse».
async function caricaTasse(forza) {
  if (RF.caricato.tasse && !forza) return true
  if (!(await sessioneValida())) return false
  var r = await Promise.all([
    leggiAPagine(function () { return sb.from('rf_tasse').select('*').order('creato_il').order('id') }).then(function (x) { return { data: x } }, function (e) { return { error: e } }),
    leggiAPagine(function () { return sb.from('rf_fornitori').select('id,tasse_riga_prima').order('id') }).then(function (x) { return { data: x } }, function (e) { return { error: e } })
  ])
  var T = { attive: false, righe: [], errore: null, perPrezzo: {}, perTassaPrezzo: {}, daAssegnarePerArticolo: {}, perArticoloTassa: {}, rigaPrima: {} }
  if (tabellaTasseMancante(r[0].error)) { RF.tasse = T; RF.caricato.tasse = true; return true }     // RF_31 non c'è ancora: come la v7.9
  var e = r[0].error || r[1].error || (r[1].data && r[1].data.length ? null : { message: 'zero fornitori letti, non può essere: esci e rientra.' })
  if (e) {
    // in Importa: rosso, nessuna tassa sommata da sola, niente salvataggio con righe di tassa (importa.js)
    T.errore = 'Tasse non lette: ' + spiegaErrore(e)
    RF.tasse = T; RF.caricato.tasse = true; return true
  }
  T.attive = true
  T.righe = r[0].data || []
  T.righe.forEach(function (x) {
    x.importo = Number(x.importo)
    if (x.prezzo_id && (x.stato === 'sommata' || x.stato === 'gia_dentro')) (T.perPrezzo[x.prezzo_id] = T.perPrezzo[x.prezzo_id] || []).push(x)
    if (x.tassa_prezzo_id) T.perTassaPrezzo[x.tassa_prezzo_id] = x
    if (x.tassa_articolo_id) {
      if (x.stato === 'da_assegnare') T.daAssegnarePerArticolo[x.tassa_articolo_id] = x
      ;(T.perArticoloTassa[x.tassa_articolo_id] = T.perArticoloTassa[x.tassa_articolo_id] || []).push(x)
    }
  })
  r[1].data.forEach(function (f) { if (f.tasse_riga_prima === true) T.rigaPrima[f.id] = true })
  RF.tasse = T
  RF.caricato.tasse = true
  return true
}

// Le tasse dentro un prezzo. «catena» (facoltativa) = { idPrezzo: sostituito_da } per seguire le versioni nuove dello stesso prezzo
// (conferma, cambio di data): la tassa resta dentro finché l'extra la contiene.
function tasseDelPrezzo(p, catena) {
  if (!p || !RF.tasse.attive) return []
  var dirette = RF.tasse.perPrezzo[p.id] || []
  if (dirette.length || !catena) return dirette
  var prima = Object.keys(catena).filter(function (k) { return catena[k] === p.id })
  var visti = {}, out = []
  while (prima.length) {
    var k = prima.shift(); if (visti[k]) continue; visti[k] = true
    if (RF.tasse.perPrezzo[k] && RF.tasse.perPrezzo[k].length) { out = RF.tasse.perPrezzo[k]; break }
    Object.keys(catena).forEach(function (j) { if (catena[j] === k) prima.push(j) })
  }
  var somma = out.reduce(function (s, x) { return s + x.importo }, 0)
  return somma > 0 && Number(p.extra) + 1e-9 >= somma ? out : []
}

// «senza tassa 3.38 + tassa CO2 0.15 = netto 3.53 CHF/pz» (prezzo per unità dell'articolo, come la colonna CHF)
function testoTassePrezzo(p, unita, catena) {
  var t = tasseDelPrezzo(p, catena)
  if (!t.length) return ''
  var netto = p.netto_oggi != null ? Number(p.netto_oggi) : p.netto_base != null ? Number(p.netto_base) : null
  if (netto == null) return ''
  return RFC.testoTasse(netto, t, p.fattore) + ' ' + (p.valuta || 'CHF') + (unita ? '/' + unita : '')
}

// riga del registro di un articolo che è una tassa (la riga dell'offerta del fornitore)
function tassaDellArticolo(idArticolo) {
  if (!RF.tasse.attive) return null
  return RF.tasse.daAssegnarePerArticolo[idArticolo] || (RF.tasse.perArticoloTassa[idArticolo] || []).filter(function (x) { return x.stato !== 'non_tassa' })[0] || null
}

function nTasseDaAssegnare() {
  return RF.tasse.attive ? RF.tasse.righe.filter(function (x) { return x.stato === 'da_assegnare' }).length : 0
}

// Banner in cima a Cerca: le tasse da assegnare (gialle) e un errore di lettura (rosso)
function bannerTasse() {
  if (RF.tasse.errore) return banner('err', '🔴 <strong>' + esc(RF.tasse.errore) + '</strong>. I prezzi sono giusti (la tassa è dentro), manca solo la riga 🧾 della tassa («senza tassa … + tassa … = netto …»). Esci e rientra; se continua, avvisa il titolare.')
  var da = RF.tasse.attive ? RF.tasse.righe.filter(function (x) { return x.stato === 'da_assegnare' }) : []
  if (!da.length) return ''
  return banner('warn', '🟡 <strong>' + (da.length === 1 ? '1 tassa da assegnare' : da.length + ' tasse da assegnare') + '</strong>: non si capisce a quale articolo va. ' +
    (RF.gestisce ? 'Aprila e scegli tu.' : 'La sceglie il titolare.') +
    '<div class="gruppo-btn" style="margin-top:6px">' + da.map(function (x) {
      var a = articoloDaId(x.tassa_articolo_id)
      return '<button type="button" class="btn btn-piccolo" data-tassa-art="' + esc(x.tassa_articolo_id) + '">🟡 ' + esc(a ? a.codice : x.descrizione) + '</button>'
    }).join('') + '</div>')
}
function collegaBannerTasse(contenitore) {
  ;(contenitore || document).querySelectorAll('[data-tassa-art]').forEach(function (b) {
    b.addEventListener('click', function () { vai('articolo', b.dataset.tassaArt) })
  })
}

// Nella scheda di un articolo che è una tassa: dove è sommata, oppure il giallo «tassa da assegnare» con il tasto del titolare
function bannerArticoloTassa(art) {
  var x = tassaDellArticolo(art.id)
  if (!x) return ''
  if (x.stato === 'da_assegnare') {
    return banner('warn', '🟡 <strong>Tassa da assegnare</strong>: ' + esc(x.descrizione) + ' ' + RFC.fmt(x.importo, 4) + ' CHF. ' +
      'Non si capisce a quale articolo va' + (x.motivo ? ' (' + esc(x.motivo) + ')' : '') + '. Finché non è assegnata resta un prezzo a parte. ' +
      (RF.gestisce ? '<div class="gruppo-btn" style="margin-top:6px"><button type="button" class="btn btn-primario" id="a-assegna-tassa">🧾 Assegna la tassa</button></div>'
                   : 'La sceglie il titolare.'))
  }
  var dove = x.articolo_id ? articoloDaId(x.articolo_id) : null
  return banner('info', '🧾 <strong>Questa è una tassa</strong> (' + esc(x.descrizione) + ' ' + RFC.fmt(x.importo, 4) + ' CHF): ' +
    (x.stato === 'sommata' ? 'è sommata' : 'era già dentro') + ' al prezzo di ' +
    (dove ? '<button type="button" class="btn btn-piccolo" data-tassa-art="' + esc(dove.id) + '">' + esc(dove.codice) + '</button>' : 'un altro articolo') +
    '. Per questo non è nella lista degli articoli; resta nello storico e nell\'offerta del fornitore.' +
    (x.assegnato_iniziali ? ' <span class="piccolo dim">' + esc(RFC.timbro(x.assegnato_iniziali, x.assegnato_il)) + '</span>' : ''))
}

// 25.11 (controllo finale): riga della tassa sostituita o chiusa senza «✏️ Cambia prezzo» (altra offerta, versione chiusa): mai «Somma»
var TASSA_VECCHIA = 'questa tassa è di un prezzo vecchio: il prezzo nuovo forse la contiene già'
// Per l'app m² e m2 sono la stessa unità; il database (rf_assegna_tassa) confronta la scritta e può rispondere «Unità diverse».
var STESSA_SCRITTA = 'Scrivila con le stesse lettere: per l\'app m² e m2 sono uguali, il database può rifiutarle («Unità diverse»). '

// La strada a schermo quando «➕ Somma la tassa» non si può (25.11.2026). no = il perché di RFC.motivoUnitaTassa; dove = 'scheda' | 'importa'.
function stradaTassa(no, dove) {
  var salva = dove === 'importa' ? '«✔️ Conferma» le due righe e «💾 Salva». ' : ''
  if (no === TASSA_VECCHIA) {
    return 'Guarda il prezzo nuovo, poi «✅ È già dentro» o «🚫 Non è una tassa». Se invece la tassa manca: apri l\'articolo → «✏️ Cambia prezzo» → ' +
      'scrivila in «Extra per unità» → «💾 Salva il prezzo nuovo», poi «✅ È già dentro».'
  }
  if (/^manca l'unità dell'articolo/.test(no)) {
    var ut = (/.*: la tassa è per (.+)$/.exec(no) || [])[1]
    return 'Strada: ' + salva + 'Apri l\'articolo → «✏️ Cambia prezzo» → scrivi «Unità del fornitore» uguale alla tassa: ' + ut + ' → «💾 Salva il prezzo nuovo». ' + STESSA_SCRITTA +
      'Poi nella scheda della tassa: «🧾 Assegna la tassa» → «➕ Somma la tassa».'
  }
  if (/^manca l'unità della tassa/.test(no)) {
    return 'Strada: ' + salva + 'Se la tassa è per unità: apri l\'articolo → «✏️ Cambia prezzo» → scrivi la tassa in «Extra per unità» → «💾 Salva il prezzo nuovo». ' +
      'Poi nella scheda della tassa: «🧾 Assegna la tassa» → «✅ È già dentro». Se è a corpo o per consegna: lasciala gialla.'
  }
  if (/^unità diverse/.test(no)) return 'Scegli ' + (dove === 'importa' ? 'un\'altra riga' : 'un altro articolo') + ', oppure lasciala così e controlla il documento.'
  return 'Controlla il documento. Se sai quanto è per unità: apri l\'articolo → «✏️ Cambia prezzo» → scrivila in «Extra per unità». La riga della tassa resta gialla.'
}

// La riga della tassa in rf_prezzi (la stessa che guarda rf_assegna_tassa): vale anche se il suo prezzo non è più fra gli attuali (25.11.2026).
// Si seguono solo le versioni fatte con «✏️ Cambia prezzo» (nota «Cambiato: …»): una riga nuova da un'altra offerta è un'altra tassa.
// Se la catena non arriva a una riga attiva → vecchia: true (il prezzo nuovo può avere già la tassa, niente «Somma»).
// La nota è quella del documento: il motivo scritto dalla persona non conta. Ritorna { riga } oppure { errore } (mai «manca l'unità» per un errore).
async function leggiRigaTassa(x) {
  var riga = { descrizione: x.descrizione, unita: null, tassa: { descrizione: x.descrizione, importo: Number(x.importo) } }
  var id = x.tassa_prezzo_id, primo = true, visti = {}
  while (id && !visti[id]) {
    visti[id] = true
    var q = await leggiUnPrezzo(id)
    if (q.errore) return q
    var p = q.p
    if (!primo && !/^Cambiato: /.test(p.nota || '')) { riga.vecchia = true; break }
    if (primo) { riga.nota = p.nota; riga.valuta = p.valuta }
    riga.valutaNuova = p.valuta
    riga.vecchia = p.stato !== 'attivo'
    if (primo || String(p.unita_fornitore || '').trim()) riga.unita = p.unita_fornitore
    riga.sconto1 = p.sconto1; riga.sconto2 = p.sconto2; riga.rincaro = p.rincaro; riga.netto = p.netto_base
    primo = false; id = p.sostituito_da
  }
  return { riga: riga }
}
async function leggiUnPrezzo(id) {
  var q
  try {
    q = await conRiprova(function () { return sb.from('rf_prezzi').select('id,unita_fornitore,sconto1,sconto2,rincaro,netto_base,nota,sostituito_da,stato,valuta').eq('id', id) })
  } catch (e) { q = { error: e } }
  if (q.error) return { errore: spiegaErrore(q.error) }
  if (!q.data || q.data.length !== 1) return { errore: 'zero righe lette, non può essere: esci e rientra.' }
  return { p: q.data[0] }
}

// Finestra del titolare: a quale articolo va la tassa. Mai una scelta già fatta: la proposta (la riga sopra) è solo scritta.
// 8.1.4 (controllo separato 10.12, NO-2): doppio tocco sul tasto della scheda = UNA finestra. Mentre la finestra si prepara (letture)
// o è aperta, un altro clic non ne apre una seconda (prima: 2 finestre; usando quella sotto, errore rosso «già decisa»).
var ASSEGNA = { prepara: false, fin: null }
async function finestraAssegnaTassa(art, dopo) {
  if (ASSEGNA.prepara) return
  if (ASSEGNA.fin && typeof FIN !== 'undefined' && FIN.indexOf(ASSEGNA.fin) >= 0) return
  ASSEGNA.prepara = true
  try { ASSEGNA.fin = (await preparaAssegnaTassa(art, dopo)) || null } finally { ASSEGNA.prepara = false }
}
async function preparaAssegnaTassa(art, dopo) {
  var x = RF.tasse.daAssegnarePerArticolo[art.id]
  if (!x || !RF.gestisce) return   // v8.1 (Fable R4): anche il responsabile (RF_37)
  if (!(await sessioneValida())) return
  var q = await conRiprova(function () {
    return sb.from('rf_v_prezzi_attuali').select('id,articolo_id,codice,descrizione,descrizione_fornitore,unita_fornitore,netto_base,netto_chf,extra,documento_id,data_prezzo,variante')
      .eq('fornitore_id', x.fornitore_id).order('codice')
  })
  if (q.error) return avvisa('err', esc('Prezzi del fornitore non letti: ' + spiegaErrore(q.error)))
  var lt = await leggiRigaTassa(x)   // la sua unità: si somma solo alla stessa
  if (lt.errore) return avvisa('err', esc('Riga della tassa non letta: ' + lt.errore))
  // maiSomma: nessun articolo va bene → niente tasto «Somma»
  var rigaTassa = lt.riga, maiSomma = rigaTassa.vecchia ? TASSA_VECCHIA : RFC.motivoTassa(rigaTassa) ||
    (rigaTassa.valutaNuova !== rigaTassa.valuta ? 'la valuta della riga della tassa è cambiata (' + rigaTassa.valuta + ' → ' + rigaTassa.valutaNuova + ')' : null)
  var tutti = (q.data || []).filter(function (p) { return p.id !== x.tassa_prezzo_id && !(x.tassa_articolo_id && p.articolo_id === x.tassa_articolo_id) && !RF.tasse.perTassaPrezzo[p.id] })
  if (!tutti.length) return avvisa('err', 'Nessun prezzo di questo fornitore letto: non può essere zero. Esci e rientra.')
  var stessoDoc = tutti.filter(function (p) { return x.documento_id && p.documento_id === x.documento_id })
  var altri = tutti.filter(function (p) { return stessoDoc.indexOf(p) < 0 })
  // 8.1.3 (controllo di tutto, riga 4): fra gli «Altri prezzi» se ne vedono i primi 10 (la proposta sempre), più un campo di ricerca
  // e «Mostra tutti»: con un fornitore grande l'elenco aperto era lunghissimo.
  var PRIMI = 10
  function riga(p, i) {
    var prop = p.id === x.proposta_prezzo_id
    var nascosta = i != null && i >= PRIMI && !prop
    return '<label class="scelta" data-at-cerca="' + esc(String([p.codice, p.descrizione_fornitore, p.descrizione].join(' ')).toLowerCase()) + '"' + (nascosta ? ' hidden' : '') +
      ' style="display:block;margin:4px 0"><input type="radio" name="at-prezzo" value="' + esc(p.id) + '"> ' +
      '<strong>' + esc(p.codice) + '</strong> · ' + esc(p.descrizione_fornitore || p.descrizione) + ' · ' + RFC.fmt(p.netto_base, 4) + ' / ' + esc(p.unita_fornitore || '?') +
      (Number(p.extra) ? ' <span class="piccolo">(extra ' + RFC.fmt(p.extra, 4) + ')</span>' : '') +
      (prop ? ' ' + tag('info', '⬆️', 'riga sopra nell\'offerta (proposta, non scelta)') : '') + '</label>'
  }
  var molti = altri.length > PRIMI
  var fin = apriFinestra({
    titolo: '🧾 A quale articolo va la tassa?', larga: true,
    html: '<p><strong>' + esc(RFC.nomeRigaTassa(x.descrizione) || 'Tassa') + ' ' + RFC.fmt(x.importo, 4) + ' CHF</strong> per ' + esc(rigaTassa.unita || '? (unità non scritta)') + ' (unità del fornitore).</p>' +
      (x.motivo ? '<p class="aiuto">Perché è gialla: ' + esc(x.motivo) + '.</p>' : '') +
      (maiSomma ? banner('warn', '🟡 ' + esc('Non si può sommare: ' + maiSomma + '. ' + stradaTassa(maiSomma, 'scheda'))) : '') +
      '<p class="aiuto">' + (maiSomma ? '' : '«➕ Somma» = prezzo nuovo dell\'articolo con la tassa dentro (il prezzo di prima resta nello storico). ') + '«✅ È già dentro» = il prezzo ha già la tassa. ' +
      'Preventivi prende il prezzo con la tassa solo nelle offerte nuove, dopo «Leggi i prezzi da Materiali» → «Conferma».</p>' +
      (stessoDoc.length ? '<h3>Nella stessa offerta</h3>' + stessoDoc.map(function (p) { return riga(p) }).join('') : '') +
      (altri.length ? '<details' + (stessoDoc.length ? '' : ' open') + '><summary>Altri prezzi dello stesso fornitore (' + altri.length + ')</summary>' +
        (molti ? '<label for="at-cerca">🔍 Cerca fra questi prezzi (codice o descrizione)</label><input id="at-cerca" type="search" autocomplete="off">' : '') +
        altri.map(riga).join('') +
        (molti ? '<p class="aiuto" id="at-quanti"></p><button type="button" class="btn" id="at-tutti">Mostra tutti (' + altri.length + ')</button>' : '') +
      '</details>' : '') +
      '<div id="at-err"></div>',
    pulsanti: [
      { testo: 'Annulla', sinistra: true, azione: function (f) { f.chiudi() } },
      { testo: '🚫 Non è una tassa', azione: function (f) { esegui(f, 'non_tassa') } },
      { testo: '✅ È già dentro', azione: function (f) { esegui(f, 'dentro') } }
    ].concat(maiSomma ? [] : [{ testo: '➕ Somma la tassa', classe: 'btn-primario', azione: function (f) { esegui(f, 'somma') } }])
  })
  if (molti && fin && fin.q && fin.q('#at-cerca')) {
    var tutteVisibili = false
    var filtra = function () {
      var testo = String(fin.q('#at-cerca').value || '').trim().toLowerCase(), n = 0, mostrate = 0
      fin.q('.contenuto').querySelectorAll('details [data-at-cerca]').forEach(function (l) {
        var scelta = l.querySelector('input').checked, prop = l.querySelector('input').value === x.proposta_prezzo_id
        var va = testo ? l.dataset.atCerca.indexOf(testo) >= 0 : (tutteVisibili || n < PRIMI)
        if (!testo) n++
        l.hidden = !(va || scelta || prop)
        if (!l.hidden) mostrate++
      })
      html(fin.q('#at-quanti'), testo ? 'Trovati: ' + mostrate + ' su ' + altri.length + '.' : 'Ne vedi ' + mostrate + ' su ' + altri.length + '.')
      fin.q('#at-tutti').hidden = !!testo || tutteVisibili
    }
    fin.q('#at-cerca').addEventListener('input', filtra)
    fin.q('#at-tutti').addEventListener('click', function () { tutteVisibili = true; filtra() })
    filtra()
  }
  // l'errore è in fondo all'elenco: si porta a vista (sul telefono l'elenco è lungo)
  function errore(testo) {
    html('at-err', banner('err', testo))
    var d = el('at-err'); if (d && d.scrollIntoView) d.scrollIntoView({ block: 'nearest' })
  }
  // 8.1.4 (QUADRO 25.11, doppio tocco): mentre una scelta lavora i tasti della finestra sono spenti e una seconda battuta non fa niente.
  // Prima: un doppio tocco veloce sul telefono mandava due volte la scelta (la seconda finiva sul «Sì» della domanda, che compare
  // nello stesso posto, o il database la rifiutava con un errore rosso inutile «già decisa»).
  var inCorso = false
  async function esegui(f, modo) {
    if (inCorso) return
    inCorso = true
    var tasti = f.el && f.el.querySelectorAll ? f.el.querySelectorAll('footer button') : []   // (prove in node: finestra senza el)
    tasti.forEach(function (b) { b.disabled = true })
    try { await eseguiScelta(f, modo) } finally {
      inCorso = false
      if (typeof FIN === 'undefined' || FIN.indexOf(f) >= 0) tasti.forEach(function (b) { b.disabled = false })
    }
  }
  // 8.1.4 (QUADRO 25.11): la domanda dice QUALE tassa e QUALE articolo (prima: «Il prezzo ha già un extra di …», senza nomi).
  // 8.1.4 (controllo separato 10.12): il nome è la descrizione SENZA l'importo in fondo (l'importo si scrive una volta sola);
  // descrizione vuota o soltanto «Tassa» = nessun nome («Tassa forse già dentro», mai «Tassa «tassa»»).
  var nomeR = RFC.nomeRigaTassa(x.descrizione), nomeHtml = nomeR ? ' «' + esc(nomeR) + '»' : ''
  async function eseguiScelta(f, modo) {
    var sc = f.q('.contenuto').querySelector('input[name="at-prezzo"]:checked')
    if (modo !== 'non_tassa' && !sc) return errore('Scegli l\'articolo a cui va la tassa.')
    var dest = tutti.filter(function (p) { return sc && p.id === sc.value })[0] || {}
    var no = RFC.motivoUnitaTassa(rigaTassa, { descrizione: dest.descrizione_fornitore || dest.descrizione, unita: dest.unita_fornitore }, RF.unita)
    if (modo === 'somma' && no) {
      // la stessa regola dell'import (il database, rf_assegna_tassa, rifiuta le unità diverse ma non quelle che mancano né le %)
      return errore(esc('Tassa NON sommata: ' + no + '. Resta gialla. ' + stradaTassa(no, 'scheda')))
    }
    // la tassa può essere già nel prezzo (gialla vecchia ancora attiva, offerta nuova che l'ha sommata da sola): si chiede prima (controllo 25.11)
    if (modo === 'somma' && Number(dest.extra) > 0 && !(await conferma(nomeR ? 'Tassa forse già dentro: «' + nomeR + '»' : 'Tassa forse già dentro', '<strong>' + esc(dest.codice || '') + '</strong> · ' + esc(dest.descrizione_fornitore || dest.descrizione || '') + ' ha già un extra di ' + RFC.fmt(dest.extra, 4) + '. ' +
      'La tassa' + nomeHtml + ' <strong>' + RFC.fmt(x.importo, 4) + '</strong> forse è già lì: allora premi Annulla, poi «✅ È già dentro». Sommarla lo stesso?', 'Somma lo stesso', false, 700))) return
    if (modo === 'non_tassa' && !(await conferma('Non è una tassa', 'La riga' + (nomeHtml || ' della tassa') + ' <strong>' + RFC.fmt(x.importo, 4) + '</strong> resta un articolo con il suo prezzo, come tutti gli altri. Va bene?', '🚫 Non è una tassa', false, 700))) return
    if (!(await sessioneValida())) return
    var r = await sb.rpc('rf_assegna_tassa', { p_tassa: x.id, p_modo: modo, p_prezzo: sc ? sc.value : null })
    if (r.error) {
      var perche = spiegaGestione(r.error), uguali = !no && /unit[àa] divers/i.test(perche)   // per l'app uguali (m² = m2), per il database no
      return errore(esc('Non riuscito: ' + (uguali ? perche.replace(/[.]$/, '') : perche) + (uguali ? '. Niente salvato. Strada: apri l\'articolo → «✏️ Cambia prezzo» → scrivi «Unità del fornitore» uguale alla tassa: ' +
        rigaTassa.unita + ' → «💾 Salva il prezzo nuovo». ' + STESSA_SCRITTA : '')))
    }
    f.chiudi()
    await Promise.all([caricaTasse(true), caricaArticoli(true)])
    toast(modo === 'somma' ? '➕ Tassa sommata: salvato' : modo === 'dentro' ? '✅ Segnata «già dentro»: salvato' : '🚫 Non è una tassa: salvato')
    if (dopo) dopo()
  }
  return fin   // finestraAssegnaTassa: la finestra aperta (un altro clic non ne apre una seconda)
}
