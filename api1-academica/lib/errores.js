// Traduce los errores de PostgreSQL que provoca un dato mal enviado (no una falla del servidor)
// a una respuesta 400 con un mensaje claro, en vez de un 500 genérico.
// Uso en un catch:  if (responderErrorBD(res, err)) return;
const MENSAJES = {
  '23503': 'Uno de los datos relacionados no existe (revisa el curso, alumno, asignatura, profesor o período seleccionado)',
  '23502': 'Falta un dato obligatorio',
  '23514': 'Un valor está fuera del rango permitido',
  '22P02': 'Hay un dato con un formato inválido',
  '22007': 'La fecha no es válida',
  '22008': 'La fecha no es válida',
  '22003': 'Un número está fuera del rango permitido',
  '22001': 'Un texto supera el largo permitido'
};

function responderErrorBD(res, err) {
  const mensaje = MENSAJES[err && err.code];
  if (!mensaje) return false;
  res.status(400).json({ error: mensaje });
  return true;
}

// Fecha en formato AAAA-MM-DD que además existe en el calendario (rechaza 2026-02-30)
function esFechaValida(texto) {
  if (typeof texto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
  const d = new Date(texto + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === texto;
}

module.exports = { responderErrorBD, esFechaValida };
