const express = require('express');
const router  = express.Router();
const pool    = require('../db/connection');
const { responderErrorBD, esFechaValida } = require('../lib/errores');
const { verificarToken, soloAdmin, adminOProfesor } = require('../middleware/auth');

// GET /periodos
router.get('/', verificarToken, adminOProfesor, async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM periodos_academicos ORDER BY fecha_inicio DESC');
    res.json(r.rows);
  } catch (err) {
    if (responderErrorBD(res, err)) return;
    console.error('[GET /periodos]', err.message);
    res.status(500).json({ error: 'Error al obtener períodos' });
  }
});

// Valida nombre y fechas de un período tal como quedaría guardado. Devuelve el mensaje de error o null.
function validarPeriodo({ nombre, fecha_inicio, fecha_fin }) {
  if (nombre !== undefined && !String(nombre).trim()) return 'El nombre del período no puede quedar vacío';
  if (!esFechaValida(String(fecha_inicio))) return 'La fecha de inicio no es válida (usa AAAA-MM-DD)';
  if (!esFechaValida(String(fecha_fin)))    return 'La fecha de término no es válida (usa AAAA-MM-DD)';
  if (fecha_fin < fecha_inicio)              return 'La fecha de término no puede ser anterior a la de inicio';
  return null;
}

// POST /periodos
router.post('/', verificarToken, soloAdmin, async (req, res) => {
  const { nombre, fecha_inicio, fecha_fin, activo } = req.body;
  if (!nombre || !fecha_inicio || !fecha_fin)
    return res.status(400).json({ error: 'Campos requeridos: nombre, fecha_inicio, fecha_fin' });
  const invalido = validarPeriodo(req.body);
  if (invalido) return res.status(400).json({ error: invalido });

  // Desactivar los demás y crear este en una sola transacción: si la creación falla,
  // el período activo anterior se mantiene (antes quedaba el colegio sin período activo).
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (activo) await client.query('UPDATE periodos_academicos SET activo = FALSE');
    const r = await client.query(
      'INSERT INTO periodos_academicos (nombre, fecha_inicio, fecha_fin, activo) VALUES ($1,$2,$3,$4) RETURNING *',
      [nombre.trim(), fecha_inicio, fecha_fin, !!activo]
    );
    await client.query('COMMIT');
    res.status(201).json(r.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (responderErrorBD(res, err)) return;
    console.error('[POST /periodos]', err.message);
    res.status(500).json({ error: 'Error al crear período' });
  } finally { client.release(); }
});

// PUT /periodos/:id
router.put('/:id', verificarToken, soloAdmin, async (req, res) => {
  const { id } = req.params;
  if (isNaN(id)) return res.status(400).json({ error: 'ID inválido' });
  const { nombre, fecha_inicio, fecha_fin, activo } = req.body;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const actual = await client.query(
      `SELECT to_char(fecha_inicio, 'YYYY-MM-DD') AS fi, to_char(fecha_fin, 'YYYY-MM-DD') AS ff
         FROM periodos_academicos WHERE id = $1`, [id]);
    if (!actual.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Período no encontrado' });
    }
    // Se validan las fechas tal como quedarían después de editar
    const invalido = validarPeriodo({
      nombre,
      fecha_inicio: fecha_inicio || actual.rows[0].fi,
      fecha_fin:    fecha_fin    || actual.rows[0].ff
    });
    if (invalido) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: invalido });
    }
    if (activo) await client.query('UPDATE periodos_academicos SET activo = FALSE WHERE id != $1', [id]);
    const r = await client.query(
      `UPDATE periodos_academicos SET
         nombre = COALESCE($1,nombre), fecha_inicio = COALESCE($2,fecha_inicio),
         fecha_fin = COALESCE($3,fecha_fin), activo = COALESCE($4,activo)
       WHERE id = $5 RETURNING *`,
      [nombre ? String(nombre).trim() : null, fecha_inicio || null, fecha_fin || null, activo ?? null, id]
    );
    await client.query('COMMIT');
    res.json(r.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (responderErrorBD(res, err)) return;
    console.error('[PUT /periodos/:id]', err.message);
    res.status(500).json({ error: 'Error al actualizar período' });
  } finally { client.release(); }
});

// DELETE /periodos/:id
router.delete('/:id', verificarToken, soloAdmin, async (req, res) => {
  const { id } = req.params;
  if (isNaN(id)) return res.status(400).json({ error: 'ID inválido' });
  try {
    const chk = await pool.query('SELECT COUNT(*) FROM evaluaciones WHERE id_periodo = $1', [id]);
    if (parseInt(chk.rows[0].count) > 0)
      return res.status(409).json({ error: `No se puede eliminar: tiene ${chk.rows[0].count} evaluación(es) asociada(s)` });
    const r = await pool.query('DELETE FROM periodos_academicos WHERE id=$1 RETURNING nombre', [id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Período no encontrado' });
    res.json({ mensaje: `Período "${r.rows[0].nombre}" eliminado` });
  } catch (err) {
    if (responderErrorBD(res, err)) return;
    console.error('[DELETE /periodos/:id]', err.message);
    res.status(500).json({ error: 'Error al eliminar período' });
  }
});

module.exports = router;
