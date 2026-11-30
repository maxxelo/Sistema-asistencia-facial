/* ════════════════════════════════════════════════════════════════
   APP.JS — Lógica general: login, tabs, CRUD, reportes, notas,
   configuración y bitácora.
════════════════════════════════════════════════════════════════ */

// Fecha local YYYY-MM-DD (evita desfase UTC en zonas UTC-N)
function fechaHoy() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}
// Muestra una columna DATE de PostgreSQL (llega como '2026-07-27T00:00:00.000Z') como dd-mm-aaaa.
// No se usa new Date(): en Chile (UTC-3) correría la fecha un día atrás.
function fechaDia(valor) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(valor || ''))
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '—'
}
function fechaHace7() {
  const d = new Date(); d.setDate(d.getDate() - 7)
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}
let intervaloAutoRefresh = null   // auto-refresh de tablas
let tabActual  = 'panel'          // pestaña visible en este momento
let _pendingHorarioSelect = null  // horario a pre-seleccionar en próximo cargarHorarios
let modalTipo  = null   // 'alumno' | 'curso' | 'profesor' | 'horario' | ...
let modalId    = null   // null = crear, número = editar
let listaCursos = [], listaProfesores = [], listaAsignaturas = [], listaAulas = [], listaAlumnos = []

const DIAS_SEMANA = { 1:'Lunes', 2:'Martes', 3:'Miércoles', 4:'Jueves', 5:'Viernes', 6:'Sábado', 7:'Domingo' }

/* ── INICIO ────────────────────────────────────────────────────── */
window.onload = () => {
  document.getElementById('fechaClase').value = fechaHoy()   // fecha local: toISOString() usa UTC y después de las 21:00 daría mañana
  if (token) {
    if (tokenExpirado(token)) {
      // Token vencido: limpiar sesión y mostrar login
      localStorage.removeItem('token')
      localStorage.removeItem('rolUsuario')
      token = null; rolUsuario = null
    } else {
      mostrarApp()
    }
  }
}

/* ── LOGIN ─────────────────────────────────────────────────────── */
async function iniciarSesion() {
  const campoU  = document.getElementById('loginUsuario')
  const campoP  = document.getElementById('loginPassword')
  const msg     = document.getElementById('mensajeLogin')
  const btn     = document.getElementById('btnLogin')
  const usuario  = campoU.value.trim()
  const password = campoP.value
  if (btn && btn.disabled) return                       // evita el doble envío

  marcarCampoLogin(campoU, !usuario)
  marcarCampoLogin(campoP, !password)
  if (!usuario || !password) {
    msg.innerHTML = `<span class="mensaje-err">${!usuario && !password ? 'Ingresa tu usuario y tu contraseña'
                     : !usuario ? 'Ingresa tu usuario' : 'Ingresa tu contraseña'}</span>`
    ;(!usuario ? campoU : campoP).focus()
    return
  }

  msg.innerHTML = ''
  if (btn) { btn.disabled = true; btn.classList.add('cargando'); btn.querySelector('.le-btn-texto').textContent = 'Ingresando…' }
  try {
    const resp  = await fetch(`${API1}/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre_usuario: usuario, password })
    })
    const datos = await resp.json()
    if (!resp.ok) {
      msg.innerHTML = `<span class="mensaje-err">${datos.error || 'No se pudo iniciar sesión'}</span>`
      marcarCampoLogin(campoU, true); marcarCampoLogin(campoP, true)
      campoP.value = ''; campoP.focus()
      return
    }
    token      = datos.token
    rolUsuario = datos.usuario.tipo_persona
    localStorage.setItem('token', token)
    localStorage.setItem('rolUsuario', rolUsuario)
    document.getElementById('nombreUsuario').textContent =
      `${datos.usuario.nombre_usuario} (${datos.usuario.rol})`
    marcarCampoLogin(campoU, false); marcarCampoLogin(campoP, false)
    mostrarApp()
  } catch (err) {
    msg.innerHTML = '<span class="mensaje-err">No hay conexión con el servidor. Revisa que el sistema esté encendido.</span>'
  } finally {
    if (btn) { btn.disabled = false; btn.classList.remove('cargando'); btn.querySelector('.le-btn-texto').textContent = 'Ingresar' }
  }
}

function mostrarApp() {
  document.getElementById('seccionLogin').style.display = 'none'
  document.getElementById('seccionApp').style.display   = 'block'
  document.body.classList.add('app-active')

  // Restaurar nombre de usuario desde el token (funciona aunque se refresque la página)
  const payload = decodificarToken(token)
  if (payload) {
    document.getElementById('nombreUsuario').textContent =
      `${payload.nombre_usuario} (${payload.rol})`
    const av = document.getElementById('user-avatar')
    if (av) av.textContent = payload.nombre_usuario[0].toUpperCase()
  }

  // Mostrar/ocultar tabs y secciones de solo-admin según rol
  if (rolUsuario !== 'admin') {
    document.querySelectorAll('.solo-admin').forEach(el => el.style.display = 'none')
    // Profesores sí pueden ver el tab de notas (filtrado a sus asignaturas)
    const tabNotas    = document.getElementById('tab-notas')
    const secNotas    = document.getElementById('sec-notas')
    const lblNotasProf = document.getElementById('sb-label-notas-prof')
    if (tabNotas)     tabNotas.style.display = ''
    if (secNotas)     secNotas.style.display = ''
    if (lblNotasProf) lblNotasProf.style.display = ''
  } else {
    document.querySelectorAll('.solo-admin').forEach(el => el.style.display = '')
  }

  // Reconocimiento en vivo: solo profesor. Registro de rostro: solo admin.
  const esAdmin = rolUsuario === 'admin'
  const secRecono = document.getElementById('sec-reconocimiento-profesor')
  if (secRecono) secRecono.style.display = esAdmin ? 'none' : ''
  if (esAdmin) cargarSelectAlumnos()

  // Mostrar nombre en el panel de bienvenida
  const panelNombre = document.getElementById('panel-nombre-admin')
  if (panelNombre && payload) panelNombre.textContent = payload.nombre_usuario

  // Admin → panel; Profesor → panel también (panel es rol-aware)
  mostrarTab('panel')

  cargarHorarios()
  iniciarAutoRefresh()
  iniciarNotificaciones()
}

function _resetearFechaHoy() {
  const fi = document.getElementById('fechaClase')
  if (fi) fi.value = fechaHoy()
}

function cerrarSesion() {
  token = null; rolUsuario = null
  localStorage.removeItem('token'); localStorage.removeItem('rolUsuario')
  listaCursos = []; listaProfesores = []; listaAsignaturas = []; listaAulas = []; listaAlumnos = []; listaAlumnosCompleta = []
  detener()
  detenerAutoRefresh()
  detenerNotificaciones()
  // En un PC compartido la contraseña no debe quedar escrita al salir
  const campoClave = document.getElementById('loginPassword')
  if (campoClave) { campoClave.value = ''; campoClave.type = 'password'; campoClave.removeAttribute('aria-invalid') }
  document.getElementById('btnVerClave')?.setAttribute('aria-pressed', 'false')
  const msgLogin = document.getElementById('mensajeLogin'); if (msgLogin) msgLogin.innerHTML = ''
  document.body.classList.remove('app-active')
  document.getElementById('seccionLogin').style.display = 'flex'
  document.getElementById('seccionApp').style.display   = 'none'
}

/* ── AUTO-REFRESH ──────────────────────────────────────────────── */
function iniciarAutoRefresh() {
  if (intervaloAutoRefresh) clearInterval(intervaloAutoRefresh)
  // Refresca la pestaña activa cada 30 segundos automáticamente
  intervaloAutoRefresh = setInterval(() => {
    if (tabActual === 'panel')       cargarPanel()
    if (tabActual === 'reportes')    cargarReportes()
    if (tabActual === 'alumnos')     cargarTablaAlumnos()
    if (tabActual === 'cursos')      cargarTablaCursos()
    if (tabActual === 'profesores')  cargarTablaProfesores()
    if (tabActual === 'horarios')    cargarTablaHorarios()
    if (tabActual === 'usuarios')    cargarTablaUsuarios()
    if (tabActual === 'asignaturas') cargarTablaAsignaturas()
    if (tabActual === 'aulas')          cargarTablaAulas()
    if (tabActual === 'asistencia')     { cargarHorarios(); if (rolUsuario === 'admin') cargarSelectAlumnos() }
    if (tabActual === 'justificaciones') cargarJustificaciones()
    if (tabActual === 'bitacora')       cargarBitacora()
  }, 30000)
}

function detenerAutoRefresh() {
  if (intervaloAutoRefresh) { clearInterval(intervaloAutoRefresh); intervaloAutoRefresh = null }
}

/* ── TABS ──────────────────────────────────────────────────────── */
const _TAB_TITLES = {
  panel:'Panel', asistencia:'Asistencia', reportes:'Reportes',
  alumnos:'Alumnos', cursos:'Cursos', profesores:'Profesores',
  horarios:'Horarios', usuarios:'Usuarios', asignaturas:'Asignaturas',
  aulas:'Aulas', notas:'Notas', apoderados:'Apoderados',
  comunicados:'Comunicados', justificaciones:'Justificaciones',
  configuracion:'Configuración', bitacora:'Bitácora'
}

/* ── Encabezado de página: el ícono y la sección salen del propio menú ── */
function _actualizarEncabezado(nombre) {
  const titulo = _TAB_TITLES[nombre] || nombre
  const pt = document.getElementById('page-title')
  if (pt) pt.textContent = titulo
  const btn = document.getElementById('tab-' + nombre)
  const ico = document.getElementById('page-icon')
  const icoMenu = btn && btn.querySelector('i')
  if (ico && icoMenu) ico.className = icoMenu.className
  // Sección del menú (General, Académico, Personas, Sistema): el rótulo visible anterior al botón
  let grupo = '', el = btn ? btn.previousElementSibling : null
  while (el) {
    if (el.classList.contains('sidebar-label') && el.offsetParent !== null) { grupo = el.textContent.trim(); break }
    el = el.previousElementSibling
  }
  const ruta = document.getElementById('page-ruta')
  if (ruta) {
    const partes = ['Inicio']
    if (grupo && grupo !== 'General' && nombre !== 'panel') partes.push(grupo)   // "General" no aporta en la ruta
    if (nombre !== 'panel' || !partes.includes(titulo)) partes.push(titulo)
    ruta.innerHTML = partes.map(t => `<li>${t}</li>`).join('')
  }
  document.title = `${titulo} · SICAF`
}

/* ── Menú lateral contraíble (se recuerda en este navegador) ── */
function alternarMenu() {
  // En celular el menú es un panel que se abre encima; en pantallas grandes se contrae a íconos
  if (window.matchMedia('(max-width: 600px)').matches) {
    const abierto = document.body.classList.toggle('sb-abierto')
    document.querySelector('.hd-menu')?.setAttribute('aria-expanded', abierto ? 'true' : 'false')
    return
  }
  const colapsado = document.body.classList.toggle('sb-colapsado')
  try { localStorage.setItem('menuColapsado', colapsado ? '1' : '0') } catch (e) { /* sin almacenamiento */ }
}
try { if (localStorage.getItem('menuColapsado') === '1') document.body.classList.add('sb-colapsado') } catch (e) { /* sin almacenamiento */ }
document.querySelectorAll('.tab-btn').forEach(b => { const t = b.querySelector('span'); if (t && !b.title) b.title = t.textContent.trim() })

function mostrarTab(nombre) {
  document.body.classList.remove('sb-abierto')            // en celular, cerrar el menú al elegir
  // Al salir de Asistencia se apaga la cámara (y el reconocimiento, para no marcar en segundo plano)
  if (tabActual === 'asistencia' && nombre !== 'asistencia' && typeof detener === 'function') detener()
  document.querySelectorAll('.tab-section').forEach(s => s.classList.remove('visible'))
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('activo'))
  document.getElementById('sec-' + nombre).classList.add('visible')
  document.getElementById('tab-' + nombre).classList.add('activo')
  tabActual = nombre
  _actualizarEncabezado(nombre)
  if (nombre === 'panel')       cargarPanel()
  if (nombre === 'reportes')    cargarReportes()
  if (nombre === 'asistencia')  { _resetearFechaHoy(); cargarHorarios(); if (rolUsuario === 'admin') cargarSelectAlumnos() }
  if (nombre === 'alumnos')     cargarTablaAlumnos()
  if (nombre === 'cursos')      cargarTablaCursos()
  if (nombre === 'profesores')  cargarTablaProfesores()
  if (nombre === 'horarios')    cargarTablaHorarios()
  if (nombre === 'usuarios')    cargarTablaUsuarios()
  if (nombre === 'asignaturas')  cargarTablaAsignaturas()
  if (nombre === 'aulas')        cargarTablaAulas()
  if (nombre === 'notas')        cargarTablaNotas()
  if (nombre === 'apoderados')   cargarTablaApoderados()
  if (nombre === 'comunicados')     cargarComunicados()
  if (nombre === 'justificaciones') cargarJustificaciones()
  if (nombre === 'configuracion')   { cargarConfiguracion(); cargarFeriados() }
  if (nombre === 'bitacora') {
    const hoy = fechaHoy()
    const hEl = document.getElementById('bitacora-hasta')
    const dEl = document.getElementById('bitacora-desde')
    if (hEl && !hEl.value) hEl.value = hoy
    if (dEl && !dEl.value) {
      const hace7 = fechaHace7()
      dEl.value = hace7
    }
    cargarBitacora()
  }
}

/* ── BÚSQUEDA UNIVERSAL EN TABLAS ─────────────────────────────── */
function filtrarTabla(tbodyId, texto) {
  const tbody = document.getElementById(tbodyId)
  if (!tbody) return
  const q = texto.toLowerCase().trim()
  Array.from(tbody.rows).forEach(tr => {
    const contenido = tr.textContent.toLowerCase()
    tr.style.display = (!q || contenido.includes(q)) ? '' : 'none'
  })
}

/* ── REPORTES ──────────────────────────────────────────────────── */
let reporteTabActual = 'alumno'
let listaAlumnosCompleta = []   // cache para búsqueda
let alumnoReporteActual  = null // { id, nombre } del último alumno visualizado

function mostrarReporteTab(tab) {
  reporteTabActual = tab
  ;['alumno','curso','dia','manual','riesgo'].forEach(t => {
    document.getElementById(`rsec-${t}`).style.display    = t === tab ? '' : 'none'
    const btn = document.getElementById(`rtab-${t}`)
    if (!btn) return
    if (t === 'riesgo') {
      btn.style.background    = t === tab ? '#991b1b' : '#dc2626'
      btn.style.borderColor   = t === tab ? '#991b1b' : '#dc2626'
      btn.style.color         = '#fff'
    } else {
      btn.className = t === tab ? 'btn-primary' : 'btn-secondary'
      btn.style.fontSize = '.88em'
    }
  })
  // Inicializar fechas y selectores al abrir
  if (tab === 'dia' && !document.getElementById('r-fecha-dia').value) {
    document.getElementById('r-fecha-dia').value = fechaHoy()
    cargarResumenDia()
  }
  if (tab === 'curso' && !document.getElementById('r-fecha-curso').value) {
    document.getElementById('r-fecha-curso').value = fechaHoy()
    rellenarSelectCursoReporte()
  }
  if (tab === 'manual') rellenarSelectsManual()
  if (tab === 'alumno') cargarAlumnosParaReporte()
  if (tab === 'riesgo') cargarAlumnosRiesgo()
}

async function cargarReportes() {
  await cargarAlumnosParaReporte()
}

/* ── REPORTES: Por alumno ───────────────────────────────────────── */
async function cargarAlumnosParaReporte() {
  if (!listaAlumnosCompleta.length) {
    listaAlumnosCompleta = await apiGet(`${API1}/alumnos`)
  }
}

function filtrarAlumnosReporte() {
  const q = document.getElementById('buscar-alumno-reporte')?.value.trim().toLowerCase()
  const cont = document.getElementById('lista-alumnos-reporte')
  if (!q || q.length < 2) { cont.innerHTML = ''; return }

  const matches = listaAlumnosCompleta.filter(a =>
    `${a.nombre} ${a.apellido_paterno} ${a.apellido_materno||''} ${a.rut} ${a.curso||''}`
      .toLowerCase().includes(q)
  ).slice(0, 8)

  if (!matches.length) {
    cont.innerHTML = '<p style="color:#aaa;font-size:.85em;margin:4px 0">Sin resultados</p>'
    return
  }
  cont.innerHTML = `<div style="background:#fff;border:1px solid #ccc;border-radius:6px;box-shadow:0 2px 8px #0001;position:absolute;z-index:10;width:100%;min-width:220px">` +
    matches.map(a => `
      <div onclick="seleccionarAlumnoReporte(${a.id},${_arg(a.nombre + ' ' + a.apellido_paterno)})"
           style="padding:8px 12px;cursor:pointer;border-bottom:1px solid #f0f0f0;font-size:.88em"
           onmouseover="this.style.background='#eff6ff'" onmouseout="this.style.background=''">
        <strong>${a.nombre} ${a.apellido_paterno}</strong>
        <span style="color:#888;font-size:.85em"> — ${a.rut} — ${a.curso||'Sin curso'}</span>
      </div>`).join('') + '</div>'
}

async function seleccionarAlumnoReporte(id, nombre) {
  document.getElementById('buscar-alumno-reporte').value = nombre
  document.getElementById('lista-alumnos-reporte').innerHTML = ''
  const el = document.getElementById('resultado-reporte-alumno')
  el.innerHTML = '<p style="color:gray;font-size:.88em"><i class="im im-espera" aria-hidden="true"></i> Cargando...</p>'
  alumnoReporteActual = { id, nombre }
  // Rango de fechas opcional (R.22): con rango, el porcentaje se calcula solo sobre ese período
  const desde = document.getElementById('r-alumno-desde')?.value || ''
  const hasta = document.getElementById('r-alumno-hasta')?.value || ''
  if (desde && hasta && desde > hasta) {
    el.innerHTML = '<p class="mensaje-aviso">La fecha "Desde" debe ser anterior o igual a "Hasta".</p>'
    return
  }
  const filtro = new URLSearchParams()
  if (desde) filtro.set('fecha_inicio', desde)
  if (hasta) filtro.set('fecha_fin', hasta)
  try {
    const [resumenTotal, historial] = await Promise.all([
      apiGet(`${API2}/asistencia/resumen/alumno/${id}`),
      apiGet(`${API2}/asistencia/alumno/${id}${filtro.toString() ? '?' + filtro : ''}`)
    ])
    const resumen = (desde || hasta) ? _resumenPorAsignatura(historial) : resumenTotal
    el.innerHTML = renderReporteAlumno(id, nombre, resumen, historial)
  } catch (err) {
    el.innerHTML = `<p class="mensaje-err">Error: ${err.message}</p>`
  }
}

// Mismo formato que /asistencia/resumen/alumno, calculado desde el historial filtrado
function _resumenPorAsignatura(historial) {
  const grupos = {}
  historial.forEach(h => {
    const g = grupos[h.asignatura] || (grupos[h.asignatura] = { asignatura: h.asignatura, total_clases: 0, clases_presentes: 0 })
    g.total_clases++
    if (h.presente) g.clases_presentes++
  })
  return Object.values(grupos).map(g => ({ ...g, porcentaje_asistencia: g.total_clases ? (100 * g.clases_presentes / g.total_clases).toFixed(1) : null }))
}

function recargarReporteAlumno() {
  if (alumnoReporteActual) seleccionarAlumnoReporte(alumnoReporteActual.id, alumnoReporteActual.nombre)
}

function limpiarRangoAlumno() {
  document.getElementById('r-alumno-desde').value = ''
  document.getElementById('r-alumno-hasta').value = ''
  recargarReporteAlumno()
}

function renderReporteAlumno(id, nombre, resumen, historial) {
  const totalClases    = resumen.reduce((s,r)=>s+parseInt(r.total_clases),0)
  const totalPresentes = resumen.reduce((s,r)=>s+parseInt(r.clases_presentes),0)
  const pctTotal       = totalClases ? Math.round(100*totalPresentes/totalClases) : null
  const pctColor       = pctTotal===null?'#888' : pctTotal>=85?'#16a34a' : pctTotal>=70?'#d97706':'#dc2626'
  const pctIcon        = pctTotal===null?'—'     : pctTotal>=85?'<i class="im im-ok" aria-hidden="true"></i>' : pctTotal>=70?'<i class="im im-alerta" aria-hidden="true"></i>':'<i class="im im-punto" aria-hidden="true"></i>'
  const nombreSafe     = nombre.replace(/\s+/g,'-').replace(/[^a-zA-Z0-9-]/g,'')

  let html = `<div style="background:#f8fafc;border-radius:8px;padding:16px;border:1px solid #e2e8f0;margin-bottom:12px">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">
      <h3 style="margin:0;color:#1e40af"><i class="bi bi-bar-chart-fill"></i> ${nombre}</h3>
      <div style="display:flex;gap:6px">
        <button onclick="descargarArchivo('${API4}/reportes/pdf/alumno/${id}','asistencia-${nombreSafe}.pdf')"
          style="background:#dc2626;color:#fff;border:none;padding:6px 14px;border-radius:6px;cursor:pointer;font-size:.83em">
          <i class="bi bi-file-pdf-fill"></i> PDF</button>
        <button onclick="descargarArchivo('${API4}/reportes/csv/alumno/${id}','asistencia-${nombreSafe}.csv')"
          style="background:#0891b2;color:#fff;border:none;padding:6px 14px;border-radius:6px;cursor:pointer;font-size:.83em">
          <i class="bi bi-download"></i> CSV</button>
        <button onclick="descargarArchivo('${API4}/reportes/pdf/boletin/${id}','boletin-${nombreSafe}.pdf')"
          title="Boletín de notas del período activo, con promedios y asistencia"
          style="background:#3b1a5e;color:#fff;border:none;padding:6px 14px;border-radius:6px;cursor:pointer;font-size:.83em">
          <i class="bi bi-journal-text"></i> Boletín de notas</button>
      </div>
    </div>
    <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:12px">`

  // Tarjeta global
  html += `<div style="background:${pctColor};color:#fff;padding:12px 18px;border-radius:8px;text-align:center;min-width:110px">
    <div style="font-size:1.6em;font-weight:700">${pctTotal!==null?pctTotal+'%':'N/A'}</div>
    <div style="font-size:.8em;opacity:.9">Asistencia global</div>
    <div style="font-size:1.2em">${pctIcon}</div>
  </div>`

  // Tarjetas por asignatura
  resumen.forEach(r => {
    const pct   = parseFloat(r.porcentaje_asistencia) || 0
    const color = pct>=85?'#059669' : pct>=70?'#d97706':'#dc2626'
    const bg    = pct>=85?'#dcfce7' : pct>=70?'#fef3c7':'#fee2e2'
    html += `<div style="background:${bg};border:1px solid ${color}33;padding:10px 14px;border-radius:7px;min-width:130px">
      <div style="font-size:1.3em;font-weight:700;color:${color}">${pct}%</div>
      <div style="font-size:.82em;color:#374151;font-weight:600">${r.asignatura}</div>
      <div style="font-size:.75em;color:#6b7280">${r.clases_presentes}/${r.total_clases} clases</div>
    </div>`
  })
  html += '</div>'

  if (pctTotal !== null && pctTotal < 85) {
    html += `<div style="background:#fee2e2;border:1px solid #fca5a5;border-radius:6px;padding:8px 12px;font-size:.85em;color:#7f1d1d">
      <i class="im im-alerta" aria-hidden="true"></i> Asistencia por debajo del <strong>85%</strong> mínimo requerido. Riesgo de reprobación por inasistencia.
    </div>`
  }
  html += '</div>'

  // Historial reciente
  if (historial.length) {
    html += `<h4 style="margin:0 0 8px;color:#374151;font-size:.9em">Últimas clases</h4>
    <div style="max-height:280px;overflow-y:auto;border-radius:6px;border:1px solid #e5e7eb">
    <table style="width:100%;border-collapse:collapse;font-size:.83em">
    <thead><tr>
      <th style="background:#1e40af;color:#fff;padding:6px 10px;text-align:left">Fecha</th>
      <th style="background:#1e40af;color:#fff;padding:6px 10px">Asignatura</th>
      <th style="background:#1e40af;color:#fff;padding:6px 10px">Hora</th>
      <th style="background:#1e40af;color:#fff;padding:6px 10px">Estado</th>
      <th style="background:#1e40af;color:#fff;padding:6px 10px">Tipo</th>
      <th style="background:#1e40af;color:#fff;padding:6px 10px">Acción</th>
    </tr></thead><tbody>`
    historial.slice(0,30).forEach((h,i) => {
      const bg      = i%2===0?'#f9f9f9':'#fff'
      const justEstado = h.estado_justificacion
      const justBadge = justEstado === 'aprobada'   ? '<span style="font-size:.75em;background:#dcfce7;color:#166534;padding:1px 6px;border-radius:10px;margin-left:4px"><i class="im im-ok" aria-hidden="true"></i> Justificada</span>'
                      : justEstado === 'pendiente'  ? '<span style="font-size:.75em;background:#fef3c7;color:#92400e;padding:1px 6px;border-radius:10px;margin-left:4px"><i class="im im-espera" aria-hidden="true"></i> Pendiente</span>'
                      : justEstado === 'rechazada'  ? '<span style="font-size:.75em;background:#fee2e2;color:#7f1d1d;padding:1px 6px;border-radius:10px;margin-left:4px"><i class="im im-error" aria-hidden="true"></i> Rechazada</span>'
                      : ''
      const estado  = h.presente
        ? `<span style="color:#16a34a;font-weight:600"><i class="im im-ok" aria-hidden="true"></i> Presente</span>`
        : `<span style="color:#dc2626;font-weight:600"><i class="im im-error" aria-hidden="true"></i> Ausente</span>${justBadge}`
      const justifTexto = h.justificacion ? `<br><span style="font-size:.78em;color:#d97706"><i class="im im-nota" aria-hidden="true"></i> ${h.justificacion}</span>` : ''
      const tipo    = h.tipo_asistencia === 'facial' ? '<i class="im im-rostro" aria-hidden="true"></i> Facial' : h.tipo_asistencia === 'manual' ? '<i class="im im-mano" aria-hidden="true"></i> Manual' : h.tipo_asistencia||'—'
      const btnJust = (!h.presente && !justEstado)
        ? `<button class="btn-sm btn-aviso"
             onclick="abrirJustificar(${h.id_detalle||h.id},${_arg(nombre)},${_arg(fechaDia(h.fecha))},${_arg(h.asignatura)})"><i class="bi bi-chat-square-text-fill"></i> Justificar</button>`
        : (justEstado === 'pendiente' ? `<button class="btn-sm btn-ok"
             onclick="aprobarJustificacion(${h.id_justificacion})"><i class="bi bi-check-circle-fill"></i> Aprobar</button>` : '')
      html += `<tr style="background:${bg}">
        <td style="padding:5px 10px">${fechaDia(h.fecha)}</td>
        <td style="padding:5px 10px">${h.asignatura}</td>
        <td style="padding:5px 10px">${h.hora_inicio?.slice(0,5)||''}–${h.hora_fin?.slice(0,5)||''}</td>
        <td style="padding:5px 10px">${estado}${justifTexto}</td>
        <td style="padding:5px 10px;color:#6b7280">${tipo}</td>
        <td style="padding:5px 10px">${btnJust}</td>
      </tr>`
    })
    html += '</tbody></table></div>'
  } else {
    html += sicafVacio({ icono: 'asistencia', titulo: 'Sin asistencia registrada', texto: 'Aún no hay clases con asistencia para este alumno.', compacto: true })
  }
  return html
}

/* ── REPORTES: Por curso ────────────────────────────────────────── */
async function rellenarSelectCursoReporte() {
  if (!listaCursos.length) listaCursos = (await apiGet(`${API1}/cursos`)).filter(c=>c.activo)
  const sel = document.getElementById('r-id-curso')
  if (!sel.options.length || sel.options[0].value==='') {
    sel.innerHTML = '<option value="">— Selecciona —</option>' +
      listaCursos.map(c=>`<option value="${c.id}">${c.nombre}</option>`).join('')
  }
}

async function cargarReporteCurso() {
  const idCurso = document.getElementById('r-id-curso')?.value
  const fecha   = document.getElementById('r-fecha-curso')?.value
  const el      = document.getElementById('resultado-reporte-curso')
  if (!idCurso || !fecha) return
  el.innerHTML = '<p style="color:gray;font-size:.88em"><i class="im im-espera" aria-hidden="true"></i> Cargando...</p>'
  try {
    const data = await apiGet(`${API2}/asistencia/curso/${idCurso}?fecha=${fecha}`)
    if (!data.length) {
      el.innerHTML = sicafVacio({ icono: 'calendario', titulo: 'Sin asistencia ese día', texto: 'No hay asistencia registrada para esa fecha en este curso.', compacto: true })
      return
    }
    // Agrupar por horario
    const byHorario = {}
    data.forEach(r => {
      const key = r.id_horario || 'sin_horario'
      if (!byHorario[key]) byHorario[key] = { id_horario: r.id_horario, asignatura: r.asignatura, hora_inicio: r.hora_inicio, hora_fin: r.hora_fin, alumnos: [] }
      byHorario[key].alumnos.push(r)
    })
    const nombreCurso = (listaCursos.find(c=>String(c.id)===String(idCurso))?.nombre||'curso').replace(/\s+/g,'-')
    let html = `<div style="text-align:right;margin-bottom:8px;display:flex;gap:6px;justify-content:flex-end">
      <button onclick="descargarArchivo('${API4}/reportes/pdf/curso/${idCurso}','asistencia-${encodeURIComponent(nombreCurso)}-${fecha}.pdf')"
        style="background:#dc2626;color:#fff;border:none;padding:6px 14px;border-radius:6px;cursor:pointer;font-size:.83em">
        <i class="im im-pdf" aria-hidden="true"></i> PDF del curso</button>
      <button onclick="descargarArchivo('${API4}/reportes/csv/curso/${idCurso}','asistencia-${encodeURIComponent(nombreCurso)}-${fecha}.csv')"
        style="background:#0891b2;color:#fff;border:none;padding:6px 14px;border-radius:6px;cursor:pointer;font-size:.83em">
        <i class="im im-descargar" aria-hidden="true"></i> CSV del curso</button>
    </div>`
    Object.values(byHorario).forEach(bloque => {
      const presentes = bloque.alumnos.filter(a=>a.presente).length
      const total     = bloque.alumnos.length
      const pct       = total ? Math.round(100*presentes/total) : 0
      const color     = pct>=85?'#16a34a' : pct>=70?'#d97706':'#dc2626'
      html += `<div style="background:#f8fafc;border-radius:8px;border:1px solid #e2e8f0;padding:14px;margin-bottom:12px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h4 style="margin:0;color:#1e40af">${bloque.asignatura||'Sin asignatura'} — ${bloque.hora_inicio?.slice(0,5)||''}</h4>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            ${bloque.id_horario ? `<button onclick="descargarArchivo('${API4}/reportes/pdf/libro-clases/${bloque.id_horario}','libro-clases-${encodeURIComponent(nombreCurso)}-${encodeURIComponent((bloque.asignatura||'clase').replace(/\s+/g,'-'))}.pdf')"
              title="Libro de clases: todos los alumnos por fecha (P, A, J) de esta clase"
              style="background:#3b1a5e;color:#fff;border:none;padding:4px 12px;border-radius:6px;cursor:pointer;font-size:.8em">
              <i class="bi bi-journal-bookmark-fill"></i> Libro de clases</button>` : ''}
            <span style="background:${color};color:#fff;padding:3px 12px;border-radius:20px;font-size:.85em;font-weight:600">${presentes}/${total} — ${pct}%</span>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:6px">`
      bloque.alumnos.forEach(a => {
        const bg    = a.presente ? '#dcfce7' : '#fee2e2'
        const borde = a.presente ? '#86efac' : '#fca5a5'
        const icon  = a.presente ? '<i class="im im-ok" aria-hidden="true"></i>' : '<i class="im im-error" aria-hidden="true"></i>'
        html += `<div style="background:${bg};border:1px solid ${borde};border-radius:6px;padding:6px 10px;font-size:.83em">
          ${icon} ${a.nombre} ${a.apellido_paterno}
          ${a.hora_marcada ? `<span style="color:#6b7280;font-size:.85em"> (${a.hora_marcada.slice(0,5)})</span>` : ''}
        </div>`
      })
      html += '</div></div>'
    })
    el.innerHTML = html
  } catch(err) {
    el.innerHTML = `<p class="mensaje-err">Error: ${err.message}</p>`
  }
}

/* ── REPORTES: Resumen del día ──────────────────────────────────── */
async function cargarResumenDia() {
  const fecha = document.getElementById('r-fecha-dia')?.value
  const el    = document.getElementById('resultado-reporte-dia')
  if (!fecha) return
  el.innerHTML = '<p style="color:gray;font-size:.88em"><i class="im im-espera" aria-hidden="true"></i> Cargando...</p>'
  try {
    const data = await apiGet(`${API2}/asistencia/fecha?fecha=${fecha}`)
    if (!data.length) {
      el.innerHTML = sicafVacio({ icono: 'calendario', titulo: 'Sin clases ese día', texto: 'No hay clases registradas para esta fecha.', compacto: true })
      return
    }
    let html = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px">`
    data.forEach(d => {
      const total    = parseInt(d.total_alumnos) || 0
      const pres     = parseInt(d.presentes) || 0
      const aus      = parseInt(d.ausentes) || 0
      const pct      = total ? Math.round(100*pres/total) : 0
      const color    = pct>=85?'#16a34a' : pct>=70?'#d97706':'#dc2626'
      const bg       = pct>=85?'#dcfce7' : pct>=70?'#fef3c7':'#fee2e2'
      html += `<div style="background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:14px;box-shadow:0 1px 3px #0001">
        <div style="font-weight:700;color:#1e40af;margin-bottom:4px">${d.asignatura}</div>
        <div style="font-size:.85em;color:#374151;margin-bottom:8px">
          <i class="im im-libros" aria-hidden="true"></i> ${d.curso} &nbsp;|&nbsp; <i class="im im-reloj" aria-hidden="true"></i> ${d.hora_inicio?.slice(0,5)||''}–${d.hora_fin?.slice(0,5)||''}
          ${d.sala?`&nbsp;|&nbsp; <i class="im im-aulas" aria-hidden="true"></i> ${d.sala}`:''}
        </div>
        ${d.profesor_nombre?`<div style="font-size:.82em;color:#6b7280;margin-bottom:8px"><i class="im im-profesores" aria-hidden="true"></i> ${d.profesor_nombre} ${d.profesor_apellido}</div>`:''}
        <div style="background:${bg};border-radius:6px;padding:8px;text-align:center">
          <span style="font-size:1.4em;font-weight:700;color:${color}">${pct}%</span>
          <span style="font-size:.8em;color:#6b7280;display:block">${pres} presentes / ${aus} ausentes</span>
        </div>
      </div>`
    })
    html += '</div>'
    el.innerHTML = html
  } catch(err) {
    el.innerHTML = `<p class="mensaje-err">Error: ${err.message}</p>`
  }
}

/* ── REPORTES: Alumnos en riesgo (API4) ───────────────────────── */
async function cargarAlumnosRiesgo() {
  const el     = document.getElementById('resultado-riesgo')
  const umbral = document.getElementById('r-umbral-riesgo')?.value || 85
  el.innerHTML = '<p style="color:gray;font-size:.88em"><i class="im im-espera" aria-hidden="true"></i> Cargando...</p>'
  try {
    const resp   = await apiGet(`${API4}/reportes/asistencia/riesgo?umbral=${umbral}`)
    const alumnos = resp.alumnos || []
    if (!alumnos.length) {
      el.innerHTML = `<div style="background:#dcfce7;border:1px solid #86efac;border-radius:8px;padding:20px;text-align:center;color:#166534">
        <i class="im im-ok" aria-hidden="true"></i> <strong>¡Ningún alumno en riesgo!</strong> Todos superan el ${umbral}% de asistencia.</div>`
      return
    }
    let html = `<div style="background:#fee2e2;border:1px solid #fca5a5;border-radius:8px;padding:10px 14px;margin-bottom:12px;color:#7f1d1d;font-size:.88em">
      <i class="im im-alerta" aria-hidden="true"></i> <strong>${alumnos.length} alumno${alumnos.length>1?'s':''}</strong> con asistencia por debajo del <strong>${umbral}%</strong>
    </div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:.85em">
      <thead><tr style="background:#7f1d1d;color:#fff">
        <th style="padding:8px 10px;text-align:left">Alumno</th>
        <th style="padding:8px 10px;text-align:left">Curso</th>
        <th style="padding:8px 10px;text-align:center">Asistencia</th>
        <th style="padding:8px 10px;text-align:center">Clases</th>
        <th style="padding:8px 10px;text-align:center">Ver</th>
      </tr></thead><tbody>`
    alumnos.forEach((a, i) => {
      const pct   = parseFloat(a.porcentaje) || 0
      const color = pct >= 70 ? '#d97706' : '#dc2626'
      const bg    = i%2===0 ? '#fff5f5' : '#fff'
      const nomSafe = a.nombre_completo || ''
      html += `<tr style="background:${bg}">
        <td style="padding:7px 10px"><strong>${a.nombre_completo||'—'}</strong><br>
          <span style="font-size:.8em;color:#6b7280">${a.rut||''}</span></td>
        <td style="padding:7px 10px">${a.curso||'—'}</td>
        <td style="padding:7px 10px;text-align:center">
          <span style="background:${color};color:#fff;padding:3px 10px;border-radius:12px;font-weight:700">${pct}%</span></td>
        <td style="padding:7px 10px;text-align:center;color:#6b7280">${a.presentes||0}/${a.total_clases||0}</td>
        <td style="padding:7px 10px;text-align:center">
          <button class="btn-sm btn-info"
            onclick="verAsistenciaAlumno(${a.id},${_arg(nomSafe)})" title="Ver detalle"><i class="bi bi-bar-chart-fill"></i></button>
        </td>
      </tr>`
    })
    html += '</tbody></table></div>'
    el.innerHTML = html
  } catch(err) {
    el.innerHTML = `<p class="mensaje-err">Error: ${err.message}</p>`
  }
}

/* ── REPORTES: Lista manual ─────────────────────────────────────── */
async function rellenarSelectsManual() {
  if (!listaCursos.length) listaCursos = (await apiGet(`${API1}/cursos`)).filter(c=>c.activo)
  const sel = document.getElementById('m-id-curso')
  if (sel) {
    let cursosFiltrados = listaCursos
    const payload = decodificarToken(token)
    if (rolUsuario !== 'admin' && payload?.id_profesor) {
      const todosHorarios = await apiGet(`${API1}/horarios`)
      const misCursos = new Set(todosHorarios.filter(h => h.id_profesor == payload.id_profesor).map(h => h.id_curso))
      cursosFiltrados = listaCursos.filter(c => misCursos.has(c.id))
    }
    sel.innerHTML = '<option value="">— Selecciona —</option>' +
      cursosFiltrados.map(c=>`<option value="${c.id}">${c.nombre}</option>`).join('')
  }
  if (!document.getElementById('m-fecha').value) {
    document.getElementById('m-fecha').value = fechaHoy()
  }
}

async function cargarListaManual() {
  const idCurso   = document.getElementById('m-id-curso')?.value
  const fecha     = document.getElementById('m-fecha')?.value
  const selHorario = document.getElementById('m-id-horario')
  const el         = document.getElementById('resultado-lista-manual')
  if (!idCurso) { selHorario.innerHTML='<option value="">— Selecciona curso primero —</option>'; el.innerHTML=''; return }

  // Cargar horarios del curso para el selector de clase.
  // Solo se muestran las clases del día de la semana de la fecha elegida
  // (la API rechaza marcar una clase en una fecha que no corresponde a su día).
  const claveSelector = `${idCurso}|${fecha || ''}`
  if (selHorario.dataset.clave !== claveSelector) {
    let horarios = await apiGet(`${API1}/horarios?id_curso=${idCurso}`)
    if (fecha) {
      const dow = new Date(fecha + 'T12:00:00').getDay()
      const diaFecha = dow === 0 ? 7 : dow
      horarios = horarios.filter(h => h.dia_semana === diaFecha)
    }
    selHorario.innerHTML = horarios.length
      ? '<option value="">— Selecciona la clase —</option>' +
        horarios.map(h =>
          `<option value="${h.id}">${DIAS_SEMANA[h.dia_semana]} ${h.hora_inicio?.slice(0,5)}–${h.hora_fin?.slice(0,5)} — ${h.asignatura}</option>`
        ).join('')
      : '<option value="">— Sin clases para ese día —</option>'
    selHorario.dataset.clave = claveSelector
  }

  const idHorario = selHorario?.value
  if (!idHorario || !fecha) { el.innerHTML=''; return }

  el.innerHTML = '<p style="color:gray;font-size:.88em"><i class="im im-espera" aria-hidden="true"></i> Cargando alumnos...</p>'
  try {
    const alumnos = await apiGet(`${API2}/asistencia/curso/${idCurso}?fecha=${fecha}&id_horario=${idHorario}`)
    if (!alumnos.length) {
      el.innerHTML = sicafVacio({ icono: 'alumnos', titulo: 'Curso sin alumnos', texto: 'Este curso todavía no tiene alumnos matriculados.', compacto: true }); return
    }

    const yaGuardada = alumnos.some(a => a.guardada === true)

    if (yaGuardada) {
      // Solo lectura: asistencia ya finalizada, no se puede modificar
      let html = `<div style="background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;padding:12px;margin-bottom:12px;font-size:.85em;color:#92400e;font-weight:600">
        <i class="im im-alerta" aria-hidden="true"></i> La asistencia de esta clase ya fue registrada y no puede modificarse desde aquí.
      </div>
      <div style="max-height:350px;overflow-y:auto;border-radius:6px;border:1px solid #e5e7eb;margin-bottom:12px">
      <table style="width:100%;border-collapse:collapse;font-size:.88em">
      <thead><tr>
        <th style="background:#6b7280;color:#fff;padding:8px 12px;text-align:left">Alumno</th>
        <th style="background:#6b7280;color:#fff;padding:8px;text-align:center">Estado</th>
      </tr></thead><tbody>`
      alumnos.forEach((a, i) => {
        const bg = i % 2 === 0 ? '#f9fafb' : '#fff'
        const estado = a.presente
          ? `<span style="color:#16a34a;font-weight:600">${a.tipo_asistencia === 'facial' ? '<i class="im im-camara" aria-hidden="true"></i>' : '<i class="im im-mano" aria-hidden="true"></i>'} Presente</span>`
          : `<span style="color:#9ca3af"><i class="im im-error" aria-hidden="true"></i> Ausente</span>`
        html += `<tr style="background:${bg}">
          <td style="padding:8px 12px">${a.nombre} ${a.apellido_paterno} ${a.apellido_materno||''}</td>
          <td style="padding:8px;text-align:center">${estado}</td>
        </tr>`
      })
      html += `</tbody></table></div>`
      el.innerHTML = html
      return
    }

    // Asistencia no guardada → modo edición normal
    let html = `<div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:7px;padding:12px;margin-bottom:12px;font-size:.85em;color:#0369a1">
      <i class="im im-portapapeles" aria-hidden="true"></i> <strong>${alumnos.length}</strong> alumno(s) — Marca los presentes y guarda.
    </div>
    <div style="max-height:350px;overflow-y:auto;border-radius:6px;border:1px solid #e5e7eb;margin-bottom:12px">
    <table style="width:100%;border-collapse:collapse;font-size:.88em">
    <thead><tr>
      <th style="background:#1e40af;color:#fff;padding:8px 12px;text-align:left">Alumno</th>
      <th style="background:#1e40af;color:#fff;padding:8px;text-align:center">¿Presente?</th>
    </tr></thead><tbody id="tbody-lista-manual">`
    alumnos.forEach((a, i) => {
      const checked = a.presente ? 'checked' : ''
      const bg = i % 2 === 0 ? '#f9f9f9' : '#fff'
      html += `<tr style="background:${bg}">
        <td style="padding:8px 12px">${a.nombre} ${a.apellido_paterno} ${a.apellido_materno||''}</td>
        <td style="padding:8px;text-align:center">
          <input type="checkbox" id="presente-${a.id_alumno}" ${checked}
                 style="width:18px;height:18px;cursor:pointer"
                 data-id="${a.id_alumno}" />
        </td>
      </tr>`
    })
    html += `</tbody></table></div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <button class="btn-secondary" onclick="guardarListaManual('${idCurso}','${idHorario}','${fecha}',false)" style="font-size:.88em">
        <i class="bi bi-floppy-fill"></i> Guardar borrador
      </button>
      <button class="btn-primary" onclick="guardarListaManual('${idCurso}','${idHorario}','${fecha}',true)" style="font-size:.88em">
        <i class="bi bi-lock-fill"></i> Registrar definitivamente
      </button>
      <button class="btn-secondary" onclick="marcarTodos(true)" style="font-size:.8em"><i class="bi bi-check2-all"></i> Todos presentes</button>
      <button class="btn-secondary" onclick="marcarTodos(false)" style="font-size:.8em"><i class="bi bi-x-circle"></i> Todos ausentes</button>
    </div>
    <div id="msg-lista-manual" style="margin-top:8px"></div>`
    el.innerHTML = html
  } catch(err) {
    el.innerHTML = `<p class="mensaje-err">Error: ${err.message}</p>`
  }
}

function marcarTodos(presente) {
  document.querySelectorAll('#tbody-lista-manual input[type=checkbox]').forEach(cb => cb.checked = presente)
}

async function guardarListaManual(idCurso, idHorario, fecha, definitivo = false) {
  if (definitivo) {
    const ok = await sicafConfirmar('¿Registrar definitivamente la asistencia?\nEsta acción no podrá modificarse.')
    if (!ok) return
  }
  const checkboxes = document.querySelectorAll('#tbody-lista-manual input[type=checkbox]')
  const alumnos    = Array.from(checkboxes).map(cb => ({
    id_alumno: parseInt(cb.dataset.id),
    presente:  cb.checked,
    tipo_asistencia: 'manual'
  }))
  const msg = document.getElementById('msg-lista-manual')
  msg.innerHTML = '<span style="color:gray;font-size:.85em"><i class="im im-espera" aria-hidden="true"></i> Guardando...</span>'
  const { ok, data } = await apiPost(`${API2}/asistencia/marcar`, {
    id_curso: parseInt(idCurso), id_horario: parseInt(idHorario), fecha, definitivo, alumnos
  })
  if (ok) {
    msg.innerHTML = definitivo
      ? '<span class="mensaje-ok"><i class="bi bi-lock-fill"></i> Asistencia registrada definitivamente</span>'
      : '<span class="mensaje-ok">Borrador guardado — puedes seguir editando</span>'
    if (definitivo) {
      // Recargar la vista en modo solo lectura
      setTimeout(() => cargarListaManual(), 800)
    }
  } else {
    msg.innerHTML = `<span class="mensaje-err">${data.error}</span>`
  }
}

/* ── VER ASISTENCIA DESDE TABLA ALUMNOS ───────────────────────── */
async function verAsistenciaAlumno(id, nombre) {
  mostrarTab('reportes')
  mostrarReporteTab('alumno')
  document.getElementById('buscar-alumno-reporte').value = nombre
  await seleccionarAlumnoReporte(id, nombre)
}

/* ── TABLA: ALUMNOS ────────────────────────────────────────────── */
async function cargarTablaAlumnos() {
  const tbody = document.getElementById('tbodyAlumnos')
  tbody.innerHTML = '<tr><td colspan="6">Cargando...</td></tr>'
  try {
    const alumnos = await apiGet(`${API1}/alumnos`)
    tbody.innerHTML = ''
    if (!alumnos.length) {
      tbody.innerHTML = sicafVacioFila(6, { icono: 'alumnos', titulo: 'Aún no hay alumnos',
        texto: 'Registra el primer alumno para asignarlo a un curso y pasar asistencia.', accion: { texto: 'Crear el primero', onclick: "abrirModal('alumno')" } }); return
    }
    alumnos.forEach(a => {
      const tr    = document.createElement('tr')
      const esAdmin   = rolUsuario === 'admin'
      const inactivo  = !a.activo
      // Fila gris para inactivos
      if (inactivo) tr.style.cssText = 'background:#f9f0f0; color:#aaa;'
      const badge = inactivo
        ? '<span style="font-size:.7em;background:#fee2e2;color:#dc2626;padding:1px 6px;border-radius:10px;margin-left:4px">Inactivo</span>'
        : ''
      tr.innerHTML = `
        <td>${a.id}${badge}</td>
        <td>${a.rut}</td>
        <td>${a.nombre} ${a.apellido_paterno}</td>
        <td>${a.curso || '—'}</td>
        <td>${a.email || '—'}</td>
        <td>
          ${esAdmin
            ? inactivo
              ? /* Inactivo: solo reactivar o eliminar permanente */`
                  <button class="btn-sm btn-primary" onclick="reactivarAlumno(${a.id},${_arg(a.nombre)})"><i class="bi bi-arrow-clockwise"></i> Reactivar</button>
                  <button class="btn-sm btn-delete"  onclick="eliminarAlumno(${a.id},${_arg(a.nombre)})" title="Eliminar"><i class="bi bi-trash3-fill"></i></button>`
              : /* Activo: todas las acciones */`
                  <button class="btn-sm btn-info" onclick="verAsistenciaAlumno(${a.id},${_arg(a.nombre + ' ' + a.apellido_paterno)})" title="Ver asistencia"><i class="bi bi-bar-chart-fill"></i></button>
                  <button class="btn-sm btn-ok" onclick="verFichaMedica(${a.id},${_arg(a.nombre + ' ' + a.apellido_paterno)})" title="Ficha médica"><i class="bi bi-file-medical-fill"></i></button>
                  <button class="btn-sm btn-ok${a.tiene_rostro ? ' lleno' : ''}"
                    onclick="irARegistrarRostro(${a.id},${_arg(a.nombre + ' ' + a.apellido_paterno)})"
                    title="${a.tiene_rostro ? 'Rostro registrado: clic para gestionar' : 'Registrar rostro'}">
                    ${a.tiene_rostro ? '<i class="im im-ok" aria-hidden="true"></i>' : '<i class="im im-camara" aria-hidden="true"></i>'}</button>
                  <button class="btn-sm btn-edit"   onclick="editarAlumno(${a.id})" title="Editar"><i class="bi bi-pencil-fill"></i></button>
                  <button class="btn-sm btn-secondary" onclick="desactivarRegistro('alumno',${a.id},${_arg(a.nombre + ' ' + a.apellido_paterno)})" title="Desactivar (conserva su historial)"><i class="bi bi-pause-circle-fill"></i></button>
                  <button class="btn-sm btn-delete" onclick="eliminarAlumno(${a.id},${_arg(a.nombre)})" title="Eliminar"><i class="bi bi-trash3-fill"></i></button>`
            : '<span style="color:#bbb">Solo lectura</span>'}
        </td>`
      tbody.appendChild(tr)
    })
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="mensaje-err">Error: ${err.message}</td></tr>`
  }
}

// Desactivación lógica: el registro deja de usarse pero conserva su historial y se puede reactivar
const _DESACTIVAR = {
  alumno:     { pregunta: n => `¿Desactivar al alumno ${n}?\n\nDejará de aparecer en las listas y en la asistencia, pero se conservan sus asistencias, notas y datos. Puedes reactivarlo cuando quieras.`,
                hacer: id => apiPatch(`${API1}/alumnos/${id}/desactivar`, {}),    msg: 'msg-alumnos',     recargar: () => cargarTablaAlumnos() },
  curso:      { pregunta: n => `¿Desactivar el curso ${n}?\n\nSus clases dejarán de dictarse, pero se conserva su historial de asistencia. Debe estar sin alumnos activos.`,
                hacer: id => apiPatch(`${API1}/cursos/${id}/desactivar`, {}),     msg: 'msg-cursos',      recargar: () => cargarTablaCursos() },
  profesor:   { pregunta: n => `¿Desactivar al profesor ${n}?\n\nSe bloqueará también su cuenta de acceso. Antes debe quedar sin clases asignadas y sin jefatura de curso.`,
                hacer: id => apiPatch(`${API1}/profesores/${id}/desactivar`, {}), msg: 'msg-profesores',  recargar: () => cargarTablaProfesores() },
  asignatura: { pregunta: n => `¿Desactivar la asignatura "${n}"?\n\nNo se podrá usar en horarios nuevos, pero se conservan sus evaluaciones y notas.`,
                hacer: id => apiPut(`${API1}/asignaturas/${id}`, { activo: false }), msg: 'msg-asignaturas', recargar: () => cargarTablaAsignaturas() }
}

async function desactivarRegistro(tipo, id, nombre) {
  const t = _DESACTIVAR[tipo]
  if (!await sicafConfirmar(t.pregunta(nombre))) return
  const { ok, data } = await t.hacer(id)
  document.getElementById(t.msg).innerHTML =
    ok ? `<span class="mensaje-ok">${_escHtml(data.mensaje || 'Desactivado correctamente')}</span>`
       : `<span class="mensaje-err">${_escHtml(data.error)}</span>`
  t.recargar()
}

async function reactivarAsignatura(id, nombre) {
  if (!await sicafConfirmar(`¿Reactivar la asignatura "${nombre}"?`)) return
  const { ok, data } = await apiPut(`${API1}/asignaturas/${id}`, { activo: true })
  document.getElementById('msg-asignaturas').innerHTML =
    ok ? `<span class="mensaje-ok">Asignatura "${_escHtml(nombre)}" reactivada</span>`
       : `<span class="mensaje-err">${_escHtml(data.error)}</span>`
  cargarTablaAsignaturas()
}

async function reactivarAlumno(id, nombre) {
  if (!await sicafConfirmar(`¿Reactivar al alumno ${nombre}?`)) return
  const { ok, data } = await apiPatch(`${API1}/alumnos/${id}/reactivar`, {})
  document.getElementById('msg-alumnos').innerHTML =
    ok ? `<span class="mensaje-ok">${data.mensaje}</span>`
       : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaAlumnos()
}

let _pendingSelectAlumnoId = null

function irARegistrarRostro(idAlumno, nombreAlumno) {
  _pendingSelectAlumnoId = idAlumno
  mostrarTab('asistencia')
  document.getElementById('resultadoRegistro').innerHTML = ''
}

function seleccionarAlumnoRostro(sel) {
  const id = parseInt(sel.value)
  document.getElementById('idAlumno').value = id || ''
  const info       = document.getElementById('alumno-rostro-info')
  const btnReg     = document.getElementById('btn-registrar-rostro')
  const btnReReg   = document.getElementById('btn-reregistrar-rostro')
  const btnElim    = document.getElementById('btn-eliminar-rostro')
  const nomEl      = document.getElementById('alumno-rostro-nombre')
  const subEl      = document.getElementById('alumno-rostro-sub')
  document.getElementById('resultadoRegistro').innerHTML = ''

  if (!id) {
    info.style.display = 'none'
    document.getElementById('panel-consentimiento').style.display = 'none'
    document.getElementById('consent-ok').style.display = 'none'
    btnReg.disabled = true; btnReg.style.opacity = '.5'
    btnReReg.style.display = 'none'
    btnElim.style.display = 'none'
    return
  }

  const yaRegistrado = !!_alumnoTieneRostro[id]
  nomEl.textContent = sel.options[sel.selectedIndex]?.text.replace(' · rostro registrado', '') || ''

  // R.40: sin el consentimiento del apoderado no se puede capturar el rostro
  const consiente = !!_alumnoConsentimiento[id]
  mostrarPanelConsentimiento(id, consiente)
  if (!consiente) {
    info.style.cssText = 'display:block;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:10px 14px;margin-bottom:10px'
    nomEl.style.color = '#991b1b'
    subEl.innerHTML = '<i class="im im-candado" aria-hidden="true"></i> Falta el consentimiento del apoderado para registrar el rostro'
    subEl.style.color = '#b91c1c'
    btnReg.style.display = 'none'
    btnReReg.style.display = 'none'
    btnElim.style.display = 'none'
    return
  }

  if (yaRegistrado) {
    info.style.cssText = 'display:block;background:#fef3c7;border:1px solid #fcd34d;border-radius:8px;padding:10px 14px;margin-bottom:10px'
    nomEl.style.color = '#92400e'
    subEl.innerHTML = '<i class="im im-alerta" aria-hidden="true"></i> Este alumno ya tiene rostro registrado'
    subEl.style.color = '#b45309'
    btnReg.style.display = 'none'
    btnReReg.style.display = ''
    btnElim.style.display = ''
  } else {
    info.style.cssText = 'display:block;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:10px 14px;margin-bottom:10px'
    nomEl.style.color = '#166534'
    subEl.textContent = 'Se registrarán 3 capturas faciales automáticamente'
    subEl.style.color = '#6b7280'
    btnReg.style.display = ''; btnReg.disabled = false; btnReg.style.opacity = '1'
    btnReg.innerHTML = '<i class="im im-camara" aria-hidden="true"></i> Capturar y registrar'
    btnReReg.style.display = 'none'
    btnElim.style.display = 'none'
  }
}

async function confirmarReregistro() {
  const nombre = document.getElementById('alumno-rostro-nombre').textContent
  if (!await sicafConfirmar(`¿Actualizar el rostro de ${nombre}?\n\nSe capturarán 3 nuevas fotos y reemplazarán el registro anterior.`)) return
  // Habilitar el botón original para que registrarRostro() lo use
  const btnReg = document.getElementById('btn-registrar-rostro')
  btnReg.style.display = ''; btnReg.disabled = false; btnReg.style.opacity = '1'
  btnReg.innerHTML = '<i class="im im-camara" aria-hidden="true"></i> Capturar y volver a registrar'
  document.getElementById('btn-reregistrar-rostro').style.display = 'none'
  document.getElementById('btn-eliminar-rostro').style.display = 'none'
  registrarRostro()
}

async function eliminarRostroAlumno() {
  const id     = document.getElementById('idAlumno').value
  const nombre = document.getElementById('alumno-rostro-nombre').textContent
  if (!id) return
  if (!await sicafConfirmar(`¿Eliminar el rostro registrado de ${nombre}?\n\nEl alumno no podrá ser reconocido automáticamente hasta que se vuelva a registrar.`)) return
  const divRes = document.getElementById('resultadoRegistro')
  try {
    const r = await fetch(`${API3}/rostros/${id}`, { method: 'DELETE', headers: authHeaders() })
    const d = await r.json()
    if (r.ok) {
      divRes.innerHTML = `<span class="mensaje-ok">${d.mensaje}</span>`
      _alumnoTieneRostro[id] = false
      await cargarSelectAlumnos()
      const sel = document.getElementById('selectAlumnoRostro')
      if (sel) { sel.value = id; seleccionarAlumnoRostro(sel) }
      // Refrescar tabla de alumnos si está visible
      if (tabActual === 'alumnos') cargarTablaAlumnos()
    } else {
      divRes.innerHTML = `<span class="mensaje-err">${d.error}</span>`
    }
  } catch (err) {
    divRes.innerHTML = `<span class="mensaje-err">Error de red: ${err.message}</span>`
  }
}

const _alumnoTieneRostro = {}   // { id: true/false }
const _alumnoConsentimiento = {}   // { id: true/false } consentimiento biométrico del apoderado

async function cargarSelectAlumnos(preSelectId = null) {
  const sel = document.getElementById('selectAlumnoRostro')
  if (!sel) return
  const targetId = preSelectId ?? _pendingSelectAlumnoId
  _pendingSelectAlumnoId = null
  try {
    const alumnos = await apiGet(`${API1}/alumnos`)
    // Limpiar siempre antes de agregar — garantiza cero duplicados
    while (sel.options.length > 1) sel.remove(1)
    alumnos.filter(a => a.activo).forEach(a => {
      _alumnoTieneRostro[a.id] = !!a.tiene_rostro
      _alumnoConsentimiento[a.id] = !!a.consentimiento_biometrico
      sel.add(new Option(
        `${a.nombre} ${a.apellido_paterno} (${a.rut})${a.tiene_rostro ? ' · rostro registrado' : ''}`,
        a.id
      ))
    })
  } catch(e) { console.error('cargarSelectAlumnos', e) }
  if (targetId) { sel.value = String(targetId); seleccionarAlumnoRostro(sel) }
}

async function editarAlumno(id) {
  const a = await apiGet(`${API1}/alumnos/${id}`)
  await abrirModal('alumno', a)  // await para que los cursos carguen antes de renderizar
}

async function eliminarAlumno(id, nombre) {
  if (!await sicafConfirmar(`¿Eliminar permanentemente al alumno ${nombre}?\n\nSolo es posible si no tiene asistencias ni notas registradas; si las tiene, desactívalo para conservar su historial. No se puede deshacer.`)) return
  const { ok, data } = await apiDelete(`${API1}/alumnos/${id}`)
  document.getElementById('msg-alumnos').innerHTML =
    ok ? `<span class="mensaje-ok">${data.mensaje}</span>`
       : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaAlumnos()
}

/* ── TABLA: CURSOS ─────────────────────────────────────────────── */
async function cargarTablaCursos() {
  const tbody = document.getElementById('tbodyCursos')
  tbody.innerHTML = '<tr><td colspan="7">Cargando...</td></tr>'
  try {
    const cursos = await apiGet(`${API1}/cursos`)
    // Solo los activos van al listado de selección de alumno
    listaCursos = cursos.filter(c => c.activo)
    tbody.innerHTML = ''
    if (!cursos.length) {
      tbody.innerHTML = sicafVacioFila(7, { icono: 'cursos', titulo: 'Aún no hay cursos',
        texto: 'Crea un curso para asignarle alumnos, profesor jefe y horario.', accion: { texto: 'Crear el primero', onclick: "abrirModal('curso')" } }); return
    }
    cursos.forEach(c => {
      const tr       = document.createElement('tr')
      const inactivo = !c.activo
      if (inactivo) tr.style.cssText = 'background:#f9f0f0; color:#aaa;'
      const badge = inactivo
        ? '<span style="font-size:.7em;background:#fee2e2;color:#dc2626;padding:1px 6px;border-radius:10px;margin-left:4px">Inactivo</span>'
        : ''
      const jefeHtml = c.profesor_jefe
        ? `<span style="font-size:.85em">${c.profesor_jefe}</span>`
        : `<span style="color:#aaa;font-size:.8em">Sin asignar</span>`
      tr.innerHTML = `
        <td>${c.id}${badge}</td>
        <td><strong>${c.nombre}</strong></td>
        <td>${c.nivel || '—'}</td>
        <td>${c.anio}</td>
        <td>${jefeHtml}</td>
        <td>${c.total_alumnos}</td>
        <td>
          ${inactivo
            ? `<button class="btn-sm btn-primary" onclick="reactivarCurso(${c.id},${_arg(c.nombre)})"><i class="bi bi-arrow-clockwise"></i> Reactivar</button>
               <button class="btn-sm btn-delete"  onclick="eliminarCurso(${c.id},${_arg(c.nombre)})" title="Eliminar"><i class="bi bi-trash3-fill"></i></button>`
            : `<button class="btn-sm btn-face"   onclick="verAlumnosCurso(${c.id},${_arg(c.nombre)})" title="Ver alumnos"><i class="bi bi-people-fill"></i> ${c.total_alumnos}</button>
               <button class="btn-sm btn-edit"   onclick="editarCurso(${c.id})" title="Editar"><i class="bi bi-pencil-fill"></i></button>
               <button class="btn-sm btn-secondary" onclick="desactivarRegistro('curso',${c.id},${_arg(c.nombre)})" title="Desactivar (conserva su historial)"><i class="bi bi-pause-circle-fill"></i></button>
               <button class="btn-sm btn-delete" onclick="eliminarCurso(${c.id},${_arg(c.nombre)})" title="Eliminar"><i class="bi bi-trash3-fill"></i></button>`}
        </td>`
      tbody.appendChild(tr)
    })
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="mensaje-err">Error: ${err.message}</td></tr>`
  }
}

async function reactivarCurso(id, nombre) {
  if (!await sicafConfirmar(`¿Reactivar el curso ${nombre}?`)) return
  const { ok, data } = await apiPatch(`${API1}/cursos/${id}/reactivar`, {})
  document.getElementById('msg-cursos').innerHTML =
    ok ? `<span class="mensaje-ok">${data.mensaje}</span>`
       : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaCursos()
}

async function editarCurso(id) {
  const c = await apiGet(`${API1}/cursos/${id}`)
  await abrirModal('curso', c)
}

async function eliminarCurso(id, nombre) {
  if (!await sicafConfirmar(`¿Eliminar permanentemente el curso ${nombre}?\n\nSe eliminarán también sus horarios y registros de asistencia.\n(No se puede deshacer)`)) return
  const { ok, data } = await apiDelete(`${API1}/cursos/${id}`)
  document.getElementById('msg-cursos').innerHTML =
    ok ? `<span class="mensaje-ok">${data.mensaje}</span>`
       : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaCursos()
}

async function verAlumnosCurso(id, nombre) {
  const curso = await apiGet(`${API1}/cursos/${id}`)
  let html = ''
  if (!curso.alumnos || !curso.alumnos.length) {
    html = '<p style="color:gray; text-align:center; padding:16px">No hay alumnos activos en este curso</p>'
  } else {
    html = `<p style="margin:0 0 8px; color:#555; font-size:.9em">${curso.alumnos.length} alumno(s) activo(s):</p>`
    html += '<div style="max-height:320px; overflow-y:auto">'
    html += '<table style="width:100%; font-size:.88em; border-collapse:collapse">'
    html += '<thead><tr><th style="background:#2563eb;color:#fff;padding:6px 8px">RUT</th>'
    html +=              '<th style="background:#2563eb;color:#fff;padding:6px 8px">Nombre completo</th></tr></thead><tbody>'
    curso.alumnos.forEach((a, i) => {
      const bg = i % 2 === 0 ? '#f9f9f9' : '#fff'
      html += `<tr style="background:${bg}">
        <td style="padding:5px 8px; border-bottom:1px solid #eee">${a.rut}</td>
        <td style="padding:5px 8px; border-bottom:1px solid #eee">${a.nombre} ${a.apellido_paterno} ${a.apellido_materno || ''}</td>
      </tr>`
    })
    html += '</tbody></table></div>'
  }
  // Mostrar modal en modo "solo ver"
  document.getElementById('modal-titulo').textContent = `${nombre} — Alumnos`
  document.getElementById('modal-form-container').innerHTML = html
  document.getElementById('modal-msg').innerHTML = ''
  document.querySelector('#modal-box .form-actions').innerHTML =
    '<button class="btn-secondary" onclick="cerrarModal()">Cerrar</button>'
  modalTipo = null; modalId = null
  document.getElementById('modal-overlay').style.display = 'block'
}

/* ── IMPORTACIÓN MASIVA DE ALUMNOS (R.8) ───────────────────────── */
// El administrador sube un CSV (puede guardarlo desde Excel). La API valida cada fila y carga
// las válidas en una sola transacción; las filas con error se informan una por una.
const COLUMNAS_IMPORTAR = ['rut', 'nombre', 'apellido_paterno', 'apellido_materno', 'email', 'telefono', 'curso']
let _filasImportar = []

function abrirImportarAlumnos() {
  _filasImportar = []
  document.getElementById('modal-titulo').textContent = 'Importar alumnos desde CSV'
  document.getElementById('modal-msg').innerHTML = ''
  document.getElementById('modal-form-container').innerHTML = `
    <div class="imp-ayuda">
      <p>Cargue un archivo CSV con un alumno por fila. La primera fila debe tener estas columnas:</p>
      <code>rut;nombre;apellido_paterno;apellido_materno;email;telefono;curso</code>
      <p>El curso se indica por su nombre, por ejemplo <b>3°A</b>. Sirve el CSV que guarda Excel (con punto y coma o con comas).
         Las filas con errores se informan y no se cargan; las demás sí.</p>
      <button type="button" class="btn-secondary" onclick="descargarPlantillaAlumnos()"><i class="im im-descargar" aria-hidden="true"></i> Descargar plantilla</button>
    </div>
    <div class="form-group">
      <label for="f-archivo-csv">Archivo CSV</label>
      <input type="file" id="f-archivo-csv" accept=".csv,text/csv" onchange="leerCsvAlumnos(this)">
    </div>
    <div id="imp-vista"></div>`
  document.querySelector('#modal-box .form-actions').innerHTML = `
    <button class="btn-secondary" onclick="cerrarModal()">Cancelar</button>
    <button class="btn-primary" id="btn-importar" onclick="importarAlumnos()" disabled>Importar</button>`
  modalTipo = null; modalId = null
  document.getElementById('modal-overlay').style.display = 'block'
}

function descargarPlantillaAlumnos() {
  const texto = '﻿' + COLUMNAS_IMPORTAR.join(';') + '\n' +
                '12345678-5;Juan;Pérez;González;juan.perez@correo.cl;912345678;3°A\n'
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' }))
  a.download = 'plantilla_alumnos.csv'
  a.click()
  URL.revokeObjectURL(a.href)
}

// CSV con comillas, separador ; o , (se detecta en la primera fila) y saltos de línea Windows o Unix
function _parsearCsv(texto) {
  texto = texto.replace(/^﻿/, '')
  const primera = texto.split(/\r?\n/)[0] || ''
  const sep = (primera.match(/;/g) || []).length >= (primera.match(/,/g) || []).length ? ';' : ','
  const filas = []
  let fila = [], campo = '', comillas = false
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i]
    if (comillas) {
      if (ch === '"') { if (texto[i + 1] === '"') { campo += '"'; i++ } else comillas = false }
      else campo += ch
    } else if (ch === '"') comillas = true
    else if (ch === sep) { fila.push(campo); campo = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++
      fila.push(campo); filas.push(fila); fila = []; campo = ''
    } else campo += ch
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila) }
  return filas.filter(f => f.some(c => c.trim()))
}

// Excel en español guarda los CSV en Windows-1252: si el archivo no es UTF-8 válido, se lee con esa codificación
async function _leerTextoArchivo(archivo) {
  const bytes = await archivo.arrayBuffer()
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { return new TextDecoder('windows-1252').decode(bytes) }
}

async function leerCsvAlumnos(input) {
  const vista = document.getElementById('imp-vista')
  const btn = document.getElementById('btn-importar')
  _filasImportar = []; btn.disabled = true
  const archivo = input.files[0]
  if (!archivo) { vista.innerHTML = ''; return }
  const filas = _parsearCsv(await _leerTextoArchivo(archivo))
  const norm = t => t.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '_')
  const cab = (filas[0] || []).map(norm)
  const faltan = ['rut', 'nombre', 'apellido_paterno'].filter(c => !cab.includes(c))
  if (faltan.length) {
    vista.innerHTML = `<p class="mensaje-err">Faltan columnas obligatorias en la primera fila: ${faltan.join(', ')}. Descargue la plantilla para ver el formato.</p>`
    return
  }
  _filasImportar = filas.slice(1).map(f => {
    const o = {}
    cab.forEach((c, i) => { if (COLUMNAS_IMPORTAR.includes(c)) o[c] = (f[i] || '').trim() })
    return o
  })
  if (!_filasImportar.length) { vista.innerHTML = '<p class="mensaje-aviso">El archivo no tiene filas de alumnos.</p>'; return }
  const muestra = _filasImportar.slice(0, 6).map(a => `<tr><td>${_escHtml(a.rut)}</td><td>${_escHtml(a.nombre)} ${_escHtml(a.apellido_paterno)}</td><td>${_escHtml(a.curso || '—')}</td></tr>`).join('')
  vista.innerHTML = `
    <p class="mensaje-ok">${_filasImportar.length} alumno(s) listos para importar.</p>
    <table class="imp-tabla"><thead><tr><th>RUT</th><th>Nombre</th><th>Curso</th></tr></thead><tbody>${muestra}</tbody></table>
    ${_filasImportar.length > 6 ? `<p class="imp-nota">… y ${_filasImportar.length - 6} más.</p>` : ''}`
  btn.disabled = false
}

async function importarAlumnos() {
  if (!_filasImportar.length) return
  const btn = document.getElementById('btn-importar')
  btn.disabled = true; btn.textContent = 'Importando…'
  const { ok, data } = await apiPost(`${API1}/alumnos/importar`, { alumnos: _filasImportar })
  const vista = document.getElementById('imp-vista')
  if (!ok) {
    vista.innerHTML = `<p class="mensaje-err">${_escHtml(data.error || 'No se pudo importar el archivo')}</p>`
    btn.disabled = false; btn.textContent = 'Importar'
    return
  }
  const errores = (data.errores || []).map(e =>
    `<tr><td>${e.fila + 1}</td><td>${_escHtml(e.rut || '—')}</td><td>${_escHtml(e.error)}</td></tr>`).join('')
  vista.innerHTML = `
    <p class="${data.importados ? 'mensaje-ok' : 'mensaje-aviso'}">${data.importados} de ${data.total} alumno(s) importados.</p>
    ${errores ? `<p>Estas filas no se cargaron (la fila 1 es la de los títulos):</p>
      <table class="imp-tabla"><thead><tr><th>Fila</th><th>RUT</th><th>Motivo</th></tr></thead><tbody>${errores}</tbody></table>` : ''}`
  document.querySelector('#modal-box .form-actions').innerHTML = '<button class="btn-primary" onclick="cerrarModal()">Listo</button>'
  if (data.importados) cargarTablaAlumnos()
}

/* ── TABLA: PROFESORES ─────────────────────────────────────────── */
async function cargarTablaProfesores() {
  const tbody = document.getElementById('tbodyProfesores')
  tbody.innerHTML = '<tr><td colspan="6">Cargando...</td></tr>'
  try {
    const profs = await apiGet(`${API1}/profesores`)
    // Solo los activos van al listado de selección de cursos
    listaProfesores = profs.filter(p => p.activo)
    tbody.innerHTML = ''
    if (!profs.length) {
      tbody.innerHTML = sicafVacioFila(6, { icono: 'profesores', titulo: 'Aún no hay profesores',
        texto: 'Agrega a los docentes para asignarles clases y jefaturas.', accion: { texto: 'Crear el primero', onclick: "abrirModal('profesor')" } }); return
    }
    profs.forEach(p => {
      const tr       = document.createElement('tr')
      const inactivo = !p.activo
      if (inactivo) tr.style.cssText = 'background:#f9f0f0; color:#aaa;'
      const badge = inactivo
        ? '<span style="font-size:.7em;background:#fee2e2;color:#dc2626;padding:1px 6px;border-radius:10px;margin-left:4px">Inactivo</span>'
        : ''
      tr.innerHTML = `
        <td>${p.id}${badge}</td>
        <td>${p.rut}</td>
        <td>${p.nombre} ${p.apellido_paterno}</td>
        <td>${p.email || '—'}</td>
        <td>${p.especialidad || '—'}</td>
        <td>
          ${inactivo
            ? `<button class="btn-sm btn-primary" onclick="reactivarProfesor(${p.id},${_arg(p.nombre)})"><i class="bi bi-arrow-clockwise"></i> Reactivar</button>
               <button class="btn-sm btn-delete"  onclick="eliminarProfesor(${p.id},${_arg(p.nombre)})" title="Eliminar"><i class="bi bi-trash3-fill"></i></button>`
            : `<button class="btn-sm btn-edit"   onclick="editarProfesor(${p.id})" title="Editar"><i class="bi bi-pencil-fill"></i></button>
               <button class="btn-sm btn-secondary" onclick="desactivarRegistro('profesor',${p.id},${_arg(p.nombre + ' ' + p.apellido_paterno)})" title="Desactivar (conserva su historial)"><i class="bi bi-pause-circle-fill"></i></button>
               <button class="btn-sm btn-delete" onclick="eliminarProfesor(${p.id},${_arg(p.nombre)})" title="Eliminar"><i class="bi bi-trash3-fill"></i></button>`}
        </td>`
      tbody.appendChild(tr)
    })
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="mensaje-err">Error: ${err.message}</td></tr>`
  }
}

async function reactivarProfesor(id, nombre) {
  if (!await sicafConfirmar(`¿Reactivar al profesor ${nombre}?`)) return
  const { ok, data } = await apiPatch(`${API1}/profesores/${id}/reactivar`, {})
  document.getElementById('msg-profesores').innerHTML =
    ok ? `<span class="mensaje-ok">${data.mensaje}</span>`
       : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaProfesores()
}

async function editarProfesor(id) {
  const p = await apiGet(`${API1}/profesores/${id}`)
  await abrirModal('profesor', p)
}

async function eliminarProfesor(id, nombre) {
  if (!await sicafConfirmar(`¿Eliminar permanentemente al profesor ${nombre}?\n\nSe eliminarán también sus horarios asignados. Si alguna de sus clases ya tiene asistencia registrada, el sistema no lo permitirá (primero reasigna esos horarios a otro profesor).\n(No se puede deshacer)`)) return
  const { ok, data } = await apiDelete(`${API1}/profesores/${id}`)
  document.getElementById('msg-profesores').innerHTML =
    ok ? `<span class="mensaje-ok">${data.mensaje}</span>`
       : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaProfesores()
}

/* ── PANEL DEL PROFESOR ───────────────────────────────────────── */
async function cargarPanelProfesor() {
  const statsEl = document.getElementById('panel-stats')
  const alertEl = document.getElementById('panel-alertas')
  const guiaEl  = document.getElementById('panel-guia')
  const claseEl = document.getElementById('panel-clases-dia')
  const avisoEl = document.getElementById('panel-aviso')
  const heroEl  = document.getElementById('panel-hero-datos')
  if (alertEl) alertEl.style.display = 'none'
  if (guiaEl)  guiaEl.style.display  = 'none'
  if (claseEl) claseEl.innerHTML = ''
  if (avisoEl) avisoEl.innerHTML = ''
  if (!statsEl) return

  const payload    = decodificarToken(token)
  const idProfesor = payload?.id_profesor
  const hoy        = new Date()
  const diaSemana  = hoy.getDay() === 0 ? 7 : hoy.getDay()
  const fechaFmt   = hoy.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' })
  const sub        = document.getElementById('panel-hero-sub')

  statsEl.innerHTML = '<p class="pn-vacio"><i class="im im-espera" aria-hidden="true"></i> Cargando tus clases de hoy…</p>'
  try {
    const horarios = await apiGet(`${API1}/horarios?dia_semana=${diaSemana}&id_profesor=${idProfesor}`)
    const tarjeta = (cuerpo, extra = '') => `<div class="pn-card">
        <div class="pn-card-head"><h3><i class="im im-calendario-ok" aria-hidden="true"></i> Mis clases de hoy</h3>${extra}</div>${cuerpo}</div>`

    if (!horarios.length) {
      if (sub) sub.textContent = `Hoy, ${fechaFmt}, no tienes clases programadas.`
      if (heroEl) heroEl.innerHTML = ''
      statsEl.innerHTML = tarjeta(`<div class="pn-vacio">
          <i class="im im-libros" aria-hidden="true" style="font-size:2.4em;color:#b7a6e8;display:block;margin:0 auto 8px"></i>
          No tienes clases programadas para hoy. Puedes revisar reportes o ingresar notas desde el menú.</div>`)
      return
    }

    const estados = await Promise.all(horarios.map(h =>
      apiGet(`${API2}/asistencia/estado?fecha=${fechaHoy()}&id_horario=${h.id}`)
        .catch(() => ({ estado: 'nueva', presentes: 0, total: 0 }))))

    const listas     = estados.filter(e => e.estado === 'definitivo').length
    const borradores = estados.filter(e => e.estado === 'borrador').length
    const faltan     = horarios.length - listas
    if (sub) sub.textContent = faltan
      ? `Hoy, ${fechaFmt}, te ${faltan === 1 ? 'falta 1 clase' : `faltan ${faltan} clases`} por registrar.`
      : `Hoy, ${fechaFmt}: ya registraste todas tus clases.`
    const dato = (ic, lbl, n) => `<div class="pn-hero-dato"><span class="ic" aria-hidden="true"><i class="im im-${ic}"></i></span>
        <span><small>${lbl}</small><b>${n}</b></span></div>`
    if (heroEl) heroEl.innerHTML = dato('calendario', 'Clases hoy', horarios.length) + dato('ok', 'Registradas', listas) + dato('espera', 'Por registrar', faltan)

    const pill = {
      definitivo: '<span class="pn-pill ok"><i class="im im-candado" aria-hidden="true"></i> Registrada</span>',
      borrador:   '<span class="pn-pill borrador"><i class="im im-guardar" aria-hidden="true"></i> Borrador</span>',
      nueva:      '<span class="pn-pill pendiente"><i class="im im-reloj" aria-hidden="true"></i> Sin registro</span>',
    }
    const boton = {
      definitivo: ['Ver detalle', 'portapapeles', 'sec'],
      borrador:   ['Continuar', 'lapiz', 'pri'],
      nueva:      ['Pasar asistencia', 'asistencia', 'pri'],
    }
    const filas = horarios.map((h, i) => {
      const est = estados[i]
      const [txt, ic, tipo] = boton[est.estado] || boton.nueva
      return `<div class="pn-clase">
          <div class="pn-hora">${h.hora_inicio?.slice(0, 5)}–${h.hora_fin?.slice(0, 5)}</div>
          <div class="pn-clase-info"><b>${h.asignatura} · ${h.curso}</b>
            <span>${h.sala ? 'Sala ' + h.sala : 'Sin sala asignada'}${est.estado !== 'nueva' ? ` · ${est.presentes}/${est.total} presentes` : ''}</span></div>
          ${pill[est.estado] || pill.nueva}
          <button type="button" class="sk-btn ${tipo}" style="min-height:38px;padding:0 14px" onclick="_irAClase(${h.id})">
            <i class="im im-${ic}" aria-hidden="true"></i> ${txt}</button>
        </div>`
    }).join('')
    const resumen = `<div class="pn-resumen">
        <span class="pn-pill pendiente">${faltan - borradores} sin registro</span>
        <span class="pn-pill borrador">${borradores} borrador${borradores !== 1 ? 'es' : ''}</span>
        <span class="pn-pill ok">${listas} registrada${listas !== 1 ? 's' : ''}</span></div>`
    statsEl.innerHTML = tarjeta(`<div class="pn-card-body">${filas}</div>`, resumen)
  } catch (err) {
    statsEl.innerHTML = `<p class="mensaje-err">Error al cargar tus clases: ${err.message}</p>`
  }
}

function _irAClase(idHorario) {
  _pendingHorarioSelect = idHorario
  mostrarTab('asistencia')
}

/* ── PANEL DE ADMINISTRACIÓN ──────────────────────────────────── */
async function cargarPanel() {
  if (rolUsuario === 'profesor') return cargarPanelProfesor()

  const statsEl = document.getElementById('panel-stats')
  const alertEl = document.getElementById('panel-alertas')
  const guiaEl  = document.getElementById('panel-guia')
  const avisoEl = document.getElementById('panel-aviso')
  const heroEl  = document.getElementById('panel-hero-datos')
  if (!statsEl) return
  statsEl.innerHTML = '<p class="pn-vacio">Cargando indicadores…</p>'

  const hoy = new Date()
  const sub = document.getElementById('panel-hero-sub')
  if (sub) sub.textContent = `Así va la asistencia hoy, ${hoy.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' })}.`

  try {
    const [alumnos, cursos, profesores, horarios, usuarios, asignaturas, aulas, riesgoResp, resumenDia, apoderados] = await Promise.all([
      apiGet(`${API1}/alumnos`),
      apiGet(`${API1}/cursos`),
      apiGet(`${API1}/profesores`),
      apiGet(`${API1}/horarios`),
      apiGet(`${API1}/usuarios`),
      apiGet(`${API1}/asignaturas`),
      apiGet(`${API1}/aulas`),
      apiGet(`${API4}/reportes/asistencia/riesgo`).catch(() => ({ total_en_riesgo: null })),
      apiGet(`${API2}/asistencia/resumen-dia?fecha=${fechaHoy()}`).catch(() => null),
      apiGet(`${API1}/apoderados`).catch(() => [])
    ])
    const alActivos = alumnos.filter(a => a.activo)
    const cuActivos = cursos.filter(c => c.activo)
    const prActivos = profesores.filter(p => p.activo)
    const asActivas = asignaturas.filter(a => a.activo)
    const usActivos = usuarios.filter(u => u.activo)
    const enRiesgo  = riesgoResp.total_en_riesgo ?? riesgoResp.alumnos?.length ?? null
    const pct = (n, t) => t ? Math.round(100 * n / t) : 0

    // ── Datos rápidos de la bienvenida ──
    const dato = (ic, lbl, n, tab) => `
      <button class="pn-hero-dato" type="button" onclick="mostrarTab('${tab}')">
        <span class="ic" aria-hidden="true"><i class="bi ${ic}"></i></span>
        <span><small>${lbl}</small><b>${n}</b></span>
      </button>`
    if (heroEl) heroEl.innerHTML =
      dato('bi-people-fill', 'Alumnos', alActivos.length, 'alumnos') +
      dato('bi-book-fill', 'Cursos', cuActivos.length, 'cursos') +
      dato('bi-person-badge-fill', 'Profesores', prActivos.length, 'profesores')

    // ── Indicadores principales (todos calculados con datos reales) ──
    const conRostro   = alActivos.filter(a => a.tiene_rostro).length
    const conConsent  = alActivos.filter(a => a.consentimiento_biometrico).length
    const clasesTot   = resumenDia?.clases?.length || 0
    const clasesListas = resumenDia?.definitivos || 0
    const dona = (p, texto) => `
      <div class="pn-dona" aria-hidden="true"><svg viewBox="0 0 66 66">
        <circle class="p" cx="33" cy="33" r="28"/>
        <circle class="v" cx="33" cy="33" r="28" stroke-dasharray="${(176 * p / 100).toFixed(1)} 176"/></svg>
        <b>${texto}</b></div>`
    const kpi = (clase, num, lbl, subt, p, accion) => `
      <button class="pn-kpi ${clase}" type="button" onclick="${accion}">
        <div><div class="pn-kpi-num">${num}</div><div class="pn-kpi-lbl">${lbl}</div>
          <div class="pn-kpi-sub">${subt}</div>
          <div class="pn-kpi-barra" aria-hidden="true"><i style="width:${p}%"></i></div></div>
        ${dona(p, p + '%')}
      </button>`
    const riesgoTxt = enRiesgo === null ? '—' : enRiesgo
    const kpis = [
      kpi('c1', alActivos.length, 'Alumnos activos', `${conRostro} con rostro registrado`, pct(conRostro, alActivos.length), "mostrarTab('alumnos')"),
      kpi('c2', conConsent, 'Con consentimiento', 'biométrico del apoderado', pct(conConsent, alActivos.length), "mostrarTab('asistencia')"),
      kpi('c3', `${clasesListas}/${clasesTot}`, 'Clases registradas hoy',
          resumenDia?.feriado ? `Feriado: ${resumenDia.feriado}` : (clasesTot ? `${resumenDia.pendientes} pendiente${resumenDia.pendientes !== 1 ? 's' : ''}` : 'Sin clases hoy'),
          pct(clasesListas, clasesTot), "document.getElementById('panel-clases-dia').scrollIntoView({behavior:'smooth'})"),
      kpi(enRiesgo > 0 ? 'alerta' : 'c4', riesgoTxt, 'En riesgo', 'bajo el 85 % de asistencia',
          enRiesgo ? pct(enRiesgo, alActivos.length) : 0, "mostrarTab('reportes');mostrarReporteTab('riesgo')"),
    ]
    const mini = (ic, lbl, n, tab, t, f, t2) => `
      <button type="button" onclick="mostrarTab('${tab}')" style="--t:${t};--f:${f};--t2:${t2}">
        <span class="ic" aria-hidden="true"><i class="bi ${ic}"></i></span><small>${lbl}</small><b>${n}</b>
      </button>`
    statsEl.innerHTML = `
      <div class="pn-kpis">${kpis.join('')}</div>
      <div class="pn-mini">
        ${mini('bi-journals', 'Asignaturas', asActivas.length, 'asignaturas', '#d8ccfb', '#efe9fd', '#5a2fc4')}
        ${mini('bi-calendar3', 'Horarios', horarios.length, 'horarios', '#bfe3d5', '#e3f6ee', '#166534')}
        ${mini('bi-building', 'Aulas', aulas.length, 'aulas', '#fcd9b6', '#fff1e3', '#9a3412')}
        ${mini('bi-shield-lock', 'Usuarios', usActivos.length, 'usuarios', '#c7d7fb', '#e8efff', '#1d4ed8')}
        ${mini('bi-person-lines-fill', 'Apoderados', Array.isArray(apoderados) ? apoderados.filter(a => a.activo).length : '—', 'apoderados', '#f5c2d8', '#fdebf3', '#9d174d')}
      </div>`

    _cargarClasesDiaAdmin(resumenDia)

    // ── Estado del sistema ──
    const alertas = []
    const alSinCurso = alActivos.filter(a => !a.id_curso)
    if (alSinCurso.length) alertas.push({ tipo: 'warn', msg: `${alSinCurso.length} alumno(s) activo(s) sin curso asignado`, tab: 'alumnos' })
    const sinConsent = alActivos.filter(a => a.tiene_rostro && !a.consentimiento_biometrico).length
    if (sinConsent) alertas.push({ tipo: 'warn', msg: `${sinConsent} alumno(s) con rostro registrado pero sin consentimiento: no serán reconocidos`, tab: 'asistencia' })
    const profConUser = new Set(usuarios.filter(u => u.id_profesor).map(u => u.id_profesor))
    const prSinUser = prActivos.filter(p => !profConUser.has(p.id))
    if (prSinUser.length) alertas.push({ tipo: 'warn', msg: `${prSinUser.length} profesor(es) sin cuenta de acceso`, tab: 'usuarios' })
    const apSinAlumno = (Array.isArray(apoderados) ? apoderados : []).filter(ap => ap.activo && !(ap.alumnos || []).length)
    if (apSinAlumno.length) alertas.push({ tipo: 'warn', msg: `${apSinAlumno.length} apoderado(s) sin alumno vinculado`,
                                         onclick: `_apodFiltro='sin';mostrarTab('apoderados')` })
    const cuSinJefe = cuActivos.filter(c => !c.id_profesor_jefe)
    if (cuSinJefe.length) alertas.push({ tipo: 'info', msg: `${cuSinJefe.length} curso(s) sin profesor jefe`, tab: 'cursos' })
    const cuSinHorario = cuActivos.filter(c => !horarios.some(h => h.id_curso === c.id))
    if (cuSinHorario.length) alertas.push({ tipo: 'info', msg: `${cuSinHorario.length} curso(s) sin horario`, tab: 'horarios' })
    if (enRiesgo > 0) alertas.push({ tipo: 'warn', msg: `${enRiesgo} alumno(s) bajo el 85 % de asistencia`, onclick: `mostrarTab('reportes');mostrarReporteTab('riesgo')` })
    if (!alertas.length) alertas.push({ tipo: 'ok', msg: 'Todo está configurado correctamente' })

    alertEl.innerHTML = `
      <div class="pn-card">
        <div class="pn-card-head"><h3><i class="bi bi-activity" aria-hidden="true"></i> Estado del sistema</h3></div>
        <div class="pn-card-body">
          ${alertas.map(a => {
            const accion = a.onclick || (a.tab ? `mostrarTab('${a.tab}')` : '')
            return `<button class="pn-alerta" type="button" ${accion ? `onclick="${accion}"` : 'disabled'}>
              <span class="punto ${a.tipo}" aria-hidden="true"></span><span class="txt">${a.msg}</span>
              ${accion ? '<span class="ir" aria-hidden="true">›</span>' : ''}</button>`
          }).join('')}
        </div>
      </div>`

    // ── Aviso destacado: lo más urgente del día ──
    const urgente = alertas.find(a => a.tipo === 'warn')
    if (avisoEl) {
      if (resumenDia && resumenDia.pendientes > 0 && !resumenDia.feriado) {
        avisoEl.innerHTML = `<button class="pn-aviso" type="button" onclick="document.getElementById('panel-clases-dia').scrollIntoView({behavior:'smooth'})">
          <span><i class="im im-nota" aria-hidden="true"></i> Hoy hay ${resumenDia.pendientes} clase(s) sin asistencia registrada.</span><em>Ver clases ›</em></button>`
      } else if (urgente) {
        const accion = urgente.onclick || `mostrarTab('${urgente.tab}')`
        avisoEl.innerHTML = `<button class="pn-aviso" type="button" onclick="${accion}"><span><i class="im im-alerta" aria-hidden="true"></i> ${urgente.msg}.</span><em>Revisar ›</em></button>`
      } else {
        avisoEl.innerHTML = `<div class="pn-aviso ok"><span><i class="im im-ok" aria-hidden="true"></i> Todo al día: la asistencia y la configuración están en orden.</span></div>`
      }
    }

    // ── Guía de configuración inicial ──
    const pasos = [
      { lbl: 'Crear asignaturas',                      hecho: asActivas.length > 0, tab: 'asignaturas' },
      { lbl: 'Registrar aulas y salas',                hecho: aulas.length > 0,     tab: 'aulas' },
      { lbl: 'Registrar profesores',                   hecho: prActivos.length > 0, tab: 'profesores' },
      { lbl: 'Crear cursos y asignar profesor jefe',   hecho: cuActivos.length > 0, tab: 'cursos' },
      { lbl: 'Registrar alumnos en un curso',          hecho: alActivos.length > 0, tab: 'alumnos' },
      { lbl: 'Configurar horarios de clases',          hecho: horarios.length > 0,  tab: 'horarios' },
      { lbl: 'Crear cuentas para profesores',          hecho: usuarios.some(u => u.tipo_persona === 'profesor' && u.activo), tab: 'usuarios' },
    ]
    const listos = pasos.filter(x => x.hecho).length
    const pctGuia = pct(listos, pasos.length)
    guiaEl.innerHTML = `
      <div class="pn-card">
        <div class="pn-card-head"><h3><i class="bi bi-list-check" aria-hidden="true"></i> Configuración inicial</h3>
          <span class="pn-pill ${pctGuia === 100 ? 'ok' : 'borrador'}">${listos}/${pasos.length}</span></div>
        <div class="pn-card-body">
          <div class="pn-guia-barra" role="progressbar" aria-valuenow="${pctGuia}" aria-valuemin="0" aria-valuemax="100" aria-label="Avance de la configuración"><i style="width:${pctGuia}%"></i></div>
          ${pctGuia === 100
            ? '<div class="pn-completo"><i class="bi bi-check-circle-fill" aria-hidden="true"></i> Configuración completa: el sistema está listo para usarse.</div>'
            : pasos.map((x, i) => `<button class="pn-paso ${x.hecho ? 'hecho' : ''}" type="button" onclick="mostrarTab('${x.tab}')">
                <span class="n" aria-hidden="true">${x.hecho ? '<i class="im im-check" aria-hidden="true"></i>' : i + 1}</span><span>${x.lbl}</span>
                <span class="solo-lector">${x.hecho ? '(listo)' : '(pendiente)'}</span></button>`).join('')}
        </div>
      </div>`
  } catch (err) {
    statsEl.innerHTML = `<p class="mensaje-err">Error al cargar el panel: ${err.message}</p>`
  }
}

/* ── DASHBOARD: clases del día (admin) ────────────────────────── */
async function _cargarClasesDiaAdmin(resumen) {
  const el = document.getElementById('panel-clases-dia')
  if (!el) return
  const tarjeta = (cabecera, cuerpo) => `<div class="pn-card">
      <div class="pn-card-head">${cabecera}</div>${cuerpo}</div>`
  try {
    const r = resumen || await apiGet(`${API2}/asistencia/resumen-dia?fecha=${fechaHoy()}`)
    const hoy = new Date()
    const fechaFmt = hoy.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' })
    const titulo = `<h3><i class="bi bi-calendar-check" aria-hidden="true"></i> Clases de hoy</h3>`

    if (r.feriado) {
      el.innerHTML = tarjeta(titulo, `<div class="pn-vacio"><i class="im im-destello" aria-hidden="true"></i> ${fechaFmt}: feriado (${r.feriado}). No hay clases.</div>`)
      return
    }
    if (!r.clases || !r.clases.length) {
      el.innerHTML = tarjeta(titulo, `<div class="pn-vacio">No hay clases programadas para hoy, ${fechaFmt}.</div>`)
      return
    }
    const pill = {
      definitivo: '<span class="pn-pill ok"><i class="bi bi-lock-fill" aria-hidden="true"></i> Registrada</span>',
      borrador:   '<span class="pn-pill borrador"><i class="bi bi-floppy-fill" aria-hidden="true"></i> Borrador</span>',
      pendiente:  '<span class="pn-pill pendiente"><i class="bi bi-exclamation-circle-fill" aria-hidden="true"></i> Pendiente</span>',
    }
    const filas = r.clases.map(c => `
      <div class="pn-clase">
        <div class="pn-hora">${(c.hora_inicio || '').slice(0, 5)}–${(c.hora_fin || '').slice(0, 5)}</div>
        <div class="pn-clase-info"><b>${c.asignatura} · ${c.curso}</b>
          <span>${c.profesor}${c.sala ? ' · Sala ' + c.sala : ''}</span></div>
        ${c.estado !== 'pendiente' ? `<span class="pn-clase-cifra">${c.presentes}/${c.marcados || c.total_alumnos}</span>` : ''}
        ${pill[c.estado] || ''}
      </div>`).join('')
    const resumenPills = `<div class="pn-resumen">
        <span class="pn-pill pendiente">${r.pendientes} pendiente${r.pendientes !== 1 ? 's' : ''}</span>
        <span class="pn-pill borrador">${r.borradores} borrador${r.borradores !== 1 ? 'es' : ''}</span>
        <span class="pn-pill ok">${r.definitivos} registrada${r.definitivos !== 1 ? 's' : ''}</span></div>`
    el.innerHTML = tarjeta(titulo + resumenPills, `<div class="pn-card-body">${filas}</div>`)
  } catch (err) {
    el.innerHTML = `<p class="mensaje-err" style="font-size:.85em">Error al cargar las clases de hoy: ${err.message}</p>`
  }
}

/* ── TABLA: HORARIOS ──────────────────────────────────────────── */
/* ══════════════════════════════════════════════════════════════════
   MÓDULO: HORARIOS
   - Vista calendario (principal): semana de UN curso, profesor o sala,
     con bloques del alto proporcional a su duración. Clic en un espacio
     vacío = nuevo bloque prellenado; clic en un bloque = editar.
   - Vista tabla: todos los bloques agrupados por día, con filtros.
   - Los choques (mismo profesor, curso o sala a la misma hora) se marcan en rojo.
══════════════════════════════════════════════════════════════════ */
const _hor = {
  datos: [], cursos: [], profesores: [], aulas: [],
  choques: new Map(),   // id_horario → [motivos]
  pares: [],            // [{ a, b, motivo }] para el aviso
  vista: 'cal',         // 'cal' | 'tabla'
  ver: 'curso',         // 'curso' | 'profesor' | 'sala'
  id: ''                // id del curso/profesor o código de sala que se está viendo
}
const HOR_PX_MIN = 1.15   // alto en px de cada minuto en el calendario
const HOR_SNAP   = 15     // al hacer clic, se redondea a bloques de 15 min

try {
  const g = JSON.parse(localStorage.getItem('horarios_vista') || '{}')
  if (g.vista) _hor.vista = g.vista
  if (g.ver)   _hor.ver   = g.ver
  if (g.id)    _hor.id    = g.id
} catch {}
function _horGuardarPref() {
  try { localStorage.setItem('horarios_vista', JSON.stringify({ vista: _hor.vista, ver: _hor.ver, id: _hor.id })) } catch {}
}

const _horMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m }
const _horHHMM = min => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

// Color estable por asignatura (mismo ramo = mismo color en todas las vistas).
// Paleta sin rojos ni rosados: el rojo queda reservado para marcar choques.
const HOR_TONOS = [217, 158, 42, 262, 190, 130, 290, 200, 75, 240]
function _horColor(txt) {
  let h = 0
  for (let i = 0; i < txt.length; i++) h = txt.charCodeAt(i) + ((h << 5) - h)
  const hue = HOR_TONOS[Math.abs(h) % HOR_TONOS.length]
  return { fondo: `hsl(${hue}, 70%, 94%)`, borde: `hsl(${hue}, 55%, 55%)`, texto: `hsl(${hue}, 60%, 22%)` }
}

// Busca todos los pares de bloques que se cruzan el mismo día
function _horCalcularChoques() {
  _hor.choques = new Map(); _hor.pares = []
  const hs = _hor.datos
  for (let i = 0; i < hs.length; i++) {
    for (let j = i + 1; j < hs.length; j++) {
      const a = hs[i], b = hs[j]
      if (a.dia_semana !== b.dia_semana) continue
      if (!(_horMin(a.hora_inicio) < _horMin(b.hora_fin) && _horMin(a.hora_fin) > _horMin(b.hora_inicio))) continue
      const motivos = []
      if (a.id_profesor === b.id_profesor) motivos.push(`profesor ${a.profesor}`)
      if (a.id_curso    === b.id_curso)    motivos.push(`curso ${a.curso}`)
      if (a.sala && a.sala === b.sala)     motivos.push(`sala ${a.sala}`)
      if (!motivos.length) continue
      const motivo = motivos.join(', ')
      _hor.pares.push({ a, b, motivo })
      ;[a, b].forEach(h => {
        if (!_hor.choques.has(h.id)) _hor.choques.set(h.id, [])
        _hor.choques.get(h.id).push(`Choca con ${(h === a ? b : a).asignatura} (${(h === a ? b : a).curso}) — mismo ${motivo}`)
      })
    }
  }
}

/* ── CARGA ─────────────────────────────────────────────────────── */
async function cargarTablaHorarios() {
  const cal = document.getElementById('hor-cal')
  if (cal && !_hor.datos.length) cal.innerHTML = '<p style="color:gray;font-size:.9em"><i class="im im-espera" aria-hidden="true"></i> Cargando horarios...</p>'
  try {
    const [horarios, cursos, profesores, aulas] = await Promise.all([
      apiGet(`${API1}/horarios`),
      apiGet(`${API1}/cursos`),
      apiGet(`${API1}/profesores`),
      apiGet(`${API1}/aulas`)
    ])
    _hor.datos      = horarios
    _hor.cursos     = cursos.filter(c => c.activo)
    _hor.profesores = profesores.filter(p => p.activo)
    _hor.aulas      = aulas
    _horCalcularChoques()
    _horRender()
  } catch (err) {
    if (cal) cal.innerHTML = `<p class="mensaje-err">Error al cargar horarios: ${_escHtml(err.message)}</p>`
  }
}

function _horRender() {
  document.querySelectorAll('#hor-vista-btns button').forEach(b =>
    b.classList.toggle('activo', b.dataset.vista === _hor.vista))
  document.getElementById('vista-cal-horarios').style.display   = _hor.vista === 'cal'   ? '' : 'none'
  document.getElementById('vista-tabla-horarios').style.display = _hor.vista === 'tabla' ? '' : 'none'
  _horRenderChoques()
  if (_hor.vista === 'cal') _horRenderCalendario()
  else                      _horRenderTabla()
}

function horCambiarVista(vista) { _hor.vista = vista; _horGuardarPref(); _horRender() }

/* ── AVISO DE CHOQUES ──────────────────────────────────────────── */
function _horRenderChoques() {
  const cont = document.getElementById('hor-choques')
  if (!_hor.pares.length) { cont.innerHTML = ''; return }
  const linea = p => {
    const fmt = h => `${_escHtml(h.asignatura)} ${_escHtml(h.curso)} ${h.hora_inicio.slice(0, 5)}–${h.hora_fin.slice(0, 5)}`
    return `<li>${DIAS_SEMANA[p.a.dia_semana]}: <strong>${fmt(p.a)}</strong> y <strong>${fmt(p.b)}</strong>
      — mismo ${_escHtml(p.motivo)}
      <button class="hor-link" onclick="editarHorario(${p.b.id})">Editar</button></li>`
  }
  cont.innerHTML = `
    <div class="hor-alerta">
      <div><i class="bi bi-exclamation-triangle-fill"></i>
        <strong>${_hor.pares.length} choque(s) de horario</strong> — se marcan en rojo en el calendario.
        Corrígelos editando uno de los bloques.</div>
      <ul>${_hor.pares.map(linea).join('')}</ul>
    </div>`
}

/* ── VISTA CALENDARIO ──────────────────────────────────────────── */
function _horOpcionesEntidad() {
  const cuenta = fn => _hor.datos.filter(fn).length
  if (_hor.ver === 'curso')
    return _hor.cursos.map(c => ({ id: String(c.id), lbl: c.nombre, n: cuenta(h => h.id_curso === c.id) }))
  if (_hor.ver === 'profesor')
    return _hor.profesores.map(p => ({ id: String(p.id), lbl: `${p.nombre} ${p.apellido_paterno}`, n: cuenta(h => h.id_profesor === p.id) }))
  return _hor.aulas.map(a => ({ id: a.codigo, lbl: a.codigo + (a.nombre ? ` — ${a.nombre}` : ''), n: cuenta(h => h.sala === a.codigo) }))
}

function horCambiarVer(ver) {
  _hor.ver = ver; _hor.id = ''
  _horGuardarPref(); _horRenderCalendario()
}
function horCambiarEntidad(id) { _hor.id = id; _horGuardarPref(); _horRenderCalendario() }

function _horRenderCalendario() {
  const cont = document.getElementById('hor-cal')
  const opciones = _horOpcionesEntidad()
  if (!opciones.some(o => o.id === _hor.id)) _hor.id = opciones[0]?.id || ''

  const nombresVer = { curso: 'Curso', profesor: 'Profesor', sala: 'Sala' }
  const toolbar = `
    <div class="hor-toolbar">
      <span class="hor-lbl">Ver horario de</span>
      <div class="hor-seg">
        ${['curso', 'profesor', 'sala'].map(v =>
          `<button class="${_hor.ver === v ? 'activo' : ''}" onclick="horCambiarVer('${v}')">${nombresVer[v]}</button>`).join('')}
      </div>
      <select class="hor-select" onchange="horCambiarEntidad(this.value)">
        ${opciones.map(o => `<option value="${_escHtml(o.id)}" ${o.id === _hor.id ? 'selected' : ''}>${_escHtml(o.lbl)} (${o.n} bloque${o.n === 1 ? '' : 's'})</option>`).join('')
          || `<option value="">No hay ${nombresVer[_hor.ver].toLowerCase()}s registrados</option>`}
      </select>
      <span class="hor-tip"><i class="bi bi-hand-index"></i> Clic en un espacio libre para agregar un bloque</span>
    </div>`

  if (!_hor.id) { cont.innerHTML = toolbar; return }

  const visibles = _hor.datos.filter(h =>
    _hor.ver === 'curso'    ? String(h.id_curso)    === _hor.id :
    _hor.ver === 'profesor' ? String(h.id_profesor) === _hor.id :
                              h.sala === _hor.id)

  // Rango de horas: el mismo para todas las entidades (para que no "salte" al cambiar)
  let ini = 8 * 60, fin = 16 * 60
  _hor.datos.forEach(h => { ini = Math.min(ini, _horMin(h.hora_inicio)); fin = Math.max(fin, _horMin(h.hora_fin)) })
  ini = Math.floor(ini / 60) * 60; fin = Math.ceil(fin / 60) * 60
  const alto = (fin - ini) * HOR_PX_MIN

  // Lunes a viernes, más sábado/domingo solo si hay bloques esos días
  const dias = [1, 2, 3, 4, 5, ...[6, 7].filter(d => _hor.datos.some(h => h.dia_semana === d))]

  const horas = []
  for (let m = ini; m <= fin; m += 60) horas.push(m)
  const gutter = horas.map(m =>
    `<div class="hor-hora" style="top:${(m - ini) * HOR_PX_MIN}px">${_horHHMM(m)}</div>`).join('')

  const columna = d => {
    const delDia = visibles.filter(h => h.dia_semana === d).sort((a, b) => _horMin(a.hora_inicio) - _horMin(b.hora_inicio))
    // Si hay bloques que se cruzan (choque), se ponen lado a lado en "carriles"
    const carriles = []
    delDia.forEach(h => {
      let c = carriles.findIndex(finCarril => finCarril <= _horMin(h.hora_inicio))
      if (c === -1) { c = carriles.length; carriles.push(0) }
      carriles[c] = _horMin(h.hora_fin); h._carril = c
    })
    const nCarriles = Math.max(1, carriles.length)

    const bloques = delDia.map(h => {
      const top = (_horMin(h.hora_inicio) - ini) * HOR_PX_MIN
      const hgt = (_horMin(h.hora_fin) - _horMin(h.hora_inicio)) * HOR_PX_MIN
      const col = _horColor(h.asignatura)
      const choque = _hor.choques.get(h.id)
      const detalle =
        _hor.ver === 'curso'    ? [h.profesor, h.sala] :
        _hor.ver === 'profesor' ? [h.curso, h.sala] :
                                  [h.curso, h.profesor]
      const titulo = `${h.asignatura} · ${h.hora_inicio.slice(0, 5)}–${h.hora_fin.slice(0, 5)}\n${h.curso} · ${h.profesor}${h.sala ? ' · Sala ' + h.sala : ''}` +
        (choque ? '\n\nChoque de horario:\n· ' + choque.join('\n· ') : '')
      return `
        <div class="hor-bloque${choque ? ' choque' : ''}" title="${_escHtml(titulo)}"
             onclick="event.stopPropagation(); editarHorario(${h.id})"
             style="top:${top}px;height:${hgt}px;
                    left:calc(${(h._carril / nCarriles) * 100}% + 3px);width:calc(${100 / nCarriles}% - 6px);
                    background:${choque ? '#fee2e2' : col.fondo};border-left-color:${choque ? '#dc2626' : col.borde};
                    color:${choque ? '#7f1d1d' : col.texto}">
          <div class="hor-b-hora">${choque ? '<i class="bi bi-exclamation-triangle-fill"></i> ' : ''}${h.hora_inicio.slice(0, 5)}–${h.hora_fin.slice(0, 5)}</div>
          <div class="hor-b-asig">${_escHtml(h.asignatura)}</div>
          <div class="hor-b-det">${detalle.filter(Boolean).map(_escHtml).join(' · ')}</div>
          <button class="hor-b-del" title="Eliminar bloque" onclick="event.stopPropagation(); eliminarHorario(${h.id})"><i class="bi bi-x-lg"></i></button>
        </div>`
    }).join('')

    return `
      <div class="hor-col" data-dia="${d}" style="height:${alto}px;background-size:100% ${60 * HOR_PX_MIN}px"
           onclick="_horClicColumna(event, ${d}, ${ini})" onmousemove="_horHover(event, ${ini})" onmouseleave="_horHoverFuera(this)">
        ${bloques}
        <div class="hor-fantasma"></div>
      </div>`
  }

  cont.innerHTML = toolbar + `
    <div class="hor-cal-scroll">
      <div class="hor-grid" style="grid-template-columns:56px repeat(${dias.length}, minmax(120px, 1fr))">
        <div></div>
        ${dias.map(d => `<div class="hor-dia">${DIAS_SEMANA[d]}</div>`).join('')}
        <div class="hor-gutter" style="height:${alto}px">${gutter}</div>
        ${dias.map(columna).join('')}
      </div>
    </div>
    ${visibles.length ? '' : `<p class="hor-vacio">Sin bloques todavía. Haz clic en el calendario para agregar el primero.</p>`}`
}

// Minuto (redondeado a HOR_SNAP) según la posición vertical del mouse en la columna
function _horMinutoEn(ev, ini) {
  const col = ev.currentTarget
  const y = ev.clientY - col.getBoundingClientRect().top
  return ini + Math.round(y / HOR_PX_MIN / HOR_SNAP) * HOR_SNAP
}

function _horHover(ev, ini) {
  const fant = ev.currentTarget.querySelector('.hor-fantasma')
  if (ev.target.closest('.hor-bloque')) { fant.style.display = 'none'; return }
  const m = _horMinutoEn(ev, ini)
  fant.style.display = 'block'
  fant.style.top = `${(m - ini) * HOR_PX_MIN}px`
  fant.textContent = `+ ${_horHHMM(m)}`
}
function _horHoverFuera(col) { col.querySelector('.hor-fantasma').style.display = 'none' }

// Clic en espacio libre → "Nuevo bloque" con día, hora y curso/sala ya puestos
function _horClicColumna(ev, dia, ini) {
  if (ev.target.closest('.hor-bloque')) return
  const m = _horMinutoEn(ev, ini)
  const pre = { dia_semana: dia, hora_inicio: _horHHMM(m), hora_fin: _horHHMM(Math.min(m + 90, 23 * 60 + 45)) }
  if (_hor.ver === 'curso') pre.id_curso = parseInt(_hor.id)
  if (_hor.ver === 'sala')  pre.sala     = _hor.id
  abrirModal('horario', pre)   // sin "id" → se abre como bloque nuevo
}

/* ── VISTA TABLA ───────────────────────────────────────────────── */
function _horRenderTabla() {
  // Mantener lo elegido en los filtros al volver a pintar
  const val = id => document.getElementById(id)?.value || ''
  const f = { curso: val('hf-curso'), prof: val('hf-prof'), sala: val('hf-sala'), dia: val('hf-dia') }
  const sel = (id, todos, ops, actual) => `
    <select id="${id}" class="hor-select" onchange="_horRenderTabla()">
      <option value="">${todos}</option>
      ${ops.map(([v, l]) => `<option value="${_escHtml(v)}" ${String(v) === actual ? 'selected' : ''}>${_escHtml(l)}</option>`).join('')}
    </select>`

  document.getElementById('hor-filtros').innerHTML = `
    ${sel('hf-curso', 'Todos los cursos',     _hor.cursos.map(c => [c.id, c.nombre]), f.curso)}
    ${sel('hf-prof',  'Todos los profesores', _hor.profesores.map(p => [p.id, `${p.nombre} ${p.apellido_paterno}`]), f.prof)}
    ${sel('hf-sala',  'Todas las salas',      _hor.aulas.map(a => [a.codigo, a.codigo]), f.sala)}
    ${sel('hf-dia',   'Todos los días',       [1, 2, 3, 4, 5, 6, 7].map(d => [d, DIAS_SEMANA[d]]), f.dia)}`

  const q = (document.getElementById('buscar-horarios')?.value || '').toLowerCase().trim()
  const filas = _hor.datos.filter(h =>
    (!f.curso || String(h.id_curso)    === f.curso) &&
    (!f.prof  || String(h.id_profesor) === f.prof)  &&
    (!f.sala  || h.sala                === f.sala)  &&
    (!f.dia   || String(h.dia_semana)  === f.dia)   &&
    (!q || `${h.curso} ${h.asignatura} ${h.profesor} ${h.sala || ''}`.toLowerCase().includes(q)))

  const tbody = document.getElementById('tbodyHorarios')
  document.getElementById('hor-contador').textContent =
    `${filas.length} de ${_hor.datos.length} bloque${_hor.datos.length === 1 ? '' : 's'}`
  if (!filas.length) {
    tbody.innerHTML = _hor.datos.length
      ? sicafVacioFila(6, { icono: 'filtro', titulo: 'Ningún bloque coincide con los filtros', texto: 'Prueba con otro curso, profesor o día.', compacto: true })
      : sicafVacioFila(6, { icono: 'calendario', titulo: 'Aún no hay bloques horarios',
          texto: 'Arma el horario semanal: cada bloque une curso, asignatura, profesor y sala.', accion: { texto: 'Crear el primero', onclick: "abrirModal('horario')" } })
    return
  }

  let html = '', diaActual = null
  filas.forEach(h => {   // ya vienen ordenados por día y hora desde la API
    if (h.dia_semana !== diaActual) {
      diaActual = h.dia_semana
      const n = filas.filter(x => x.dia_semana === diaActual).length
      html += `<tr class="hor-fila-dia"><td colspan="6">${DIAS_SEMANA[diaActual]} <span>${n} bloque${n === 1 ? '' : 's'}</span></td></tr>`
    }
    const choque = _hor.choques.get(h.id)
    html += `
      <tr class="${choque ? 'hor-fila-choque' : ''}" ${choque ? `title="${_escHtml(choque.join('\n'))}"` : ''}>
        <td style="white-space:nowrap">${choque ? '<i class="bi bi-exclamation-triangle-fill" style="color:#dc2626"></i> ' : ''}${h.hora_inicio.slice(0, 5)} – ${h.hora_fin.slice(0, 5)}</td>
        <td>${_escHtml(h.curso)}</td>
        <td><span class="hor-chip" style="background:${_horColor(h.asignatura).fondo};color:${_horColor(h.asignatura).texto}">${_escHtml(h.asignatura)}</span></td>
        <td>${_escHtml(h.profesor)}</td>
        <td>${_escHtml(h.sala || '—')}</td>
        <td style="white-space:nowrap">
          <button class="btn-sm btn-edit"   title="Editar"   onclick="editarHorario(${h.id})"><i class="bi bi-pencil-fill"></i></button>
          <button class="btn-sm btn-delete" title="Eliminar" onclick="eliminarHorario(${h.id})"><i class="bi bi-trash3-fill"></i></button>
        </td>
      </tr>`
  })
  tbody.innerHTML = html
}

/* ── ACCIONES ──────────────────────────────────────────────────── */
async function editarHorario(id) {
  const h = _hor.datos.find(x => x.id === id)
  if (h) await abrirModal('horario', h)
}

async function eliminarHorario(id) {
  const h = _hor.datos.find(x => x.id === id)
  const desc = h ? `\n\n${h.asignatura} · ${h.curso}\n${DIAS_SEMANA[h.dia_semana]} ${h.hora_inicio.slice(0, 5)}–${h.hora_fin.slice(0, 5)}` : ''
  if (!await sicafConfirmar(`¿Eliminar este bloque horario?${desc}\n\nSi la clase ya tiene asistencia registrada, el sistema no permitirá eliminarla.`)) return
  const { ok, data } = await apiDelete(`${API1}/horarios/${id}`)
  document.getElementById('msg-horarios').innerHTML =
    ok ? `<span class="mensaje-ok">${data.mensaje}</span>`
       : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaHorarios()
}

/* ── TABLA: USUARIOS ───────────────────────────────────────────── */
async function cargarTablaUsuarios() {
  const tbody = document.getElementById('tbodyUsuarios')
  tbody.innerHTML = '<tr><td colspan="6">Cargando...</td></tr>'
  try {
    const usuarios = await apiGet(`${API1}/usuarios`)
    tbody.innerHTML = ''
    if (!usuarios.length) {
      tbody.innerHTML = sicafVacioFila(6, { icono: 'usuarios', titulo: 'Aún no hay usuarios',
        texto: 'Crea las cuentas de acceso de administradores y profesores.', accion: { texto: 'Crear el primero', onclick: "abrirModal('usuario')" } }); return
    }
    usuarios.forEach(u => {
      const tr = document.createElement('tr')
      const inactivo = !u.activo
      if (inactivo) tr.style.cssText = 'background:#f9f0f0; color:#aaa;'
      const badge = inactivo
        ? '<span style="font-size:.7em;background:#fee2e2;color:#dc2626;padding:1px 6px;border-radius:10px;margin-left:4px">Inactivo</span>'
        : '<span style="font-size:.7em;background:#dcfce7;color:#16a34a;padding:1px 6px;border-radius:10px;margin-left:4px">Activo</span>'
      const ultimoAcceso = u.ultimo_acceso
        ? new Date(u.ultimo_acceso).toLocaleDateString('es-CL') + ' ' + new Date(u.ultimo_acceso).toLocaleTimeString('es-CL', {hour:'2-digit',minute:'2-digit'})
        : 'Nunca'
      const tipoColor  = u.tipo_persona === 'admin' ? '#1e40af' : '#166534'
      const tipoBg     = u.tipo_persona === 'admin' ? '#dbeafe'  : '#dcfce7'
      const tipoIcon   = u.tipo_persona === 'admin' ? '<i class="im im-usuarios" aria-hidden="true"></i>'       : '<i class="im im-profesores" aria-hidden="true"></i>'
      const tipoLabel  = u.tipo_persona === 'admin' ? 'Admin'    : 'Profesor'
      tr.innerHTML = `
        <td>${u.id}</td>
        <td><strong>${u.nombre_usuario}</strong>${badge}</td>
        <td><span style="background:${tipoBg};color:${tipoColor};padding:3px 9px;border-radius:10px;font-size:.8em;font-weight:600">${tipoIcon} ${tipoLabel}</span></td>
        <td style="font-size:.88em">${u.nombre_profesor
          ? `<span title="Profesor vinculado"><i class="im im-persona" aria-hidden="true"></i> ${u.nombre_profesor}</span>`
          : `<span style="color:#aaa">Sin vinculación</span>`}</td>
        <td style="font-size:.82em;color:#666">${ultimoAcceso}</td>
        <td>
          <button class="btn-sm btn-edit"   onclick="editarUsuario(${u.id})" title="Editar usuario"><i class="bi bi-pencil-fill"></i></button>
          <button class="btn-sm btn-edit" onclick="resetPasswordUsuario(${u.id},${_arg(u.nombre_usuario)})" title="Cambiar contraseña"><i class="bi bi-key-fill"></i></button>
          <button class="btn-sm ${u.activo?'btn-secondary':'btn-face'}" onclick="toggleUsuario(${u.id},${_arg(u.nombre_usuario)},${u.activo})" title="${u.activo?'Desactivar acceso':'Activar acceso'}">${u.activo?'<i class="bi bi-lock-fill"></i>':'<i class="bi bi-unlock-fill"></i>'}</button>
          <button class="btn-sm btn-delete" onclick="eliminarUsuario(${u.id},${_arg(u.nombre_usuario)})" title="Eliminar usuario"><i class="bi bi-trash3-fill"></i></button>
        </td>`
      tbody.appendChild(tr)
    })
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="mensaje-err">Error: ${err.message}</td></tr>`
  }
}

async function editarUsuario(id) {
  const usuarios = await apiGet(`${API1}/usuarios`)
  const u = usuarios.find(x => x.id === id)
  if (u) await abrirModal('usuario', u)
}

async function toggleUsuario(id, nombre, activo) {
  const accion = activo ? 'desactivar' : 'activar'
  if (!await sicafConfirmar(`¿${accion.charAt(0).toUpperCase()+accion.slice(1)} al usuario "${nombre}"?`)) return
  const { ok, data } = await apiPatch(`${API1}/usuarios/${id}/toggle`, {})
  document.getElementById('msg-usuarios').innerHTML =
    ok ? `<span class="mensaje-ok">${data.mensaje}</span>`
       : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaUsuarios()
}

async function resetPasswordUsuario(id, nombre) {
  await abrirModal('usuario-password', { id, nombre_usuario: nombre })
}

async function eliminarUsuario(id, nombre) {
  if (!await sicafConfirmar(`¿Eliminar permanentemente al usuario "${nombre}"?\n\nEsta acción no se puede deshacer.`)) return
  const { ok, data } = await apiDelete(`${API1}/usuarios/${id}`)
  document.getElementById('msg-usuarios').innerHTML =
    ok ? `<span class="mensaje-ok">${data.mensaje}</span>`
       : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaUsuarios()
}

/* ── TABLA: ASIGNATURAS ────────────────────────────────────────── */
async function cargarTablaAsignaturas() {
  const tbody = document.getElementById('tbodyAsignaturas')
  tbody.innerHTML = '<tr><td colspan="6">Cargando...</td></tr>'
  try {
    const asigs = await apiGet(`${API1}/asignaturas`)
    listaAsignaturas = asigs.filter(a => a.activo)
    tbody.innerHTML = ''
    if (!asigs.length) {
      tbody.innerHTML = sicafVacioFila(6, { icono: 'asignaturas', titulo: 'Aún no hay asignaturas',
        texto: 'Registra las asignaturas que se dictan para armar los horarios.', accion: { texto: 'Crear la primera', onclick: "abrirModal('asignatura')" } }); return
    }
    asigs.forEach(a => {
      const tr = document.createElement('tr')
      const inactivo = !a.activo
      if (inactivo) tr.style.cssText = 'background:#f9f0f0; color:#aaa;'
      tr.innerHTML = `
        <td>${a.id}</td>
        <td><strong>${a.nombre}</strong></td>
        <td>${a.codigo || '—'}</td>
        <td>${a.horas_semanales} hrs</td>
        <td>${a.activo ? '<i class="im im-ok" aria-hidden="true"></i> Activa' : '<i class="im im-punto" aria-hidden="true"></i> Inactiva'}</td>
        <td>
          <button class="btn-sm btn-edit"   onclick="editarAsignatura(${a.id})" title="Editar"><i class="bi bi-pencil-fill"></i></button>
          ${a.activo
            ? `<button class="btn-sm btn-secondary" onclick="desactivarRegistro('asignatura',${a.id},${_arg(a.nombre)})" title="Desactivar (conserva sus notas)"><i class="bi bi-pause-circle-fill"></i></button>`
            : `<button class="btn-sm btn-primary" onclick="reactivarAsignatura(${a.id},${_arg(a.nombre)})"><i class="bi bi-arrow-clockwise"></i> Reactivar</button>`}
          <button class="btn-sm btn-delete" onclick="eliminarAsignatura(${a.id},${_arg(a.nombre)})" title="Eliminar"><i class="bi bi-trash3-fill"></i></button>
        </td>`
      tbody.appendChild(tr)
    })
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="mensaje-err">Error: ${err.message}</td></tr>`
  }
}

async function editarAsignatura(id) {
  const asigs = await apiGet(`${API1}/asignaturas`)
  const a = asigs.find(x => x.id === id)
  if (a) await abrirModal('asignatura', a)
}

async function eliminarAsignatura(id, nombre) {
  if (!await sicafConfirmar(`¿Eliminar la asignatura "${nombre}"?\n\nSolo es posible si no tiene horarios ni evaluaciones; si los tiene, desactívala para conservar su historial. (No se puede deshacer)`)) return
  const { ok, data } = await apiDelete(`${API1}/asignaturas/${id}`)
  document.getElementById('msg-asignaturas').innerHTML =
    ok ? `<span class="mensaje-ok">${data.mensaje}</span>`
       : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaAsignaturas()
}

/* ── TABLA: AULAS ──────────────────────────────────────────────── */
async function cargarTablaAulas() {
  const tbody = document.getElementById('tbodyAulas')
  tbody.innerHTML = '<tr><td colspan="5">Cargando...</td></tr>'
  try {
    const aulas = await apiGet(`${API1}/aulas`)
    listaAulas = aulas
    tbody.innerHTML = ''
    if (!aulas.length) {
      tbody.innerHTML = sicafVacioFila(5, { icono: 'aulas', titulo: 'Aún no hay aulas',
        texto: 'Registra las salas para asignarlas a los bloques horarios.', accion: { texto: 'Crear la primera', onclick: "abrirModal('aula')" } }); return
    }
    aulas.forEach(a => {
      const tr = document.createElement('tr')
      tr.innerHTML = `
        <td>${a.id}</td>
        <td><strong>${a.codigo}</strong></td>
        <td>${a.nombre || '—'}</td>
        <td>${a.capacidad} alumnos</td>
        <td>
          <button class="btn-sm btn-edit"   onclick="editarAula(${a.id})" title="Editar"><i class="bi bi-pencil-fill"></i></button>
          <button class="btn-sm btn-delete" onclick="eliminarAula(${a.id},${_arg(a.codigo)})" title="Eliminar"><i class="bi bi-trash3-fill"></i></button>
        </td>`
      tbody.appendChild(tr)
    })
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" class="mensaje-err">Error: ${err.message}</td></tr>`
  }
}

async function editarAula(id) {
  const aulas = await apiGet(`${API1}/aulas`)
  const a = aulas.find(x => x.id === id)
  if (a) await abrirModal('aula', a)
}

async function eliminarAula(id, codigo) {
  if (!await sicafConfirmar(`¿Eliminar el aula ${codigo}?`)) return
  const { ok, data } = await apiDelete(`${API1}/aulas/${id}`)
  document.getElementById('msg-aulas').innerHTML =
    ok ? `<span class="mensaje-ok">${data.mensaje}</span>`
       : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaAulas()
}

/* ── MODAL CRUD ────────────────────────────────────────────────── */
async function abrirModal(tipo, datos = null) {
  modalTipo = tipo
  modalId   = datos ? datos.id : null
  document.getElementById('modal-msg').innerHTML = ''
  const titulos = {
    alumno: 'Alumno', curso: 'Curso', profesor: 'Profesor',
    horario: 'Bloque Horario', usuario: 'Usuario',
    'usuario-password': 'Cambiar Contraseña',
    asignatura: 'Asignatura', aula: 'Aula',
    apoderado: 'Apoderado', comunicado: 'Comunicado'
  }
  document.getElementById('modal-titulo').textContent =
    (modalId ? 'Editar' : ['asignatura', 'aula'].includes(tipo) ? 'Nueva' : 'Nuevo') + ' ' + (titulos[tipo] || tipo).toLowerCase()

  // Siempre obtener datos frescos para los selectores del formulario
  if (tipo === 'alumno') {
    listaCursos = (await apiGet(`${API1}/cursos`)).filter(c => c.activo)
  }
  if (tipo === 'curso') {
    listaProfesores = (await apiGet(`${API1}/profesores`)).filter(p => p.activo)
  }
  if (tipo === 'profesor') {
    const [cursos, asigs] = await Promise.all([
      apiGet(`${API1}/cursos`),
      apiGet(`${API1}/asignaturas`)
    ])
    listaCursos      = cursos.filter(c => c.activo)
    listaAsignaturas = asigs.filter(a => a.activo)
  }
  if (tipo === 'horario') {
    // Necesita todos los selectores
    const [cursos, asigs, profs, aulas] = await Promise.all([
      apiGet(`${API1}/cursos`),
      apiGet(`${API1}/asignaturas`),
      apiGet(`${API1}/profesores`),
      apiGet(`${API1}/aulas`)
    ])
    listaCursos      = cursos.filter(c => c.activo)
    listaAsignaturas = asigs.filter(a => a.activo)
    listaProfesores  = profs.filter(p => p.activo)
    listaAulas       = aulas
  }
  if (tipo === 'usuario') {
    const [profs, users] = await Promise.all([
      apiGet(`${API1}/profesores`),
      apiGet(`${API1}/usuarios`)
    ])
    // Profesores que ya tienen cuenta de usuario activa
    const profsConCuenta = new Set(
      users.filter(u => u.id_profesor && u.activo).map(u => u.id_profesor)
    )
    // Al crear: solo profesores SIN cuenta. Al editar: incluir el vinculado actualmente
    listaProfesores = profs.filter(p =>
      p.activo && (!profsConCuenta.has(p.id) || (datos && datos.id_profesor == p.id))
    )
  }
  if (tipo === 'apoderado') {
    listaAlumnos = (await apiGet(`${API1}/alumnos`)).filter(a => a.activo)
    _apodAlumnosSel = (datos?.alumnos || []).map(a => ({ ...a }))
  }

  // Restaurar botones del modal (en caso de que estuvieran en modo "ver")
  document.querySelector('#modal-box .form-actions').innerHTML = `
    <button class="btn-secondary" onclick="cerrarModal()">Cancelar</button>
    <button class="btn-primary"   onclick="guardarModal()">Guardar</button>`

  document.getElementById('modal-form-container').innerHTML = renderFormulario(tipo, datos)
  if (tipo === 'apoderado') _renderAlumnosApod()
  aplicarRestriccionesInput()
  document.getElementById('modal-overlay').style.display = 'block'
  setTimeout(() => document.querySelector('#modal-form-container input:not([type="hidden"]), #modal-form-container select, #modal-form-container textarea')?.focus(), 60)
}

function aplicarRestriccionesInput() {
  /* ── RUT ─────────────────────────────────────────────────
     Formato en tiempo real: guión antes del último dígito.
     Ej: "2169256" → "216925-6" → "2169256-3" (al agregar 3)
     Acepta solo dígitos y K (dígito verificador).         */
  const rutInput = document.getElementById('f-rut')
  if (rutInput) {
    function formatearRut(valor) {
      // 1. Eliminar todo excepto dígitos y K
      let v = valor.toUpperCase().replace(/[^0-9K]/g, '')
      // 2. Máximo 9 caracteres limpios (8 dígitos cuerpo + 1 verificador)
      if (v.length > 9) v = v.slice(0, 9)
      // 3. Insertar guión antes del último carácter cuando hay 2+
      if (v.length >= 2) v = v.slice(0, -1) + '-' + v.slice(-1)
      return v
    }
    // Formatear en tiempo real mientras escribe
    rutInput.addEventListener('input', () => {
      rutInput.value = formatearRut(rutInput.value)
    })
    // También al salir del campo (por si pegó texto)
    rutInput.addEventListener('blur', () => {
      rutInput.value = formatearRut(rutInput.value)
    })
  }

  /* ── Teléfono: solo dígitos, máx 9 ───────────────────── */
  const telInput = document.getElementById('f-telefono')
  if (telInput) {
    telInput.addEventListener('input', () => {
      telInput.value = telInput.value.replace(/\D/g, '').slice(0, 9)
    })
  }

  /* ── Campos de solo letras (nombres y especialidad) ─────
     Permite: letras con tilde, espacios, puntos, guiones.
     Bloquea: números y caracteres especiales.             */
  if (modalTipo === 'alumno' || modalTipo === 'profesor') {
    ;['f-nombre', 'f-apellido_paterno', 'f-apellido_materno'].forEach(id => {
      const el = document.getElementById(id)
      if (el) {
        el.addEventListener('input', () => {
          el.value = el.value.replace(/[^a-zA-ZáéíóúüñÁÉÍÓÚÜÑ\s.\-']/g, '')
        })
      }
    })
  }

  /* ── Letra del curso: una sola letra mayúscula ────────── */
  const letraInput = document.getElementById('f-letra')
  if (letraInput) {
    letraInput.addEventListener('input', () => {
      letraInput.value = letraInput.value.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 1)
    })
  }

  /* ── Nivel del curso: ahora es <select> con opciones predefinidas ─
     No requiere filtro de texto. La función autoNombreCurso()
     se invoca desde el onchange del select y el oninput de letra. */
}

function cerrarModal() {
  document.getElementById('modal-overlay').style.display = 'none'
  modalTipo = null; modalId = null
}

function renderFormulario(tipo, d) {
  const v = (campo) => d ? (d[campo] ?? '') : ''

  if (tipo === 'alumno') {
    const opsCursos = listaCursos.map(c =>
      `<option value="${c.id}" ${d && d.id_curso == c.id ? 'selected' : ''}>${c.nombre}</option>`
    ).join('')

    // Rango válido de fecha de nacimiento para un alumno escolar
    const hoy      = new Date()
    // Máximo: hace 4 años (mínimo 4 años de edad)
    const maxFecha = new Date(hoy.getFullYear() - 4, hoy.getMonth(), hoy.getDate())
                       .toISOString().split('T')[0]
    // Mínimo: hace 25 años (máximo 25 años de edad)
    const minFecha = new Date(hoy.getFullYear() - 25, hoy.getMonth(), hoy.getDate())
                       .toISOString().split('T')[0]

    return `
      <div class="form-group">
        <label>RUT * <small style="color:#888">Ej: 12345678-5</small></label>
        <input type="text" id="f-rut" value="${v('rut')}" maxlength="12"
               placeholder="12345678-5" autocomplete="off" />
      </div>
      <div class="form-group">
        <label>Nombre * <small style="color:#888">Solo letras</small></label>
        <input type="text" id="f-nombre" value="${v('nombre')}" placeholder="Juan" />
      </div>
      <div class="form-group">
        <label>Apellido Paterno * <small style="color:#888">Solo letras</small></label>
        <input type="text" id="f-apellido_paterno" value="${v('apellido_paterno')}" placeholder="Pérez" />
      </div>
      <div class="form-group">
        <label>Apellido Materno</label>
        <input type="text" id="f-apellido_materno" value="${v('apellido_materno')}" placeholder="García" />
      </div>
      <div class="form-group">
        <label>Email * <small style="color:#888">Ej: alumno@colegio.cl</small></label>
        <input type="email" id="f-email" value="${v('email')}" placeholder="alumno@colegio.cl" />
      </div>
      <div class="form-group">
        <label>Teléfono <small style="color:#888">9 dígitos</small></label>
        <input type="text" id="f-telefono" value="${v('telefono')}" maxlength="9" placeholder="912345678" />
      </div>
      <div class="form-group">
        <label>Fecha Nacimiento * <small style="color:#888">Entre 4 y 25 años de edad</small></label>
        <input type="date" id="f-fecha_nacimiento"
               min="${minFecha}" max="${maxFecha}"
               value="${v('fecha_nacimiento') ? v('fecha_nacimiento').split('T')[0] : ''}" />
      </div>
      <div class="form-group">
        <label>Curso * <small style="color:#888">Obligatorio</small></label>
        <select id="f-id_curso">
          <option value="">— Selecciona un curso —</option>
          ${opsCursos}
        </select>
      </div>`
  }

  if (tipo === 'curso') {
    // Opciones de nivel del sistema escolar chileno
    // Básica: 1° a 8°   |   Media: 1° a 4°
    const nivelesBasica = ['1°','2°','3°','4°','5°','6°','7°','8°']
    const nivelesMedia  = ['1° Medio','2° Medio','3° Medio','4° Medio']
    const nivelActual   = v('nivel')

    const opsBasica = nivelesBasica.map(n =>
      `<option value="${n}" ${nivelActual === n ? 'selected' : ''}>${n} Básico</option>`
    ).join('')
    const opsMedia = nivelesMedia.map(n =>
      `<option value="${n}" ${nivelActual === n ? 'selected' : ''}>${n}</option>`
    ).join('')

    return `
      <div class="form-group">
        <label>Nivel * <small style="color:#888">Grado del curso</small></label>
        <select id="f-nivel" onchange="autoNombreCurso()">
          <option value="">-- Selecciona nivel --</option>
          <optgroup label="Educación Básica">${opsBasica}</optgroup>
          <optgroup label="Educación Media">${opsMedia}</optgroup>
        </select>
      </div>
      <div class="form-group">
        <label>Letra/Sección * <small style="color:#888">Una letra (A, B, C…)</small></label>
        <input type="text" id="f-letra" value="${v('letra')}" placeholder="A" maxlength="1"
               oninput="this.value=this.value.replace(/[^a-zA-Z]/g,'').toUpperCase().slice(0,1); autoNombreCurso()" />
      </div>
      <div class="form-group">
        <label>Nombre del curso * <small style="color:#888"></small></label>
        <input type="text" id="f-nombre" value="${v('nombre')}" placeholder="3°A"
               style="background:#f8f8f8" title="Se completa solo al elegir nivel y letra" />
      </div>
      <div class="form-group">
        <label>Año <small style="color:#888"></small></label>
        <input type="number" id="f-anio" value="${v('anio') || new Date().getFullYear()}"
               readonly style="width:110px; background:#f0f0f0; color:#666; cursor:not-allowed;" />
      </div>`
  }

  if (tipo === 'profesor') {
    // Detectar el curso del que este profesor es jefe (si está editando)
    const idProf = d ? d.id : null
    const cursoJefe = idProf ? listaCursos.find(c => c.id_profesor_jefe == idProf) : null
    const opsCursosJefe = listaCursos.map(c => {
      const otroJefe = c.id_profesor_jefe && (!d || c.id_profesor_jefe != d.id) ? ` — jefe actual: ${c.profesor_jefe}` : ''
      return `<option value="${c.id}" ${cursoJefe && cursoJefe.id === c.id ? 'selected' : ''}>${c.nombre} (${c.anio})${otroJefe}</option>`
    }).join('')

    return `
      <div class="form-group">
        <label>RUT * <small style="color:#888">Ej: 12345678-5</small></label>
        <input type="text" id="f-rut" value="${v('rut')}" maxlength="12"
               placeholder="12345678-5" autocomplete="off" />
      </div>
      <div class="form-group">
        <label>Nombre * <small style="color:#888">Solo letras</small></label>
        <input type="text" id="f-nombre" value="${v('nombre')}" placeholder="Carlos" />
      </div>
      <div class="form-group">
        <label>Apellido Paterno * <small style="color:#888">Solo letras</small></label>
        <input type="text" id="f-apellido_paterno" value="${v('apellido_paterno')}" placeholder="González" />
      </div>
      <div class="form-group">
        <label>Apellido Materno</label>
        <input type="text" id="f-apellido_materno" value="${v('apellido_materno')}" placeholder="Pérez" />
      </div>
      <div class="form-group">
        <label>Email * <small style="color:#888">Ej: profesor@colegio.cl</small></label>
        <input type="text" id="f-email" value="${v('email')}" placeholder="profesor@colegio.cl" autocomplete="off" />
      </div>
      <div class="form-group">
        <label>Teléfono <small style="color:#888">9 dígitos</small></label>
        <input type="text" id="f-telefono" value="${v('telefono')}" maxlength="9" placeholder="912345678" />
      </div>
      <div class="form-group">
        <label>Especialidad *</label>
        <select id="f-especialidad">
          <option value="">— Selecciona asignatura —</option>
          ${listaAsignaturas.map(a =>
            `<option value="${a.nombre}" ${v('especialidad')===a.nombre?'selected':''}>${a.nombre}${a.codigo?' ('+a.codigo+')':''}</option>`
          ).join('')}
        </select>
      </div>
      <div class="form-group">
        <label>Jefe del Curso <small style="color:#888">Opcional</small></label>
        <select id="f-id_curso_jefe">
          <option value="">— Sin curso asignado —</option>
          ${opsCursosJefe}
        </select>
      </div>`
  }
  /* ── HORARIO ─────────────────────────────────────────────── */
  if (tipo === 'horario') {
    const opsCursos = listaCursos.map(c =>
      `<option value="${c.id}" ${d && d.id_curso==c.id?'selected':''}>${c.nombre}</option>`
    ).join('')
    const opsAsigs = listaAsignaturas.map(a =>
      `<option value="${a.id}" ${d && d.id_asignatura==a.id?'selected':''}>${a.nombre}</option>`
    ).join('')
    const opsProfs = listaProfesores.map(p =>
      `<option value="${p.id}" ${d && d.id_profesor==p.id?'selected':''}>${p.nombre} ${p.apellido_paterno}</option>`
    ).join('')
    const opsAulas = listaAulas.map(a =>
      `<option value="${a.codigo}" ${d && d.sala===a.codigo?'selected':''}>${a.codigo}${a.nombre?' — '+a.nombre:''} (cap. ${a.capacidad})</option>`
    ).join('')

    return `
      <div class="form-group">
        <label>Curso *</label>
        <select id="f-id_curso"><option value="">— Selecciona —</option>${opsCursos}</select>
      </div>
      <div class="form-group">
        <label>Asignatura *</label>
        <select id="f-id_asignatura" onchange="filtrarProfesoresPorAsignatura()">
          <option value="">— Selecciona —</option>${opsAsigs}
        </select>
      </div>
      <div class="form-group">
        <label>Profesor * <small style="color:#888">Solo disponibles para la asignatura elegida</small></label>
        <select id="f-id_profesor" ${d && d.id_asignatura ? '' : 'disabled'}>
          <option value="">— Selecciona primero la asignatura —</option>${d && d.id_asignatura ? opsProfs : ''}
        </select>
        <div id="info-profs-filtro" style="margin-top:4px">
          ${d && d.id_asignatura ? '' : '<small style="color:#888">Selecciona la asignatura para ver los profesores disponibles.</small>'}
        </div>
      </div>
      <div style="display:flex; gap:12px">
        <div class="form-group" style="flex:1">
          <label>Día *</label>
          <select id="f-dia_semana">
            <option value="">— Día —</option>
            ${[1,2,3,4,5].map(d2 => `<option value="${d2}" ${d && d.dia_semana==d2?'selected':''}>${DIAS_SEMANA[d2]}</option>`).join('')}
          </select>
        </div>
        <div class="form-group" style="flex:1">
          <label>Hora inicio *</label>
          <input type="time" id="f-hora_inicio" value="${v('hora_inicio')?.slice(0,5)||''}" />
        </div>
        <div class="form-group" style="flex:1">
          <label>Hora fin *</label>
          <input type="time" id="f-hora_fin" value="${v('hora_fin')?.slice(0,5)||''}" />
        </div>
      </div>
      <div class="form-group">
        <label>Sala <small style="color:#888">Opcional</small></label>
        <select id="f-sala">
          <option value="">— Selecciona una sala —</option>
          ${opsAulas}
        </select>
      </div>`
  }

  /* ── USUARIO ─────────────────────────────────────────────── */
  if (tipo === 'usuario') {
    const opsProfs = listaProfesores.length
      ? listaProfesores.map(p =>
          `<option value="${p.id}"
            data-username="${(p.nombre.split(' ')[0] + '.' + p.apellido_paterno).toLowerCase().replace(/[áàä]/g,'a').replace(/[éèë]/g,'e').replace(/[íìï]/g,'i').replace(/[óòö]/g,'o').replace(/[úùü]/g,'u').replace(/ñ/g,'n').replace(/[^a-z0-9_.]/g,'')}"
            ${d && d.id_profesor==p.id?'selected':''}>
            ${p.nombre} ${p.apellido_paterno} — ${p.especialidad || 'Sin especialidad'}
          </option>`
        ).join('')
      : `<option value="" disabled>Todos los profesores ya tienen cuenta activa</option>`

    return `
      <!-- PASO 1: Tipo de cuenta -->
      <div class="form-group">
        <label>¿Qué tipo de cuenta es? *</label>
        <select id="f-tipo_persona" onchange="toggleCampoProfesor()">
          <option value="">— Selecciona —</option>
          <option value="admin"    ${v('tipo_persona')==='admin'   ?'selected':''}>Administrador — acceso total al sistema</option>
          <option value="profesor" ${v('tipo_persona')==='profesor'?'selected':''}>Profesor — solo ve su horario y toma asistencia</option>
        </select>
      </div>

      <!-- PASO 2: Vincular al profesor (solo si tipo=profesor) -->
      <div id="campo-id-profesor" style="${v('tipo_persona')==='profesor'?'':'display:none'}">
        <div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:7px;padding:12px;margin-bottom:12px">
          <p style="margin:0 0 8px;font-size:.88em;color:#0369a1;font-weight:600">
            <i class="im im-persona" aria-hidden="true"></i> ¿A qué profesor corresponde esta cuenta?
          </p>
          <p style="margin:0 0 8px;font-size:.82em;color:#555">
            Vincula la cuenta al registro del profesor para que pueda ver su horario y registrar asistencia.
            ${!modalId && !listaProfesores.length ? '' : ''}
          </p>
          <select id="f-id_profesor" onchange="sugerirUsernameDeProfesor()" style="width:100%">
            <option value="">— Selecciona el profesor —</option>
            ${opsProfs}
          </select>
          ${!modalId ? `<p style="margin:6px 0 0;font-size:.78em;color:#0369a1">
            <i class="im im-idea" aria-hidden="true"></i> Al seleccionar el profesor se sugerirá un nombre de usuario automáticamente.
          </p>` : ''}
        </div>
      </div>

      <!-- PASO 3: Nombre de usuario -->
      <div class="form-group">
        <label>Nombre de usuario *
          <small style="color:#888">Solo letras, números, punto (.) o guión bajo (_)</small>
        </label>
        <input type="text" id="f-nombre_usuario" value="${v('nombre_usuario')}"
               placeholder="ej: carlos.gonzalez o admin2025"
               autocomplete="off" maxlength="50"
               oninput="this.value=this.value.replace(/\\s/g,'').replace(/[^a-zA-Z0-9_.\\-]/g,'')"
               onpaste="setTimeout(()=>{ this.value=this.value.replace(/\\s/g,'').replace(/[^a-zA-Z0-9_.\\-]/g,'') },0)" />
      </div>

      <!-- PASO 4: Contraseña (solo al crear) -->
      ${!modalId ? `
      <div class="form-group">
        <label>Contraseña *</label>
        <div style="display:flex;gap:6px;align-items:center">
          <input type="password" id="f-password" placeholder="Mínimo 8 caracteres" autocomplete="new-password"
                 style="flex:1" oninput="verificarFortalezaPassword()" />
          <button type="button" onclick="generarPasswordSegura()"
                  title="Generar contraseña segura automáticamente"
                  style="background:#7c3aed;color:#fff;border:none;padding:7px 10px;border-radius:5px;cursor:pointer;font-size:.82em;white-space:nowrap">
            <i class="im im-dado" aria-hidden="true"></i> Generar
          </button>
          <button type="button" onclick="toggleVerPassword('f-password')"
                  title="Mostrar/ocultar contraseña"
                  style="background:#e5e7eb;border:none;padding:7px 10px;border-radius:5px;cursor:pointer;font-size:.82em">
            <i class="im im-ojo" aria-hidden="true"></i>
          </button>
        </div>
        <div style="margin-top:6px;display:flex;align-items:center;gap:8px">
          <div style="flex:1;height:6px;background:#e5e7eb;border-radius:3px">
            <div id="pwd-bar" style="width:0%;height:100%;background:#e5e7eb;border-radius:3px;transition:all .3s"></div>
          </div>
          <span id="pwd-label" style="font-size:.78em;min-width:80px"></span>
        </div>
        <div style="margin-top:6px;font-size:.8em;display:grid;grid-template-columns:1fr 1fr;gap:2px 8px">
          <div id="req-len">○ Mínimo 8 caracteres</div>
          <div id="req-upper">○ Al menos 1 mayúscula</div>
          <div id="req-lower">○ Al menos 1 minúscula</div>
          <div id="req-num">○ Al menos 1 número</div>
          <div id="req-sym">○ Al menos 1 símbolo (!@#...)</div>
          <div id="req-nouser">○ Sin nombre de usuario</div>
        </div>
      </div>`
      : `<div style="background:#fef9c3;border:1px solid #fde047;border-radius:6px;padding:10px 12px;margin-bottom:12px;font-size:.85em;color:#713f12">
          <i class="im im-llave" aria-hidden="true"></i> Para cambiar la contraseña usa el botón <strong><i class="im im-llave" aria-hidden="true"></i></strong> en la tabla de usuarios.
         </div>`}
    `
  }

  /* ── USUARIO - RESET PASSWORD ─────────────────────────────── */
  if (tipo === 'usuario-password') {
    return `
      <p style="margin:0 0 10px">Nueva contraseña para <strong>${v('nombre_usuario')}</strong>:</p>
      <div class="form-group">
        <label>Nueva contraseña *</label>
        <div style="display:flex;gap:6px;align-items:center">
          <input type="password" id="f-nueva_password" placeholder="Mínimo 8 caracteres"
                 autocomplete="new-password" style="flex:1" oninput="verificarFortalezaPassword()" />
          <button type="button" onclick="generarPasswordSegura()"
                  style="background:#7c3aed;color:#fff;border:none;padding:7px 10px;border-radius:5px;cursor:pointer;font-size:.82em;white-space:nowrap">
            <i class="im im-dado" aria-hidden="true"></i> Generar
          </button>
          <button type="button" onclick="toggleVerPassword('f-nueva_password')"
                  style="background:#e5e7eb;border:none;padding:7px 10px;border-radius:5px;cursor:pointer;font-size:.82em">
            <i class="im im-ojo" aria-hidden="true"></i>
          </button>
        </div>
        <div style="margin-top:6px;display:flex;align-items:center;gap:8px">
          <div style="flex:1;height:6px;background:#e5e7eb;border-radius:3px">
            <div id="pwd-bar" style="width:0%;height:100%;background:#e5e7eb;border-radius:3px;transition:all .3s"></div>
          </div>
          <span id="pwd-label" style="font-size:.78em;min-width:80px"></span>
        </div>
        <div style="margin-top:6px;font-size:.8em;display:grid;grid-template-columns:1fr 1fr;gap:2px 8px">
          <div id="req-len">○ Mínimo 8 caracteres</div>
          <div id="req-upper">○ Al menos 1 mayúscula</div>
          <div id="req-lower">○ Al menos 1 minúscula</div>
          <div id="req-num">○ Al menos 1 número</div>
          <div id="req-sym">○ Al menos 1 símbolo (!@#...)</div>
          <div id="req-nouser" style="display:none"></div>
        </div>
      </div>
      <div class="form-group">
        <label>Repetir contraseña *</label>
        <input type="password" id="f-nueva_password2" placeholder="••••••••" autocomplete="new-password" />
      </div>`
  }

  /* ── ASIGNATURA ───────────────────────────────────────────── */
  if (tipo === 'asignatura') {
    return `
      <div class="form-group">
        <label>Nombre * <small style="color:#888">Solo letras — Ej: Matemáticas</small></label>
        <input type="text" id="f-nombre" value="${v('nombre')}" placeholder="Matemáticas"
               oninput="this.value=this.value.replace(/[^a-zA-ZáéíóúüñÁÉÍÓÚÜÑ\\s.\\-']/g,'')" />
      </div>
      <div class="form-group">
        <label>Código <small style="color:#888">Solo letras, sin números — Ej: MAT</small></label>
        <input type="text" id="f-codigo" value="${v('codigo')}" placeholder="MAT" maxlength="3"
               oninput="this.value=this.value.replace(/[^a-zA-Z]/g,'').toUpperCase()"
               style="text-transform:uppercase; letter-spacing:3px; font-weight:bold; width:80px" />
      </div>
      <div class="form-group">
        <label>Horas semanales</label>
        <input type="number" id="f-horas_semanales" value="${v('horas_semanales') || 4}" min="1" max="10" style="width:90px" />
      </div>`
  }

  /* ── AULA ─────────────────────────────────────────────────── */
  if (tipo === 'aula') {
    return `
      <div class="form-group">
        <label>Código * <small style="color:#888">Solo letras — Ej: GIM, LAB, COMP</small></label>
        <input type="text" id="f-codigo" value="${v('codigo')}" placeholder="GIM" maxlength="6"
               oninput="this.value=this.value.replace(/[^a-zA-Z]/g,'').toUpperCase()"
               style="text-transform:uppercase; letter-spacing:2px; font-weight:bold; width:120px" />
      </div>
      <div class="form-group">
        <label>Nombre <small style="color:#888">Opcional — Ej: Sala de Computación</small></label>
        <input type="text" id="f-nombre" value="${v('nombre')}" placeholder="Sala de Computación" />
      </div>
      <div class="form-group">
        <label>Capacidad <small style="color:#888">N° de alumnos</small></label>
        <input type="number" id="f-capacidad" value="${v('capacidad') || 30}" min="1" max="200" style="width:90px" />
      </div>`
  }

  /* ── APODERADO ───────────────────────────────────────────── */
  if (tipo === 'apoderado') {
    return `
      <div class="form-group"><label>RUT * <small style="color:#888">Ej: 12345678-5</small></label>
        <input type="text" id="f-rut" value="${v('rut')}" maxlength="12" placeholder="12345678-5" autocomplete="off" /></div>
      <div class="form-group"><label>Nombre completo *</label>
        <input type="text" id="f-nombre" value="${v('nombre')}" placeholder="María González" /></div>
      <div style="display:flex;gap:12px">
        <div class="form-group" style="flex:1"><label>Teléfono</label>
          <input type="text" id="f-telefono" value="${v('telefono')}" maxlength="15" placeholder="912345678" /></div>
        <div class="form-group" style="flex:1"><label>Parentesco</label>
          <select id="f-parentesco">
            ${['','Madre','Padre','Abuelo/a','Tío/a','Tutor legal','Otro'].map(p=>
              `<option value="${p}" ${v('parentesco')===p?'selected':''}>${p||'— Selecciona —'}</option>`).join('')}
          </select></div>
      </div>
      <div class="form-group"><label>Email</label>
        <input type="text" id="f-email" value="${v('email')}" placeholder="maria@gmail.com" autocomplete="off" /></div>
      <div class="form-group"><label>Dirección</label>
        <input type="text" id="f-direccion" value="${v('direccion')}" placeholder="Calle Los Álamos 123" /></div>
      <div class="form-group"><label>Alumno(s) a cargo <small style="color:#888">Busca por RUT o nombre</small></label>
        <div id="apod-alumnos-sel" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px"></div>
        <div style="position:relative">
          <input type="text" id="f-buscar-alumno" placeholder="Ej: 21234567-8 o Juan Pérez" autocomplete="off"
                 oninput="_buscarAlumnoApod(this.value)" />
          <div id="apod-alumnos-res" style="display:none;position:absolute;left:0;right:0;top:100%;z-index:20;
               background:#fff;border:1px solid #d1d5db;border-radius:8px;box-shadow:0 6px 18px rgba(0,0,0,.12);
               max-height:220px;overflow-y:auto;margin-top:2px"></div>
        </div></div>`
  }

  /* ── COMUNICADO ──────────────────────────────────────────── */
  if (tipo === 'comunicado') {
    return `
      <div class="form-group"><label>Título *</label>
        <input type="text" id="f-titulo" value="${v('titulo')}" placeholder="Reunión de apoderados — Viernes 15" maxlength="100" /></div>
      <div class="form-group"><label>Contenido *</label>
        <textarea id="f-contenido" rows="6" placeholder="Escribe el mensaje aquí..."
                  style="width:100%;padding:8px;border:1px solid #ccc;border-radius:6px;resize:vertical;font-size:.9em">${v('contenido')}</textarea></div>`
  }

  return ''
}

// Muestra/oculta la sección de vinculación al profesor
function toggleCampoProfesor() {
  const tipo  = document.getElementById('f-tipo_persona')?.value
  const campo = document.getElementById('campo-id-profesor')
  const selProf = document.getElementById('f-id_profesor')
  if (!campo) return
  if (tipo === 'profesor') {
    campo.style.display = 'block'
  } else {
    campo.style.display = 'none'
    if (selProf) selProf.value = ''   // limpiar selección al cambiar a admin
  }
}

// Auto-sugerencia de nombre de usuario al seleccionar un profesor
function sugerirUsernameDeProfesor() {
  const sel       = document.getElementById('f-id_profesor')
  const inputUser = document.getElementById('f-nombre_usuario')
  if (!sel || !inputUser) return
  const opt = sel.options[sel.selectedIndex]
  if (!opt || !opt.value) return
  const sugerido = opt.getAttribute('data-username') || ''
  // Solo auto-completar si el campo está vacío o tiene la sugerencia anterior
  if (sugerido && (!inputUser.value || inputUser.dataset.sugerido === inputUser.value)) {
    inputUser.value = sugerido
    inputUser.dataset.sugerido = sugerido
    // Disparar fortaleza si hay contraseña puesta
    verificarFortalezaPassword()
  }
}

function leerCampo(id) {
  const el = document.getElementById(id)
  return el ? el.value.trim() : null
}

/* ── HORARIOS: filtrar profesores por especialidad ────────────── */
function filtrarProfesoresPorAsignatura() {
  const asigId     = document.getElementById('f-id_asignatura')?.value
  const selectProf = document.getElementById('f-id_profesor')
  const infoEl     = document.getElementById('info-profs-filtro')
  if (!selectProf) return

  const currentVal = selectProf.value

  if (!asigId) {
    // Sin asignatura: mostrar todos
    selectProf.innerHTML = `<option value="">— Selecciona primero la asignatura —</option>`
    selectProf.disabled = true
    if (infoEl) infoEl.innerHTML = '<small style="color:#888">Selecciona la asignatura para ver los profesores disponibles.</small>'
    return
  }

  const asig = listaAsignaturas.find(a => a.id == asigId)
  if (!asig) return

  const nom = asig.nombre.toLowerCase().trim()

  // Filtro estricto: solo profesores cuya especialidad coincide con la asignatura
  // Los profesores sin especialidad asignada NO aparecen (deben tener especialidad)
  const profsFiltrados = listaProfesores.filter(p => {
    if (!p.especialidad) return false
    const esp = p.especialidad.toLowerCase().trim()
    return esp.includes(nom) || nom.includes(esp)
  })

  selectProf.disabled = false

  if (profsFiltrados.length === 0) {
    selectProf.innerHTML = `<option value="">— Sin profesores con especialidad "${asig.nombre}" —</option>`
    if (infoEl) infoEl.innerHTML = `<small style="color:#ef4444"><i class="im im-alerta" aria-hidden="true"></i> No hay profesores con especialidad "${asig.nombre}". Agrega uno en la pestaña Profesores.</small>`
  } else {
    selectProf.innerHTML = `<option value="">— Selecciona —</option>` +
      profsFiltrados.map(p =>
        `<option value="${p.id}" ${p.id == currentVal ? 'selected' : ''}>`+
        `${p.nombre} ${p.apellido_paterno} — ${p.especialidad}</option>`
      ).join('')
    if (infoEl) infoEl.innerHTML = `<small style="color:#16a34a"><i class="im im-ok" aria-hidden="true"></i> ${profsFiltrados.length} profesor(es) disponible(s) para "${asig.nombre}".</small>`
  }
}

/* ── CONTRASEÑA SEGURA ─────────────────────────────────────────── */
function generarPasswordSegura() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const lower = 'abcdefghjkmnpqrstuvwxyz'
  const nums  = '23456789'
  const syms  = '!@#$%&*-_=+'
  const all   = upper + lower + nums + syms
  // Garantizar al menos uno de cada tipo
  let pwd = [
    upper[Math.floor(Math.random() * upper.length)],
    lower[Math.floor(Math.random() * lower.length)],
    nums [Math.floor(Math.random() * nums.length)],
    syms [Math.floor(Math.random() * syms.length)]
  ]
  for (let i = 4; i < 14; i++) pwd.push(all[Math.floor(Math.random() * all.length)])
  const resultado = pwd.sort(() => Math.random() - 0.5).join('')

  const input = document.getElementById('f-password') || document.getElementById('f-nueva_password')
  if (input) {
    input.type  = 'text'   // Mostrar la contraseña generada
    input.value = resultado
    verificarFortalezaPassword()
  }
}

function toggleVerPassword(inputId) {
  const input = document.getElementById(inputId || 'f-password') ||
                document.getElementById('f-nueva_password')
  if (input) input.type = input.type === 'password' ? 'text' : 'password'
}

function verificarFortalezaPassword() {
  const input = document.getElementById('f-password') || document.getElementById('f-nueva_password')
  if (!input) return
  const pwd  = input.value
  const user = (document.getElementById('f-nombre_usuario')?.value || '').toLowerCase()

  const reqs = [
    { id:'req-len',     ok: pwd.length >= 8,               txt: 'Mínimo 8 caracteres' },
    { id:'req-upper',   ok: /[A-Z]/.test(pwd),             txt: 'Al menos 1 mayúscula (A-Z)' },
    { id:'req-lower',   ok: /[a-z]/.test(pwd),             txt: 'Al menos 1 minúscula (a-z)' },
    { id:'req-num',     ok: /[0-9]/.test(pwd),             txt: 'Al menos 1 número' },
    { id:'req-sym',     ok: /[^a-zA-Z0-9]/.test(pwd),      txt: 'Al menos 1 símbolo (!@#$%...)' },
    { id:'req-nouser',  ok: !user || pwd.length < 3 || !pwd.toLowerCase().includes(user),
                                                           txt: 'No contiene el nombre de usuario' }
  ]

  const score = reqs.filter(r => r.ok).length

  reqs.forEach(r => {
    const el = document.getElementById(r.id)
    if (el) {
      el.innerHTML = (r.ok ? '<i class="im im-check" aria-hidden="true"></i> ' : '<span aria-hidden="true">○</span> ') + r.txt
      el.style.color = r.ok ? '#16a34a' : '#6b7280'
    }
  })

  const bar  = document.getElementById('pwd-bar')
  const lbl  = document.getElementById('pwd-label')
  if (!bar || !lbl) return

  const niveles = ['','Muy débil','Débil','Regular','Fuerte','Muy fuerte','Excelente']
  const colores = ['#e5e7eb','#ef4444','#f97316','#eab308','#22c55e','#16a34a','#15803d']
  const c = pwd.length > 0 ? colores[score] : '#e5e7eb'
  bar.style.width      = pwd.length > 0 ? `${Math.round(score/6*100)}%` : '0%'
  bar.style.background = c
  lbl.textContent      = pwd.length > 0 ? (niveles[score] || '') : ''
  lbl.style.color      = c
}

// Auto-genera el nombre del curso al seleccionar nivel + letra
// Básica: "3°" + "A" → "3°A"
// Media:  "1° Medio" + "A" → "1° Medio A"
function autoNombreCurso() {
  const nivel = document.getElementById('f-nivel')?.value  || ''
  const letra = document.getElementById('f-letra')?.value  || ''
  const nombreInput = document.getElementById('f-nombre')
  if (!nombreInput) return
  if (!nivel || !letra) return   // Espera a que ambos tengan valor
  const nombre = nivel.includes('Medio')
    ? `${nivel} ${letra}`   // "1° Medio A"
    : `${nivel}${letra}`    // "3°A"
  nombreInput.value = nombre
}

function validarRut(rut) {
  // Formato: 7 u 8 dígitos, guión, 1 dígito o K, y dígito verificador correcto (módulo 11),
  // la misma regla que aplica la API
  const m = /^(\d{7,8})-([\dkK])$/.exec(rut || '')
  if (!m) return false
  let suma = 0, mult = 2
  for (const d of m[1].split('').reverse()) {
    suma += Number(d) * mult
    mult = mult === 7 ? 2 : mult + 1
  }
  const resto = 11 - (suma % 11)
  const dv = resto === 11 ? '0' : resto === 10 ? 'K' : String(resto)
  return dv === m[2].toUpperCase()
}

function validarEmail(email) {
  // Valida email real: solo letras en el TLD (cl, com, org, edu…), sin números al final
  // Acepta: alumno@colegio.cl, usuario@gmail.com, etc.
  // Rechaza: texto@dominio.cl123, texto@dominio (sin punto), etc.
  return /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,6}$/.test(email)
}

function tieneNumeros(str) {
  // Detecta si un campo de texto tiene números (para bloquear en nombres)
  return str ? /\d/.test(str) : false
}

async function guardarModal() {
  const msg = document.getElementById('modal-msg')
  msg.innerHTML = 'Guardando...'
  let body = {}, url = '', method = ''

  /* ──────────────── ALUMNO ──────────────── */
  if (modalTipo === 'alumno') {
    const rut      = leerCampo('f-rut')
    const nombre   = leerCampo('f-nombre')
    const ap       = leerCampo('f-apellido_paterno')
    const am       = leerCampo('f-apellido_materno')
    const email    = leerCampo('f-email')
    const id_curso = leerCampo('f-id_curso')

    // Campos obligatorios
    if (!rut || !nombre || !ap) {
      msg.innerHTML = '<span class="mensaje-aviso">RUT, Nombre y Apellido Paterno son obligatorios</span>'; return
    }
    // RUT chileno
    if (!validarRut(rut)) {
      msg.innerHTML = '<span class="mensaje-aviso">RUT inválido: revisa el formato (12345678-5) y el dígito verificador</span>'; return
    }
    // Nombres sin números
    if (tieneNumeros(nombre)) {
      msg.innerHTML = '<span class="mensaje-aviso">El nombre no puede contener números</span>'; return
    }
    if (tieneNumeros(ap)) {
      msg.innerHTML = '<span class="mensaje-aviso">El apellido paterno no puede contener números</span>'; return
    }
    if (am && tieneNumeros(am)) {
      msg.innerHTML = '<span class="mensaje-aviso">El apellido materno no puede contener números</span>'; return
    }
    // Curso obligatorio
    if (!id_curso) {
      msg.innerHTML = '<span class="mensaje-aviso">Debes seleccionar un curso</span>'; return
    }
    // Email obligatorio y con formato real
    if (!email) {
      msg.innerHTML = '<span class="mensaje-aviso">El email es obligatorio</span>'; return
    }
    if (!validarEmail(email)) {
      msg.innerHTML = '<span class="mensaje-aviso">Email inválido — debe ser formato real: alumno@colegio.cl</span>'; return
    }
    // Fecha de nacimiento obligatoria con rango de edad válido
    const fechaNac = leerCampo('f-fecha_nacimiento')
    if (!fechaNac) {
      msg.innerHTML = '<span class="mensaje-aviso">La fecha de nacimiento es obligatoria</span>'; return
    }
    const hoy       = new Date()
    const nacimiento = new Date(fechaNac + 'T12:00:00')
    if (nacimiento > hoy) {
      msg.innerHTML = '<span class="mensaje-aviso">La fecha de nacimiento no puede ser una fecha futura</span>'; return
    }
    // Calcular edad exacta
    let edad = hoy.getFullYear() - nacimiento.getFullYear()
    if (hoy.getMonth() < nacimiento.getMonth() ||
       (hoy.getMonth() === nacimiento.getMonth() && hoy.getDate() < nacimiento.getDate())) {
      edad--
    }
    if (edad < 4) {
      msg.innerHTML = `<span class="mensaje-aviso">Edad calculada: ${edad} año(s). Un alumno debe tener al menos 4 años</span>`; return
    }
    if (edad > 25) {
      msg.innerHTML = `<span class="mensaje-aviso">Edad calculada: ${edad} años. Verifica la fecha de nacimiento</span>`; return
    }

    body = {
      rut, nombre, apellido_paterno: ap,
      apellido_materno: am || null,
      email,
      telefono: leerCampo('f-telefono') || null,
      fecha_nacimiento: fechaNac,
      id_curso: parseInt(id_curso)
    }
    url    = modalId ? `${API1}/alumnos/${modalId}` : `${API1}/alumnos`
    method = modalId ? 'PUT' : 'POST'
  }

  /* ──────────────── CURSO ──────────────── */
  if (modalTipo === 'curso') {
    const nivel  = leerCampo('f-nivel')
    const letra  = leerCampo('f-letra')
    const nombre = leerCampo('f-nombre')
    const anio   = parseInt(leerCampo('f-anio'))

    if (!nivel) {
      msg.innerHTML = '<span class="mensaje-aviso">Selecciona el nivel del curso (Básico o Medio)</span>'; return
    }
    if (!letra) {
      msg.innerHTML = '<span class="mensaje-aviso">Ingresa la letra/sección (A, B, C…)</span>'; return
    }
    if (!nombre) {
      msg.innerHTML = '<span class="mensaje-aviso">El nombre del curso es obligatorio</span>'; return
    }
    if (!anio || anio < 2020 || anio > 2035) {
      msg.innerHTML = '<span class="mensaje-aviso">El año debe estar entre 2020 y 2035</span>'; return
    }

    body = { nombre, nivel, letra, anio }
    url    = modalId ? `${API1}/cursos/${modalId}` : `${API1}/cursos`
    method = modalId ? 'PUT' : 'POST'
  }

  /* ──────────────── PROFESOR ──────────────── */
  if (modalTipo === 'profesor') {
    const rut   = leerCampo('f-rut')
    const nombre = leerCampo('f-nombre')
    const ap    = leerCampo('f-apellido_paterno')
    const am    = leerCampo('f-apellido_materno')
    const email = leerCampo('f-email')

    if (!rut || !nombre || !ap) {
      msg.innerHTML = '<span class="mensaje-aviso">RUT, Nombre y Apellido Paterno son obligatorios</span>'; return
    }
    if (!validarRut(rut)) {
      msg.innerHTML = '<span class="mensaje-aviso">RUT inválido: revisa el formato (12345678-5) y el dígito verificador</span>'; return
    }
    if (tieneNumeros(nombre)) {
      msg.innerHTML = '<span class="mensaje-aviso">El nombre no puede contener números</span>'; return
    }
    if (tieneNumeros(ap)) {
      msg.innerHTML = '<span class="mensaje-aviso">El apellido paterno no puede contener números</span>'; return
    }
    if (am && tieneNumeros(am)) {
      msg.innerHTML = '<span class="mensaje-aviso">El apellido materno no puede contener números</span>'; return
    }
    // Email obligatorio con formato real
    if (!email) {
      msg.innerHTML = '<span class="mensaje-aviso">El email es obligatorio</span>'; return
    }
    if (!validarEmail(email)) {
      msg.innerHTML = '<span class="mensaje-aviso">Email inválido — debe ser formato real: profesor@colegio.cl</span>'; return
    }

    const especialidad = leerCampo('f-especialidad')
    if (!especialidad) {
      msg.innerHTML = '<span class="mensaje-aviso">Selecciona la especialidad del profesor</span>'; return
    }

    body = {
      rut, nombre, apellido_paterno: ap,
      apellido_materno: am || null,
      email,
      telefono: leerCampo('f-telefono') || null,
      especialidad
    }
    url    = modalId ? `${API1}/profesores/${modalId}` : `${API1}/profesores`
    method = modalId ? 'PUT' : 'POST'
  }

  /* ──────────────── HORARIO ──────────────── */
  if (modalTipo === 'horario') {
    const id_curso      = leerCampo('f-id_curso')
    const id_asignatura = leerCampo('f-id_asignatura')
    const id_profesor   = leerCampo('f-id_profesor')
    const dia_semana    = leerCampo('f-dia_semana')
    const hora_inicio   = leerCampo('f-hora_inicio')
    const hora_fin      = leerCampo('f-hora_fin')
    const sala          = leerCampo('f-sala')

    if (!id_curso)      { msg.innerHTML='<span class="mensaje-aviso">Selecciona el curso</span>'; return }
    if (!id_asignatura) { msg.innerHTML='<span class="mensaje-aviso">Selecciona la asignatura</span>'; return }
    if (!id_profesor)   { msg.innerHTML='<span class="mensaje-aviso">Selecciona el profesor</span>'; return }
    if (!dia_semana)    { msg.innerHTML='<span class="mensaje-aviso">Selecciona el día</span>'; return }
    if (!hora_inicio)   { msg.innerHTML='<span class="mensaje-aviso">Ingresa la hora de inicio</span>'; return }
    if (!hora_fin)      { msg.innerHTML='<span class="mensaje-aviso">Ingresa la hora de fin</span>'; return }
    if (hora_inicio >= hora_fin) { msg.innerHTML='<span class="mensaje-aviso">La hora de fin debe ser mayor a la de inicio</span>'; return }

    body   = { id_curso: parseInt(id_curso), id_asignatura: parseInt(id_asignatura),
               id_profesor: parseInt(id_profesor), dia_semana: parseInt(dia_semana),
               hora_inicio, hora_fin, sala: sala || null }
    url    = modalId ? `${API1}/horarios/${modalId}` : `${API1}/horarios`
    method = modalId ? 'PUT' : 'POST'
  }

  /* ──────────────── USUARIO ──────────────── */
  if (modalTipo === 'usuario') {
    const nombre_usuario = leerCampo('f-nombre_usuario')
    const tipo_persona   = leerCampo('f-tipo_persona')
    const password       = leerCampo('f-password')
    const id_profesor    = leerCampo('f-id_profesor')

    if (!nombre_usuario) { msg.innerHTML='<span class="mensaje-aviso">El nombre de usuario es obligatorio</span>'; return }
    if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(nombre_usuario)) {
      msg.innerHTML='<span class="mensaje-aviso">Usuario: solo letras, números, punto, guión o guión bajo (3-50 caracteres)</span>'; return
    }
    if (!tipo_persona) { msg.innerHTML='<span class="mensaje-aviso">Selecciona el tipo de acceso</span>'; return }
    if (!modalId) {
      if (!password || password.length < 8) {
        msg.innerHTML='<span class="mensaje-aviso">La contraseña debe tener al menos 8 caracteres</span>'; return
      }
      if (!/[A-Z]/.test(password)) {
        msg.innerHTML='<span class="mensaje-aviso">La contraseña debe contener al menos una mayúscula</span>'; return
      }
      if (!/[0-9]/.test(password)) {
        msg.innerHTML='<span class="mensaje-aviso">La contraseña debe contener al menos un número</span>'; return
      }
      if (!/[^a-zA-Z0-9]/.test(password)) {
        msg.innerHTML='<span class="mensaje-aviso">La contraseña debe contener al menos un símbolo (!@#$...)</span>'; return
      }
      if (nombre_usuario && password.toLowerCase().includes(nombre_usuario.toLowerCase())) {
        msg.innerHTML='<span class="mensaje-aviso">La contraseña no puede contener el nombre de usuario</span>'; return
      }
    }
    if (tipo_persona === 'profesor' && !id_profesor) {
      msg.innerHTML='<span class="mensaje-aviso">Debes vincular a un profesor cuando el tipo es "Profesor"</span>'; return
    }

    body   = { nombre_usuario, tipo_persona,
               id_profesor: id_profesor ? parseInt(id_profesor) : null }
    if (!modalId) body.password = password
    url    = modalId ? `${API1}/usuarios/${modalId}` : `${API1}/usuarios`
    method = modalId ? 'PUT' : 'POST'
  }

  /* ──────────────── USUARIO - RESET PASSWORD ──────────────── */
  if (modalTipo === 'usuario-password') {
    const pass1 = leerCampo('f-nueva_password')
    const pass2 = leerCampo('f-nueva_password2')
    if (!pass1 || pass1.length < 8)     { msg.innerHTML='<span class="mensaje-aviso">La contraseña debe tener al menos 8 caracteres</span>'; return }
    if (!/[A-Z]/.test(pass1))            { msg.innerHTML='<span class="mensaje-aviso">La contraseña debe contener al menos una mayúscula</span>'; return }
    if (!/[0-9]/.test(pass1))            { msg.innerHTML='<span class="mensaje-aviso">La contraseña debe contener al menos un número</span>'; return }
    if (!/[^a-zA-Z0-9]/.test(pass1))     { msg.innerHTML='<span class="mensaje-aviso">La contraseña debe contener al menos un símbolo (!@#$...)</span>'; return }
    if (pass1 !== pass2) { msg.innerHTML='<span class="mensaje-aviso">Las contraseñas no coinciden</span>'; return }

    const { ok, data } = await apiPatch(`${API1}/usuarios/${modalId}/password`, { nueva_password: pass1 })
    msg.innerHTML = ok
      ? `<span class="mensaje-ok">${data.mensaje}</span>`
      : `<span class="mensaje-err">${data.error}</span>`
    if (ok) setTimeout(() => cerrarModal(), 1200)
    return
  }

  /* ──────────────── ASIGNATURA ──────────────── */
  if (modalTipo === 'asignatura') {
    const nombre = leerCampo('f-nombre')
    const codigo = leerCampo('f-codigo')
    const horas  = parseInt(leerCampo('f-horas_semanales'))
    if (!nombre) { msg.innerHTML='<span class="mensaje-aviso">El nombre es obligatorio</span>'; return }
    if (/\d/.test(nombre)) { msg.innerHTML='<span class="mensaje-aviso">El nombre no puede contener números</span>'; return }
    if (codigo && /[^a-zA-Z]/.test(codigo)) {
      msg.innerHTML='<span class="mensaje-aviso">El código solo puede contener letras (Ej: MAT, HIS)</span>'; return
    }
    if (isNaN(horas) || horas < 1) { msg.innerHTML='<span class="mensaje-aviso">Las horas semanales deben ser al menos 1</span>'; return }
    body   = { nombre, codigo: codigo ? codigo.toUpperCase() : null, horas_semanales: horas }
    url    = modalId ? `${API1}/asignaturas/${modalId}` : `${API1}/asignaturas`
    method = modalId ? 'PUT' : 'POST'
  }

  /* ──────────────── AULA ──────────────── */
  if (modalTipo === 'aula') {
    const codigo    = leerCampo('f-codigo')
    const nombre    = leerCampo('f-nombre')
    const capacidad = parseInt(leerCampo('f-capacidad'))
    if (!codigo) { msg.innerHTML='<span class="mensaje-aviso">El código del aula es obligatorio</span>'; return }
    if (/[^a-zA-Z0-9]/.test(codigo)) { msg.innerHTML='<span class="mensaje-aviso">El código solo puede contener letras y números (Ej: A1, LAB2, GIM)</span>'; return }
    if (isNaN(capacidad) || capacidad < 1) { msg.innerHTML='<span class="mensaje-aviso">La capacidad debe ser al menos 1</span>'; return }
    body   = { codigo: codigo.toUpperCase(), nombre: nombre || null, capacidad }
    url    = modalId ? `${API1}/aulas/${modalId}` : `${API1}/aulas`
    method = modalId ? 'PUT' : 'POST'
  }

  /* ──────────────── APODERADO ──────────────── */
  if (modalTipo === 'apoderado') {
    const rut      = leerCampo('f-rut')
    const nombre   = leerCampo('f-nombre')
    const email    = leerCampo('f-email')
    if (!rut)    { msg.innerHTML='<span class="mensaje-aviso">El RUT es obligatorio</span>'; return }
    if (!nombre) { msg.innerHTML='<span class="mensaje-aviso">El nombre es obligatorio</span>'; return }
    if (email && !validarEmail(email)) { msg.innerHTML='<span class="mensaje-aviso">Email inválido</span>'; return }
    body   = { rut, nombre, email: email||null,
               telefono: leerCampo('f-telefono')||null,
               parentesco: leerCampo('f-parentesco')||null,
               direccion: leerCampo('f-direccion')||null,
               id_alumnos: _apodAlumnosSel.map(a => a.id) }
    url    = modalId ? `${API1}/apoderados/${modalId}` : `${API1}/apoderados`
    method = modalId ? 'PUT' : 'POST'
  }

  /* ──────────────── COMUNICADO ──────────────── */
  if (modalTipo === 'comunicado') {
    const titulo    = leerCampo('f-titulo')
    const contenido = document.getElementById('f-contenido')?.value.trim()
    if (!titulo)    { msg.innerHTML='<span class="mensaje-aviso">El título es obligatorio</span>'; return }
    if (!contenido) { msg.innerHTML='<span class="mensaje-aviso">El contenido es obligatorio</span>'; return }
    body   = { titulo, contenido }
    url    = modalId ? `${API1}/comunicados/${modalId}` : `${API1}/comunicados`
    method = modalId ? 'PUT' : 'POST'
  }

  // Si ninguno de los tipos generó body, salir
  if (!url) return

  const fn = method === 'PUT' ? apiPut : apiPost
  const { ok, data } = await fn(url, body)

  if (ok) {
    msg.innerHTML = `<span class="mensaje-ok">${data.mensaje || 'Guardado correctamente'}</span>`
    const tipoGuardado = modalTipo

    // ── Asignar / quitar jefe de curso al guardar un profesor ──
    if (tipoGuardado === 'profesor') {
      const profesorId   = data.id || modalId
      const nuevoCursoId = leerCampo('f-id_curso_jefe')
      // Buscar si este profesor ya era jefe de algún curso
      const cursoAnterior = listaCursos.find(c => c.id_profesor_jefe == profesorId)

      // Si tenía un curso anterior y ahora cambió (o se quitó), limpiar el anterior
      if (cursoAnterior && String(cursoAnterior.id) !== String(nuevoCursoId)) {
        await apiPatch(`${API1}/cursos/${cursoAnterior.id}/jefe`, { id_profesor_jefe: null })
      }
      // Si eligió un curso nuevo distinto al anterior, asignarlo
      if (nuevoCursoId && String(nuevoCursoId) !== String(cursoAnterior?.id)) {
        const rj = await apiPatch(`${API1}/cursos/${nuevoCursoId}/jefe`, { id_profesor_jefe: parseInt(profesorId) })
        if (!rj.ok) {
          msg.innerHTML = `<span class="mensaje-aviso">Profesor guardado, pero no se asignó la jefatura: ${rj.data.error}</span>`
          cargarTablaProfesores()
          return
        }
      }
    }

    setTimeout(() => {
      cerrarModal()
      if (tipoGuardado === 'alumno')      cargarTablaAlumnos()
      if (tipoGuardado === 'curso')       cargarTablaCursos()
      if (tipoGuardado === 'profesor')    cargarTablaProfesores()
      if (tipoGuardado === 'horario')     cargarTablaHorarios()
      if (tipoGuardado === 'usuario')     cargarTablaUsuarios()
      if (tipoGuardado === 'asignatura')  cargarTablaAsignaturas()
      if (tipoGuardado === 'aula')        cargarTablaAulas()
      if (tipoGuardado === 'apoderado')   cargarTablaApoderados()
      if (tipoGuardado === 'comunicado')  cargarComunicados()
    }, 800)
  } else {
    msg.innerHTML = `<span class="mensaje-err">${data.error}</span>`
  }
}

/* ── HORARIOS ──────────────────────────────────────────────────── */
async function cargarHorarios() {
  const fechaInput = document.getElementById('fechaClase')
  if (!fechaInput.value) fechaInput.value = fechaHoy()
  const fecha     = fechaInput.value
  const infoClase = document.getElementById('infoClase')
  const selector  = document.getElementById('selectorHorario')
  const diaSemana  = new Date(fecha + 'T12:00:00').getDay()
  const diaAjustado = diaSemana === 0 ? 7 : diaSemana

  // Guardar la selección actual antes de reconstruir el selector
  const seleccionPrevia = selector.value

  try {
    const todos = await apiGet(`${API1}/horarios?dia_semana=${diaAjustado}`)
    const payload = decodificarToken(token)
    const horarios = (rolUsuario !== 'admin' && payload?.id_profesor)
      ? todos.filter(h => h.id_profesor == payload.id_profesor)
      : todos
    selector.innerHTML = '<option value="">-- Selecciona --</option>'
    if (!horarios.length) { infoClase.textContent = 'No hay clases para ese día'; return }

    // Detectar clase activa ahora mismo
    const ahora = new Date()
    const horaActual = `${String(ahora.getHours()).padStart(2,'0')}:${String(ahora.getMinutes()).padStart(2,'0')}`
    const esHoy = fecha === fechaHoy()
    let idActivo = null
    if (esHoy) {
      const activo = horarios.find(h => h.hora_inicio.slice(0,5) <= horaActual && horaActual <= h.hora_fin.slice(0,5))
      if (activo) idActivo = activo.id
    }

    horarios.forEach(h => {
      const op = document.createElement('option')
      op.value = h.id
      op.dataset.idCurso    = h.id_curso
      op.dataset.horaInicio = h.hora_inicio.slice(0, 5)
      op.dataset.horaFin    = h.hora_fin.slice(0, 5)
      const hora = `${h.hora_inicio.slice(0,5)}–${h.hora_fin.slice(0,5)}`
      op.textContent = `${hora} · ${h.asignatura} (${h.curso})`
      if (idActivo === h.id) op.textContent += ' · ahora'
      selector.appendChild(op)
    })

    // Si se navegó desde el panel "Ir a clase", seleccionar ese horario
    if (_pendingHorarioSelect && selector.querySelector(`option[value="${_pendingHorarioSelect}"]`)) {
      selector.value = _pendingHorarioSelect
      _pendingHorarioSelect = null
      if (rolUsuario !== 'admin') cargarListaAsistencia()
      return
    }

    // Restaurar selección previa si sigue siendo válida (auto-refresh no la borra)
    const opcionPreviaExiste = seleccionPrevia && selector.querySelector(`option[value="${seleccionPrevia}"]`)
    if (opcionPreviaExiste) {
      selector.value = seleccionPrevia
      // Misma clase y misma fecha: solo re-evaluar la ventana horaria (sin resetear la lista).
      // Si cambió la fecha, la lista es de otro día: se carga de nuevo.
      if (rolUsuario !== 'admin') {
        if (_listaAsistencia.length > 0 && _asistenciaFecha === fecha && parseInt(seleccionPrevia) === _asistenciaIdHorario) {
          if (!_asistenciaGuardada) {
            const estado = evaluarVentanaHoraria(selector.selectedOptions[0], fecha)
            _aplicarBloqueoAsistencia(estado.bloquear ? estado.mensaje : null, estado.bloquear ? '' : estado.mensaje)
          }
        } else {
          cargarListaAsistencia()
        }
      }
    } else if (idActivo) {
      selector.value = idActivo
      infoClase.innerHTML = '<i class="im im-ok" aria-hidden="true"></i> Clase activa seleccionada automáticamente'
      infoClase.style.color = '#16a34a'
      if (rolUsuario !== 'admin') cargarListaAsistencia()
    } else {
      infoClase.textContent = `${horarios.length} clase(s) — ninguna activa en este momento`
      infoClase.style.color = '#6b7280'
      if (rolUsuario !== 'admin') cargarListaAsistencia()
    }
  } catch (err) { infoClase.textContent = `Error: ${err.message}` }
}

document.addEventListener('DOMContentLoaded', () => {
  const fi = document.getElementById('fechaClase')
  if (fi) fi.addEventListener('change', cargarHorarios)
  const sh = document.getElementById('selectorHorario')
  if (sh) sh.addEventListener('change', () => { if (rolUsuario !== 'admin') cargarListaAsistencia() })
  // Wrap static tables for rounded styled borders
  document.querySelectorAll('.seccion table').forEach(tbl => {
    if (tbl.closest('.table-wrap')) return
    const w = document.createElement('div'); w.className = 'table-wrap'
    tbl.parentNode.insertBefore(w, tbl); w.appendChild(tbl)
  })
})

/* ══════════════════════════════════════════════════════════════════
   MÓDULO: ASISTENCIA EN CLASE — flujo profesor
══════════════════════════════════════════════════════════════════ */
let _listaAsistencia   = []
let _asistenciaGuardada = false
let _asistenciaIdHorario = null
let _asistenciaIdCurso   = null
let _asistenciaFecha     = null
let _asistenciaBloqueo   = null   // motivo (HTML) por el que la lista no se puede modificar
let _asistenciaCambios   = false  // hay marcas que todavía no se guardan
let _vidasMap = new Map()  // id_alumno → { total_clases, max_ausencias, ausencias_previas }

// No perder marcas sin guardar al cerrar o recargar la pestaña
window.addEventListener('beforeunload', e => {
  if (_asistenciaCambios && !_asistenciaGuardada) { e.preventDefault(); e.returnValue = '' }
})

/* Bloquea o libera la lista de asistencia. Con bloqueo nada se puede marcar,
   reconocer ni guardar; el servidor aplica las mismas reglas (API 2). */
function _aplicarBloqueoAsistencia(motivo, aviso = '') {
  _asistenciaBloqueo = motivo || null
  const banner = document.getElementById('asis-banner')
  const btnIni = document.getElementById('btn-iniciar-rec')
  const soloLectura = !!_asistenciaBloqueo || _asistenciaGuardada
  if (_asistenciaBloqueo && typeof intervaloReconocimiento !== 'undefined' && intervaloReconocimiento) detener()
  if (btnIni) btnIni.disabled = soloLectura || (typeof intervaloReconocimiento !== 'undefined' && !!intervaloReconocimiento)
  ;['btn-borrador-asis', 'btn-definitivo-asis'].forEach(id => {
    const b = document.getElementById(id)
    if (b && !_asistenciaGuardada) b.style.display = (soloLectura || !_listaAsistencia.length) ? 'none' : 'inline-block'
  })
  document.querySelectorAll('.btn-toggle-asis').forEach(b => { b.disabled = soloLectura })
  document.getElementById('lista-asis')?.classList.toggle('solo-lectura', soloLectura)
  if (!banner) return
  if (_asistenciaBloqueo)  { banner.className = 'asis-banner bloqueada'; banner.style.display = 'block'; banner.innerHTML = _asistenciaBloqueo }
  else if (aviso)          { banner.className = 'asis-banner'; banner.style.display = 'block'; banner.innerHTML = aviso }
  else if (!_asistenciaGuardada) banner.style.display = 'none'
}

function _calcularVidas(id_alumno, presente) {
  const d = _vidasMap.get(id_alumno)
  if (!d || d.total_clases === 0) return null
  return d.max_ausencias - d.ausencias_previas - (presente ? 0 : 1)
}

function _renderBadgeVidas(id_alumno, presente) {
  const v = _calcularVidas(id_alumno, presente)
  if (v === null) return ''
  // Para presentes: solo mostrar si está en zona de riesgo (≤ 2 faltas)
  if (presente && v > 2) return ''
  if (v <= 0) return `<span class="vida-badge vida-cero"><i class="im im-alerta" aria-hidden="true"></i> Sin margen</span>`
  if (v === 1) return `<span class="vida-badge vida-baja"><i class="im im-corazon" aria-hidden="true"></i> 1 falta libre</span>`
  if (v <= 3) return `<span class="vida-badge vida-media"><i class="im im-alerta" aria-hidden="true"></i> ${v} faltas libres</span>`
  return `<span class="vida-badge vida-ok">${v} faltas libres</span>`
}

function _actualizarBadgeVidas(id_alumno, presente) {
  const el = document.getElementById(`vidas-asis-${id_alumno}`)
  if (el) el.innerHTML = _renderBadgeVidas(id_alumno, presente)
}

function hhmm(str) {
  const [h, m] = str.split(':').map(Number)
  return h * 60 + m
}

function evaluarVentanaHoraria(opt, fecha) {
  const ANTES_MIN   = 15   // se puede iniciar hasta 15 min antes
  const DESPUES_MIN = 30   // se puede iniciar hasta 30 min después

  const horaInicio = opt?.dataset?.horaInicio   // "08:00"
  const horaFin    = opt?.dataset?.horaFin      // "09:30"

  const hoy = fechaHoy()
  if (fecha !== hoy) {
    return { bloquear: true, mensaje: '<i class="im im-error" aria-hidden="true"></i> Solo se puede pasar asistencia el día que corresponde a la clase' }
  }
  if (!horaInicio || !horaFin) return { bloquear: false, mensaje: '' }

  const ahora      = new Date()
  const minActual  = ahora.getHours() * 60 + ahora.getMinutes()
  const minInicio  = hhmm(horaInicio)
  const minFin     = hhmm(horaFin)
  const ventanaIni = minInicio - ANTES_MIN
  const ventanaFin = minFin   + DESPUES_MIN

  if (minActual < ventanaIni) {
    const faltan = ventanaIni - minActual
    return {
      bloquear: true,
      mensaje: `<i class="im im-espera" aria-hidden="true"></i> La clase comienza a las ${horaInicio}. Podrás iniciar ${ANTES_MIN} min antes (${String(Math.floor(ventanaIni/60)).padStart(2,'0')}:${String(ventanaIni%60).padStart(2,'0')}).`
    }
  }
  if (minActual < minInicio) {
    const faltan = minInicio - minActual
    return {
      bloquear: false,
      mensaje: `<i class="im im-espera" aria-hidden="true"></i> La clase comienza en ${faltan} minuto${faltan !== 1 ? 's' : ''}. Puedes iniciar anticipadamente.`
    }
  }
  if (minActual <= minFin) {
    return { bloquear: false, mensaje: '' }   // clase en curso, sin aviso
  }
  if (minActual <= ventanaFin) {
    const pasaron = minActual - minFin
    return {
      bloquear: false,
      mensaje: `<i class="im im-alerta" aria-hidden="true"></i> La clase terminó hace ${pasaron} minuto${pasaron !== 1 ? 's' : ''}. Puedes guardar la asistencia hasta las ${String(Math.floor(ventanaFin/60)).padStart(2,'0')}:${String(ventanaFin%60).padStart(2,'0')}.`
    }
  }
  // fuera de ventana
  const finVentana = `${String(Math.floor(ventanaFin/60)).padStart(2,'0')}:${String(ventanaFin%60).padStart(2,'0')}`
  return {
    bloquear: true,
    mensaje: `<i class="im im-error" aria-hidden="true"></i> Fuera del rango permitido. La asistencia de esta clase debía registrarse antes de las ${finVentana}. Contacta al administrador si necesitas registrarla.`
  }
}

async function cargarListaAsistencia(forzar = false) {
  const sel       = document.getElementById('selectorHorario')
  const fechaInp  = document.getElementById('fechaClase')
  const listaDiv  = document.getElementById('lista-asis')
  const header       = document.getElementById('asis-header')
  const banner       = document.getElementById('asis-banner')
  const btnIni       = document.getElementById('btn-iniciar-rec')
  const btnBorrador  = document.getElementById('btn-borrador-asis')
  const btnDefinitivo = document.getElementById('btn-definitivo-asis')

  function mostrarBotonesGuardar(mostrar) {
    if (btnBorrador)   btnBorrador.style.display   = mostrar ? 'inline-block' : 'none'
    if (btnDefinitivo) btnDefinitivo.style.display = mostrar ? 'inline-block' : 'none'
  }
  function habilitarBotonesGuardar(habilitar) {
    if (btnBorrador)   { btnBorrador.disabled = !habilitar;   btnBorrador.innerHTML   = '<i class="im im-guardar" aria-hidden="true"></i> Guardar borrador' }
    if (btnDefinitivo) { btnDefinitivo.disabled = !habilitar; btnDefinitivo.innerHTML = '<i class="bi bi-lock-fill"></i> Registrar definitivamente' }
  }

  if (!sel || !sel.value || !fechaInp || !fechaInp.value) {
    if (listaDiv) listaDiv.innerHTML = '<div class="lista-asis-placeholder">Selecciona una clase para ver la lista de alumnos</div>'
    if (header) header.style.display = 'none'
    if (banner) banner.style.display = 'none'
    return
  }

  const id_horario = parseInt(sel.value)
  const fecha      = fechaInp.value
  const opt        = sel.selectedOptions[0]
  const id_curso   = parseInt(opt?.dataset?.idCurso)

  if (!id_curso) return

  // Si ya hay una sesión activa para la misma clase y la misma fecha, no resetear
  if (!forzar && id_horario === _asistenciaIdHorario && fecha === _asistenciaFecha &&
      _listaAsistencia.length > 0 && !_asistenciaGuardada) return

  // Cambio de clase o de fecha: la cámara no sigue marcando en la clase anterior
  if (typeof intervaloReconocimiento !== 'undefined' && intervaloReconocimiento) detener()

  _asistenciaIdHorario = id_horario
  _asistenciaIdCurso   = id_curso
  _asistenciaFecha     = fecha
  _asistenciaGuardada  = false
  _asistenciaBloqueo   = null
  _asistenciaCambios   = false

  if (listaDiv) listaDiv.innerHTML = '<div class="lista-asis-placeholder"><i class="im im-espera" aria-hidden="true"></i> Cargando lista...</div>'
  if (header) header.style.display = 'none'
  if (banner) banner.style.display = 'none'

  try {
    // Lanzar ambas peticiones en paralelo: asistencia existente + vidas
    const vidasPromise = apiGet(`${API2}/asistencia/vidas?id_horario=${id_horario}&id_curso=${id_curso}&fecha=${fecha}`)
      .catch(() => [])

    let existente = []
    try {
      existente = await apiGet(`${API2}/asistencia/curso/${id_curso}?fecha=${fecha}&id_horario=${id_horario}`)
    } catch (_) { /* 404 → no existe aún */ }

    // Poblar el mapa de vidas (ya habrá resuelto o está en vuelo)
    const vidasData = await vidasPromise
    _vidasMap = new Map(vidasData.map(v => [v.id_alumno, v]))

    const yaDefinitiva = existente.length > 0 && existente.some(r => r.guardada === true)
    const hayBorrador  = existente.length > 0 && existente.some(r => r.id_cabecera) && !yaDefinitiva

    if (yaDefinitiva) {
      // ── Estado: DEFINITIVO (solo lectura) ──────────────────────
      _asistenciaGuardada = true
      _listaAsistencia = existente.map(a => ({
        id:       a.id_alumno,
        nombre:   a.nombre,
        apellido: a.apellido_paterno,
        rut:      a.rut,
        presente: a.presente,
        tipo:     a.tipo_asistencia || 'normal',
        hora:     a.hora_marcada ? String(a.hora_marcada).slice(0, 8) : null
      }))
      mostrarBotonesGuardar(false)
      _aplicarBloqueoAsistencia('<i class="bi bi-lock-fill"></i> Asistencia registrada definitivamente — no puede modificarse')

    } else if (hayBorrador) {
      // ── Estado: BORRADOR (editable) ────────────────────────────
      _asistenciaGuardada = false
      _listaAsistencia = existente.map(a => ({
        id:       a.id_alumno,
        nombre:   a.nombre,
        apellido: a.apellido_paterno,
        rut:      a.rut,
        presente: a.presente,
        tipo:     a.tipo_asistencia || 'normal',
        hora:     a.hora_marcada ? String(a.hora_marcada).slice(0, 8) : null
      }))
      // Un borrador también respeta la ventana horaria: fuera de ella queda de solo lectura
      const estadoVentana = evaluarVentanaHoraria(opt, fecha)
      mostrarBotonesGuardar(true); habilitarBotonesGuardar(true)
      _aplicarBloqueoAsistencia(
        estadoVentana.bloquear ? `<i class="im im-guardar" aria-hidden="true"></i> Hay un borrador guardado, pero ya no se puede modificar. ${estadoVentana.mensaje}` : null,
        '<i class="im im-guardar" aria-hidden="true"></i> Borrador guardado — puedes seguir modificando y reconociendo caras')

    } else {
      // ── Estado: NUEVA sesión ───────────────────────────────────
      const alumnos = await apiGet(`${API1}/alumnos?id_curso=${id_curso}`)
      _listaAsistencia = alumnos.filter(a => a.activo).map(a => ({
        id:       a.id,
        nombre:   a.nombre,
        apellido: a.apellido_paterno,
        rut:      a.rut,
        presente: false,
        tipo:     null
      }))

      const estadoVentana = evaluarVentanaHoraria(opt, fecha)
      habilitarBotonesGuardar(true)
      _aplicarBloqueoAsistencia(estadoVentana.bloquear ? estadoVentana.mensaje : null, estadoVentana.bloquear ? '' : estadoVentana.mensaje)
    }

    // Mostrar cabecera con nombre de clase
    if (header) {
      header.style.display = 'flex'
      const infoEl = document.getElementById('asis-clase-info')
      if (infoEl) infoEl.textContent = (opt.textContent || '').replace(' · ahora', '')
    }

    renderizarListaAsistencia()
    _aplicarBloqueoAsistencia(_asistenciaBloqueo, banner && banner.style.display !== 'none' && !_asistenciaBloqueo ? banner.innerHTML : '')

  } catch (err) {
    if (listaDiv) listaDiv.innerHTML = `<div class="lista-asis-placeholder" style="color:#dc2626">Error: ${_escHtml(err.message)}</div>`
  }
}

function renderizarListaAsistencia() {
  const div      = document.getElementById('lista-asis')
  const presentes = _listaAsistencia.filter(a => a.presente).length
  const total     = _listaAsistencia.length
  const ausentes  = total - presentes

  _actualizarContadoresAsis()

  if (!total) {
    if (div) div.innerHTML = sicafVacio({ icono: 'alumnos', titulo: 'Este curso no tiene alumnos', texto: 'Pide al administrador que matricule a los alumnos en el curso.', compacto: true })
    return
  }

  const rows = _listaAsistencia.map(a => `
    <div class="asistencia-row ${a.presente ? 'presente' : 'ausente'}" id="row-asis-${a.id}">
      <span class="as-ava" aria-hidden="true">${_escHtml(((a.nombre || '?')[0] + (a.apellido || '')[0]).toUpperCase())}</span>
      <div class="asis-nombre">
        <strong>${_escHtml(a.nombre)} ${_escHtml(a.apellido)}</strong>
        <span class="asis-rut">${_escHtml(a.rut)}</span>
      </div>
      <div class="asis-vidas" id="vidas-asis-${a.id}">${_renderBadgeVidas(a.id, a.presente)}</div>
      <div class="asis-estado">
        ${a.presente
          ? `<span class="badge-asis-presente">${a.tipo === 'facial' ? '<i class="im im-rostro" aria-hidden="true"></i>' : '<i class="im im-mano" aria-hidden="true"></i>'} Presente</span>`
          : '<span class="badge-asis-ausente"><i class="im im-error" aria-hidden="true"></i> Ausente</span>'}
      </div>
      <button class="btn-toggle-asis" onclick="toggleAsistencia(${a.id})"
        ${_asistenciaGuardada || _asistenciaBloqueo ? 'disabled' : ''}>
        ${a.presente ? 'Marcar ausente' : 'Marcar presente'}
      </button>
    </div>`).join('')

  if (div) div.innerHTML = `<div class="lista-asis-container">${rows}</div>`
}

function marcarPresente(id_alumno, tipo) {
  if (_asistenciaGuardada || _asistenciaBloqueo) return
  const a = _listaAsistencia.find(x => x.id === id_alumno)
  if (!a || a.presente) return
  a.presente = true
  a.tipo     = tipo || 'facial'
  a.hora     = new Date().toTimeString().slice(0, 8)
  _asistenciaCambios = true

  const row = document.getElementById(`row-asis-${id_alumno}`)
  if (row) {
    row.className = 'asistencia-row presente'
    row.querySelector('.asis-estado').innerHTML =
      `<span class="badge-asis-presente">${a.tipo === 'manual' ? '<i class="im im-mano" aria-hidden="true"></i>' : '<i class="im im-rostro" aria-hidden="true"></i>'} Presente</span>`
    const btn = row.querySelector('.btn-toggle-asis')
    if (btn) btn.textContent = 'Marcar ausente'
  }
  _actualizarBadgeVidas(id_alumno, true)

  _actualizarContadoresAsis()

  // Resaltar la fila recién marcada y traerla a la vista
  if (row) {
    row.classList.add('recien')
    row.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    setTimeout(() => row.classList.remove('recien'), 2600)
  }
}

/* Contadores y barra de avance de la lista de asistencia */
function _actualizarContadoresAsis() {
  const presentes = _listaAsistencia.filter(x => x.presente).length
  const total     = _listaAsistencia.length
  const elPres = document.getElementById('cnt-presentes')
  const elAus  = document.getElementById('cnt-ausentes')
  if (elPres) elPres.textContent = `${presentes} presente${presentes !== 1 ? 's' : ''}`
  if (elAus)  elAus.textContent  = `${total - presentes} ausente${total - presentes !== 1 ? 's' : ''}`
  const barra = document.getElementById('asis-progreso')
  if (barra) barra.style.width = (total ? Math.round(100 * presentes / total) : 0) + '%'
}

function toggleAsistencia(id_alumno) {
  if (_asistenciaGuardada || _asistenciaBloqueo) return
  const a = _listaAsistencia.find(x => x.id === id_alumno)
  if (!a) return

  if (a.presente) {
    a.presente = false
    a.tipo     = null
    a.hora     = null
    _asistenciaCambios = true
    const row = document.getElementById(`row-asis-${id_alumno}`)
    if (row) {
      row.className = 'asistencia-row ausente'
      row.querySelector('.asis-estado').innerHTML =
        '<span class="badge-asis-ausente"><i class="im im-error" aria-hidden="true"></i> Ausente</span>'
      const btn = row.querySelector('.btn-toggle-asis')
      if (btn) btn.textContent = 'Marcar presente'
    }
    _actualizarBadgeVidas(id_alumno, false)
    _actualizarContadoresAsis()
  } else {
    marcarPresente(id_alumno, 'manual')
  }
}

async function guardarAsistencia(definitivo = false) {
  if (!_asistenciaIdHorario || !_asistenciaFecha || !_asistenciaIdCurso) {
    return sicafAviso('Selecciona una clase primero', 'aviso')
  }
  if (!_listaAsistencia.length) return sicafAviso('No hay alumnos en este curso', 'aviso')
  if (_asistenciaGuardada || _asistenciaBloqueo) return sicafAviso('Esta asistencia ya no se puede modificar', 'aviso')

  const presentes = _listaAsistencia.filter(a => a.presente).length
  const ausentes  = _listaAsistencia.length - presentes

  if (definitivo) {
    const ok = await sicafConfirmar(`¿Registrar definitivamente la asistencia?\n\nPresentes: ${presentes}\nAusentes: ${ausentes}\n\nEsta acción no podrá modificarse.`)
    if (!ok) return
  }

  const btnBorrador   = document.getElementById('btn-borrador-asis')
  const btnDefinitivo = document.getElementById('btn-definitivo-asis')
  if (btnBorrador)   { btnBorrador.disabled = true;   btnBorrador.textContent = 'Guardando...' }
  if (btnDefinitivo) { btnDefinitivo.disabled = true; btnDefinitivo.textContent = 'Guardando...' }

  try {
    const r = await fetch(`${API2}/asistencia/marcar`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        id_curso:   _asistenciaIdCurso,
        id_horario: _asistenciaIdHorario,
        fecha:      _asistenciaFecha,
        definitivo,
        alumnos: _listaAsistencia.map(a => ({
          id_alumno:       a.id,
          presente:        a.presente,
          tipo_asistencia: a.tipo === 'facial' ? 'facial' : 'normal',
          hora_marcada:    a.presente ? (a.hora || new Date().toTimeString().slice(0, 8)) : null
        }))
      })
    })
    const d = await r.json()
    if (!r.ok) {
      const err = new Error(d.error || 'Error al guardar')
      err.status = r.status
      throw err
    }
    _asistenciaCambios = false

    const banner = document.getElementById('asis-banner')
    const res    = document.getElementById('resultado')

    if (definitivo) {
      _asistenciaGuardada = true
      if (typeof detener === 'function') detener()
      const btnIni = document.getElementById('btn-iniciar-rec')
      const btnDet = document.getElementById('btn-detener-rec')
      if (btnIni) btnIni.disabled = true
      if (btnDet) btnDet.style.display = 'none'
      if (btnBorrador)   { btnBorrador.style.display = 'none' }
      if (btnDefinitivo) { btnDefinitivo.innerHTML = '<i class="bi bi-lock-fill"></i> Registrada definitivamente'; btnDefinitivo.disabled = true }
      document.querySelectorAll('.btn-toggle-asis').forEach(b => b.disabled = true)
      if (banner) { banner.className = 'asis-banner'; banner.style.display = 'block'; banner.innerHTML = `<i class="bi bi-lock-fill"></i> Asistencia registrada definitivamente — ${presentes} presente${presentes !== 1 ? 's' : ''} · ${ausentes} ausente${ausentes !== 1 ? 's' : ''}` }
      if (res) res.innerHTML = '<span class="mensaje-ok"><i class="bi bi-lock-fill"></i> Asistencia registrada definitivamente</span>'
    } else {
      if (btnBorrador)   { btnBorrador.disabled = false;   btnBorrador.innerHTML = '<i class="im im-guardar" aria-hidden="true"></i> Guardar borrador' }
      if (btnDefinitivo) { btnDefinitivo.disabled = false; btnDefinitivo.innerHTML = '<i class="bi bi-lock-fill"></i> Registrar definitivamente' }
      if (banner) { banner.className = 'asis-banner'; banner.style.display = 'block'; banner.innerHTML = `<i class="im im-guardar" aria-hidden="true"></i> Borrador guardado — ${presentes} presente${presentes !== 1 ? 's' : ''} · ${ausentes} ausente${ausentes !== 1 ? 's' : ''} — <em>puedes seguir modificando</em>` }
      if (res) res.innerHTML = '<span class="mensaje-ok">Borrador guardado correctamente</span>'
    }

  } catch (e) {
    if (btnBorrador)   { btnBorrador.disabled = false;   btnBorrador.innerHTML = '<i class="im im-guardar" aria-hidden="true"></i> Guardar borrador' }
    if (btnDefinitivo) { btnDefinitivo.disabled = false; btnDefinitivo.innerHTML = '<i class="bi bi-lock-fill"></i> Registrar definitivamente' }
    sicafAviso(e.message, 'error')
    // 403 (fuera de horario) o 409 (ya definitiva): mostrar el estado real que tiene el servidor
    if (e.status === 403 || e.status === 409) cargarListaAsistencia(true)
  }
}

/* ══════════════════════════════════════════════════════════════════
   MÓDULO: NOTAS / CALIFICACIONES
══════════════════════════════════════════════════════════════════ */
let listaPeriodos = [], listaEvaluaciones = []

function mostrarNotasTab(tab) {
  // Profesores no gestionan períodos; redirigir a evaluaciones
  if (tab === 'periodos' && rolUsuario === 'profesor') tab = 'evaluaciones'
  ;['periodos','evaluaciones','calificaciones'].forEach(t => {
    document.getElementById(`nsec-${t}`).style.display = t === tab ? '' : 'none'
    const btn = document.getElementById(`ntab-${t}`)
    if (btn) {
      // Preserve solo-admin and other classes; only toggle active state
      btn.classList.toggle('btn-primary',   t === tab)
      btn.classList.toggle('btn-secondary', t !== tab)
      btn.style.fontSize = '.88em'
    }
  })
  if (tab === 'periodos')       cargarTablaPeriodos()
  if (tab === 'evaluaciones')   cargarEvaluaciones()
  if (tab === 'calificaciones') prepararSelectorEvaluaciones()
}

async function cargarTablaNotas() {
  mostrarNotasTab(rolUsuario === 'profesor' ? 'evaluaciones' : 'periodos')
}

// ── PERÍODOS ────────────────────────────────────────────
async function cargarTablaPeriodos() {
  const tbody = document.getElementById('tbodyPeriodos')
  tbody.innerHTML = '<tr><td colspan="6">Cargando...</td></tr>'
  try {
    listaPeriodos = await apiGet(`${API1}/periodos`)
    tbody.innerHTML = ''
    if (!listaPeriodos.length) {
      tbody.innerHTML = sicafVacioFila(6, { icono: 'calendario', titulo: 'Aún no hay períodos académicos',
        texto: 'Crea el primer semestre o trimestre para empezar a registrar notas.', accion: { texto: 'Crear el primero', onclick: "abrirModalNotas('periodo')" } }); return
    }
    listaPeriodos.forEach(p => {
      const tr = document.createElement('tr')
      const badge = p.activo
        ? '<span style="background:#dcfce7;color:#166534;padding:2px 8px;border-radius:10px;font-size:.78em;font-weight:600">Activo</span>'
        : '<span style="background:#f3f4f6;color:#6b7280;padding:2px 8px;border-radius:10px;font-size:.78em">Inactivo</span>'
      tr.innerHTML = `
        <td>${p.id}</td>
        <td><strong>${p.nombre}</strong></td>
        <td>${fechaDia(p.fecha_inicio)}</td>
        <td>${fechaDia(p.fecha_fin)}</td>
        <td>${badge}</td>
        <td>
          <button class="btn-sm btn-edit" onclick="editarPeriodo(${p.id})" title="Editar"><i class="bi bi-pencil-fill"></i></button>
          <button class="btn-sm btn-delete" onclick="eliminarPeriodo(${p.id},${_arg(p.nombre)})" title="Eliminar"><i class="bi bi-trash3-fill"></i></button>
        </td>`
      tbody.appendChild(tr)
    })
    // Actualizar filtro de evaluaciones
    const filtro = document.getElementById('filtro-periodo-eval')
    if (filtro) {
      const cur = filtro.value
      filtro.innerHTML = '<option value="">Todos los períodos</option>' +
        listaPeriodos.map(p=>`<option value="${p.id}" ${p.activo?'selected':''}>${p.nombre}</option>`).join('')
      if (cur) filtro.value = cur
    }
  } catch(err) {
    tbody.innerHTML = `<tr><td colspan="6" class="mensaje-err">Error: ${err.message}</td></tr>`
  }
}

async function editarPeriodo(id) {
  const p = listaPeriodos.find(x=>x.id===id)
  if (p) await abrirModalNotas('periodo', p)
}

async function eliminarPeriodo(id, nombre) {
  if (!await sicafConfirmar(`¿Eliminar el período "${nombre}"?\n\nSe eliminarán también todas sus evaluaciones y las notas ingresadas. (No se puede deshacer)`)) return
  const { ok, data } = await apiDelete(`${API1}/periodos/${id}`)
  document.getElementById('msg-periodos').innerHTML = ok
    ? `<span class="mensaje-ok">${data.mensaje}</span>`
    : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaPeriodos()
}

// ── EVALUACIONES ────────────────────────────────────────
async function cargarEvaluaciones() {
  const tbody = document.getElementById('tbodyEvaluaciones')
  tbody.innerHTML = '<tr><td colspan="8">Cargando...</td></tr>'
  const payload    = decodificarToken(token)
  const esProfesor = rolUsuario === 'profesor'
  try {
    // Poblar filtro de períodos si aún no está cargado (caso: profesor salta tab periodos)
    if (!listaPeriodos.length) {
      listaPeriodos = await apiGet(`${API1}/periodos`).catch(() => [])
      const filtro = document.getElementById('filtro-periodo-eval')
      if (filtro && listaPeriodos.length) {
        filtro.innerHTML = '<option value="">Todos los períodos</option>' +
          listaPeriodos.map(p=>`<option value="${p.id}" ${p.activo?'selected':''}>${p.nombre}</option>`).join('')
      }
    }
    const periodoId = document.getElementById('filtro-periodo-eval')?.value
    const params = []
    if (periodoId) params.push(`id_periodo=${periodoId}`)
    if (esProfesor && payload?.id_profesor) params.push(`id_profesor=${payload.id_profesor}`)
    const url = `${API1}/evaluaciones${params.length ? '?'+params.join('&') : ''}`
    listaEvaluaciones = await apiGet(url)
    tbody.innerHTML = ''
    if (!listaEvaluaciones.length) {
      tbody.innerHTML = sicafVacioFila(8, { icono: 'nota', titulo: 'No hay evaluaciones en este período',
        texto: 'Crea una evaluación para registrar las notas del curso.', accion: (rolUsuario === 'admin' ? { texto: 'Crear la primera', onclick: "abrirModalNotas('evaluacion')" } : null) }); return
    }
    const tipoColor = { prueba:'#dbeafe', trabajo:'#fef3c7', control:'#f0fdf4', examen:'#fce7f3' }
    listaEvaluaciones.forEach(e => {
      const tr = document.createElement('tr')
      const tipo = e.tipo_evaluacion || '—'
      tr.innerHTML = `
        <td>${e.id}</td>
        <td><strong>${e.nombre}</strong></td>
        <td><span style="background:${tipoColor[tipo]||'#f3f4f6'};padding:2px 8px;border-radius:10px;font-size:.8em">${tipo}</span></td>
        <td>${e.asignatura}</td>
        <td>${fechaDia(e.fecha)}</td>
        <td>${e.porcentaje ? e.porcentaje+'%' : '—'}</td>
        <td>${e.periodo}</td>
        <td>
          <button class="btn-sm btn-info" onclick="irIngresarNotas(${e.id})" title="Ingresar notas"><i class="bi bi-clipboard-check-fill"></i></button>
          ${!esProfesor ? `
          <button class="btn-sm btn-edit" onclick="editarEvaluacion(${e.id})" title="Editar"><i class="bi bi-pencil-fill"></i></button>
          <button class="btn-sm btn-delete" onclick="eliminarEvaluacion(${e.id},${_arg(e.nombre)})" title="Eliminar"><i class="bi bi-trash3-fill"></i></button>` : ''}
        </td>`
      tbody.appendChild(tr)
    })
  } catch(err) {
    tbody.innerHTML = `<tr><td colspan="8" class="mensaje-err">Error: ${err.message}</td></tr>`
  }
}

async function editarEvaluacion(id) {
  const e = listaEvaluaciones.find(x=>x.id===id)
  if (e) await abrirModalNotas('evaluacion', e)
}

async function eliminarEvaluacion(id, nombre) {
  if (!await sicafConfirmar(`¿Eliminar la evaluación "${nombre}"?\nSe eliminarán también las notas ingresadas.`)) return
  const { ok, data } = await apiDelete(`${API1}/evaluaciones/${id}`)
  document.getElementById('msg-evaluaciones').innerHTML = ok
    ? `<span class="mensaje-ok">${data.mensaje}</span>`
    : `<span class="mensaje-err">${data.error}</span>`
  cargarEvaluaciones()
}

function irIngresarNotas(idEval) {
  mostrarNotasTab('calificaciones')
  const sel = document.getElementById('cal-id-evaluacion')
  if (sel) { sel.value = idEval; cargarCalificaciones() }
}

async function prepararSelectorEvaluaciones() {
  if (!listaEvaluaciones.length) {
    const payload    = decodificarToken(token)
    const esProfesor = rolUsuario === 'profesor'
    const extra      = esProfesor && payload?.id_profesor ? `?id_profesor=${payload.id_profesor}` : ''
    listaEvaluaciones = await apiGet(`${API1}/evaluaciones${extra}`)
  }
  const sel = document.getElementById('cal-id-evaluacion')
  if (sel && sel.options.length <= 1) {
    sel.innerHTML = '<option value="">— Selecciona evaluación —</option>' +
      listaEvaluaciones.map(e =>
        `<option value="${e.id}">${e.asignatura} — ${e.nombre} (${e.tipo_evaluacion||'—'}) — ${fechaDia(e.fecha)}</option>`
      ).join('')
  }
}

let _calEvaluacion = null   // evaluación cuyo selector de curso está en pantalla

async function cargarCalificaciones() {
  const idEval = document.getElementById('cal-id-evaluacion')?.value
  const el     = document.getElementById('resultado-calificaciones')
  if (!idEval) { el.innerHTML=''; _calEvaluacion = null; return }
  // El curso elegido solo vale para la misma evaluación (al cambiarla se parte por su primer curso)
  const idCurso = _calEvaluacion === idEval ? document.getElementById('cal-id-curso')?.value : ''
  el.innerHTML = '<p style="color:gray;font-size:.88em"><i class="im im-espera" aria-hidden="true"></i> Cargando alumnos...</p>'
  try {
    const data = await apiGet(`${API1}/evaluaciones/${idEval}/calificaciones${idCurso ? `?id_curso=${idCurso}` : ''}`)
    _calEvaluacion = idEval
    if (!data.cursos?.length) {
      el.innerHTML = sicafVacio({ icono: 'cursos', titulo: 'Sin cursos para esta evaluación',
        texto: rolUsuario === 'admin' ? 'La asignatura no tiene horarios en ningún curso activo.' : 'No dictas esta asignatura en ningún curso activo.',
        compacto: true }); return
    }
    const ev = data.evaluacion
    const selectorCurso = data.cursos.length > 1
      ? `<label style="display:flex;gap:8px;align-items:center;margin-bottom:10px;font-size:.88em">Curso
           <select id="cal-id-curso" onchange="cargarCalificaciones()" style="max-width:200px">
             ${data.cursos.map(c => `<option value="${c.id}"${c.id === ev.id_curso ? ' selected' : ''}>${_escHtml(c.nombre)}</option>`).join('')}
           </select></label>`
      : ''
    if (!data.calificaciones?.length) {
      el.innerHTML = selectorCurso + sicafVacio({ icono: 'alumnos', titulo: 'Curso sin alumnos', texto: `El curso ${_escHtml(ev.curso || '')} no tiene alumnos activos.`, compacto: true }); return
    }
    let html = selectorCurso + `<div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:7px;padding:10px 14px;margin-bottom:12px;font-size:.85em;color:#0369a1">
      <i class="im im-portapapeles" aria-hidden="true"></i> <strong>${ev.asignatura}</strong> · ${_escHtml(ev.curso || '')} — ${ev.nombre} (${ev.tipo_evaluacion||'—'})
      ${ev.porcentaje?` — Ponderación: ${ev.porcentaje}%`:''} — ${fechaDia(ev.fecha)}
    </div>
    <div style="max-height:420px;overflow-y:auto;border-radius:6px;border:1px solid #e5e7eb;margin-bottom:12px">
    <table style="width:100%;border-collapse:collapse;font-size:.88em">
    <thead><tr>
      <th style="background:#1e40af;color:#fff;padding:7px 12px;text-align:left">Alumno</th>
      <th style="background:#1e40af;color:#fff;padding:7px;text-align:center">Nota (1.0–7.0)</th>
    </tr></thead><tbody>`
    data.calificaciones.forEach((c,i) => {
      const bg = i%2===0?'#f9f9f9':'#fff'
      const notaVal = c.nota !== null ? c.nota : ''
      const notaColor = !notaVal ? '#999' : parseFloat(notaVal) >= 4.0 ? '#166534' : '#dc2626'
      html += `<tr style="background:${bg}">
        <td style="padding:7px 12px">${c.nombre} ${c.apellido_paterno} ${c.apellido_materno||''}</td>
        <td style="padding:7px;text-align:center">
          <input type="number" min="1.0" max="7.0" step="0.1"
                 id="nota-${c.id_alumno}" value="${notaVal}"
                 data-id="${c.id_alumno}"
                 oninput="colorearNota(this)"
                 style="width:70px;text-align:center;padding:4px;border-radius:4px;
                        border:1px solid #d1d5db;color:${notaColor};font-weight:600" />
        </td>
      </tr>`
    })
    html += `</tbody></table></div>
    <div style="display:flex;gap:8px;align-items:center">
      <button class="btn-primary" onclick="guardarCalificaciones('${idEval}')" style="font-size:.88em"><i class="bi bi-floppy-fill"></i> Guardar notas</button>
      <button class="btn-secondary" onclick="limpiarNotas()" style="font-size:.8em"><i class="bi bi-trash3"></i> Limpiar</button>
    </div>
    <div id="msg-calificaciones" style="margin-top:8px"></div>`
    el.innerHTML = html
  } catch(err) {
    el.innerHTML = `<p class="mensaje-err">Error: ${err.message}</p>`
  }
}

function colorearNota(input) {
  const v = parseFloat(input.value)
  input.style.color = isNaN(v) ? '#999' : v >= 4.0 ? '#166534' : '#dc2626'
}

function limpiarNotas() {
  document.querySelectorAll('[id^="nota-"]').forEach(i => { i.value=''; i.style.color='#999' })
}

async function guardarCalificaciones(idEval) {
  const inputs = document.querySelectorAll('[id^="nota-"]')
  const calificaciones = Array.from(inputs).map(i => ({
    id_alumno: parseInt(i.dataset.id),
    nota: i.value === '' ? null : parseFloat(i.value)
  }))
  const { ok, data } = await apiPost(`${API1}/evaluaciones/${idEval}/calificaciones`, { calificaciones })
  document.getElementById('msg-calificaciones').innerHTML = ok
    ? `<span class="mensaje-ok">${data.mensaje}</span>`
    : `<span class="mensaje-err">${data.error}</span>`
}

/* ══════════════════════════════════════════════════════════════════
   MODAL NOTAS (períodos y evaluaciones usan su propio modal ligero)
══════════════════════════════════════════════════════════════════ */
let notasModalTipo = null, notasModalId = null

async function abrirModalNotas(tipo, d = null) {
  notasModalTipo = tipo
  notasModalId   = d?.id || null
  const overlay  = document.getElementById('modal-overlay')
  const box      = document.getElementById('modal-box')

  if (!listaPeriodos.length) listaPeriodos = await apiGet(`${API1}/periodos`)
  if (tipo === 'evaluacion' && !listaAsignaturas.length)
    listaAsignaturas = (await apiGet(`${API1}/asignaturas`)).filter(a => a.activo)

  const v = (k) => d?.[k] ?? ''
  let titulo = '', formHtml = ''

  if (tipo === 'periodo') {
    titulo = d ? 'Editar Período' : 'Nuevo Período Académico'
    formHtml = `
      <div class="form-group"><label>Nombre * <small style="color:#888">Ej: 1er Semestre 2025</small></label>
        <input type="text" id="fn-nombre" value="${v('nombre')}" placeholder="1er Semestre 2025" /></div>
      <div style="display:flex;gap:12px">
        <div class="form-group" style="flex:1"><label>Fecha inicio *</label>
          <input type="date" id="fn-fecha_inicio" value="${v('fecha_inicio')?.slice(0,10)||''}" /></div>
        <div class="form-group" style="flex:1"><label>Fecha fin *</label>
          <input type="date" id="fn-fecha_fin" value="${v('fecha_fin')?.slice(0,10)||''}" /></div>
      </div>
      <div class="form-group"><label>
        <input type="checkbox" id="fn-activo" ${v('activo')?'checked':''} style="margin-right:6px" />
        Período activo (desactiva los demás)
      </label></div>`
  }

  if (tipo === 'evaluacion') {
    titulo = d ? 'Editar Evaluación' : 'Nueva Evaluación'
    const opsAsigs = listaAsignaturas.map(a =>
      `<option value="${a.id}" ${v('id_asignatura')==a.id?'selected':''}>${a.nombre}${a.codigo?' ('+a.codigo+')':''}</option>`
    ).join('')
    const opsPeriodos = listaPeriodos.map(p =>
      `<option value="${p.id}" ${v('id_periodo')==p.id?'selected':''}>${p.nombre}</option>`
    ).join('')
    formHtml = `
      <div class="form-group"><label>Nombre *</label>
        <input type="text" id="fn-nombre" value="${v('nombre')}" placeholder="Prueba 1" /></div>
      <div style="display:flex;gap:12px">
        <div class="form-group" style="flex:1"><label>Tipo *</label>
          <select id="fn-tipo">
            <option value="">— Tipo —</option>
            ${['prueba','trabajo','control','examen'].map(t=>`<option value="${t}" ${v('tipo_evaluacion')===t?'selected':''}>${t}</option>`).join('')}
          </select></div>
        <div class="form-group" style="flex:1"><label>Fecha *</label>
          <input type="date" id="fn-fecha" value="${v('fecha')?.slice(0,10)||''}" /></div>
      </div>
      <div class="form-group"><label>Asignatura *</label>
        <select id="fn-id_asignatura"><option value="">— Selecciona —</option>${opsAsigs}</select></div>
      <div class="form-group"><label>Período *</label>
        <select id="fn-id_periodo"><option value="">— Selecciona —</option>${opsPeriodos}</select></div>
      <div class="form-group"><label>Ponderación % <small style="color:#888">Opcional (0–100)</small></label>
        <input type="number" id="fn-porcentaje" value="${v('porcentaje')}" min="1" max="100" placeholder="20" /></div>`
  }

  box.innerHTML = `
    <div class="modal-header"><h3>${titulo}</h3>
      <button onclick="cerrarModal()" style="background:none;border:none;font-size:1.4em;cursor:pointer;color:#999"><i class="im im-cerrar" aria-hidden="true"></i></button>
    </div>
    <div class="modal-body">${formHtml}</div>
    <div class="modal-footer">
      <div id="msg-modal-notas"></div>
      <div class="form-actions">
        <button class="btn-secondary" onclick="cerrarModal()">Cancelar</button>
        <button class="btn-primary" onclick="guardarModalNotas()"><i class="bi bi-floppy-fill"></i> Guardar</button>
      </div>
    </div>`
  overlay.style.display = 'block'
}

async function guardarModalNotas() {
  const msg = document.getElementById('msg-modal-notas')
  let body = {}, url = '', method = 'POST'

  if (notasModalTipo === 'periodo') {
    const nombre = document.getElementById('fn-nombre')?.value.trim()
    const fi     = document.getElementById('fn-fecha_inicio')?.value
    const ff     = document.getElementById('fn-fecha_fin')?.value
    const activo = document.getElementById('fn-activo')?.checked
    if (!nombre) { msg.innerHTML='<span class="mensaje-aviso">El nombre es obligatorio</span>'; return }
    if (!fi || !ff) { msg.innerHTML='<span class="mensaje-aviso">Las fechas son obligatorias</span>'; return }
    body = { nombre, fecha_inicio: fi, fecha_fin: ff, activo }
    url  = notasModalId ? `${API1}/periodos/${notasModalId}` : `${API1}/periodos`
    method = notasModalId ? 'PUT' : 'POST'
  }

  if (notasModalTipo === 'evaluacion') {
    const nombre = document.getElementById('fn-nombre')?.value.trim()
    const tipo   = document.getElementById('fn-tipo')?.value
    const fecha  = document.getElementById('fn-fecha')?.value
    const asig   = document.getElementById('fn-id_asignatura')?.value
    const per    = document.getElementById('fn-id_periodo')?.value
    const pct    = document.getElementById('fn-porcentaje')?.value
    if (!nombre) { msg.innerHTML='<span class="mensaje-aviso">El nombre es obligatorio</span>'; return }
    if (!asig)   { msg.innerHTML='<span class="mensaje-aviso">Selecciona la asignatura</span>'; return }
    if (!per)    { msg.innerHTML='<span class="mensaje-aviso">Selecciona el período</span>'; return }
    if (!fecha)  { msg.innerHTML='<span class="mensaje-aviso">La fecha es obligatoria</span>'; return }
    body = { nombre, fecha, id_asignatura: parseInt(asig), id_periodo: parseInt(per),
             tipo_evaluacion: tipo||null, porcentaje: pct ? parseFloat(pct) : null }
    url  = notasModalId ? `${API1}/evaluaciones/${notasModalId}` : `${API1}/evaluaciones`
    method = notasModalId ? 'PUT' : 'POST'
  }

  msg.innerHTML = '<span style="color:gray;font-size:.85em"><i class="im im-espera" aria-hidden="true"></i> Guardando...</span>'
  const { ok, data } = method === 'PUT'
    ? await apiPut(url, body)
    : await apiPost(url, body)
  if (ok) {
    msg.innerHTML = '<span class="mensaje-ok">Guardado</span>'
    setTimeout(() => {
      cerrarModal()
      if (notasModalTipo === 'periodo')     cargarTablaPeriodos()
      if (notasModalTipo === 'evaluacion')  cargarEvaluaciones()
    }, 700)
  } else {
    msg.innerHTML = `<span class="mensaje-err">${data.error}</span>`
  }
}

/* ══════════════════════════════════════════════════════════════════
   MÓDULO: APODERADOS
══════════════════════════════════════════════════════════════════ */
let _apodAlumnosSel = []        // alumnos elegidos en el modal de apoderado
let _apodFiltro      = 'todos'   // 'todos' | 'sin' | 'con'

// RUT sin puntos, guión ni espacios, en minúscula (para comparar "12.345.678-9" con "123456789")
const _rutPlano = r => String(r || '').replace(/[^0-9kK]/g, '').toLowerCase()

function _buscarAlumnoApod(texto) {
  const res = document.getElementById('apod-alumnos-res')
  const q = texto.trim().toLowerCase()
  const qRut = _rutPlano(q)
  if (q.length < 2) { res.style.display = 'none'; return }
  const elegidos = new Set(_apodAlumnosSel.map(a => a.id))
  const matches = listaAlumnos.filter(a => !elegidos.has(a.id) && (
    (qRut.length >= 2 && _rutPlano(a.rut).includes(qRut)) ||
    `${a.nombre} ${a.apellido_paterno} ${a.apellido_materno || ''}`.toLowerCase().includes(q)
  )).slice(0, 8)
  res.innerHTML = matches.length
    ? matches.map(a => `
        <div onclick="_agregarAlumnoApod(${a.id})" style="padding:8px 12px;cursor:pointer;border-bottom:1px solid #f1f5f9"
             onmouseover="this.style.background='#f5f3ff'" onmouseout="this.style.background=''">
          <strong>${_escHtml(a.rut)}</strong> · ${_escHtml(a.nombre)} ${_escHtml(a.apellido_paterno)}
          <span style="color:#888;font-size:.85em">— ${_escHtml(a.curso || 'Sin curso')}</span>
        </div>`).join('')
    : `<div style="padding:8px 12px;color:#888">${_apodAlumnosSel.length ? 'No hay más alumnos activos que coincidan (los ya agregados no se repiten)' : 'No se encontró ningún alumno activo'}</div>`
  res.style.display = 'block'
}

function _agregarAlumnoApod(id) {
  const a = listaAlumnos.find(x => x.id === id)
  if (!a || _apodAlumnosSel.some(x => x.id === id)) return
  _apodAlumnosSel.push({ id: a.id, rut: a.rut, nombre: `${a.nombre} ${a.apellido_paterno}`, curso: a.curso })
  const input = document.getElementById('f-buscar-alumno')
  input.value = ''
  document.getElementById('apod-alumnos-res').style.display = 'none'
  _renderAlumnosApod()
  input.focus()
}

function _quitarAlumnoApod(id) {
  _apodAlumnosSel = _apodAlumnosSel.filter(a => a.id !== id)
  _renderAlumnosApod()
}

function _renderAlumnosApod() {
  const cont = document.getElementById('apod-alumnos-sel')
  if (!cont) return
  cont.innerHTML = _apodAlumnosSel.length
    ? _apodAlumnosSel.map(a => `
        <span style="display:inline-flex;align-items:center;gap:6px;background:#ede9fe;color:#5b21b6;
                     padding:4px 6px 4px 10px;border-radius:14px;font-size:.85em">
          ${_escHtml(a.nombre)} <small style="opacity:.75">${_escHtml(a.rut)}${a.curso ? ' · ' + _escHtml(a.curso) : ''}</small>
          <button type="button" onclick="_quitarAlumnoApod(${a.id})" title="Quitar"
                  style="border:none;background:#ddd6fe;color:#5b21b6;border-radius:50%;width:18px;height:18px;
                         line-height:18px;padding:0;cursor:pointer;font-size:.8em;display:inline-flex;align-items:center;justify-content:center" aria-label="Quitar alumno"><i class="im im-cerrar" aria-hidden="true"></i></button>
        </span>`).join('')
    : '<span style="color:#b45309;font-size:.85em"><i class="im im-alerta" aria-hidden="true"></i> Sin alumno vinculado</span>'
}

function _filtrarApoderados(filtro) {
  if (filtro) _apodFiltro = filtro
  const q = (document.getElementById('buscar-apoderados')?.value || '').toLowerCase().trim()
  Array.from(document.getElementById('tbodyApoderados').rows).forEach(tr => {
    const v = tr.dataset.vinculado
    if (v === undefined) return   // filas de mensaje (cargando / vacío)
    const okFiltro = _apodFiltro === 'todos' || (_apodFiltro === 'sin' ? v === '0' : v === '1')
    tr.style.display = okFiltro && (!q || tr.textContent.toLowerCase().includes(q)) ? '' : 'none'
  })
  document.querySelectorAll('#apod-filtros button').forEach(b => {
    const activo = b.dataset.filtro === _apodFiltro
    b.style.background = activo ? '#7c3aed' : '#fff'
    b.style.color      = activo ? '#fff'    : '#374151'
  })
}

async function cargarTablaApoderados() {
  const tbody = document.getElementById('tbodyApoderados')
  const resumen = document.getElementById('apod-resumen')
  tbody.innerHTML = '<tr><td colspan="8">Cargando...</td></tr>'
  try {
    const [apods, alumnos] = await Promise.all([
      apiGet(`${API1}/apoderados`),
      apiGet(`${API1}/alumnos`).catch(() => [])
    ])

    // ── Resumen: apoderados sin alumno y alumnos sin apoderado ──
    const sinVincular = apods.filter(ap => !ap.alumnos.length).length
    const alConApod   = new Set(apods.filter(ap => ap.activo).flatMap(ap => ap.alumnos.map(a => a.id)))
    const alSinApod   = alumnos.filter(a => a.activo && !alConApod.has(a.id))
    if (resumen) {
      const btn = (f, lbl) => `<button data-filtro="${f}" onclick="_filtrarApoderados('${f}')"
        style="border:1px solid #d1d5db;border-radius:16px;padding:4px 12px;font-size:.85em;cursor:pointer">${lbl}</button>`
      resumen.innerHTML = `
        <div id="apod-filtros" style="display:flex;gap:6px;flex-wrap:wrap">
          ${btn('todos', `Todos (${apods.length})`)}
          ${btn('sin',   `<i class="im im-alerta" aria-hidden="true"></i> Sin alumno vinculado (${sinVincular})`)}
          ${btn('con',   `Vinculados (${apods.length - sinVincular})`)}
        </div>
        ${alSinApod.length ? `
          <div title="${_escHtml(alSinApod.map(a => `${a.nombre} ${a.apellido_paterno} (${a.rut})`).join('\n'))}"
               style="font-size:.85em;color:#92400e;background:#fef3c7;border-radius:6px;padding:4px 10px;cursor:help">
            ${alSinApod.length} alumno(s) activo(s) sin apoderado — no podrán dar consentimiento biométrico
          </div>` : ''}`
    }

    tbody.innerHTML = ''
    if (!apods.length) {
      tbody.innerHTML = sicafVacioFila(8, { icono: 'apoderados', titulo: 'Aún no hay apoderados',
        texto: 'Registra a los apoderados y vincúlalos con sus alumnos.', accion: { texto: 'Crear el primero', onclick: "abrirModal('apoderado')" } }); return
    }
    apods.forEach(ap => {
      const tr = document.createElement('tr')
      tr.dataset.vinculado = ap.alumnos.length ? '1' : '0'
      const inactivo = !ap.activo
      if (inactivo) tr.style.cssText = 'background:#f9f0f0;color:#aaa'
      else if (!ap.alumnos.length) tr.style.cssText = 'background:#fffbeb'
      const celdaAlumnos = ap.alumnos.length
        ? ap.alumnos.map(a => `${_escHtml(a.nombre)} <span style="color:#888">(${_escHtml(a.curso || 'Sin curso')})</span>`).join('<br>')
        : '<span style="font-size:.85em;background:#fef3c7;color:#b45309;padding:2px 8px;border-radius:10px;white-space:nowrap"><i class="im im-alerta" aria-hidden="true"></i> Sin vincular</span>'
      tr.innerHTML = `
        <td>${ap.id}</td>
        <td>${ap.rut}</td>
        <td><strong>${ap.nombre}</strong>${inactivo?' <span style="font-size:.7em;background:#fee2e2;color:#dc2626;padding:1px 6px;border-radius:10px">Inactivo</span>':''}</td>
        <td>${ap.telefono||'—'}</td>
        <td>${ap.email||'—'}</td>
        <td>${ap.parentesco||'—'}</td>
        <td style="font-size:.83em">${celdaAlumnos}</td>
        <td>
          <button class="btn-sm btn-edit" onclick="editarApoderado(${ap.id})" title="Editar"><i class="bi bi-pencil-fill"></i></button>
          <button class="btn-sm btn-delete" onclick="eliminarApoderado(${ap.id},${_arg(ap.nombre)})" title="Eliminar"><i class="bi bi-trash3-fill"></i></button>
        </td>`
      tbody.appendChild(tr)
    })
    _filtrarApoderados()
  } catch(err) {
    tbody.innerHTML = `<tr><td colspan="8" class="mensaje-err">Error: ${err.message}</td></tr>`
  }
}

async function editarApoderado(id) {
  const apods = await apiGet(`${API1}/apoderados`)
  const ap = apods.find(x => x.id === id)
  if (ap) await abrirModal('apoderado', ap)
}

async function eliminarApoderado(id, nombre) {
  if (!await sicafConfirmar(`¿Eliminar al apoderado "${nombre}"?`)) return
  const { ok, data } = await apiDelete(`${API1}/apoderados/${id}`)
  document.getElementById('msg-apoderados').innerHTML = ok
    ? `<span class="mensaje-ok">${data.mensaje}</span>`
    : `<span class="mensaje-err">${data.error}</span>`
  cargarTablaApoderados()
}

/* ══════════════════════════════════════════════════════════════════
   MÓDULO: COMUNICADOS
══════════════════════════════════════════════════════════════════ */
async function cargarComunicados() {
  const el = document.getElementById('lista-comunicados')
  el.innerHTML = '<p style="color:gray;font-size:.88em"><i class="im im-espera" aria-hidden="true"></i> Cargando...</p>'
  try {
    const coms = await apiGet(`${API1}/comunicados`)
    if (!coms.length) {
      el.innerHTML = sicafVacio({ icono: 'comunicados', titulo: 'Aún no hay comunicados',
        texto: 'Publica avisos para profesores y apoderados del colegio.',
        accion: rolUsuario === 'admin' ? { texto: 'Publicar el primero', onclick: "abrirModal('comunicado')" } : null }); return
    }
    el.innerHTML = coms.map(c => `
      <div style="background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:16px;margin-bottom:10px;box-shadow:0 1px 3px #0001">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
          <div style="flex:1">
            <h3 style="margin:0 0 6px;color:#1e40af">${_escHtml(c.titulo)}</h3>
            <p style="margin:0;color:#374151;line-height:1.5;white-space:pre-wrap">${_escHtml(c.contenido)}</p>
          </div>
          <div style="text-align:right;flex-shrink:0">
            <div style="font-size:.78em;color:#9ca3af">${new Date(c.fecha_publicacion).toLocaleDateString('es-CL',{day:'2-digit',month:'short',year:'numeric'})}</div>
            <div style="font-size:.78em;color:#9ca3af">${c.autor_usuario?'<i class="im im-persona" aria-hidden="true"></i> '+c.autor_usuario:''}</div>
            ${rolUsuario==='admin'?`<div style="margin-top:6px;display:flex;gap:4px;justify-content:flex-end">
              <button class="btn-sm btn-edit" onclick="editarComunicado(${c.id})" title="Editar"><i class="bi bi-pencil-fill"></i></button>
              <button class="btn-sm btn-delete" onclick="eliminarComunicado(${c.id})" title="Eliminar"><i class="bi bi-trash3-fill"></i></button>
            </div>`:''}
          </div>
        </div>
      </div>`).join('')
  } catch(err) {
    el.innerHTML = `<p class="mensaje-err">Error: ${err.message}</p>`
  }
}

async function editarComunicado(id) {
  const coms = await apiGet(`${API1}/comunicados`)
  const c = coms.find(x=>x.id===id)
  if (c) await abrirModal('comunicado', c)
}

async function eliminarComunicado(id) {
  if (!await sicafConfirmar('¿Eliminar este comunicado?')) return
  const { ok, data } = await apiDelete(`${API1}/comunicados/${id}`)
  document.getElementById('msg-comunicados').innerHTML = ok
    ? `<span class="mensaje-ok">${data.mensaje}</span>`
    : `<span class="mensaje-err">${data.error}</span>`
  cargarComunicados()
}

/* ══════════════════════════════════════════════════════════════════
   MÓDULO: FICHA MÉDICA
══════════════════════════════════════════════════════════════════ */
let fichaAlumnoActual = null

async function verFichaMedica(idAlumno, nombreAlumno) {
  fichaAlumnoActual = { id: idAlumno, nombre: nombreAlumno }
  const overlay = document.getElementById('modal-overlay')
  const titulo  = document.getElementById('modal-titulo')
  const form    = document.getElementById('modal-form-container')
  const actions = document.querySelector('#modal-box .form-actions')
  const msg     = document.getElementById('modal-msg')

  titulo.textContent = `Ficha médica — ${nombreAlumno}`
  msg.innerHTML = ''
  form.innerHTML = '<p style="color:gray;font-size:.88em"><i class="im im-espera" aria-hidden="true"></i> Cargando...</p>'
  overlay.style.display = 'block'
  actions.innerHTML = `
    <button class="btn-secondary" onclick="cerrarModal()">Cerrar</button>
    <button class="btn-primary"   onclick="guardarFichaMedica()"><i class="bi bi-floppy-fill"></i> Guardar</button>`

  try {
    const f = await apiGet(`${API1}/ficha-medica/${idAlumno}`)
    const val = (campo) => f ? (f[campo] || '') : ''
    form.innerHTML = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div class="form-group"><label>Tipo de sangre</label>
          <select id="fm-tipo_sangre">
            ${['','A+','A-','B+','B-','AB+','AB-','O+','O-'].map(t =>
              `<option value="${t}" ${val('tipo_sangre')===t?'selected':''}>${t||'— Desconocido —'}</option>`).join('')}
          </select></div>
        <div class="form-group"><label>Seguro médico</label>
          <input type="text" id="fm-seguro_medico" value="${val('seguro_medico')}" placeholder="Ej: Fonasa B, Isapre Cruz Blanca" /></div>
      </div>
      <div class="form-group"><label>Alergias</label>
        <textarea id="fm-alergias" rows="2" placeholder="Ej: Polen, Penicilina..." style="width:100%;padding:7px;border:1px solid #ccc;border-radius:6px;resize:vertical">${val('alergias')}</textarea></div>
      <div class="form-group"><label>Condiciones crónicas</label>
        <textarea id="fm-condiciones_cronicas" rows="2" placeholder="Ej: Diabetes tipo 1, Asma..." style="width:100%;padding:7px;border:1px solid #ccc;border-radius:6px;resize:vertical">${val('condiciones_cronicas')}</textarea></div>
      <div class="form-group"><label>Medicamentos actuales</label>
        <textarea id="fm-medicamentos" rows="2" placeholder="Ej: Metformina 500mg, Salbutamol..." style="width:100%;padding:7px;border:1px solid #ccc;border-radius:6px;resize:vertical">${val('medicamentos')}</textarea></div>
      <div class="form-group"><label>Observaciones adicionales</label>
        <textarea id="fm-observaciones" rows="3" placeholder="Notas generales de salud..." style="width:100%;padding:7px;border:1px solid #ccc;border-radius:6px;resize:vertical">${val('observaciones')}</textarea></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div class="form-group"><label>Nombre contacto emergencia</label>
          <input type="text" id="fm-contacto_emergencia_nombre" value="${val('contacto_emergencia_nombre')}" placeholder="María González" /></div>
        <div class="form-group"><label>Teléfono emergencia</label>
          <input type="text" id="fm-contacto_emergencia_telefono" value="${val('contacto_emergencia_telefono')}" placeholder="912345678" maxlength="15" /></div>
      </div>`
  } catch(err) {
    form.innerHTML = `<p class="mensaje-err">Error al cargar: ${err.message}</p>`
  }
}

async function guardarFichaMedica() {
  if (!fichaAlumnoActual) return
  const msg  = document.getElementById('modal-msg')
  const leer = id => document.getElementById(id)?.value?.trim() || null
  const body = {
    id_alumno:                    fichaAlumnoActual.id,
    tipo_sangre:                  leer('fm-tipo_sangre') || null,
    alergias:                     leer('fm-alergias'),
    condiciones_cronicas:         leer('fm-condiciones_cronicas'),
    medicamentos:                 leer('fm-medicamentos'),
    observaciones:                leer('fm-observaciones'),
    seguro_medico:                leer('fm-seguro_medico'),
    contacto_emergencia_nombre:   leer('fm-contacto_emergencia_nombre'),
    contacto_emergencia_telefono: leer('fm-contacto_emergencia_telefono')
  }
  const { ok, data } = await apiPut(`${API1}/ficha-medica/${fichaAlumnoActual.id}`, body)
  if (ok) {
    msg.innerHTML = '<span class="mensaje-ok">Ficha médica guardada correctamente</span>'
    setTimeout(() => cerrarModal(), 1200)
  } else {
    msg.innerHTML = `<span class="mensaje-err">${data.error}</span>`
  }
}

/* ══════════════════════════════════════════════════════════════════
   MÓDULO: JUSTIFICACIONES
══════════════════════════════════════════════════════════════════ */

async function cargarJustificaciones() {
  const el     = document.getElementById('tabla-justificaciones')
  const estado = document.getElementById('filtro-estado-just')?.value || ''
  el.innerHTML = '<p style="color:gray;font-size:.88em"><i class="im im-espera" aria-hidden="true"></i> Cargando...</p>'
  try {
    const url  = `${API2}/asistencia/justificaciones${estado ? '?estado=' + estado : ''}`
    const data = await apiGet(url)
    if (!data.length) {
      el.innerHTML = estado === 'pendiente'
        ? sicafVacio({ icono: 'doble-check', titulo: 'Todo revisado', texto: 'No hay justificaciones pendientes por revisar.' })
        : sicafVacio({ icono: 'justificacion', titulo: 'Sin justificaciones', texto: 'No hay justificaciones con este filtro.' })
      return
    }
    const colorEstado = { pendiente:'#fef3c7', aprobada:'#dcfce7', rechazada:'#fee2e2' }
    const textoEstado = { pendiente:'#92400e', aprobada:'#166534', rechazada:'#7f1d1d' }
    const labelEstado = { pendiente:'<i class="im im-espera" aria-hidden="true"></i> Pendiente', aprobada:'<i class="im im-ok" aria-hidden="true"></i> Aprobada', rechazada:'<i class="im im-error" aria-hidden="true"></i> Rechazada' }
    el.innerHTML = `<div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:.85em">
        <thead><tr style="background:#1e40af;color:#fff">
          <th style="padding:8px 10px;text-align:left">Fecha</th>
          <th style="padding:8px 10px;text-align:left">Alumno</th>
          <th style="padding:8px 10px;text-align:left">Curso</th>
          <th style="padding:8px 10px;text-align:left">Asignatura</th>
          <th style="padding:8px 10px;text-align:left">Motivo</th>
          <th style="padding:8px 10px;text-align:center">Estado</th>
          <th style="padding:8px 10px;text-align:center">Acciones</th>
        </tr></thead><tbody>` +
      data.map((j, i) => {
        const bg = i%2===0 ? '#fff' : '#f9fafb'
        const est = j.estado || 'pendiente'
        const acciones = est === 'pendiente' ? `
          <button class="btn-sm btn-ok" onclick="cambiarEstadoJustificacion(${j.id},'aprobada')"><i class="bi bi-check-circle-fill"></i> Aprobar</button>
          <button class="btn-sm btn-delete" onclick="cambiarEstadoJustificacion(${j.id},'rechazada')"><i class="bi bi-x-circle-fill"></i> Rechazar</button>`
          : `<button class="btn-sm btn-secondary" onclick="cambiarEstadoJustificacion(${j.id},'pendiente')"><i class="bi bi-arrow-counterclockwise"></i> Reabrir</button>`
        return `<tr style="background:${bg}">
          <td style="padding:7px 10px">${fechaDia(j.fecha)}<br>
            <span style="font-size:.78em;color:#6b7280">${j.hora_inicio?.slice(0,5)||''}–${j.hora_fin?.slice(0,5)||''}</span></td>
          <td style="padding:7px 10px"><strong>${j.alumno}</strong><br>
            <span style="font-size:.78em;color:#6b7280">${j.rut||''}</span></td>
          <td style="padding:7px 10px">${j.curso||'—'}</td>
          <td style="padding:7px 10px">${j.asignatura}</td>
          <td style="padding:7px 10px;max-width:200px;font-size:.83em">${_escHtml(j.motivo)}</td>
          <td style="padding:7px 10px;text-align:center">
            <span style="background:${colorEstado[est]};color:${textoEstado[est]};padding:2px 10px;border-radius:12px;font-size:.8em;font-weight:600">
              ${labelEstado[est]}</span></td>
          <td style="padding:7px 10px;text-align:center">${acciones}</td>
        </tr>`
      }).join('') +
      '</tbody></table></div>'
  } catch(err) {
    el.innerHTML = `<p class="mensaje-err">Error: ${err.message}</p>`
  }
}

async function cambiarEstadoJustificacion(id, estado) {
  const msg = document.getElementById('msg-justificaciones')
  const { ok, data } = await apiPut(`${API2}/asistencia/justificacion/${id}`, { estado })
  if (ok) {
    msg.innerHTML = `<span class="mensaje-ok">Justificación marcada como "${estado}"</span>`
    setTimeout(() => { msg.innerHTML = ''; cargarJustificaciones() }, 1500)
  } else {
    msg.innerHTML = `<span class="mensaje-err">${data.error}</span>`
  }
}

async function aprobarJustificacion(id) {
  if (!id) return
  await cambiarEstadoJustificacion(id, 'aprobada')
}

// Abre el modal CRUD reutilizando el overlay para ingresar una justificación
function abrirJustificar(idDetalle, nombreAlumno, fecha, asignatura) {
  const overlay = document.getElementById('modal-overlay')
  const titulo  = document.getElementById('modal-titulo')
  const form    = document.getElementById('modal-form-container')
  const actions = document.querySelector('#modal-box .form-actions')
  const msg     = document.getElementById('modal-msg')
  titulo.textContent = `Justificar ausencia — ${nombreAlumno}`
  msg.innerHTML = ''
  form.innerHTML = `
    <div style="background:#fef9c3;border:1px solid #fde047;border-radius:6px;padding:9px 13px;font-size:.85em;color:#713f12;margin-bottom:12px">
      <i class="im im-calendario" aria-hidden="true"></i> ${fecha} &nbsp;|&nbsp; <i class="im im-libro" aria-hidden="true"></i> ${asignatura}
    </div>
    <div class="form-group"><label>Motivo de la justificación *</label>
      <select id="just-tipo" onchange="document.getElementById('just-motivo').value=this.value"
              style="width:100%;padding:8px;border:1px solid #ccc;border-radius:6px;margin-bottom:8px">
        <option value="">— Selecciona un tipo —</option>
        <option value="Licencia médica">Licencia médica</option>
        <option value="Control médico">Control médico</option>
        <option value="Enfermedad sin licencia">Enfermedad sin licencia</option>
        <option value="Actividad deportiva oficial">Actividad deportiva oficial</option>
        <option value="Actividad cultural oficial">Actividad cultural oficial</option>
        <option value="Motivo familiar">Motivo familiar</option>
        <option value="Otro">Otro</option>
      </select>
      <textarea id="just-motivo" rows="3" placeholder="Describe o detalla el motivo..."
                style="width:100%;padding:8px;border:1px solid #ccc;border-radius:6px;resize:vertical;font-size:.9em"></textarea>
    </div>`
  actions.innerHTML = `
    <button class="btn-secondary" onclick="cerrarModal()">Cancelar</button>
    <button class="btn-primary"   onclick="guardarJustificacion(${idDetalle})"><i class="bi bi-floppy-fill"></i> Guardar justificación</button>`
  overlay.style.display = 'block'
}

async function guardarJustificacion(idDetalle) {
  const motivo = document.getElementById('just-motivo')?.value.trim()
  const msg    = document.getElementById('modal-msg')
  if (!motivo) { msg.innerHTML = '<span class="mensaje-aviso">El motivo es obligatorio</span>'; return }
  const { ok, data } = await apiPost(`${API2}/asistencia/justificar`,
    { id_asistencia_detalle: idDetalle, motivo })
  if (ok) {
    msg.innerHTML = '<span class="mensaje-ok">Justificación registrada</span>'
    setTimeout(() => {
      cerrarModal()
      // Refrescar el reporte del alumno actual
      if (alumnoReporteActual) seleccionarAlumnoReporte(alumnoReporteActual.id, alumnoReporteActual.nombre)
    }, 1000)
  } else {
    msg.innerHTML = `<span class="mensaje-err">${data.error}</span>`
  }
}

/* ══════════════════════════════════════════════════════════════════
   MÓDULO: CONFIGURACIÓN DEL SISTEMA
══════════════════════════════════════════════════════════════════ */

let _parametrosCache = []

/* ── FERIADOS Y DÍAS NO LECTIVOS (CU009) ───────────────────────── */
async function cargarFeriados() {
  const sel = document.getElementById('fer-anio')
  const lista = document.getElementById('lista-feriados')
  if (!sel || !lista) return
  if (!sel.options.length) {
    const actual = new Date().getFullYear()
    sel.innerHTML = [actual - 1, actual, actual + 1].map(a => `<option value="${a}" ${a === actual ? 'selected' : ''}>${a}</option>`).join('')
  }
  lista.innerHTML = '<p style="color:gray;font-size:.88em">Cargando...</p>'
  const datos = await apiGet(`${API1}/feriados?anio=${sel.value}`)
  if (!Array.isArray(datos) || !datos.length) {
    lista.innerHTML = sicafVacio({ icono: 'calendario', titulo: 'Sin feriados registrados', texto: `No hay feriados ni días no lectivos para ${sel.value}.`, compacto: true })
    return
  }
  const TIPO = { nacional: 'Nacional', institucional: 'Institucional', vacaciones: 'Vacaciones' }
  const DIA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
  lista.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Día</th><th>Descripción</th><th>Tipo</th><th>Acciones</th></tr></thead><tbody>
    ${datos.map(f => {
      const iso = String(f.fecha).slice(0, 10)
      const dia = DIA[new Date(iso + 'T12:00:00').getDay()]
      return `<tr><td>${fechaDia(iso)}</td><td>${dia}</td><td>${_escHtml(f.descripcion)}</td><td>${TIPO[f.tipo] || _escHtml(f.tipo || '—')}</td>
        <td><button class="btn-sm btn-delete" title="Eliminar" onclick="eliminarFeriado(${f.id}, ${_arg(f.descripcion + ' (' + fechaDia(iso) + ')')})"><i class="bi bi-trash3-fill"></i></button></td></tr>`
    }).join('')}</tbody></table></div>`
}

async function agregarFeriado() {
  const msg = document.getElementById('msg-feriados')
  const desde = document.getElementById('fer-desde').value
  const hasta = document.getElementById('fer-hasta').value
  const descripcion = document.getElementById('fer-descripcion').value.trim()
  const tipo = document.getElementById('fer-tipo').value
  if (!desde || !descripcion) { msg.innerHTML = '<span class="mensaje-aviso">Indica al menos la fecha y la descripción.</span>'; return }
  if (hasta && hasta < desde) { msg.innerHTML = '<span class="mensaje-aviso">La fecha "Hasta" debe ser igual o posterior a "Desde".</span>'; return }
  const { ok, data } = (hasta && hasta !== desde)
    ? await apiPost(`${API1}/feriados/rango`, { fecha_inicio: desde, fecha_fin: hasta, descripcion, tipo })
    : await apiPost(`${API1}/feriados`, { fecha: desde, descripcion, tipo })
  if (!ok) { msg.innerHTML = `<span class="mensaje-err">${_escHtml(data.error || 'No se pudo guardar')}</span>`; return }
  const n = Array.isArray(data.dias) ? data.dias.length : 1      // el rango omite sábados y domingos
  msg.innerHTML = `<span class="mensaje-ok">${hasta && hasta !== desde ? `Período registrado: ${n} día(s) hábiles` : 'Día registrado'} · ${_escHtml(descripcion)}</span>`
  document.getElementById('fer-descripcion').value = ''
  document.getElementById('fer-hasta').value = ''
  document.getElementById('fer-anio').value = desde.slice(0, 4)
  cargarFeriados()
}

async function eliminarFeriado(id, nombre) {
  const ok = await sicafConfirmar(`¿Eliminar ${nombre}?\nEse día volverá a contar como día de clases.`)
  if (!ok) return
  const r = await apiDelete(`${API1}/feriados/${id}`)
  if (!r.ok) return sicafAviso(r.data.error || 'No se pudo eliminar', 'error')
  sicafAviso('Día eliminado del calendario', 'ok')
  cargarFeriados()
}

async function cargarConfiguracion() {
  const el = document.getElementById('form-configuracion')
  const msg = document.getElementById('msg-configuracion')
  el.innerHTML = '<p style="color:gray;font-size:.88em"><i class="im im-espera" aria-hidden="true"></i> Cargando...</p>'
  try {
    _parametrosCache = await apiGet(`${API1}/parametros`)
    const get = (clave) => _parametrosCache.find(p => p.clave === clave)?.valor || ''
    el.innerHTML = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
        <div class="form-group">
          <label><i class="im im-aulas" aria-hidden="true"></i> Nombre del colegio</label>
          <input type="text" id="cfg-nombre_colegio" value="${get('nombre_colegio')}" placeholder="Colegio San Martín" />
        </div>
        <div class="form-group">
          <label><i class="im im-calendario" aria-hidden="true"></i> Año lectivo</label>
          <input type="number" id="cfg-anio_lectivo" value="${get('anio_lectivo')}" min="2020" max="2040" style="width:120px" />
        </div>
        <div class="form-group">
          <label><i class="im im-persona" aria-hidden="true"></i> Director/a</label>
          <input type="text" id="cfg-director_nombre" value="${get('director_nombre')}" placeholder="Nombre completo" />
        </div>
        <div class="form-group">
          <label><i class="im im-reportes" aria-hidden="true"></i> Umbral de asistencia (%)</label>
          <input type="number" id="cfg-umbral_asistencia" value="${get('umbral_asistencia') || 85}" min="50" max="100" style="width:90px" />
          <small style="color:#6b7280;display:block;margin-top:3px">Mínimo legal: 85%</small>
        </div>
        <div class="form-group">
          <label><i class="im im-telefono" aria-hidden="true"></i> Teléfono</label>
          <input type="text" id="cfg-telefono_colegio" value="${get('telefono_colegio')}" placeholder="+56 2 2345 6789" />
        </div>
        <div class="form-group">
          <label><i class="im im-correo" aria-hidden="true"></i> Correo</label>
          <input type="text" id="cfg-correo_colegio" value="${get('correo_colegio')}" placeholder="contacto@colegio.cl" />
        </div>
        <div class="form-group">
          <label><i class="im im-ubicacion" aria-hidden="true"></i> Dirección</label>
          <input type="text" id="cfg-direccion_colegio" value="${get('direccion_colegio')}" placeholder="Av. Siempre Viva 742" />
        </div>
        <div class="form-group">
          <label><i class="im im-ciudad" aria-hidden="true"></i> Comuna</label>
          <input type="text" id="cfg-comuna" value="${get('comuna')}" placeholder="Santiago" />
        </div>
      </div>
      <div class="form-group" style="margin-top:4px">
        <label><i class="im im-mapa" aria-hidden="true"></i> Región</label>
        <select id="cfg-region" style="width:100%;max-width:360px">
          ${['Región de Arica y Parinacota','Región de Tarapacá','Región de Antofagasta',
             'Región de Atacama','Región de Coquimbo','Región de Valparaíso',
             'Región Metropolitana','Región del Libertador Gral. B. O\'Higgins',
             'Región del Maule','Región del Ñuble','Región del Biobío',
             'Región de La Araucanía','Región de Los Ríos','Región de Los Lagos',
             'Región de Aysén','Región de Magallanes'].map(r =>
               `<option value="${r}" ${get('region')===r?'selected':''}>${r}</option>`).join('')}
        </select>
      </div>
      <div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;padding:14px;margin-top:14px">
        <h3 style="margin:0 0 4px;font-size:.95em;color:#0369a1"><i class="im im-rostro" aria-hidden="true"></i> Reconocimiento facial</h3>
        <p style="font-size:.8em;color:#555;margin:0 0 10px">
          Este valor lo usa el motor de reconocimiento (API 3). Los cambios se aplican en menos de 30 segundos.
        </p>
        <div class="form-group" style="margin:0">
          <label>Umbral de distancia facial</label>
          <input type="number" id="cfg-biometria_umbral" value="${get('biometria_umbral') || 0.6}"
                 min="0.3" max="0.9" step="0.05" style="width:90px" />
          <small style="color:#6b7280;display:block;margin-top:3px">
            0.3 = muy estricto (puede no reconocer) · 0.9 = muy permisivo (puede confundir alumnos). Recomendado: 0.5 – 0.6
          </small>
        </div>
      </div>`
  } catch(err) {
    el.innerHTML = `<p class="mensaje-err">Error al cargar: ${err.message}</p>`
  }
}

async function guardarConfiguracion() {
  const msg = document.getElementById('msg-configuracion')
  const leer = id => document.getElementById(id)?.value?.trim() || ''
  const items = [
    { clave: 'nombre_colegio',    valor: leer('cfg-nombre_colegio') },
    { clave: 'anio_lectivo',      valor: leer('cfg-anio_lectivo') },
    { clave: 'director_nombre',   valor: leer('cfg-director_nombre') },
    { clave: 'umbral_asistencia', valor: leer('cfg-umbral_asistencia') },
    { clave: 'telefono_colegio',  valor: leer('cfg-telefono_colegio') },
    { clave: 'correo_colegio',    valor: leer('cfg-correo_colegio') },
    { clave: 'direccion_colegio', valor: leer('cfg-direccion_colegio') },
    { clave: 'comuna',            valor: leer('cfg-comuna') },
    { clave: 'region',            valor: leer('cfg-region') },
    { clave: 'biometria_umbral',  valor: leer('cfg-biometria_umbral') },
  ]
  const umbral = parseInt(items.find(i=>i.clave==='umbral_asistencia')?.valor)
  if (isNaN(umbral) || umbral < 50 || umbral > 100) {
    msg.innerHTML = '<span class="mensaje-aviso">El umbral debe estar entre 50 y 100%</span>'; return
  }
  const umbralBio = parseFloat(items.find(i=>i.clave==='biometria_umbral')?.valor)
  if (isNaN(umbralBio) || umbralBio < 0.3 || umbralBio > 0.9) {
    msg.innerHTML = '<span class="mensaje-aviso">El umbral facial debe estar entre 0.3 y 0.9</span>'; return
  }
  msg.innerHTML = '<span style="color:gray;font-size:.88em"><i class="im im-guardar" aria-hidden="true"></i> Guardando...</span>'
  const { ok, data } = await apiPost(`${API1}/parametros/bulk`, items)
  if (ok) {
    _parametrosCache = data
    msg.innerHTML = '<span class="mensaje-ok">Configuración guardada correctamente</span>'
    setTimeout(() => msg.innerHTML = '', 2500)
  } else {
    msg.innerHTML = `<span class="mensaje-err">${data.error}</span>`
  }
}

/* ══════════════════════════════════════════════════════════════════
   MÓDULO: BITÁCORA
══════════════════════════════════════════════════════════════════ */

async function cargarBitacora() {
  const el     = document.getElementById('tabla-bitacora')
  const desde  = document.getElementById('bitacora-desde')?.value || ''
  const hasta  = document.getElementById('bitacora-hasta')?.value || ''
  const tabla  = document.getElementById('bitacora-tabla')?.value || ''
  const limite = document.getElementById('bitacora-limite')?.value || '100'
  el.innerHTML = '<p style="color:gray;font-size:.88em"><i class="im im-espera" aria-hidden="true"></i> Cargando...</p>'
  try {
    const params = new URLSearchParams({ limite })
    if (desde) params.set('desde', desde)
    if (hasta) params.set('hasta', hasta)
    if (tabla) params.set('tabla', tabla)
    const data = await apiGet(`${API1}/bitacora?${params}`)
    if (!data.length) {
      el.innerHTML = sicafVacio({ icono: 'filtro', titulo: 'Sin movimientos', texto: 'No hay registros en este rango de fechas.', compacto: true })
      return
    }
    const colorAccion = (acc) => {
      if (acc?.startsWith('CREAR'))    return '#dcfce7'
      if (acc?.startsWith('EDITAR'))   return '#dbeafe'
      if (acc?.startsWith('ELIMINAR')) return '#fee2e2'
      if (acc?.startsWith('LOGIN'))    return '#f3e8ff'
      return '#f9fafb'
    }
    const iconAccion = (acc) => {
      if (acc?.startsWith('CREAR'))    return '<i class="im im-mas" aria-hidden="true"></i>'
      if (acc?.startsWith('EDITAR'))   return '<i class="im im-lapiz" aria-hidden="true"></i>'
      if (acc?.startsWith('ELIMINAR')) return '<i class="im im-basurero" aria-hidden="true"></i>'
      if (acc?.startsWith('LOGIN'))    return '<i class="im im-llave" aria-hidden="true"></i>'
      return '<i class="im im-portapapeles" aria-hidden="true"></i>'
    }
    el.innerHTML = `<div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:.84em">
        <thead><tr style="background:#374151;color:#fff">
          <th style="padding:8px 10px;text-align:left">Fecha y hora</th>
          <th style="padding:8px 10px;text-align:left">Usuario</th>
          <th style="padding:8px 10px;text-align:left">Acción</th>
          <th style="padding:8px 10px;text-align:left">Tabla</th>
          <th style="padding:8px 10px;text-align:center">ID reg.</th>
        </tr></thead><tbody>` +
      data.map((b, i) => {
        const dt = new Date(b.fecha_hora)
        const fecha = dt.toLocaleDateString('es-CL', {day:'2-digit',month:'short',year:'numeric'})
        const hora  = dt.toLocaleTimeString('es-CL', {hour:'2-digit',minute:'2-digit',second:'2-digit'})
        const bg    = colorAccion(b.accion)
        return `<tr style="background:${i%2===0?bg:'#fff'}">
          <td style="padding:6px 10px;white-space:nowrap">
            <span style="font-weight:600">${fecha}</span><br>
            <span style="color:#6b7280;font-size:.85em">${hora}</span></td>
          <td style="padding:6px 10px">
            <span style="font-weight:500">${b.nombre_usuario||'Sistema'}</span><br>
            <span style="font-size:.78em;color:#6b7280">${b.tipo_persona||''}</span></td>
          <td style="padding:6px 10px">${iconAccion(b.accion)} ${b.accion||'—'}</td>
          <td style="padding:6px 10px">
            <code style="background:#e5e7eb;padding:2px 6px;border-radius:4px;font-size:.82em">${b.tabla_afectada||'—'}</code></td>
          <td style="padding:6px 10px;text-align:center;color:#6b7280">${b.registro_id||'—'}</td>
        </tr>`
      }).join('') +
      '</tbody></table></div>' +
      `<p style="font-size:.78em;color:#9ca3af;margin:6px 0 0;text-align:right">Mostrando ${data.length} registro(s)</p>`
  } catch(err) {
    el.innerHTML = `<p class="mensaje-err">Error: ${err.message}</p>`
  }
}


/* ── CONSENTIMIENTO BIOMÉTRICO (R.40) ──────────────────────────── */
async function mostrarPanelConsentimiento(idAlumno, consiente) {
  const panel = document.getElementById('panel-consentimiento')
  const ok    = document.getElementById('consent-ok')
  if (consiente) {
    panel.style.display = 'none'
    ok.style.display = 'block'
    return
  }
  ok.style.display = 'none'
  panel.style.display = 'block'
  document.getElementById('chk-consent-confirma').checked = false
  const selAp = document.getElementById('selectApoderadoConsiente')
  selAp.innerHTML = '<option value="">Cargando apoderados…</option>'
  try {
    const aps = await apiGet(`${API1}/apoderados?id_alumno=${idAlumno}`)
    // por si el usuario cambió de alumno mientras cargaba
    if (parseInt(document.getElementById('idAlumno').value) !== idAlumno) return
    const hay = Array.isArray(aps) && aps.length > 0
    document.getElementById('consent-form').style.display = hay ? 'block' : 'none'
    document.getElementById('consent-sin-apoderado').style.display = hay ? 'none' : 'block'
    selAp.innerHTML = '<option value="">— Apoderado que autoriza —</option>' +
      (hay ? aps.map(a => `<option value="${a.id}">${_escHtml(a.nombre)}${a.parentesco ? ' (' + _escHtml(a.parentesco) + ')' : ''}</option>`).join('') : '')
  } catch (e) {
    selAp.innerHTML = '<option value="">No se pudo cargar</option>'
  }
}

async function otorgarConsentimiento() {
  const id = parseInt(document.getElementById('idAlumno').value)
  const idAp = parseInt(document.getElementById('selectApoderadoConsiente').value)
  const divRes = document.getElementById('resultadoRegistro')
  if (!id) return
  if (!idAp) { divRes.innerHTML = '<span class="mensaje-aviso">Selecciona el apoderado que autoriza</span>'; return }
  if (!document.getElementById('chk-consent-confirma').checked) {
    divRes.innerHTML = '<span class="mensaje-aviso">Debes confirmar que el apoderado fue informado y autorizó</span>'
    return
  }
  const { ok, data } = await apiPut(`${API1}/alumnos/${id}/consentimiento`, { otorgado: true, id_apoderado: idAp })
  if (!ok) { divRes.innerHTML = `<span class="mensaje-err">${_escHtml(data.error)}</span>`; return }
  _alumnoConsentimiento[id] = true
  const sel = document.getElementById('selectAlumnoRostro')
  if (sel) { sel.value = id; seleccionarAlumnoRostro(sel) }
  document.getElementById('resultadoRegistro').innerHTML =
    `<span class="mensaje-ok">${_escHtml(data.mensaje)}. Ya puedes capturar el rostro.</span>`
  if (tabActual === 'alumnos') cargarTablaAlumnos()
}

async function revocarConsentimiento() {
  const id = parseInt(document.getElementById('idAlumno').value)
  const nombre = document.getElementById('alumno-rostro-nombre').textContent
  if (!id) return
  if (!await sicafConfirmar(`¿Revocar el consentimiento biométrico de ${nombre}?\n\nSe ELIMINARÁ su rostro registrado y no podrá ser reconocido hasta que el apoderado vuelva a autorizar.`)) return
  const { ok, data } = await apiPut(`${API1}/alumnos/${id}/consentimiento`, { otorgado: false })
  const divRes = document.getElementById('resultadoRegistro')
  if (!ok) { divRes.innerHTML = `<span class="mensaje-err">${_escHtml(data.error)}</span>`; return }
  _alumnoConsentimiento[id] = false
  _alumnoTieneRostro[id] = false
  await cargarSelectAlumnos()
  const sel = document.getElementById('selectAlumnoRostro')
  if (sel) { sel.value = id; seleccionarAlumnoRostro(sel) }
  document.getElementById('resultadoRegistro').innerHTML = `<span class="mensaje-ok">${_escHtml(data.mensaje)}</span>`
  if (tabActual === 'alumnos') cargarTablaAlumnos()
}

/* ── NOTIFICACIONES (R.26) ─────────────────────────────────────── */
let _intervaloNotif = null

function _escHtml(t) {
  return String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

// Texto como argumento dentro de onclick="...": comillas de JavaScript y escape de HTML.
// Así un nombre como D'Angelo no rompe el botón ni puede inyectar código.
function _arg(t) {
  return _escHtml(JSON.stringify(String(t ?? '')))
}

function iniciarNotificaciones() {
  detenerNotificaciones()
  cargarNotificaciones()
  _intervaloNotif = setInterval(cargarNotificaciones, 60000)
  document.addEventListener('click', _cerrarPanelNotif)   // cerrar el panel al hacer click fuera
}

function detenerNotificaciones() {
  if (_intervaloNotif) clearInterval(_intervaloNotif)
  _intervaloNotif = null
  document.removeEventListener('click', _cerrarPanelNotif)
}

function _cerrarPanelNotif(e) {
  const wrap = document.querySelector('.notif-wrap')
  if (wrap && !wrap.contains(e.target)) document.getElementById('panel-notif')?.classList.remove('abierto')
}

async function cargarNotificaciones() {
  try {
    const d = await apiGet(`${API1}/notificaciones`)
    const badge = document.getElementById('notif-badge')
    badge.textContent = d.no_leidas > 99 ? '99+' : d.no_leidas
    badge.style.display = d.no_leidas > 0 ? 'flex' : 'none'
    const lista = document.getElementById('notif-lista')
    if (!d.notificaciones.length) {
      lista.innerHTML = '<div class="notif-vacio"><i class="im im-campana" aria-hidden="true"></i> No tienes notificaciones</div>'
      return
    }
    lista.innerHTML = d.notificaciones.map(n => `
      <div class="notif-item ${n.leida ? '' : 'nueva'}" onclick="marcarLeida(${n.id})">
        <div class="nt">${_escHtml(n.titulo)}</div>
        <div class="nm">${_escHtml(n.mensaje)}</div>
        <div class="nf">${new Date(n.fecha_envio).toLocaleString('es-CL')}</div>
      </div>`).join('')
  } catch (e) { /* sin red o sesión vencida: la campana simplemente no se actualiza */ }
}

function toggleNotificaciones(ev) {
  ev.stopPropagation()
  const panel = document.getElementById('panel-notif')
  panel.classList.toggle('abierto')
  if (panel.classList.contains('abierto')) cargarNotificaciones()
}

async function marcarLeida(id) {
  await apiPatch(`${API1}/notificaciones/${id}/leida`, {})
  cargarNotificaciones()
}

async function marcarTodasLeidas() {
  await apiPatch(`${API1}/notificaciones/leer-todas`, {})
  cargarNotificaciones()
}
