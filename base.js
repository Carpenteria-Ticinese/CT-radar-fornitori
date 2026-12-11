// Materiali — base.js
// Configurazione, login, ruolo, caricamento dei dati, attrezzi comuni
// (finestre, avvisi, menu con ricerca, Worker, foto, file).
//
// Stack: HTML/JS vanilla + Supabase JS v2. Stesso progetto Supabase delle
// altre app. I fornitori vengono dalla Rubrica (tm_contatti) in SOLA LETTURA.

'use strict'

// ─── Configurazione ──────────────────────────────────────────────────────────
var SUPABASE_URL = 'https://wgidgbauhivdctdxfjnk.supabase.co'
var SUPABASE_KEY = 'sb_publishable_Ke7MTQGHPYVXvKInfOrUQQ_Ys6qKJvD'
var URL_RUBRICA  = 'https://carpenteria-ticinese.github.io/CT-rubrica/'   // = app Anagrafiche (stesso indirizzo dell'Hub, card «📇»; QUADRO: Anagrafiche sostituisce la Rubrica)
var URL_ANAG_NUOVO = URL_RUBRICA + '#nuovo-contatto-rubrica'           // 8.1.3 (Fable F7): «📇 Crea in Anagrafiche» apre il contatto nuovo (come l'Hub e Preventivi)
var URL_ANAG_CONTATTI = URL_RUBRICA + '#contatti'                      // «📇 Apri Anagrafiche» apre i contatti (come l'Hub)
var BUCKET_FOTO  = 'rf-foto'
var BUCKET_DOC   = 'rf-documenti'
var LIMITE_FILE_MB = 10
var APP_VERSIONE = '8.15'   // 8.1.5 (non è un numero per aggiorna.js: si scrive 8.14, come 8.31); uguale a versione.json, data-versione e ogni ?v= in index.html

var LIBRERIE = {
  xlsx:  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
  pdf:   'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  pdfw:  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  chart: 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.js'
}

var sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
})

// ─── Stato ───────────────────────────────────────────────────────────────────
var RF = {
  utente: null, ruolo: null, titolare: false,
  categorie: [], unita: [], imp: null,
  articoli: [],            // righe di rf_articoli + conti e prezzo usato (vedi caricaArticoli)
  fornitori: [],           // fornitori della Rubrica + dati Radar (vedi caricaFornitori)
  ditte: [],               // «Ditte da valutare»: NON fornitori, senza contatto in Rubrica
  catalogo: { fornitori: {}, errore: null },   // vecchio catalogo: solo confronto (vedi leggiCatalogoConfronto)
  caricato: { base: false, articoli: false, fornitori: false },
  vista: 'cerca'
}

// ─── Attrezzi per la pagina ──────────────────────────────────────────────────
function el(id) { return document.getElementById(id) }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  })
}
function html(id, testo) { var e = typeof id === 'string' ? el(id) : id; if (e) e.innerHTML = testo }
function banner(tipo, testo) {
  var icone = { ok: '✅', warn: '⚠️', err: '❌', info: 'ℹ️' }
  return '<div class="banner ' + tipo + '" role="' + (tipo === 'err' ? 'alert' : 'status') + '">' +
         (icone[tipo] || '') + ' ' + testo + '</div>'
}
function avvisa(tipo, testo) {
  html('banner-globale', testo ? banner(tipo, testo) : '')
  if (testo) window.scrollTo({ top: 0, behavior: 'smooth' })
}
var _toastTimer = null, _toastQuando = 0
function toast(testo) {
  // v7.9: anche «salvati» (es. «Dati d'acquisto salvati»): prima restava «Hai cambiato dei dati e non li hai salvati»
  if (/salvat[oaei]\b/i.test(testo) && !/non salvat/i.test(testo)) RF.modificato = false
  var t = el('toast')
  t.textContent = testo
  t.hidden = false
  clearTimeout(_toastTimer)
  _toastQuando = Date.now()
  _toastTimer = setTimeout(function () { t.hidden = true }, 3500)
}
// 8.1.3 (controllo di tutto, riga 11): il messaggio a comparsa di una schermata non resta sulla schermata dopo.
// Si toglie quando si cambia schermata (menu, ← Cerca, indirizzo), ma non quello appena scritto dal tasto che cambia schermata
// (es. «💾 Salvato» e poi la scheda): quello ha meno di 0,8 s.
function togliToast() {
  if (Date.now() - _toastQuando < 800) return
  clearTimeout(_toastTimer)
  var t = el('toast'); if (t) t.hidden = true
}
// Etichetta di avviso: SEMPRE icona + testo
function tag(tipo, icona, testo) {
  return '<span class="tag ' + (tipo || '') + '">' + icona + ' ' + esc(testo) + '</span>'
}
// Fable 3.12 (F2): una frase scritta in italiano (dall'app, dal database, dal Worker). Accenti, oppure una parola che in inglese non c'è.
function fraseItaliana(m) {
  return /[àèéìòù]/i.test(m) || /(^|[^a-z_])(non|il|lo|la|le|gli|di|del|della|dei|delle|nel|nella|per|che|si|solo|questo|questa|esci|rientra|riprova|scaduta|scaduto|illeggibile|accedi|sessione|manca|nessun|nessuna|errore|articolo|prezzo|fornitore|salvato|trovato)(?![a-z_])/i.test(m)
}
function spiegaErrore(e) {
  var m = String((e && (e.message || e.error_description || e.details)) || e || 'errore sconosciuto')
  if (/JWT|jwt expired|invalid claim/i.test(m)) return 'la sessione è scaduta: esci e rientra.'
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'non riesco a raggiungere il server: controlla la connessione.'
  if (/row-level security|permission denied|insufficient_privilege/i.test(m)) return 'non hai il permesso per questa operazione.'
  if (/duplicate key/i.test(m)) return 'esiste già (valore doppio).'
  if (/statement timeout/i.test(m)) return 'il database ci mette troppo a rispondere: riprova fra un minuto.'
  // 8.1.3 (controllo di tutto, riga 8): errori del database in italiano chiaro, mai solo il testo tecnico inglese
  var c = String((e && e.code) || '')
  // Fable 3.12 (F1, F2): una frase GIÀ in italiano (nostri SQL anche con codice 23514 come «Questo articolo è nel Cestino: … ♻️ Recupera»,
  // l'app, il Worker) vince SEMPRE sul codice: resta com'è. Le parole sotto non ci sono nei messaggi inglesi di Postgres e PostgREST.
  if (c === 'P0001' || fraseItaliana(m)) return m
  var nome = function (re) { var x = re.exec(m); return x ? ' (' + x[1] + ')' : '' }
  // Fable F3: «niente è stato salvato» non sempre c'entra (anche nelle letture): non si scrive; 42883 da solo è anche «operator does not exist»
  if (/PGRST202/.test(c) || /Could not find the function|function .* does not exist/i.test(m)) return 'manca ancora un cambio al database' + nome(/function (?:public\.)?([a-z0-9_]+)/i) + '. Avvisa il Direttore.'
  if (/PGRST205|42P01/.test(c) || /Could not find the table|relation .* does not exist/i.test(m)) return 'manca ancora un cambio al database' + nome(/(?:table|relation) "?(?:public\.)?'?([a-z0-9_]+)/i) + '. Avvisa il Direttore.'
  if (/23503/.test(c) || /violates foreign key/i.test(m)) return 'un collegamento ad altri dati non va (è collegato ad altro, o manca il dato a cui si collega): niente è stato cambiato.'
  if (/23514/.test(c) || /violates check constraint/i.test(m)) return 'un valore non è accettato dal database (fuori dai limiti): niente è stato salvato.'
  if (/23502/.test(c) || /null value in column/i.test(m)) return 'manca un dato obbligatorio' + nome(/column "([a-z0-9_]+)"/i) + ': niente è stato salvato.'
  if (/22P02|22007|22008/.test(c) || /invalid input syntax|date\/time field value out of range/i.test(m)) return 'un numero o una data non è scritto giusto: niente è stato salvato.'
  if (/22001/.test(c) || /value too long/i.test(m)) return 'un testo è troppo lungo: niente è stato salvato.'
  // da dove viene: un errore del database (Supabase) ha code / details / hint; gli altri (Worker, rete, JavaScript) no (controllo separato 3.12, riserva 3)
  var dalDatabase = !!e && typeof e === 'object' && ('code' in e || 'details' in e || 'hint' in e)
  return (dalDatabase ? 'errore non previsto del database' : 'errore imprevisto') + ' (fai una foto di questo messaggio per il Direttore). Testo tecnico: ' + m
}
// v8.1 (Fable A1, RF_37): 📦 Archivia / ↩️ Ripristina anche del responsabile. Finché il database ha la regola vecchia
// (rf_t_archivia: solo il titolare) lo rifiuta: si dice in chiaro perché, mai solo «Non riuscito».
function spiegaArchivia(e) {
  var m = String((e && (e.message || e.details)) || '')
  if (/Solo il titolare può archiviare/i.test(m) && !RF.titolare) return 'manca ancora un cambio al database: per ora archivia o ripristina il titolare.'
  return spiegaErrore(e)
}
// v8.1 (Fable R4, RF_37): Impostazioni e tasse anche del responsabile. Finché il database ha le regole vecchie («solo il titolare») le rifiuta:
// al responsabile si dice in chiaro perché (mai solo «non hai il permesso»).
// Fable B2: «manca ancora un cambio al database» SOLO se il cambio manca davvero: o il database risponde con la sua frase vecchia
// («… solo il titolare …»), o un rifiuto generico (permessi, zero righe) quando la storia dell'archivio di RF_37 non c'è (RF.rf37 === false).
// Con RF_37 applicato un rifiuto di permessi è un vero errore di permessi: si dice così.
function spiegaGestione(e) {
  var m = String((e && (e.message || e.details)) || e || '')
  if (!RF.titolare && /solo il titolare/i.test(m)) return 'manca ancora un cambio al database: per ora lo fa il titolare.'
  if (!RF.titolare && RF.rf37 === false && /row-level security|permission denied|insufficient_privilege|nessuna riga|non ha cambiato/i.test(m)) return 'manca ancora un cambio al database: per ora lo fa il titolare.'
  return spiegaErrore(e)
}
// RF_37 c'è? (la tabella della storia dell'archivio). Solo per il responsabile, una volta all'entrata; null = non ancora saputo.
function controllaRF37() {
  RF.rf37 = null
  if (RF.titolare) return
  // lettura normale (non HEAD): con HEAD il database non manda il codice «tabella mancante» (giro 8, 1.12)
  sb.from('rf_storia_archivio').select('id').limit(1).then(function (r) {
    RF.rf37 = r.error ? (typeof tabellaMancante === 'function' && tabellaMancante(r.error) ? false : null) : true
  }, function () { RF.rf37 = null })
}
function oraISO() { return new Date().toISOString() }
// Valore per <input type="date">: sempre AAAA-MM-GG
function dataInput(x) {
  if (!x) return ''
  if (x instanceof Date) return isNaN(x) ? '' : x.toISOString().slice(0, 10)
  return String(x).slice(0, 10)
}

// ─── Sessione: la prima cosa di ogni caricamento ─────────────────────────────
// Con le RLS un accesso negato NON dà errore: restituisce zero righe. Quindi
// prima di caricare qualunque cosa si controlla che la sessione esista; se non
// c'è si mostra «Accedi» e la cache NON viene segnata come caricata.
async function sessioneValida() {
  var s = null
  try { s = (await sb.auth.getSession()).data.session } catch (_) { s = null }
  if (!s) {
    RF.caricato = { base: false, articoli: false, fornitori: false }
    mostraLogin('Sessione scaduta: accedi di nuovo.')
    return null
  }
  return s
}

function mostraPagina(nome) {
  ['login', 'negato', 'app'].forEach(function (p) { el('pagina-' + p).hidden = (p !== nome) })
}
function mostraLogin(msg) {
  mostraPagina('login')
  html('login-banner', msg ? banner('info', esc(msg)) : '')
}

async function login(ev) {
  ev.preventDefault()
  var btn = el('login-btn')
  if (btn.disabled) return           // Invio premuto due volte: un solo accesso
  btn.disabled = true; btn.textContent = 'Accesso…'
  html('login-banner', '')
  try {
    var r = await sb.auth.signInWithPassword({ email: el('login-email').value.trim(), password: el('login-password').value })
    if (r.error) throw r.error
    el('login-password').value = ''
    await entra()
  } catch (e) {
    var m = String(e && e.message || '')
    html('login-banner', banner('err', /invalid login|invalid_credentials/i.test(m)
      ? 'Email o password non corretti.' : esc('Accesso non riuscito: ' + spiegaErrore(e))))
  } finally {
    btn.disabled = false; btn.textContent = 'Entra'
  }
}

async function esci() {
  try { await sb.auth.signOut() } catch (_) { /* si esce comunque */ }
  RF.utente = null; RF.ruolo = null; RF.titolare = false; RF.gestisce = false
  RF.articoli = []; RF.fornitori = []; RF.catalogo = { fornitori: {}, errore: null }
  RF.caricato = { base: false, articoli: false, fornitori: false }
  mostraLogin('')
}

// Dopo il login: ruolo, poi dati.
async function entra() {
  var s = await sessioneValida()
  if (!s) return
  RF.utente = s.user
  var r = await sb.rpc('app_ruolo')
  RF.ruolo = r.error ? null : r.data
  if (RF.ruolo !== 'titolare' && RF.ruolo !== 'responsabile') {
    mostraPagina('negato')
    html('negato-dettaglio', esc('Utente: ' + (s.user.email || '') +
      (RF.ruolo ? ' · ruolo: ' + RF.ruolo : ' · ruolo non trovato in profili')))
    return
  }
  RF.titolare = RF.ruolo === 'titolare'
  RF.gestisce = RF.titolare || RF.ruolo === 'responsabile'   // v8.1: Gianni (responsabile) come il titolare: archivia, ripristina, «Mostra archiviati» (Umberto 24.11 e 27.11; RF_37)
  controllaRF37()
  el('menu-impostazioni').hidden = !RF.gestisce   // v8.1 (Fable R4): ⚙️ Impostazioni anche a Gianni (RF_37)
  el('topbar-utente').textContent = (s.user.email || '') + ' · ' + RF.ruolo
  mostraPagina('app')
  assicuraGuardia()
  html('vista-cerca', '<div class="caricamento">⏳ Carico i fornitori…</div>')
  try {
    await caricaBase()
    await Promise.all([caricaArticoli(), caricaFornitori()])
  } catch (e) {
    avvisa('err', esc('Non riesco a caricare i dati: ' + spiegaErrore(e)))
  }
  vaiDaIndirizzo()
  // v8.1: articoli nel Cestino da più di 30 giorni → si cancellano per sempre (in sottofondo; avviso solo se succede qualcosa)
  if (typeof svuotaScaduti === 'function' && RF.caricato.articoli) svuotaScaduti(false)
}

// ─── Caricamento dei dati ────────────────────────────────────────────────────
async function caricaBase(forza) {
  if (RF.caricato.base && !forza) return true
  if (!(await sessioneValida())) return false
  var r = await Promise.all([
    sb.from('rf_categorie').select('*').order('ordine'),
    sb.from('rf_unita').select('*').order('ordine'),
    sb.from('rf_impostazioni').select('*').eq('id', 1).maybeSingle()
  ])
  r.forEach(function (x) { if (x.error) throw x.error })
  RF.categorie = r[0].data || []
  RF.unita = r[1].data || []
  RF.imp = r[2].data
  if (!RF.categorie.length || !RF.imp) {
    throw new Error('le tabelle dei fornitori sono vuote: sono stati lanciati i file SQL 03 e 04?')
  }
  RF.caricato.base = true
  return true
}

// Legge a pagine: il server dà al massimo 1000 righe per volta.
// Una lettura che si ferma per il limite di tempo del database (8 s) o per un errore del server si riprova UNA volta.
// Se fallisce ancora resta l'errore: chi legge lo mostra a schermo, mai un elenco vuoto. domanda() crea ogni volta una richiesta nuova.
async function conRiprova(domanda) {
  var r = await domanda()
  if (r && r.error && (r.status >= 500 || /statement timeout|Failed to fetch|NetworkError/i.test(String(r.error.message)))) r = await domanda()
  return r
}

async function leggiAPagine(domanda) {
  var tutti = [], da = 0, PAGINA = 1000
  for (;;) {
    var r = await conRiprova(function () { return domanda().range(da, da + PAGINA - 1) })
    if (r.error) throw r.error
    tutti = tutti.concat(r.data || [])
    if (!r.data || r.data.length < PAGINA) return tutti
    da += PAGINA
  }
}

// Il prezzo usato: UNA regola sola, in regola_prezzo.js, lo stesso file di Preventivi. Qui non si sceglie niente.
// Le righe arrivano già marcate con marcaConfronto: il vecchio catalogo non è mai il prezzo usato.
function prezzoUsato(righe) { return window.CTRegolaPrezzo.scegli(righe) }

// ─── Vecchio «Catalogo offerte»: solo confronto (Umberto, 9.11.2026) ──────────
// Il fornitore del vecchio catalogo sta in pv_catalogo_confronto (tabella di Preventivi, PV_05): qui si LEGGE soltanto.
// marcaConfronto è la stessa di Preventivi (motore/src/archivio.js): le righe di quel fornitore portano solo_confronto = true
// e regola_prezzo.js non le sceglie MAI; si vedono solo come confronto, in grigio.
// Lettura non riuscita, tabella che manca, zero righe (RLS): errore a schermo (RF.catalogo.errore), mai un silenzio.
async function leggiCatalogoConfronto() {
  var r = await conRiprova(function () { return sb.from('pv_catalogo_confronto').select('fornitore_id') })
  if (r.error) {
    var manca = r.error.code === '42P01' || r.error.code === 'PGRST205' || /does not exist|schema cache/i.test(String(r.error.message || ''))
    return { fornitori: {}, errore: manca
      ? 'Nel database manca la tabella del vecchio catalogo (pv_catalogo_confronto).'
      : 'Non riesco a leggere il vecchio catalogo: ' + spiegaErrore(r.error) }
  }
  var f = {}
  ;(r.data || []).forEach(function (x) { if (x.fornitore_id) f[x.fornitore_id] = true })
  if (!Object.keys(f).length) return { fornitori: {}, errore: 'Vecchio catalogo: zero righe lette (accesso negato?).' }
  return { fornitori: f, errore: null }
}
function marcaConfronto(righe) {
  var f = RF.catalogo.fornitori
  return (righe || []).map(function (r) { return f[r.fornitore_id] ? Object.assign({}, r, { solo_confronto: true }) : r })
}
// Il prezzo del vecchio catalogo da mostrare in grigio: il più recente, mai 0, mai una variante.
function prezzoConfronto(righe) {
  var mie = (righe || []).filter(function (r) { return r.solo_confronto && !r.variante && Number(r.arrivato_chf) > 0 })
  if (!mie.length) return null
  return window.CTRegolaPrezzo.recentiPerFornitore(mie).sort(function (a, b) { return String(b.data_prezzo || '').localeCompare(String(a.data_prezzo || '')) })[0]
}
// Banner rosso se il vecchio catalogo non si è letto: in Cerca e nella scheda.
function bannerCatalogo() {
  if (!RF.catalogo.errore) return ''
  return banner('err', '<strong>' + esc(RF.catalogo.errore) + '</strong> Il prezzo usato potrebbe essere quello del vecchio catalogo, che non vale. ' +
    'Esci e rientra; se continua, avvisa il titolare.')
}
var COLONNE_PREZZO_USATO = 'id,articolo_id,fornitore_id,fornitore_nome,arrivato_chf,netto_chf,data_prezzo,data_nel_documento,preferito,da_verificare,' +
  'variante,articolo_archiviato,fornitore_archiviato,fornitore_fuori,scaduto,vecchio,sconto_noto,solo_pacchi_interi,senza_fattore,descrizione_fornitore,' +   // v7.8: descrizione_fornitore per «non è Flumroc»
  'netto_oggi,fattore,extra,valuta'   // v8.0: riga della tassa in Cerca («senza tassa … + tassa … = netto …», 8.1.3)

async function caricaArticoli(forza) {
  if (RF.caricato.articoli && !forza) return true
  if (!(await sessioneValida())) return false
  if (!(await caricaBase())) return false
  // Non si legge più rf_v_articoli (8 secondi a pagina con 1'484 articoli, proprio al limite del database): i conti li fa la pagina dalle stesse righe.
  var letture = await Promise.all([
    leggiAPagine(function () { return sb.from('rf_articoli').select('*').order('codice') }),
    leggiAPagine(function () { return sb.from('rf_v_prezzi_attuali').select(COLONNE_PREZZO_USATO).order('id') }),
    leggiAPagine(function () { return sb.from('rf_foto_articolo').select('articolo_id,percorso').eq('archiviata', false).order('principale', { ascending: false }).order('creato_il').order('id') }),
    leggiAPagine(function () { return sb.from('rf_preferiti').select('articolo_id,fornitore_id').order('articolo_id') }),
    conRiprova(function () { return sb.from('rf_prezzi').select('id', { count: 'exact', head: true }).eq('stato', 'attivo') }),
    leggiCatalogoConfronto(),
    typeof leggiCestino === 'function' ? leggiCestino() : Promise.resolve({ attivo: false, righe: [], errore: null })   // v8.1: 🗑️ Cestino (RF_34)
  ])
  RF.catalogo = letture[5]
  RF.cestino = letture[6]
  var nelCestino = {}
  ;(RF.cestino.righe || []).forEach(function (x) { nelCestino[x.articolo_id] = x })
  var tutti = letture[0], perArticolo = {}, foto = {}, preferiti = {}
  // Con le RLS un accesso negato dà zero righe senza errore: zero articoli non può essere vero.
  if (!tutti.length) throw new Error('nessun articolo letto dal database. Non può essere zero: esci e rientra; se continua, avvisa il titolare.')
  // Un elenco a metà darebbe un prezzo sbagliato: quante righe ci sono lo dice il database.
  if (letture[4].error) throw letture[4].error
  if (letture[4].count !== letture[1].length) {
    throw new Error('prezzi letti ' + letture[1].length + ' su ' + letture[4].count + ': esci e rientra; se continua, avvisa il titolare.')
  }
  letture[1].forEach(function (p) { (perArticolo[p.articolo_id] = perArticolo[p.articolo_id] || []).push(p) })
  letture[2].forEach(function (f) { (foto[f.articolo_id] = foto[f.articolo_id] || []).push(f.percorso) })
  letture[3].forEach(function (x) { preferiti[x.articolo_id] = x.fornitore_id })
  tutti.forEach(function (a) {
    var righe = marcaConfronto(perArticolo[a.id]), cat = categoriaDaId(a.categoria_id)
    var conf = prezzoConfronto(righe)
    a.n_confronto = righe.filter(function (p) { return p.solo_confronto }).length
    a.confronto = conf ? Number(conf.arrivato_chf) : null
    var pref = righe.filter(function (p) { return p.preferito && !p.da_verificare && !p.fornitore_archiviato && !p.fornitore_fuori })
    a.categoria = cat ? cat.nome : ''
    a.gruppo = cat ? cat.gruppo : ''
    a.foto_principale = foto[a.id] ? foto[a.id][0] : null
    a.n_foto = foto[a.id] ? foto[a.id].length : 0
    a.preferito_fornitore_id = preferiti[a.id] || null
    a.preferito_nome = pref.length ? pref[0].fornitore_nome : null
    a.preferito_senza_fattore = pref.length > 0 && pref.every(function (p) { return p.senza_fattore })
    a.n_prezzi = righe.filter(function (p) { return !p.da_verificare && !p.fornitore_archiviato && !p.fornitore_fuori }).length
    // Fornitore da valutare (fornitore_fuori): il prezzo vale con l'avviso, come un prezzo da verificare (Umberto, 6.11.2026).
    // Il vecchio catalogo non è «da verificare»: è solo confronto, non si conferma.
    a.n_da_verificare = righe.filter(function (p) { return !p.solo_confronto && (p.da_verificare || p.fornitore_fuori) }).length
    a.n_righe_prezzo = righe.length
    a.righe_prezzo = righe
    a.usato = prezzoUsato(righe)
    a.nel_cestino = nelCestino[a.id] || null   // v8.1: nel 🗑️ Cestino (archiviato, si recupera per 30 giorni): fuori da Cerca e dall'import
    a._cerca = RFC.perRicerca([a.codice, a.descrizione, a.categoria, a.preferito_nome, a.usato.riga && a.usato.riga.fornitore_nome, a.note].join(' '))
  })
  RF.articoli = tutti
  RF.caricato.articoli = true
  return true
}

// Un contatto è fornitore se: categorie contiene 'fornitori' OPPURE
// e_fornitore = true OPPURE categoria = 'fornitore'.
function eFornitore(k) {
  return (Array.isArray(k.categorie) && k.categorie.indexOf('fornitori') >= 0) ||
         k.e_fornitore === true || k.categoria === 'fornitore'
}
function nomeContatto(k) {
  if (!k) return ''
  return (k.ragione_sociale && k.ragione_sociale.trim()) ||
         [k.nome, k.cognome].filter(Boolean).join(' ').trim() || '(senza nome)'
}

async function caricaFornitori(forza) {
  if (RF.caricato.fornitori && !forza) return true
  if (!(await sessioneValida())) return false
  var r = await Promise.all([
    sb.from('tm_contatti').select('*'),           // Rubrica: SOLA LETTURA
    sb.from('rf_v_fornitori').select('*')
  ])
  if (r[0].error) throw r[0].error
  if (r[1].error) throw r[1].error
  // Le «Ditte da valutare» (fiere, ricerca INSULA, vecchio Radar) NON sono
  // fornitori: stanno in RF.ditte e non compaiono in elenchi, import,
  // confronti e richieste. Le ditte già unite a un fornitore non si mostrano.
  var radar = {}, ditte = []
  ;(r[1].data || []).forEach(function (f) {
    if (f.unita_in) return
    if (f.da_valutare || !f.contatto_id) {
      ditte.push({ contatto: null, radar: f, nome: f.nome_ditta || f.nome, id: f.id, ditta: true,
                   _cerca: RFC.perRicerca([f.nome_ditta, f.luogo, f.origine, (f.specialita || []).join(' ')].join(' ')) })
      return
    }
    radar[f.contatto_id] = f
  })
  ditte.sort(function (a, b) { return String(a.nome).localeCompare(String(b.nome), 'it') })
  RF.ditte = ditte
  var out = []
  ;(r[0].data || []).forEach(function (k) {
    var f = radar[k.id] || null
    if (!eFornitore(k) && !f) return
    out.push({ contatto: k, radar: f, nome: nomeContatto(k), id: f ? f.id : null,
               _cerca: RFC.perRicerca(nomeContatto(k) + ' ' + (k.citta || '') + ' ' + ((f && f.attivita) || []).join(' ')),
               _norm: RFC.nomeNorm(nomeContatto(k)) })
    delete radar[k.id]
  })
  // schede Radar il cui contatto non si legge (es. utente non collegato all'azienda)
  Object.keys(radar).forEach(function (cid) {
    var f = radar[cid]
    out.push({ contatto: null, radar: f, nome: f.nome, id: f.id, _cerca: RFC.perRicerca(f.nome), _norm: RFC.nomeNorm(f.nome) })
  })
  out.sort(function (a, b) { return a.nome.localeCompare(b.nome, 'it') })
  RF.fornitori = out
  RF.rubricaVuota = !(r[0].data || []).length
  RF.caricato.fornitori = true
  return true
}

function fornitoreDaId(idRadar) {
  for (var i = 0; i < RF.fornitori.length; i++) if (RF.fornitori[i].id === idRadar) return RF.fornitori[i]
  return null
}
function dittaDaId(idRadar) {
  for (var i = 0; i < (RF.ditte || []).length; i++) if (RF.ditte[i].id === idRadar) return RF.ditte[i]
  return null
}
function fornitoreDaContatto(contattoId) {
  for (var i = 0; i < RF.fornitori.length; i++) {
    if (RF.fornitori[i].contatto && RF.fornitori[i].contatto.id === contattoId) return RF.fornitori[i]
  }
  return null
}
function articoloDaId(id) {
  for (var i = 0; i < RF.articoli.length; i++) if (RF.articoli[i].id === id) return RF.articoli[i]
  return null
}
function articoloDaCodice(c) {
  var t = String(c || '').toLowerCase()
  for (var i = 0; i < RF.articoli.length; i++) if (RF.articoli[i].codice.toLowerCase() === t && !RF.articoli[i].nel_cestino) return RF.articoli[i]   // v8.1: mai un articolo nel Cestino
  return null
}
// v8.1 (Fable 23.11): il codice è di un articolo nel 🗑️ Cestino? (per un messaggio chiaro al posto dell'errore del codice doppio)
function codiceNelCestino(c) {
  var t = String(c || '').trim().toLowerCase()
  return !!t && RF.articoli.some(function (x) { return x.nel_cestino && String(x.codice || '').toLowerCase() === t })
}
function categoriaDaId(id) {
  for (var i = 0; i < RF.categorie.length; i++) if (RF.categorie[i].id === id) return RF.categorie[i]
  return null
}

// La scheda Radar del fornitore: se non c'è ancora, si crea (solo dati Radar;
// il contatto in Rubrica non si tocca).
async function assicuraFornitoreRadar(contattoId) {
  var f = fornitoreDaContatto(contattoId)
  if (f && f.id) return f.id
  var k = f && f.contatto
  var paese = k && k.paese ? String(k.paese).toUpperCase() : 'CH'
  var r = await sb.from('rf_fornitori').insert({
    contatto_id: contattoId, paese: paese, valuta: (paese === 'CH' || paese === 'LI') ? 'CHF' : 'EUR'
  }).select('id').single()
  if (r.error) {
    // creata nel frattempo da qualcun altro: si rilegge
    if (!/duplicate/i.test(r.error.message || '')) throw r.error
  }
  await caricaFornitori(true)
  var g = fornitoreDaContatto(contattoId)
  if (!g || !g.id) throw new Error('scheda Materiali del fornitore non creata')
  return g.id
}

// ─── Navigazione (#cerca, #importa, #articolo=ID, #fornitore=ID …) ───────────
var VISTE = ['cerca', 'articolo', 'importa', 'variazioni', 'fornitori', 'fornitore', 'documenti', 'richieste', 'impostazioni']
var MENU_DI = { articolo: 'cerca', fornitore: 'fornitori' }

function vai(vista, param) {
  var h = '#' + vista + (param ? '=' + encodeURIComponent(param) : '')
  if (location.hash === h) vaiDaIndirizzo()
  else { NAV.progHash = h; location.hash = h }
}
function vaiDaIndirizzo() {
  if (el('pagina-app').hidden) return
  NAV.hash = location.hash || ''
  var m = /^#([a-z]+)(?:=(.*))?$/.exec(location.hash || '')
  var vista = m && VISTE.indexOf(m[1]) >= 0 ? m[1] : 'cerca'
  var param = m && m[2] ? decodeURIComponent(m[2]) : null
  if (vista === 'impostazioni' && !RF.gestisce) vista = 'cerca'
  mostraVista(vista, param)
}
function mostraVista(vista, param) {
  RF.vista = vista
  RF.param = param   // v8.1 (Fable A5): quale articolo è aperto; una scheda si ridisegna solo se è ancora quella aperta
  RF.modificato = false
  togliToast()   // 8.1.3: il messaggio della schermata prima non resta
  VISTE.forEach(function (v) { el('vista-' + v).hidden = (v !== vista) })
  var menu = MENU_DI[vista] || vista
  document.querySelectorAll('#menu button').forEach(function (b) {
    if (b.dataset.vista === menu) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
  })
  avvisa('', '')
  var f = {
    cerca: disegnaCerca, articolo: disegnaArticolo, importa: disegnaImporta,
    variazioni: disegnaVariazioni, fornitori: disegnaFornitori, fornitore: disegnaFornitore,
    documenti: disegnaDocumenti, richieste: disegnaRichieste, impostazioni: disegnaImpostazioni
  }[vista]
  Promise.resolve(f(param)).catch(function (e) {
    console.error(e)
    var attesa = el('vista-' + vista).querySelector(':scope > .caricamento')   // niente «Carico…» eterno sotto l'errore
    if (attesa) attesa.remove()
    avvisa('err', esc('Errore: ' + spiegaErrore(e)))
  })
  window.scrollTo(0, 0)
}

// ─── Tasto «Indietro» (mouse, tastiera, telefono) ────────────────────────────
// Ogni vista è un indirizzo (#cerca, #articolo=ID …): è già un passo nella
// storia del browser. Qui si aggiunge:
//  • le finestre aperte si chiudono con Indietro (invece di cambiare vista);
//  • dati non salvati → domanda prima di lasciare la vista / chiudere la finestra;
//  • una «guardia» sotto la prima schermata, così Indietro con una finestra
//    aperta nella prima schermata non esce dall'app.
// Stesso schema della Contabilità: Indietro consuma una voce, la si rimette.
var NAV = { hash: '', progHash: null, guardia: false }
var FIN = []                     // finestre aperte, l'ultima è quella in cima

function assicuraGuardia() {
  if (NAV.guardia) return
  NAV.guardia = true
  try {
    if (!(history.state && (history.state.rf || history.state.rfBase))) {
      history.replaceState({ rfBase: true }, '', location.href)
      history.pushState({ rf: true }, '', location.href)
    }
  } catch (_) { /* senza storia si naviga lo stesso */ }
}

// Rimette la posizione com'era (Indietro aveva consumato una voce che non doveva).
function ripristinaPosizione() {
  try { history.pushState({ rf: true }, '', location.href.split('#')[0] + (NAV.hash || '')) } catch (_) { /* niente */ }
}

// C'è qualcosa che si perderebbe lasciando la vista? Restituisce il testo, o ''.
function datiNonSalvati() {
  if (el('pagina-app').hidden) return ''
  if (RF.vista === 'importa' && typeof IMP !== 'undefined' && IMP && IMP.passo !== 3 && IMP.passo !== 4) {
    var t = el('i-testo')
    if (IMP.file || IMP.letto || (t && t.value.trim())) return 'Hai scelto un documento o un testo e l\'import non è finito: se esci non resta niente.'
  }
  if (RF.vista === 'richieste' && typeof RIC !== 'undefined' && RIC && !RIC.salvata && el('rn-rif')) {
    if (RIC.righe.length || RIC.fornitori.length || el('rn-rif').value.trim() || el('rn-note').value.trim())
      return 'La richiesta d\'offerta non è ancora preparata: se esci si perde quello che hai scritto.'
  }
  if (RF.modificato && (RF.vista === 'impostazioni' || RF.vista === 'fornitore'))
    return 'Hai cambiato dei dati e non li hai salvati.'
  return ''
}

function installaCronologia() {
  window.addEventListener('popstate', async function (ev) {
    // Un cambio di vista fatto dal programma (vai) non è un «Indietro»: ci pensa hashchange.
    if (NAV.progHash !== null && location.hash === NAV.progHash) return
    var fin = FIN.length ? FIN[FIN.length - 1] : null
    if (fin) {                                   // 1. una finestra aperta: Indietro chiude lei
      ripristinaPosizione()
      if (fin.sporca && !(await conferma('Chiudere la finestra?', 'Hai scritto dei dati che non sono stati salvati.', 'Chiudi senza salvare', true))) return
      if (FIN.indexOf(fin) >= 0) fin.chiudi()
      return
    }
    if (ev.state && ev.state.rfBase) {           // 2. giù fino alla guardia: Indietro dalla prima schermata
      var perso = datiNonSalvati()
      if (perso && !(await conferma('Uscire senza salvare?', esc(perso), 'Esci', true))) { ripristinaPosizione(); return }
      history.back()
    }
  })
  window.addEventListener('hashchange', async function () {
    var prog = NAV.progHash !== null
    NAV.progHash = null
    if (el('pagina-app').hidden) return
    if (location.hash === NAV.hash) return       // già qui (es. posizione rimessa)
    var perso = datiNonSalvati()
    if (perso && !(await conferma('Lasciare questa schermata?', esc(perso), 'Lascia senza salvare', true))) {
      if (prog) history.back(); else ripristinaPosizione()
      return
    }
    vaiDaIndirizzo()
  })
  window.addEventListener('beforeunload', function (ev) {
    if (AGG.esce) return                         // v7.6: ha già scelto «Aggiorna lo stesso», niente seconda domanda
    if (datiNonSalvati()) { ev.preventDefault(); ev.returnValue = '' }
  })
  ;['vista-impostazioni', 'vista-fornitore'].forEach(function (id) {
    var c = el(id)
    c.addEventListener('input', function () { RF.modificato = true })
    c.addEventListener('change', function () { RF.modificato = true })
  })
}

// ─── Finestre (dialog) ───────────────────────────────────────────────────────
// pulsanti: [{ testo, classe, azione(fin) , sinistra:true }]
// L'azione principale va per ultima: finisce in basso a destra.
function apriFinestra(o) {
  var sfondo = document.createElement('div')
  sfondo.className = 'finestra-sfondo'
  var id = 'fin-' + Math.random().toString(36).slice(2)
  sfondo.innerHTML =
    '<div class="finestra' + (o.larga ? ' larga' : '') + '" role="dialog" aria-modal="true" aria-labelledby="' + id + '">' +
      '<header><h2 id="' + id + '">' + esc(o.titolo || '') + '</h2>' +
        '<button type="button" class="btn btn-piccolo" data-chiudi>✕ Chiudi</button></header>' +
      '<div class="contenuto">' + (o.html || '') + '</div>' +
      '<footer></footer>' +
    '</div>'
  var fin = {
    el: sfondo,
    contenuto: sfondo.querySelector('.contenuto'),
    sporca: false,
    chiudi: function () {
      var i = FIN.indexOf(fin)
      if (i >= 0) FIN.splice(i, 1)
      sfondo.remove()
      document.removeEventListener('keydown', tasti)
      if (o.allaChiusura) o.allaChiusura()
    },
    q: function (sel) { return sfondo.querySelector(sel) }
  }
  var piede = sfondo.querySelector('footer')
  var pulsanti = o.pulsanti || [{ testo: 'Chiudi', azione: function (f) { f.chiudi() } }]
  var sinistra = pulsanti.filter(function (p) { return p.sinistra })
  var destra = pulsanti.filter(function (p) { return !p.sinistra })
  sinistra.forEach(function (p) { piede.appendChild(bottone(p)) })
  var sp = document.createElement('div'); sp.className = 'spazio'; piede.appendChild(sp)
  destra.forEach(function (p) { piede.appendChild(bottone(p)) })
  function bottone(p) {
    var b = document.createElement('button')
    b.type = 'button'; b.className = 'btn ' + (p.classe || ''); b.textContent = p.testo
    if (p.id) b.id = p.id
    b.addEventListener('click', function () { p.azione(fin, b) })
    return b
  }
  // v7.6: Esc chiude solo la finestra in cima (prima chiudeva tutte: un avviso sopra un modulo
  // si portava via anche il modulo con i dati scritti).
  function tasti(ev) { if (ev.key === 'Escape' && FIN[FIN.length - 1] === fin) fin.chiudi() }
  document.addEventListener('keydown', tasti)
  sfondo.querySelector('[data-chiudi]').addEventListener('click', fin.chiudi)
  el('finestre').appendChild(sfondo)
  FIN.push(fin)
  sfondo.addEventListener('input', function () { fin.sporca = true })
  sfondo.addEventListener('change', function () { fin.sporca = true })
  var primo = sfondo.querySelector('.contenuto input, .contenuto select, .contenuto textarea, footer .btn-primario')
  if (primo) setTimeout(function () { primo.focus() }, 30)
  return fin
}

// attesaMs (8.1.4, doppio tocco del QUADRO 25.11): i tasti della domanda restano spenti per un attimo. Sul telefono un doppio tocco veloce
// su un tasto che apre la domanda finiva sul «Sì» della domanda, che compare nello stesso posto: la domanda passava senza leggerla.
function conferma(titolo, testo, testoSi, pericolo, attesaMs) {
  return new Promise(function (ok) {
    var fin = apriFinestra({
      titolo: titolo, html: '<p>' + testo + '</p>',
      allaChiusura: function () { ok(false) },   // ✕, Esc o Indietro = no (se ha già risposto sì non cambia)
      pulsanti: [
        { testo: 'Annulla', sinistra: true, azione: function (f) { f.chiudi(); ok(false) } },
        { testo: testoSi || 'Sì', classe: pericolo ? 'btn-pericolo' : 'btn-primario', azione: function (f) { ok(true); f.chiudi() } }
      ]
    })
    if (attesaMs > 0 && fin && fin.el) {
      var tasti = fin.el.querySelectorAll('footer button')
      tasti.forEach(function (b) { b.disabled = true })
      setTimeout(function () { tasti.forEach(function (b) { b.disabled = false }) }, attesaMs)
    }
  })
}

// ─── Nuova versione (v7.6) ───────────────────────────────────────────────────
// Regola di Umberto (9.11.2026): mai versioni vecchie bloccate. aggiorna.js (uguale in tutte le app,
// NON si modifica) legge versione.json e mostra in alto «🔄 Nuova versione: aggiorna». Qui solo le
// due cose di Materiali:
// 1. «Aggiorna» con dati non salvati prima avvisa «Hai dati non salvati: salvali prima.»
//    (tasti «✍️ Resta qui» = Invio, e «🔄 Aggiorna lo stesso»). Avviso, non blocco.
//    Dati non salvati = quelli di datiNonSalvati() (import iniziato, richiesta d'offerta, impostazioni,
//    scheda fornitore) + una finestra-modulo aperta: campi da riempire e un tasto per salvare
//    (conferma prezzo, prezzo a mano, modifica/nuovo articolo, preferito, variazione…).
//    Le finestre solo da guardare (grafico, prezzi di un documento) non contano.
// 2. L'altezza della fascia va in --ct-agg-h: testata, menu e finestre scendono sotto la fascia (style.css).
var AGG = { lasciaPassare: false, esce: false, fin: null }
function datiNonSalvatiAgg() {
  if (el('pagina-app').hidden) return ''           // login o accesso negato: niente da perdere
  var perso = datiNonSalvati()
  if (perso) return perso
  for (var i = 0; i < FIN.length; i++) {
    var f = FIN[i]
    if (f === AGG.fin) continue
    if (f.el.querySelector('.contenuto input, .contenuto select, .contenuto textarea') &&
        f.el.querySelector('footer .btn-primario'))
      return 'C\'è una finestra aperta («' + (f.el.querySelector('header h2').textContent || '') + '») con dati non ancora salvati.'
  }
  return ''
}
function avvisoAggiorna(tasto, perso) {
  if (AGG.fin && FIN.indexOf(AGG.fin) >= 0) return   // l'avviso è già aperto
  AGG.fin = apriFinestra({
    titolo: '🔄 Nuova versione',
    html: '<p class="agg-avviso"><strong>Hai dati non salvati: salvali prima.</strong></p>' +
          '<p>' + esc(perso) + '</p>' +
          '<p>Se aggiorni adesso, quello che non hai salvato si perde.</p>',
    allaChiusura: function () { AGG.fin = null },   // ✕, Esc = resta qui
    pulsanti: [
      { testo: '🔄 Aggiorna lo stesso', classe: 'btn-pericolo', sinistra: true, id: 'agg-lo-stesso', azione: function (f, b) {
        f.el.querySelectorAll('footer .btn, header .btn').forEach(function (x) { x.disabled = true })
        b.textContent = '🔄 Aggiorno…'
        AGG.lasciaPassare = true
        AGG.esce = true                              // niente seconda domanda del browser (beforeunload)
        tasto.click()                                // lo stesso tasto di aggiorna.js: questa volta passa
      } },
      { testo: '✍️ Resta qui', classe: 'btn-primario', id: 'agg-resta', azione: function (f) { f.chiudi() } }
    ]
  })
}
// Fase di cattura su window: arriva prima del tasto di aggiorna.js. Senza dati non salvati non fa niente.
window.addEventListener('click', function (e) {
  var tasto = e.target && e.target.closest ? e.target.closest('#ct-aggiorna-tasto') : null
  if (!tasto) return
  if (AGG.lasciaPassare) { AGG.lasciaPassare = false; return }
  var perso = datiNonSalvatiAgg()
  if (!perso) return
  e.stopImmediatePropagation(); e.preventDefault()
  avvisoAggiorna(tasto, perso)
}, true)
// 8.1.3 (controllo di tutto, righe 1-2): finestra su 2 schermi (es. 3800 px = 2 × 1900): pagina, barre, finestre e messaggi
// stanno sul PRIMO schermo, a sinistra (style.css, html.due-schermi), mai a cavallo della cornice.
// Due schermi = la FINESTRA è più larga dello schermo (outerWidth > screen.width + 100). Fable 3.12 (F4): outerWidth e screen.width sono punti
// dello schermo e lo zoom del browser (Ctrl −) non li cambia; innerWidth invece sì. Così lo zoom ridotto, o UN solo schermo largo (3840),
// non sono presi per 2 schermi. Larghezza di uno schermo in px della pagina = screen.width × innerWidth / outerWidth (con lo zoom).
function misuraSchermi() {
  var w = window.innerWidth, s = (window.screen && Number(screen.width)) || 0, o = Number(window.outerWidth) || w
  var piuDiUno = s > 0 && o > s + 100
  var r = document.documentElement
  if (!r || !r.classList) return   // prove senza pagina (node)
  r.classList.toggle('due-schermi', piuDiUno)
  var schermo = Math.floor(s * w / o)
  if (piuDiUno && schermo < 1800) r.style.setProperty('--larghezza', schermo + 'px')
  else r.style.removeProperty('--larghezza')
}
misuraSchermi()
window.addEventListener('resize', misuraSchermi)
function misuraFasciaAgg() {
  var b = document.getElementById('ct-aggiorna')
  document.documentElement.style.setProperty('--ct-agg-h', (b ? b.offsetHeight : 0) + 'px')
}
if (window.MutationObserver && document.body) new MutationObserver(misuraFasciaAgg).observe(document.body, { childList: true })
window.addEventListener('resize', misuraFasciaAgg)

// ─── Menu con ricerca per scegliere un articolo ──────────────────────────────
// contenitore: elemento dove disegnarlo. o.valore = id iniziale; o.alCambio(id)
function menuArticolo(contenitore, o) {
  var scelto = o.valore ? articoloDaId(o.valore) : null
  contenitore.classList.add('cerca-art')
  contenitore.innerHTML =
    '<input type="search" autocomplete="off" aria-label="' + esc(o.etichetta || 'Mio articolo') + '" placeholder="Cerca articolo (codice o descrizione)…" />' +
    '<div class="lista" hidden role="listbox"></div>'
  var inp = contenitore.querySelector('input'), lista = contenitore.querySelector('.lista')
  function scrivi() { inp.value = scelto ? scelto.codice + ' — ' + scelto.descrizione : '' }
  scrivi()
  function mostra() {
    var t = inp.value
    if (scelto && t === scelto.codice + ' — ' + scelto.descrizione) t = ''
    var trovati = RF.articoli.filter(function (a) { return !a.archiviato && (!t || RFC.corrisponde(a._cerca, t)) }).slice(0, 40)
    lista.innerHTML = trovati.map(function (a) {
      return '<button type="button" role="option" data-id="' + a.id + '"><span class="mono">' + esc(a.codice) + '</span><br>' +
             esc(a.descrizione) + ' <span class="dim">· ' + esc(a.unita) + '</span></button>'
    }).join('') || '<div class="caricamento">Nessun articolo trovato.</div>'
    lista.hidden = false
  }
  inp.addEventListener('focus', function () { inp.select(); mostra() })
  inp.addEventListener('input', mostra)
  inp.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') { ev.preventDefault(); var b = lista.querySelector('button'); if (b) b.click() }
    if (ev.key === 'Escape') { lista.hidden = true; scrivi() }
    if (ev.key === 'ArrowDown') { ev.preventDefault(); var p = lista.querySelector('button'); if (p) p.focus() }
  })
  lista.addEventListener('keydown', function (ev) {
    if (ev.key === 'ArrowDown' && document.activeElement.nextElementSibling) { ev.preventDefault(); document.activeElement.nextElementSibling.focus() }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); var pr = document.activeElement.previousElementSibling; (pr || inp).focus() }
  })
  lista.addEventListener('mousedown', function (ev) { ev.preventDefault() })
  lista.addEventListener('click', function (ev) {
    var b = ev.target.closest('button[data-id]')
    if (!b) return
    scelto = articoloDaId(b.dataset.id)
    lista.hidden = true
    scrivi()
    if (o.alCambio) o.alCambio(scelto ? scelto.id : null)
  })
  inp.addEventListener('blur', function () { setTimeout(function () { if (!contenitore.contains(document.activeElement)) { lista.hidden = true; scrivi() } }, 150) })
  return { imposta: function (id) { scelto = id ? articoloDaId(id) : null; scrivi() }, valore: function () { return scelto ? scelto.id : null } }
}

// <select> dei fornitori (dalla Rubrica)
function opzioniFornitori(selezionato, conVuoto) {
  var s = conVuoto ? '<option value="">— scegli il fornitore —</option>' : ''
  return s + RF.fornitori.filter(function (f) { return f.contatto && f.contatto.attivo !== false && !(f.radar && f.radar.archiviato) })
    .map(function (f) {
      return '<option value="' + f.contatto.id + '"' + (f.contatto.id === selezionato ? ' selected' : '') + '>' + esc(f.nome) + '</option>'
    }).join('')
}
function opzioniCategorie(selezionata, conVuoto) {
  var s = conVuoto ? '<option value="">— scegli —</option>' : ''
  ;['Materiali', 'Servizi'].forEach(function (g) {
    s += '<optgroup label="' + g + '">' + RF.categorie.filter(function (c) { return c.gruppo === g && !c.archiviata }).map(function (c) {
      return '<option value="' + c.id + '"' + (String(c.id) === String(selezionata) ? ' selected' : '') + '>' + esc(c.nome) + '</option>'
    }).join('') + '</optgroup>'
  })
  return s
}
function opzioniUnita(selezionata) {
  return RF.unita.filter(function (u) { return !u.archiviata || u.sigla === selezionata }).map(function (u) {
    return '<option value="' + esc(u.sigla) + '"' + (u.sigla === selezionata ? ' selected' : '') + '>' + esc(u.sigla + ' — ' + u.nome) + '</option>'
  }).join('')
}

// ─── Finestra «📏 Conversione dell'unità» (v7.7, punti 50 e 51) ───────────────
// Una sola finestra per l'import e per «✏️ Cambia prezzo». Si può SEMPRE riaprire e cambiare.
// o = { unitaDoc, unitaArt, attuale, proposta {fattore, perche}, descrizione, alSalva(n) }
// Calcolo del rotolo: le lunghezze si scrivono in m, cm o mm (regola delle misure, di base m; la scelta si ricorda);
// il risultato è sempre in m o m², come l'unità dell'articolo.
var MISURA_CHIAVE = 'materiali.misura_conversione'
function leggiMisura() { try { return localStorage.getItem(MISURA_CHIAVE) || 'm' } catch (e) { return 'm' } }
function scriviMisura(u) { try { localStorage.setItem(MISURA_CHIAVE, u) } catch (e) { /* niente: vale m */ } }
function finestraConversione(o) {
  var ud = o.unitaDoc || '?', ua = o.unitaArt
  var stessa = RFC.stessaUnita(o.unitaDoc, ua, RF.unita)
  var iniziale = o.attuale || (o.proposta ? o.proposta.fattore : '')
  var rotolo = /^(ml|m²)$/.test(ua) && !stessa
  var mis = leggiMisura()
  function selMisura(id) {
    return '<select id="' + id + '" class="misura" aria-label="Unità della misura">' + ['m', 'cm', 'mm'].map(function (u) {
      return '<option' + (u === mis ? ' selected' : '') + '>' + u + '</option>' }).join('') + '</select>'
  }
  var fin = apriFinestra({
    titolo: '📏 Conversione dell\'unità',
    html:
      (o.descrizione ? '<p class="dim">' + esc(o.descrizione) + '</p>' : '') +
      (stessa ? banner('info', '<strong>' + esc(ud) + ' e ' + esc(ua) + ' sono la stessa unità</strong>: di solito la conversione è 1.') : '') +
      (o.proposta ? banner('info', 'Proposta letta nella descrizione: <strong>1 ' + esc(ud) + ' = ' + RFC.fmt(o.proposta.fattore, 4) + ' ' + esc(ua) + '</strong> (' + esc(o.proposta.perche) + ').') : '') +
      '<label for="cv-n">1 ' + esc(ud) + ' = quanti ' + esc(ua) + '?</label>' +
      '<div class="riga-campo"><span class="grande">1 ' + esc(ud) + ' =</span><input id="cv-n" inputmode="decimal" value="' + esc(iniziale === '' ? '' : String(iniziale)) + '"><span class="grande">' + esc(ua) + '</span></div>' +
      '<p class="aiuto">Esempio: il prezzo è al rotolo, l\'articolo al metro, il rotolo è lungo 25 m → scrivi 25. ' +
        'Se il prezzo è già nell\'unità dell\'articolo, scrivi 1.</p>' +
      (rotolo ? '<details id="cv-rotolo"><summary>📐 Calcola dal rotolo o dalla rete</summary>' +
        '<div class="griglia">' +
          (ua === 'm²' ? '<div><label for="cv-h">Altezza (larghezza)</label><input id="cv-h" inputmode="decimal"></div>' : '') +
          '<div><label for="cv-l">Lunghezza</label><input id="cv-l" inputmode="decimal"></div>' +
          '<div><label for="cv-mis">Misure in</label>' + selMisura('cv-mis') + '</div>' +
        '</div><div id="cv-calc" class="aiuto"></div>' +
        '<button type="button" class="btn" id="cv-usa">⬆️ Usa questo numero</button></details>' : '') +
      '<div id="cv-err"></div>',
    pulsanti: [
      { testo: 'Annulla', sinistra: true, azione: function (f) { f.chiudi() } },
      { testo: '＝ È la stessa unità (1)', id: 'cv-uno', azione: function (f) { f.q('#cv-n').value = '1'; salva(f) } },
      { testo: '💾 Salva conversione', classe: 'btn-primario', id: 'cv-salva', azione: function (f) { salva(f) } }
    ]
  })
  function calcolato() {
    if (!rotolo) return null
    var k = { m: 1, cm: 0.01, mm: 0.001 }[fin.q('#cv-mis').value]
    var l = RFC.numero(fin.q('#cv-l').value), h = ua === 'm²' ? RFC.numero(fin.q('#cv-h').value) : 1
    if (!l || !h) return null
    return RFC.arrotonda(l * k * (ua === 'm²' ? h * k : 1), 6)
  }
  if (rotolo) {
    ['#cv-l', '#cv-h', '#cv-mis'].forEach(function (s) {
      var x = fin.q(s); if (x) x.addEventListener('input', function () {
        if (s === '#cv-mis') { mis = x.value; scriviMisura(mis) }
        var c = calcolato()
        html(fin.q('#cv-calc'), c ? '= <strong>' + RFC.fmt(c, 4) + ' ' + esc(ua) + '</strong> in 1 ' + esc(ud) : 'Scrivi le misure.')
      })
    })
    fin.q('#cv-mis').addEventListener('change', function () { mis = this.value; scriviMisura(mis) })
    fin.q('#cv-usa').addEventListener('click', function () { var c = calcolato(); if (c) fin.q('#cv-n').value = String(c) })
  }
  function salva(f) {
    var n = RFC.numero(f.q('#cv-n').value)
    if (!n || n <= 0) return html(f.q('#cv-err'), banner('err', 'Scrivi un numero più grande di 0.'))
    f.sporca = false
    f.chiudi()
    o.alSalva(n)
  }
  return fin
}

// ─── Librerie caricate solo quando servono ───────────────────────────────────
var _librerie = {}
function caricaLibreria(nome) {
  if (_librerie[nome]) return _librerie[nome]
  _librerie[nome] = new Promise(function (ok, ko) {
    var s = document.createElement('script')
    s.src = LIBRERIE[nome]
    s.onload = function () {
      if (nome === 'pdf' && window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = LIBRERIE.pdfw
      ok()
    }
    s.onerror = function () { _librerie[nome] = null; ko(new Error('non riesco a caricare ' + nome + ' (connessione?)')) }
    document.head.appendChild(s)
  })
  return _librerie[nome]
}

// ─── Il Worker (lettura con l'AI) ────────────────────────────────────────────
async function chiamaWorker(corpo) {
  var url = RF.imp && RF.imp.worker_url ? String(RF.imp.worker_url).trim() : ''
  if (!url) throw new Error('Lettura con l\'AI non attiva: il titolare deve scrivere l\'indirizzo del Worker in Impostazioni.')
  var s = await sessioneValida()
  if (!s) throw new Error('Sessione scaduta: accedi di nuovo.')
  var r
  try {
    r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + s.access_token },
      body: JSON.stringify(corpo)
    })
  } catch (e) {
    throw new Error('Il Worker non risponde (indirizzo giusto? connessione?).')
  }
  var j = null
  try { j = await r.json() } catch (_) { j = null }
  if (!j) throw new Error('Il Worker ha risposto in modo illeggibile (codice ' + r.status + ').')
  if (!j.ok) throw new Error(j.errore || ('errore ' + r.status))
  return j
}
// Costo in CHF da dollari, col cambio delle Impostazioni
function costoCHF(usd) { return (Number(usd) || 0) * (RF.imp ? Number(RF.imp.cambio_usd_chf) || 0.8 : 0.8) }

// ─── File ────────────────────────────────────────────────────────────────────
async function impronta(buffer) {
  var h = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(h)).map(function (b) { return b.toString(16).padStart(2, '0') }).join('')
}
function leggiBuffer(file) {
  return new Promise(function (ok, ko) {
    var r = new FileReader()
    r.onload = function () { ok(r.result) }
    r.onerror = function () { ko(new Error('file illeggibile')) }
    r.readAsArrayBuffer(file)
  })
}
function blobInBase64(blob) {
  return new Promise(function (ok, ko) {
    var r = new FileReader()
    r.onload = function () { ok(String(r.result).split(',')[1] || '') }
    r.onerror = function () { ko(new Error('file illeggibile')) }
    r.readAsDataURL(blob)
  })
}
// Foto: ridotta nel browser (lato lungo max 1600 px, JPEG ~80%).
async function comprimiFoto(file, latoMax, qualita) {
  var max = latoMax || 1600, q = qualita || 0.8
  var img
  try {
    img = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch (_) {
    img = await new Promise(function (ok, ko) {
      var i = new Image()
      i.onload = function () { ok(i) }
      i.onerror = function () { ko(new Error('Questa immagine non si apre (formato HEIC? scegli «Più compatibile» nelle impostazioni della fotocamera).')) }
      i.src = URL.createObjectURL(file)
    })
  }
  var w = img.width, h = img.height
  var k = Math.min(1, max / Math.max(w, h))
  var c = document.createElement('canvas')
  c.width = Math.round(w * k); c.height = Math.round(h * k)
  var ctx = c.getContext('2d')
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(img, 0, 0, c.width, c.height)
  var blob = await new Promise(function (ok) { c.toBlob(ok, 'image/jpeg', q) })
  return { blob: blob, larghezza: c.width, altezza: c.height }
}

// Link firmati (temporanei) per mostrare i file privati, con una piccola cache.
var _firmati = {}
async function linkFirmati(bucket, percorsi) {
  var mancano = percorsi.filter(function (p) { return p && !(_firmati[bucket + p] && _firmati[bucket + p].scade > Date.now()) })
  if (mancano.length) {
    var r = await sb.storage.from(bucket).createSignedUrls(mancano, 3600)
    if (!r.error) (r.data || []).forEach(function (x) {
      if (x.signedUrl) _firmati[bucket + x.path] = { url: x.signedUrl, scade: Date.now() + 50 * 60 * 1000 }
    })
  }
  var out = {}
  percorsi.forEach(function (p) { if (p && _firmati[bucket + p]) out[p] = _firmati[bucket + p].url })
  return out
}
async function apriDocumento(percorso) {
  var l = await linkFirmati(BUCKET_DOC, [percorso])
  if (l[percorso]) window.open(l[percorso], '_blank', 'noopener')
  else toast('Documento non disponibile.')
}

// Scarica un file generato dal programma (Excel ecc.)
function scaricaBlob(blob, nome) {
  var a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = nome
  document.body.appendChild(a)
  a.click()
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove() }, 1000)
}
async function copiaTesto(t) {
  try { await navigator.clipboard.writeText(t); toast('📋 Testo copiato') }
  catch (_) {
    var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select()
    try { document.execCommand('copy'); toast('📋 Testo copiato') } catch (e) { toast('Copia non riuscita: seleziona il testo a mano.') }
    ta.remove()
  }
}

// ─── Avvisi di un prezzo (icona + scritta) ───────────────────────────────────
function avvisiPrezzo(p, fornitore) {
  var out = []
  if (p.da_verificare) out.push(tag('warn', '⚠️', 'Da verificare'))
  if (p.scaduto) out.push(tag('warn', '⏰', 'Offerta scaduta'))
  if (dataIgnota(p.data_prezzo)) out.push(tag('warn', '📅', 'Senza data certa'))
  else if (p.vecchio) out.push(tag('warn', '🕰️', 'Prezzo più vecchio di ' + (RF.imp ? RF.imp.soglia_mesi : 6) + ' mesi'))
  if (p.sconto_noto === false) out.push(tag('warn', '❔', 'Sconto non noto'))
  if (p.sconto_non_applicato) out.push(tag('warn', '❔', 'Nuovo sconto non applicato (sconto non noto)'))
  if (p.senza_fattore) out.push(tag('err', '📏', 'Unità diversa senza fattore di conversione'))
  if (p.solo_pacchi_interi) out.push(tag('info', '📦', 'Solo pacchi interi: prezzo grandi quantità'))
  if (p.ordine_minimo) out.push(tag('info', '🧾', 'Ordine minimo: ' + p.ordine_minimo))
  if (p.netto_non_torna) out.push(tag('err', '🧮', 'Il netto del fornitore non torna'))
  if (p.variante) out.push(tag('', '🔀', 'Variante'))
  var nv = Number(p.n_variazioni) || 0
  if (nv > 0) out.push(tag('info', '📈', nv + (nv === 1 ? ' variazione applicata' : ' variazioni applicate')))
  return out.join(' ')
}
// Data sconosciuta o futura nel documento: nel database c'è il segnaposto 01.01.2000.
function dataIgnota(s) { return !!s && String(s).slice(0, 10) <= '2000-01-01' }
function dataPrezzoTesto(p) {
  if (!p.data_prezzo || dataIgnota(p.data_prezzo)) {
    return p.data_nel_documento ? 'Data non certa (nel documento: ' + esc(p.data_nel_documento) + ')' : 'Data non nota'
  }
  return RFC.fmtData(p.data_prezzo)
}

// «Da dove viene» un prezzo: mai vuoto, mai inventato.
// x = riga di rf_v_storico + documento_testo, origine_riga, origine_prima, nota, verificato_iniziali (vedi disegnaArticolo).
var NOMI_DOCUMENTO = {
  offerta: ['🧾', 'Offerta'], listino: ['📒', 'Listino'], mail_variazione: ['✉️', 'Mail di variazione'],
  scheda_richiesta: ['📝', 'Scheda richiesta'], altro: ['📎', 'Altro documento']
}
// origine_riga: MATERIALE:r19 e MATERIALE:r19:ugitop (foglio MATERIALE), OFFERTA:… (offerte, hanno il documento)
function origineInChiaro(o) {
  var m = /^MATERIALE:r(\d+)(:ugitop)?/.exec(o)
  if (m) return 'Importato dal foglio MATERIALE, riga ' + m[1] + (m[2] ? ', colonna ugitop/mattpluss' : '')
  return /^OFFERTA:/.test(o) ? 'Importato da un\'offerta' : 'Importato (' + o + ')'
}
function daDoveViene(x) {
  var chi = x.creato_iniziali && x.creato_iniziali !== 'SQL' ? x.creato_iniziali : ''
  if (x.documento_tipo && !x.documento_percorso && /^Prezzo inserito a mano/.test(x.documento_testo || '')) {
    return '✍️ A mano' + (chi ? ' (' + esc(chi) + ')' : '') + (x.nota ? ': ' + esc(x.nota) : '')
  }
  if (x.documento_tipo) {
    var d = NOMI_DOCUMENTO[x.documento_tipo] || ['📄', x.documento_tipo]
    return d[0] + ' ' + esc(d[1]) + (x.documento_numero ? ' ' + esc(x.documento_numero) : '') +
      (x.documento_nome_file ? '<br><span class="dim piccolo">' + esc(x.documento_nome_file) + '</span>' : '') +
      '<br>' + (x.documento_percorso ? bottoneProva(x) : '<span class="dim piccolo">📄 File non archiviato</span>')
  }
  // Un prezzo importato senza documento e poi confermato con un'altra data è una riga nuova: l'origine sta sulla riga che ha sostituito.
  var o = x.origine_riga || x.origine_prima
  if (o) {
    return '📋 ' + esc(origineInChiaro(o)) + (x.verificato_iniziali ? ', confermato da ' + esc(x.verificato_iniziali) : '') +
      '<br><span class="dim piccolo">📄 Nessun documento</span>'
  }
  if (x.origine_letta === false) return '❌ Origine non letta: esci e rientra'
  return chi ? '✍️ Inserito da ' + esc(chi) + '<br><span class="dim piccolo">📄 Nessun documento</span>'
             : '📥 Import senza documento'
}
// «📄 Prova del prezzo»: apre il documento da cui viene il prezzo, con un link firmato a tempo.
function bottoneProva(p) {
  if (p.documento_percorso) {
    return '<button type="button" class="btn btn-piccolo" data-doc="' + esc(p.documento_percorso) + '">📄 Prova del prezzo</button>'
  }
  return '<span class="dim piccolo">📄 Nessun documento</span>'
}
function collegaProve(contenitore) {
  contenitore.querySelectorAll('[data-doc]').forEach(function (b) {
    b.addEventListener('click', function () { apriDocumento(b.dataset.doc) })
  })
}
function prezzoTesto(valore, valuta) {
  if (valore == null) return '–'
  return RFC.fmt(valore) + ' ' + (valuta || 'CHF')
}
