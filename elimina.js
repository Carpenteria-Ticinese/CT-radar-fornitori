// Materiali — elimina.js (v8.1, Umberto 20.11.2026): «🗑️ Elimina i selezionati».
// SOLO il titolare. Spunta su ogni riga di Cerca → «🗑️ Elimina i selezionati (N)» → finestra con l'elenco: per ogni articolo dove è usato
// e cosa succede. Il database decide (RF_34, rf_uso_articoli / rf_elimina_articoli): usato (Preventivi, Contabilità, richieste, tasse,
// foto, registri) → si ARCHIVIA (sparisce dalla lista, resta nello storico); mai usato → si CANCELLA davvero con i suoi prezzi.
// Prima di fare: la password del login in uso (riconferma, signInWithPassword). Mai salvata, mai mostrata, il campo si svuota sempre.
// Ogni articolo va nel registro rf_registro_eliminazioni (chi, quando, cosa, riepilogo, copia dei dati), che vede solo il titolare (⚙️ Impostazioni).
// Senza RF_34 sul database: il tasto c'è, la finestra dice «non ancora attivo» e non fa niente.

'use strict'

var ELIMINA = { scelti: {} }   // id articolo → true

function nScelti() { return Object.keys(ELIMINA.scelti).length }
function funzioneMancante(e) {
  var t = String((e && (e.code || '')) + ' ' + (e && (e.message || '')))
  return /PGRST202|42883|Could not find the function|does not exist/i.test(t)
}

// La riga di Cerca con la spunta (solo titolare). La riga resta il bottone di prima: la spunta sta accanto, non dentro.
function rigaConSpunta(a, rigaHtml) {
  if (!RF.titolare) return rigaHtml
  var on = !!ELIMINA.scelti[a.id]
  return '<div class="riga-scelta' + (on ? ' scelta' : '') + '"><label class="spunta" title="Seleziona per eliminare">' +
    '<input type="checkbox" data-scegli="' + esc(a.id) + '"' + (on ? ' checked' : '') + ' aria-label="Seleziona ' + esc(a.codice) + '">' +
    '<span>Scegli</span></label>' + rigaHtml + '</div>'
}

function tastoElimina() {
  if (!RF.titolare) return ''
  var n = nScelti()
  return '<button type="button" class="btn btn-pericolo" id="c-elimina"' + (n ? '' : ' disabled') + '>🗑️ Elimina i selezionati (' + n + ')</button>' +
    (n ? '<button type="button" class="btn" id="c-togli-scelta">↩️ Togli la selezione</button>' : '')
}

function aggiornaTastoElimina() {
  var box = el('c-elimina-box')
  if (!box) return
  box.innerHTML = tastoElimina()
  if (el('c-elimina')) el('c-elimina').addEventListener('click', function () { finestraElimina().catch(function (e) { avvisa('err', esc('Non riuscito: ' + spiegaErrore(e))) }) })
  if (el('c-togli-scelta')) el('c-togli-scelta').addEventListener('click', function () {
    ELIMINA.scelti = {}; aggiornaTastoElimina()
    document.querySelectorAll('[data-scegli]').forEach(function (c) { c.checked = false; c.closest('.riga-scelta').classList.remove('scelta') })
  })
}

function collegaSpunte(contenitore) {
  ;(contenitore || document).querySelectorAll('[data-scegli]').forEach(function (c) {
    c.addEventListener('change', function () {
      if (c.checked) ELIMINA.scelti[c.dataset.scegli] = true; else delete ELIMINA.scelti[c.dataset.scegli]
      c.closest('.riga-scelta').classList.toggle('scelta', c.checked)
      aggiornaTastoElimina()
    })
  })
}

// voce di uso → testo («legami di Preventivi (catalogo): 2»)
function testoUso(voci) {
  var t = (voci || []).filter(function (v) { return v.si_tiene })
  return t.length ? t.map(function (v) { return v.dove + ': ' + v.quanti }).join(' · ') : 'mai usato'
}
function testoViaCon(voci) {
  var t = (voci || []).filter(function (v) { return !v.si_tiene })
  return t.map(function (v) { return v.quanti + ' ' + v.dove }).join(', ')
}

async function finestraElimina() {
  if (!RF.titolare) return
  var ids = Object.keys(ELIMINA.scelti)
  if (!ids.length) return toast('Nessun articolo selezionato.')
  if (ids.length > 200) return avvisa('warn', 'Troppi articoli insieme (più di 200): selezionane meno.')
  if (!(await sessioneValida())) return
  var r = await conRiprova(function () { return sb.rpc('rf_uso_articoli', { p_ids: ids }) })
  if (r.error) {
    if (funzioneMancante(r.error)) return avvisa('warn', '🗑️ «Elimina i selezionati» non è ancora attivo nel database (manca RF_34). Niente è stato cambiato.')
    throw r.error
  }
  var righe = r.data || []
  // il database deve rispondere per ogni articolo scelto: zero o meno righe = errore, mai una finestra vuota
  if (righe.length !== ids.length) throw new Error('il database ha risposto per ' + righe.length + ' articoli su ' + ids.length + ': esci e rientra')
  var mancanti = righe.filter(function (x) { return !x.trovato })
  var arch = righe.filter(function (x) { return x.trovato && x.azione === 'archivia' })
  var canc = righe.filter(function (x) { return x.trovato && x.azione === 'cancella' })
  function riga(x) {
    var a = articoloDaId(x.id) || {}, u = a.usato && a.usato.riga
    return '<tr><td data-et="Articolo"><span class="mono">' + esc(x.codice) + '</span><br><span class="piccolo">' + esc(x.descrizione || '') + '</span>' +
      (x.archiviato ? '<br>' + tag('', '📦', 'già archiviato') : '') + '</td>' +
      '<td data-et="Fornitore">' + esc(u ? u.fornitore_nome : '–') + '</td>' +
      '<td data-et="Prezzo" class="num">' + (u ? RFC.fmt(u.arrivato_chf) + ' CHF/' + esc(a.unita || '') : '–') + '</td>' +
      '<td data-et="Dove è usato">' + esc(testoUso(x.voci)) + '</td>' +
      '<td data-et="Cosa succede">' + (x.azione === 'archivia'
        ? tag('warn', '🗄️', 'Si ARCHIVIA (è usato)')
        : tag('err', '🗑️', 'Si CANCELLA davvero') + (testoViaCon(x.voci) ? '<br><span class="piccolo">con ' + esc(testoViaCon(x.voci)) + '</span>' : '')) + '</td></tr>'
  }
  var testa = '<thead><tr><th>Articolo</th><th>Fornitore</th><th class="num">Prezzo</th><th>Dove è usato</th><th>Cosa succede</th></tr></thead>'
  apriFinestra({
    titolo: '🗑️ Elimina ' + ids.length + (ids.length === 1 ? ' articolo' : ' articoli'), larga: true,
    html: (mancanti.length ? banner('err', mancanti.length + ' articoli scelti non ci sono più (forse già cancellati): chiudi e ricarica.') : '') +
      '<p><strong>Si cancellano davvero: ' + canc.length + '</strong> (mai usati: spariscono con i loro prezzi; la copia resta nel registro).<br>' +
      '<strong>Si archiviano: ' + arch.length + '</strong> (usati: spariscono dalla lista, restano nello storico e dove sono usati; in Preventivi il legame avvisa «articolo archiviato»).</p>' +
      (canc.length ? '<h3>🗑️ Si cancellano (' + canc.length + ')</h3><div class="tabella-wrap"><table class="tab a-schede">' + testa + '<tbody>' + canc.map(riga).join('') + '</tbody></table></div>' : '') +
      (arch.length ? '<h3>🗄️ Si archiviano (' + arch.length + ')</h3><div class="tabella-wrap"><table class="tab a-schede">' + testa + '<tbody>' + arch.map(riga).join('') + '</tbody></table></div>' : '') +
      '<p class="aiuto">Il database ricontrolla tutto quando premi il tasto: se nel frattempo un articolo viene usato, si archivia invece di cancellarsi.</p>' +
      '<label for="el-password">Riscrivi la tua password per confermare</label>' +
      '<input id="el-password" type="password" autocomplete="current-password" spellcheck="false">' +
      '<div id="el-err"></div>',
    pulsanti: [
      { testo: 'Annulla', sinistra: true, azione: function (f) { svuota(); f.chiudi() } },
      { testo: '🗑️ Conferma: cancella ' + canc.length + ', archivia ' + arch.length, classe: 'btn-pericolo', azione: function (f) { esegui(f) } }
    ],
    allaChiusura: function () { svuota() }
  })
  function svuota() { var p = el('el-password'); if (p) p.value = '' }
  async function esegui(f) {
    var campo = el('el-password'), pw = campo ? campo.value : ''
    svuota()
    if (mancanti.length) return html('el-err', banner('err', 'Alcuni articoli non ci sono più: chiudi e ricarica la pagina.'))
    if (!pw) return html('el-err', banner('err', 'Scrivi la tua password.'))
    var email = RF.utente && RF.utente.email
    if (!email) return html('el-err', banner('err', 'Utente non riconosciuto: esci e rientra.'))
    var bott = f.el.querySelectorAll('footer button'); bott.forEach(function (b) { b.disabled = true })
    try {
      var ok = await sb.auth.signInWithPassword({ email: email, password: pw })
      pw = ''
      if (ok.error || !ok.data || !ok.data.user || ok.data.user.email !== email) {
        bott.forEach(function (b) { b.disabled = false })
        return html('el-err', banner('err', 'Password sbagliata: non ho cambiato niente.'))
      }
      var e = await sb.rpc('rf_elimina_articoli', { p_ids: ids })
      if (e.error) { bott.forEach(function (b) { b.disabled = false }); return html('el-err', banner('err', esc('Non riuscito, non ho cambiato niente: ' + spiegaErrore(e.error)))) }
      var fatti = e.data || []
      // controllo: il database deve dire cosa ha fatto per ogni articolo
      if (fatti.length !== ids.length) { bott.forEach(function (b) { b.disabled = false }); return html('el-err', banner('err', 'Il database ha risposto per ' + fatti.length + ' articoli su ' + ids.length + ': controlla il registro.')) }
      f.chiudi()
      ELIMINA.scelti = {}
      await caricaArticoli(true)
      var nc = fatti.filter(function (x) { return x.azione === 'cancellato' }).length, na = fatti.length - nc
      apriFinestra({
        titolo: '✅ Fatto',
        html: '<p><strong>Cancellati: ' + nc + ' · Archiviati: ' + na + '</strong>. Tutto è scritto nel registro (⚙️ Impostazioni → Registro delle eliminazioni).</p>' +
          '<ul>' + fatti.map(function (x) { return '<li><span class="mono">' + esc(x.codice) + '</span>: ' + (x.azione === 'cancellato' ? '🗑️ cancellato' : '🗄️ archiviato') + '</li>' }).join('') + '</ul>'
      })
      if (RF.vista === 'cerca' && typeof elencoCerca === 'function') { elencoCerca(); aggiornaTastoElimina() }
    } catch (err) {
      bott.forEach(function (b) { b.disabled = false })
      html('el-err', banner('err', esc('Non riuscito: ' + spiegaErrore(err))))
    }
  }
}

// Registro delle eliminazioni (⚙️ Impostazioni, solo titolare). Zero righe è possibile (nessuna eliminazione ancora).
async function htmlRegistroEliminazioni() {
  var r = await conRiprova(function () { return sb.from('rf_registro_eliminazioni').select('id,azione,codice,descrizione,riepilogo,chi_iniziali,quando').order('quando', { ascending: false }).limit(300) })
  if (r.error) {
    if (/PGRST205|42P01|Could not find the table/i.test(String(r.error.code + ' ' + r.error.message))) return '<p class="aiuto">Non ancora attivo nel database (manca RF_34).</p>'
    return banner('err', esc('Registro non letto: ' + spiegaErrore(r.error)))
  }
  var righe = r.data || []
  if (!righe.length) return '<p class="aiuto">Nessun articolo eliminato finora.</p>'
  return '<div class="tabella-wrap"><table class="tab a-schede"><thead><tr><th>Quando</th><th>Chi</th><th>Cosa</th><th>Articolo</th><th>Riepilogo</th></tr></thead><tbody>' +
    righe.map(function (x) {
      var rp = x.riepilogo || {}
      return '<tr><td data-et="Quando" class="nowrap">' + esc(RFC.timbro('', x.quando).replace(/^\?\? · /, '')) + '</td><td data-et="Chi">' + esc(x.chi_iniziali) + '</td>' +
        '<td data-et="Cosa">' + (x.azione === 'cancellato' ? '🗑️ cancellato' : '🗄️ archiviato') + '</td>' +
        '<td data-et="Articolo"><span class="mono">' + esc(x.codice) + '</span><br><span class="piccolo">' + esc(x.descrizione || '') + '</span></td>' +
        '<td data-et="Riepilogo" class="piccolo">' + esc(testoUso(rp.voci)) + ' · ' + (rp.prezzi || 0) + ' prezzi' +
          (rp.fornitori && rp.fornitori.length ? ' · ' + esc(rp.fornitori.join(', ')) : '') + '</td></tr>'
    }).join('') + '</tbody></table></div>'
}
