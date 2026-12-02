// Materiali — elimina.js (v8.1, Umberto 20.11.2026; cestino e Giovanni: risposte 21–23 del 21.11.2026).
// «🗑️ Elimina i selezionati»: titolare E responsabile (Giovanni), con la sua password. Spunta su ogni riga di Cerca → finestra con l'elenco:
// per ogni articolo dove è usato e cosa succede. Il database decide (RF_34 v2, rf_uso_articoli / rf_elimina_articoli):
//   In parole semplici (Direttore 30.11, uguale nel testo per Umberto): «Un articolo con soli prezzi d'acquisto va nel Cestino;
//   uno usato in offerte o contabilità si archivia, mai cancellato.» I prezzi d'acquisto NON tengono un articolo fuori dal Cestino.
//   usato (Preventivi, Contabilità, richieste, tasse, registri dei lavori SQL…) → si ARCHIVIA (come prima), mai cancellato;
//   mai usato (anche con prezzi d'acquisto e foto) → va nel 🗑️ CESTINO per 30 giorni: sparisce da Cerca, da Preventivi e dall'import, ma resta tutto
//   (prezzi, memoria, preferito, foto). «♻️ Recupera» lo rimette com'era. Dopo 30 giorni si cancella per sempre: lo fa l'app da sola
//   quando titolare o responsabile aprono Materiali (prima toglie i file delle foto dal bucket, poi il database cancella le righe).
// Prima di eliminare: la password del login in uso (riconferma, signInWithPassword). Mai salvata, mai mostrata, il campo si svuota sempre.
// Registro rf_registro_eliminazioni (chi, quando, cosa, riepilogo, copia dei dati): nel 🗑️ Cestino, lo vedono titolare e responsabile.
// Senza RF_34 sul database: i tasti ci sono, le finestre dicono «non ancora attivo» e non fanno niente.

'use strict'

var ELIMINA = { scelti: {}, svuotaInCorso: null, cestinoAperto: false }   // id articolo → true; cestinoAperto: una finestra sola (Fable M2)
var CESTINO_GIORNI = 30                            // solo per i testi: le date vere (scade_il) le scrive il database
// Fable 30.11 (S1): il database guarda dove sono usati gli articoli leggendo TUTTE le offerte, versioni e cataloghi di Preventivi: con più
// di 20 articoli insieme rischierebbe il limite di tempo (8 s). Lo stesso numero è nel database (RF_34). Le foto del Cestino si tolgono
// UNA alla volta (Fable R1): per ogni file la regola dello Storage rilegge Preventivi (~2,5 s), una chiamata con 5 file supererebbe 8 s.
var ELIMINA_MAX = 20
var FOTO_PER_VOLTA = 1
var TESTO_CESTINO_REGOLA = 'Un articolo con soli prezzi d\'acquisto va nel Cestino; uno usato in offerte o contabilità si archivia, mai cancellato.'

function puoEliminare() { return RF.ruolo === 'titolare' || RF.ruolo === 'responsabile' }
function nScelti() { return Object.keys(ELIMINA.scelti).length }
function funzioneMancante(e) {
  var t = String((e && (e.code || '')) + ' ' + (e && (e.message || '')))
  return /PGRST202|42883|Could not find the function|does not exist/i.test(t)
}
function tabellaMancante(e) { return /PGRST205|42P01|Could not find the table/i.test(String((e && e.code) + ' ' + (e && e.message))) }
function dataBreve(t) { return t ? RFC.timbro('', t).replace(/^\?\? · /, '') : '' }

// La riga di Cerca con la spunta. La riga resta il bottone di prima: la spunta sta accanto (sul telefono sopra), non dentro.
function rigaConSpunta(a, rigaHtml) {
  if (!puoEliminare()) return rigaHtml
  var on = !!ELIMINA.scelti[a.id]
  return '<div class="riga-scelta' + (on ? ' scelta' : '') + '"><label class="spunta" title="Seleziona per eliminare">' +
    '<input type="checkbox" data-scegli="' + esc(a.id) + '"' + (on ? ' checked' : '') + ' aria-label="Seleziona ' + esc(a.codice) + '">' +
    '<span>Scegli</span></label>' + rigaHtml + '</div>'
}

// 8.1.1 (Umberto 1.12): con 1 o più articoli scelti «🗑️ Elimina i selezionati (N)» e «↩️ Togli la selezione» stanno in una barra FERMA IN BASSO
// (sempre visibile mentre si scorre la lista); con 0 scelti il tasto spento resta in alto come prima e non c'è nessuna barra in più.
function tastoElimina() {
  if (!puoEliminare()) return ''
  var n = nScelti(), nc = (RF.cestino && RF.cestino.righe ? RF.cestino.righe.length : 0)
  var cestino = '<button type="button" class="btn" id="c-cestino">🗑️ Cestino (' + nc + ')</button>'
  // 8.1.3 (controllo di tutto, riga 10): il tasto spento dice perché, con una frase accanto (e nel suggerimento del mouse)
  if (!n) return '<button type="button" class="btn btn-pericolo" id="c-elimina" disabled title="Spunta «Scegli» accanto agli articoli da eliminare" aria-describedby="c-elimina-perche">🗑️ Elimina i selezionati (0)</button>' + cestino +
    '<span class="perche-spento" id="c-elimina-perche">Per eliminare: spunta «Scegli» accanto agli articoli.</span>'
  return cestino + '<div class="barra-azioni barra-elimina non-stampare" role="region" aria-label="Articoli scelti">' +
    '<button type="button" class="btn" id="c-togli-scelta">↩️ Togli la selezione</button>' +
    '<button type="button" class="btn btn-pericolo btn-elimina-grande" id="c-elimina">🗑️ Elimina i selezionati (' + n + ')</button></div>'
}

// 8.1.2: altezza vera della barra in basso (a 320 px va su due righe): style.css tiene il messaggio a comparsa SOPRA la barra, mai sopra i tasti,
// e lascia sotto la lista lo stesso spazio della barra (l'ultima riga e «Mostra altri» mai coperti).
// Si rimisura quando cambia la finestra (telefono girato) e quando cambia la barra stessa (scritte più grandi: ResizeObserver).
// Stessa misura per la barra della scheda articolo (Grafico … Modifica, sul telefono fino a 5 righe): style.css lascia sotto la scheda
// lo spazio della sua barra, così la fine di «📜 Storico dei prezzi» non resta coperta. Le regole valgono solo per la vista aperta.
var _osservaBarraElimina = null
function misuraBarraElimina() {
  var b = document.querySelector('.barra-elimina')
  var h = b ? Math.ceil(b.getBoundingClientRect().height) : 0
  if (h > 0) document.documentElement.style.setProperty('--barra-elimina-h', h + 'px')
  var s = document.querySelector('#vista-articolo .barra-azioni')
  var hs = s ? Math.ceil(s.getBoundingClientRect().height) : 0
  if (hs > 0) document.documentElement.style.setProperty('--barra-scheda-h', hs + 'px')
}
function osservaBarraElimina() {
  if (!window.ResizeObserver) return
  if (!_osservaBarraElimina) _osservaBarraElimina = new ResizeObserver(misuraBarraElimina)
  _osservaBarraElimina.disconnect()
  document.querySelectorAll('.barra-elimina, #vista-articolo .barra-azioni').forEach(function (b) { _osservaBarraElimina.observe(b) })
}
window.addEventListener('resize', misuraBarraElimina)

function aggiornaTastoElimina() {
  var box = el('c-elimina-box')
  if (!box) return
  box.innerHTML = tastoElimina()
  misuraBarraElimina(); osservaBarraElimina()
  if (el('c-elimina')) el('c-elimina').addEventListener('click', function () { finestraElimina().catch(function (e) { avvisa('err', esc('Non riuscito: ' + spiegaErrore(e))) }) })
  if (el('c-cestino')) el('c-cestino').addEventListener('click', function () { finestraCestino().catch(function (e) { avvisa('err', esc('Cestino non aperto: ' + spiegaErrore(e))) }) })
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

// Il cestino letto con gli articoli (caricaArticoli): a.nel_cestino = { quando, scade_il, chi_iniziali }. Senza RF_34: attivo = false.
async function leggiCestino() {
  var r = await conRiprova(function () { return sb.from('rf_cestino').select('articolo_id,quando,scade_il,chi_iniziali').order('quando', { ascending: false }) })
  if (r.error) {
    if (tabellaMancante(r.error)) return { attivo: false, righe: [], errore: null }
    return { attivo: true, righe: [], errore: r.error }
  }
  return { attivo: true, righe: r.data || [], errore: null }
}

// voce di uso → testo («legami di Preventivi (catalogo): 2»)
function testoUso(voci) {
  var t = (voci || []).filter(function (v) { return v.si_tiene })
  return t.length ? t.map(function (v) { return v.dove + ': ' + v.quanti }).join(' · ') : 'mai usato'
}
function testoViaCon(voci) {
  var t = (voci || []).filter(function (v) { return !v.si_tiene })
  return t.map(function (v) { return v.quanti + ' ' + (v.quanti === 1 ? singolare(v.dove) : v.dove) }).join(', ')
}
// 8.1.3 (controllo di tutto, riga 12): «1 prezzo d'acquisto», mai «1 prezzi d'acquisto»
function singolare(dove) {
  return String(dove || '').replace(/^prezzi\b/, 'prezzo').replace(/^offerte\b/, 'offerta').replace(/^versioni vecchie\b/, 'versione vecchia')
    .replace(/^cataloghi\b/, 'catalogo').replace(/^richieste\b/, 'richiesta').replace(/^variazioni\b/, 'variazione').replace(/^tasse\b/, 'tassa')
    .replace(/^conferme\b/, 'conferma').replace(/^fatture\b/, 'fattura').replace(/^legami\b/, 'legame')
}
// fornitore · prezzo dell'articolo (regola di Umberto: mai un codice da solo)
function fornitorePrezzo(a) {
  var u = a && a.usato && a.usato.riga
  // nel Cestino l'articolo è archiviato: la regola non sceglie i suoi prezzi; si mostra quello che sceglierebbe da vivo (stessa regola)
  if (!u && a && a.nel_cestino && a.righe_prezzo && a.righe_prezzo.length) {
    var s = prezzoUsato(a.righe_prezzo.map(function (p) { return Object.assign({}, p, { articolo_archiviato: false }) }))
    u = s && s.riga
  }
  return u ? esc(u.fornitore_nome) + ' · ' + RFC.fmt(u.arrivato_chf) + ' CHF/' + esc(a.unita || '') + (u.data_prezzo ? ' · ' + esc(RFC.fmtData(u.data_prezzo)) : '') : 'nessun prezzo usato'
}

async function finestraElimina() {
  if (!puoEliminare()) return
  var ids = Object.keys(ELIMINA.scelti)
  if (!ids.length) return toast('Nessun articolo selezionato.')
  if (ids.length > ELIMINA_MAX) return avvisa('warn', 'Troppi articoli insieme: al massimo ' + ELIMINA_MAX + ' per volta (ne hai scelti ' + ids.length + '). Togli la spunta ad alcuni.')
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
  var gia = righe.filter(function (x) { return x.trovato && x.azione === 'gia_nel_cestino' })
  var arch = righe.filter(function (x) { return x.trovato && x.azione === 'archivia' })
  var cest = righe.filter(function (x) { return x.trovato && x.azione === 'cestino' })
  function riga(x) {
    var a = articoloDaId(x.id) || {}, u = a.usato && a.usato.riga
    return '<tr><td data-et="Articolo"><span class="mono">' + esc(x.codice) + '</span><br><span class="piccolo">' + esc(x.descrizione || '') + '</span>' +
      (x.archiviato ? '<br>' + tag('', '📦', 'già archiviato') : '') + '</td>' +
      '<td data-et="Fornitore">' + esc(u ? u.fornitore_nome : '–') + '</td>' +
      '<td data-et="Prezzo" class="num">' + (u ? RFC.fmt(u.arrivato_chf) + ' CHF/' + esc(a.unita || '') : '–') + '</td>' +
      '<td data-et="Dove è usato">' + esc(testoUso(x.voci)) + '</td>' +
      '<td data-et="Cosa succede">' + (x.azione === 'archivia'
        ? tag('warn', '🗄️', 'Si ARCHIVIA (è usato)')
        : tag('err', '🗑️', 'Va nel CESTINO (' + CESTINO_GIORNI + ' giorni)') + (testoViaCon(x.voci) ? '<br><span class="piccolo">con ' + esc(testoViaCon(x.voci)) + '</span>' : '')) + '</td></tr>'
  }
  var testa = '<thead><tr><th>Articolo</th><th>Fornitore</th><th class="num">Prezzo</th><th>Dove è usato</th><th>Cosa succede</th></tr></thead>'
  apriFinestra({
    titolo: '🗑️ Elimina ' + ids.length + (ids.length === 1 ? ' articolo' : ' articoli'), larga: true,
    html: (mancanti.length ? banner('err', mancanti.length + ' articoli scelti non ci sono più (forse già cancellati): chiudi e ricarica.') : '') +
      (gia.length ? banner('err', gia.length + ' articoli scelti sono già nel Cestino: chiudi e ricarica.') : '') +
      '<p class="aiuto"><strong>' + esc(TESTO_CESTINO_REGOLA) + '</strong></p>' +
      '<p><strong>Vanno nel Cestino: ' + cest.length + '</strong> (al massimo prezzi d\'acquisto, mai usati in offerte o contabilità: spariscono subito; per ' + CESTINO_GIORNI + ' giorni si rimettono com\'erano con ♻️ Recupera; ' +
        'poi si cancellano per sempre con i loro prezzi d\'acquisto, la memoria, il preferito e le foto; nel registro resta la loro copia).<br>' +
      '<strong>Si archiviano: ' + arch.length + '</strong> (usati in offerte, contabilità, richieste o registri: mai cancellati; spariscono dalla lista, restano nello storico e dove sono usati; in Preventivi il legame avvisa «articolo archiviato»).</p>' +
      (cest.length ? '<h3>🗑️ Nel Cestino (' + cest.length + ')</h3><div class="tabella-wrap"><table class="tab a-schede">' + testa + '<tbody>' + cest.map(riga).join('') + '</tbody></table></div>' : '') +
      (arch.length ? '<h3>🗄️ Si archiviano (' + arch.length + ')</h3><div class="tabella-wrap"><table class="tab a-schede">' + testa + '<tbody>' + arch.map(riga).join('') + '</tbody></table></div>' : '') +
      '<p class="aiuto">Il database ricontrolla tutto quando premi il tasto: se nel frattempo un articolo viene usato, si archivia invece di andare nel cestino.</p>' +
      '<label for="el-password">Riscrivi la tua password per confermare</label>' +
      '<input id="el-password" type="password" autocomplete="current-password" spellcheck="false">' +
      '<div id="el-err"></div>',
    pulsanti: [
      { testo: 'Annulla', sinistra: true, azione: function (f) { svuota(); f.chiudi() } },
      { testo: '🗑️ Conferma: nel cestino ' + cest.length + ', archivia ' + arch.length, classe: 'btn-pericolo', azione: function (f) { esegui(f) } }
    ],
    allaChiusura: function () { svuota() }
  })
  function svuota() { var p = el('el-password'); if (p) p.value = '' }
  async function esegui(f) {
    var campo = el('el-password'), pw = campo ? campo.value : ''
    svuota()
    if (mancanti.length || gia.length) return html('el-err', banner('err', 'Alcuni articoli non ci sono più o sono già nel Cestino: chiudi e ricarica la pagina.'))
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
      if (fatti.length !== ids.length) { bott.forEach(function (b) { b.disabled = false }); return html('el-err', banner('err', 'Il database ha risposto per ' + fatti.length + ' articoli su ' + ids.length + ': controlla il registro nel Cestino.')) }
      f.chiudi()
      ELIMINA.scelti = {}
      await caricaArticoli(true)
      var nc = fatti.filter(function (x) { return x.azione === 'nel_cestino' }).length, na = fatti.length - nc
      apriFinestra({
        titolo: '✅ Fatto',
        html: '<p><strong>Nel Cestino: ' + nc + ' · Archiviati: ' + na + '</strong>.' +
          (nc ? ' Per ' + CESTINO_GIORNI + ' giorni si rimettono com\'erano: Cerca → 🗑️ Cestino → ♻️ Recupera.' : '') + ' Tutto è scritto nel registro (nel Cestino).</p>' +
          '<ul>' + fatti.map(function (x) { var a = articoloDaId(x.id); return '<li><span class="mono">' + esc(x.codice) + '</span>' + (a ? ' · ' + esc(a.descrizione) : '') + ': ' + (x.azione === 'nel_cestino' ? '🗑️ nel cestino' : '🗄️ archiviato') + '</li>' }).join('') + '</ul>'
      })
      if (RF.vista === 'cerca' && typeof elencoCerca === 'function') { elencoCerca(); aggiornaTastoElimina() }
    } catch (err) {
      bott.forEach(function (b) { b.disabled = false })
      html('el-err', banner('err', esc('Non riuscito: ' + spiegaErrore(err))))
    }
  }
}

// ── 🗑️ Cestino: elenco, ♻️ Recupera, registro ─────────────────────────────────
// Fable M2: la finestra si apre SUBITO («⏳ Controllo gli articoli scaduti…») mentre si cancellano gli scaduti (può durare: ~2,5 s a foto);
// un secondo clic non apre una seconda finestra.
async function finestraCestino() {
  if (!puoEliminare() || ELIMINA.cestinoAperto) return
  ELIMINA.cestinoAperto = true
  var f
  try {
    if (!(await sessioneValida())) { ELIMINA.cestinoAperto = false; return }
    f = apriFinestra({ titolo: '🗑️ Cestino', larga: true,
      html: '<div id="ce-corpo"><div class="caricamento">⏳ Controllo gli articoli scaduti…</div><div id="ce-err"></div></div><h3>📜 Registro delle eliminazioni</h3><div id="ce-registro" class="caricamento">⏳</div>',
      pulsanti: [{ testo: 'Chiudi', azione: function (x) { x.chiudi() } }], allaChiusura: function () { ELIMINA.cestinoAperto = false } })
    await svuotaScaduti(true)
  } catch (e) { ELIMINA.cestinoAperto = false; throw e }
  var c = RF.cestino || { attivo: false, righe: [] }
  var corpo = el('ce-corpo')
  if (corpo) { var err = el('ce-err') ? el('ce-err').innerHTML : ''; corpo.innerHTML = err + htmlCestino(c); collegaCestino() }
  htmlRegistroEliminazioni().then(function (h) { var b = el('ce-registro'); if (b) { b.classList.remove('caricamento'); b.innerHTML = h } },
    function (e) { var b = el('ce-registro'); if (b) { b.classList.remove('caricamento'); b.innerHTML = banner('err', esc('Registro non letto: ' + spiegaErrore(e))) } })
  return f
}
function htmlCestino(c) {
  if (!c.attivo) return '<p class="aiuto">🗑️ Il Cestino non è ancora attivo nel database (manca RF_34).</p>'
  if (c.errore) return banner('err', esc('Cestino non letto: ' + spiegaErrore(c.errore)))
  if (!c.righe.length) return '<p class="aiuto">Il Cestino è vuoto. ' + esc(TESTO_CESTINO_REGOLA) + ' Nel Cestino un articolo resta ' + CESTINO_GIORNI + ' giorni: si rimette com\'era con ♻️ Recupera.</p>'
  return '<p class="aiuto">Articoli eliminati con al massimo prezzi d\'acquisto (mai usati in offerte o contabilità). Con ♻️ Recupera tornano com\'erano (prezzi, memoria, preferito, foto). ' +
    'Dopo ' + CESTINO_GIORNI + ' giorni si cancellano per sempre, da soli, con i loro prezzi d\'acquisto. ' + esc(TESTO_CESTINO_REGOLA) + '</p>' +
    '<div class="tabella-wrap"><table class="tab a-schede"><thead><tr><th>Articolo</th><th>Fornitore · prezzo</th><th>Nel cestino dal</th><th>Si cancella il</th><th></th></tr></thead><tbody>' +
    c.righe.map(function (x) {
      var a = articoloDaId(x.articolo_id) || {}
      return '<tr><td data-et="Articolo"><span class="mono">' + esc(a.codice || '?') + '</span><br><span class="piccolo">' + esc(a.descrizione || '') + '</span></td>' +
        '<td data-et="Fornitore · prezzo">' + fornitorePrezzo(a) + '</td>' +
        '<td data-et="Nel cestino dal" class="nowrap">' + esc(dataBreve(x.quando)) + ' · ' + esc(x.chi_iniziali) + '</td>' +
        '<td data-et="Si cancella il" class="nowrap">' + esc(dataBreve(x.scade_il)) + '</td>' +
        '<td><button type="button" class="btn" data-recupera="' + esc(x.articolo_id) + '">♻️ Recupera</button></td></tr>'
    }).join('') + '</tbody></table></div><div id="ce-err"></div>'
}
function collegaCestino() {
  document.querySelectorAll('[data-recupera]').forEach(function (b) {
    b.addEventListener('click', function () { recupera(b.dataset.recupera, b) })
  })
}
async function recupera(id, bottone) {
  var a = articoloDaId(id) || {}
  if (bottone) bottone.disabled = true
  try {
    if (!(await sessioneValida())) return
    var r = await sb.rpc('rf_cestino_recupera', { p_ids: [id] })
    if (r.error) { if (bottone) bottone.disabled = false; return html('ce-err', banner('err', esc('Non recuperato, non ho cambiato niente: ' + spiegaErrore(r.error)))) }
    if (!r.data || r.data.length !== 1 || r.data[0].azione !== 'recuperato') { if (bottone) bottone.disabled = false; return html('ce-err', banner('err', 'Il database non ha detto «recuperato»: controlla il registro.')) }
    await caricaArticoli(true)
    toast('♻️ Recuperato: ' + (a.codice || '') + (a.descrizione ? ' · ' + a.descrizione : ''))
    var corpo = el('ce-corpo'); if (corpo) { corpo.innerHTML = htmlCestino(RF.cestino); collegaCestino() }
    var reg = el('ce-registro'); if (reg) htmlRegistroEliminazioni().then(function (h) { var b = el('ce-registro'); if (b) b.innerHTML = h }, function () {})
    if (RF.vista === 'cerca' && typeof elencoCerca === 'function') { elencoCerca(); aggiornaTastoElimina() }
    if (typeof ridisegnaArticolo === 'function') ridisegnaArticolo(id)   // solo se è ancora la scheda aperta (Fable A5)
  } catch (e) {
    if (bottone) bottone.disabled = false
    html('ce-err', banner('err', esc('Non recuperato: ' + spiegaErrore(e))))
  }
}

// Dopo 30 giorni: si cancellano per sempre (all'apertura di Materiali e del Cestino). Prima i file delle foto (solo quelli che il database
// dice: non condivisi con un articolo vivo), poi le righe (il database si ferma se un file è ancora nel bucket: niente file orfani).
// mostra = true: dentro il Cestino (gli errori si vedono lì); false: all'apertura (avviso solo se succede qualcosa).
function svuotaScaduti(mostra) {
  if (!puoEliminare()) return Promise.resolve(null)
  if (ELIMINA.svuotaInCorso) return ELIMINA.svuotaInCorso
  ELIMINA.svuotaInCorso = (async function () {
    try {
      // il database dà al massimo ELIMINA_MAX scaduti per volta (S1): si ripete finché ne dà meno (al massimo 10 giri per apertura)
      var fatti = []
      for (var giro = 0; giro < 10; giro++) {
        var s = await conRiprova(function () { return sb.rpc('rf_cestino_scaduti') })
        if (s.error) { if (funzioneMancante(s.error)) return null; throw s.error }
        var scaduti = s.data || []
        if (!scaduti.length) break
        var file = []
        scaduti.forEach(function (x) { (x.file || []).forEach(function (p) { if (file.indexOf(p) < 0) file.push(p) }) })
        for (var k = 0; k < file.length; k += FOTO_PER_VOLTA) {
          var parte = file.slice(k, k + FOTO_PER_VOLTA)
          var t = await sb.storage.from(BUCKET_FOTO).remove(parte)
          if (t.error) throw new Error('foto non tolte dal bucket: ' + spiegaErrore(t.error))
          var tolti = (t.data || []).map(function (o) { return o.name })
          var resta = parte.filter(function (p) { return tolti.indexOf(p) < 0 })
          if (resta.length) throw new Error(resta.length + ' foto non tolte dal bucket (permessi?): riprovo alla prossima apertura')
        }
        var v = await sb.rpc('rf_cestino_svuota', { p_ids: scaduti.map(function (x) { return x.id }) })
        if (v.error) throw v.error
        var questi = v.data || []
        if (questi.length !== scaduti.length) throw new Error('il database ha risposto per ' + questi.length + ' articoli su ' + scaduti.length)
        fatti = fatti.concat(questi)
        if (scaduti.length < ELIMINA_MAX) break
      }
      if (!fatti.length) return null
      await caricaArticoli(true)
      var nc = fatti.filter(function (x) { return x.azione === 'cancellato' }).length, nt = fatti.length - nc
      avvisa(nt ? 'warn' : 'info', '🗑️ Cestino: ' + nc + (nc === 1 ? ' articolo cancellato' : ' articoli cancellati') + ' per sempre (più di ' + CESTINO_GIORNI + ' giorni nel cestino)' +
        (nt ? '; ' + nt + ' NON cancellati perché nel frattempo cambiati o usati: restano archiviati (vedi il registro nel Cestino)' : '') + '.')
      if (RF.vista === 'cerca' && typeof elencoCerca === 'function') { elencoCerca(); aggiornaTastoElimina() }
      return fatti
    } catch (e) {
      var msg = 'Cestino: gli articoli scaduti non sono stati cancellati (' + spiegaErrore(e) + '). Riprovo alla prossima apertura.'
      if (mostra) html('ce-err', banner('err', esc(msg)))
      avvisa('warn', esc(msg))
      return null
    } finally {
      ELIMINA.svuotaInCorso = null
    }
  })()
  return ELIMINA.svuotaInCorso
}

// v8.1 (Fable A1, RF_37): la storia dell'archivio di un articolo o di un fornitore: chi e quando ha archiviato o ripristinato.
// Senza RF_37 la tabella non c'è: niente (nessun errore). Zero righe è possibile (mai archiviato). Lo vedono titolare e responsabile.
var TESTO_STORIA = { archiviato: '📦 archiviato', ripristinato: '↩️ ripristinato' }
async function htmlStoriaArchivio(tabella, id) {
  var r = await conRiprova(function () { return sb.from('rf_storia_archivio').select('azione,come,chi_iniziali,quando').eq('tabella', tabella).eq('oggetto_id', id).order('quando', { ascending: false }).limit(20) })
  if (r.error) return tabellaMancante(r.error) ? '' : banner('warn', esc('Storia dell\'archivio non letta: ' + spiegaErrore(r.error)))
  var righe = r.data || []
  if (!righe.length) return ''
  return '<p class="aiuto">📜 Storia dell\'archivio: ' + righe.map(function (x) {
    return esc(dataBreve(x.quando)) + ' · ' + esc(x.chi_iniziali) + ' · ' + esc(TESTO_STORIA[x.azione] || x.azione) + (x.come === 'a mano' ? '' : ' (' + esc(x.come) + ')')
  }).join(' — ') + '</p>'
}

// Registro delle eliminazioni (nel 🗑️ Cestino; titolare e responsabile). Zero righe è possibile (nessuna eliminazione ancora).
var TESTO_AZIONE = { archiviato: '🗄️ archiviato', nel_cestino: '🗑️ nel cestino', recuperato: '♻️ recuperato', cancellato: '❌ cancellato per sempre', tenuto_archiviato: '🗄️ tenuto archiviato' }
async function htmlRegistroEliminazioni() {
  var r = await conRiprova(function () { return sb.from('rf_registro_eliminazioni').select('id,azione,codice,descrizione,riepilogo,chi_iniziali,quando,nota').order('quando', { ascending: false }).limit(300) })
  if (r.error) {
    if (tabellaMancante(r.error)) return '<p class="aiuto">Non ancora attivo nel database (manca RF_34).</p>'
    return banner('err', esc('Registro non letto: ' + spiegaErrore(r.error)))
  }
  var righe = r.data || []
  if (!righe.length) return '<p class="aiuto">Nessun articolo eliminato finora.</p>'
  return '<div class="tabella-wrap"><table class="tab a-schede"><thead><tr><th>Quando</th><th>Chi</th><th>Cosa</th><th>Articolo</th><th>Riepilogo</th></tr></thead><tbody>' +
    righe.map(function (x) {
      var rp = x.riepilogo || {}
      return '<tr><td data-et="Quando" class="nowrap">' + esc(dataBreve(x.quando)) + '</td><td data-et="Chi">' + esc(x.chi_iniziali) + '</td>' +
        '<td data-et="Cosa">' + esc(TESTO_AZIONE[x.azione] || x.azione) + '</td>' +
        '<td data-et="Articolo"><span class="mono">' + esc(x.codice) + '</span><br><span class="piccolo">' + esc(x.descrizione || '') + '</span></td>' +
        '<td data-et="Riepilogo" class="piccolo">' + (rp.voci ? esc(testoUso(rp.voci)) + ' · ' : '') + (rp.prezzi != null ? rp.prezzi + (rp.prezzi === 1 ? ' prezzo' : ' prezzi') : '') +
          (rp.fornitori && rp.fornitori.length ? ' · ' + esc(rp.fornitori.join(', ')) : '') + (x.nota ? '<br>' + esc(x.nota) : '') + '</td></tr>'
    }).join('') + '</tbody></table></div>'
}
