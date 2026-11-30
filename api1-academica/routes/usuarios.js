const express  = require('express');
const router   = express.Router();
const bcrypt   = require('bcryptjs');
const pool     = require('../db/connection');
const { responderErrorBD } = require('../lib/errores');
const { verificarToken, soloAdmin } = require('../middleware/auth');
const { validarClave } = require('../lib/validaciones');
const { registrarOperacion } = require('./bitacora');

// =====================================================
// GET /usuarios
// Listar todos los usuarios del sistema
// Auth: JWT (Solo Admin)
// =====================================================
router.get('/', verificarToken, soloAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
        u.id, u.nombre_usuario, u.tipo_persona, u.activo,
        u.ultimo_acceso, u.created_at,
        r.nombre AS rol,
        u.id_profesor,
        p.nombre || ' ' || p.apellido_paterno AS nombre_profesor
       FROM usuarios u
       JOIN roles r ON u.id_rol = r.id
       LEFT JOIN profesores p ON u.id_profesor = p.id
       ORDER BY u.tipo_persona DESC, u.nombre_usuario`
    );
    res.json(result.rows);
  } catch (err) {
    if (responderErrorBD(res, err)) return;
    console.error('[GET /usuarios]', err.message);
    res.status(500).json({ error: 'Error al obtener usuarios' });
  }
});

// Una cuenta de profesor debe apuntar a un profesor que existe, está activo y no tiene otra cuenta.
// Devuelve el mensaje de error o null.
async function validarProfesorDeCuenta(idProfesor, idUsuarioExcluir = null) {
  if (!idProfesor || isNaN(idProfesor)) return 'Una cuenta de profesor debe estar asociada a un profesor';
  const r = await pool.query(
    `SELECT p.activo,
            (SELECT u.nombre_usuario FROM usuarios u
              WHERE u.id_profesor = p.id AND u.id <> COALESCE($2::int, 0) LIMIT 1) AS otra_cuenta
       FROM profesores p WHERE p.id = $1`, [idProfesor, idUsuarioExcluir]);
  if (!r.rows.length)        return 'El profesor seleccionado no existe';
  if (!r.rows[0].activo)     return 'El profesor seleccionado está desactivado';
  if (r.rows[0].otra_cuenta) return `Ese profesor ya tiene la cuenta "${r.rows[0].otra_cuenta}"`;
  return null;
}

// =====================================================
// POST /usuarios
// Crear un nuevo usuario (admin crea cuentas de acceso)
// Body: { nombre_usuario, password, tipo_persona, id_profesor? }
// Auth: JWT (Solo Admin)
// =====================================================
router.post('/', verificarToken, soloAdmin, async (req, res) => {
  const { nombre_usuario, password, tipo_persona, id_profesor } = req.body;

  if (!nombre_usuario || !password || !tipo_persona) {
    return res.status(400).json({ error: 'Campos requeridos: nombre_usuario, password, tipo_persona' });
  }
  if (!['admin', 'profesor'].includes(tipo_persona)) {
    return res.status(400).json({ error: 'tipo_persona debe ser "admin" o "profesor"' });
  }
  const errorClave = validarClave(password, nombre_usuario);
  if (errorClave) return res.status(400).json({ error: errorClave });

  try {
    if (tipo_persona === 'profesor') {
      const errProf = await validarProfesorDeCuenta(parseInt(id_profesor));
      if (errProf) return res.status(400).json({ error: errProf });
    }
    // Obtener el id del rol
    const rolResult = await pool.query(
      'SELECT id FROM roles WHERE nombre = $1', [tipo_persona]
    );
    if (!rolResult.rows.length) {
      return res.status(400).json({ error: 'Rol no encontrado en la BD' });
    }
    const id_rol = rolResult.rows[0].id;

    const password_hash = await bcrypt.hash(password, 10);

    const result = await pool.query(
      `INSERT INTO usuarios (nombre_usuario, password_hash, id_rol, tipo_persona, id_profesor)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, nombre_usuario, tipo_persona, activo, created_at`,
      [nombre_usuario.trim(), password_hash, id_rol, tipo_persona,
       tipo_persona === 'profesor' ? parseInt(id_profesor) : null]
    );
    registrarOperacion(req.usuario.id, 'CREAR usuario', 'usuarios', result.rows[0].id);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: `Ya existe un usuario con el nombre "${req.body.nombre_usuario}"` });
    }
    if (responderErrorBD(res, err)) return;
    console.error('[POST /usuarios]', err.message);
    res.status(500).json({ error: 'Error al crear usuario' });
  }
});

// =====================================================
// PUT /usuarios/:id
// Actualizar datos del usuario (sin cambiar contraseña)
// Body: { nombre_usuario?, tipo_persona?, id_profesor?, activo? }
// Auth: JWT (Solo Admin)
// =====================================================
router.put('/:id', verificarToken, soloAdmin, async (req, res) => {
  const { id } = req.params;
  if (isNaN(id)) return res.status(400).json({ error: 'ID inválido' });

  const { nombre_usuario, tipo_persona, id_profesor, activo } = req.body;
  if (nombre_usuario !== undefined && !String(nombre_usuario).trim())
    return res.status(400).json({ error: 'El nombre de usuario no puede quedar vacío' });
  if (tipo_persona !== undefined && !['admin', 'profesor'].includes(tipo_persona))
    return res.status(400).json({ error: 'tipo_persona debe ser "admin" o "profesor"' });
  // Las mismas protecciones que el botón de bloqueo: nadie se deja a sí mismo sin acceso
  if (parseInt(id) === req.usuario.id) {
    if (activo === false) return res.status(400).json({ error: 'No puedes desactivar tu propia cuenta' });
    if (tipo_persona && tipo_persona !== 'admin')
      return res.status(400).json({ error: 'No puedes quitarte a ti mismo el rol de administrador' });
  }

  try {
    const actual = await pool.query('SELECT tipo_persona, id_profesor FROM usuarios WHERE id = $1', [id]);
    if (!actual.rows.length) return res.status(404).json({ error: 'Usuario no encontrado' });
    const tipoFinal = tipo_persona || actual.rows[0].tipo_persona;
    const profFinal = id_profesor ? parseInt(id_profesor) : actual.rows[0].id_profesor;
    if (tipoFinal === 'profesor') {
      const errProf = await validarProfesorDeCuenta(profFinal, parseInt(id));
      if (errProf) return res.status(400).json({ error: errProf });
    }

    // Si cambia tipo_persona, actualizar también id_rol
    let id_rol = null;
    if (tipo_persona) {
      const rolResult = await pool.query(
        'SELECT id FROM roles WHERE nombre = $1', [tipo_persona]
      );
      if (rolResult.rows.length) id_rol = rolResult.rows[0].id;
    }

    const result = await pool.query(
      `UPDATE usuarios SET
        nombre_usuario = COALESCE($1, nombre_usuario),
        tipo_persona   = COALESCE($2, tipo_persona),
        id_rol         = COALESCE($3, id_rol),
        id_profesor    = COALESCE($4, id_profesor),
        activo         = COALESCE($5, activo)
       WHERE id = $6
       RETURNING id, nombre_usuario, tipo_persona, activo`,
      [nombre_usuario, tipo_persona, id_rol,
       id_profesor ? parseInt(id_profesor) : undefined,
       activo, id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Usuario no encontrado' });
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ya existe un usuario con ese nombre' });
    }
    if (responderErrorBD(res, err)) return;
    console.error('[PUT /usuarios/:id]', err.message);
    res.status(500).json({ error: 'Error al actualizar usuario' });
  }
});

// =====================================================
// PATCH /usuarios/:id/password
// Resetear contraseña (admin establece nueva contraseña)
// Body: { nueva_password }
// Auth: JWT (Solo Admin)
// =====================================================
router.patch('/:id/password', verificarToken, soloAdmin, async (req, res) => {
  const { id } = req.params;
  if (isNaN(id)) return res.status(400).json({ error: 'ID inválido' });

  const { nueva_password } = req.body;
  const errorClave = validarClave(nueva_password);
  if (errorClave) return res.status(400).json({ error: errorClave });

  try {
    const password_hash = await bcrypt.hash(nueva_password, 10);
    const result = await pool.query(
      'UPDATE usuarios SET password_hash = $1 WHERE id = $2 RETURNING id, nombre_usuario',
      [password_hash, id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Usuario no encontrado' });
    res.json({ mensaje: `Contraseña de "${result.rows[0].nombre_usuario}" actualizada correctamente` });
  } catch (err) {
    if (responderErrorBD(res, err)) return;
    console.error('[PATCH /usuarios/:id/password]', err.message);
    res.status(500).json({ error: 'Error al cambiar contraseña' });
  }
});

// =====================================================
// PATCH /usuarios/:id/toggle
// Activar / desactivar usuario
// Auth: JWT (Solo Admin)
// =====================================================
router.patch('/:id/toggle', verificarToken, soloAdmin, async (req, res) => {
  const { id } = req.params;
  if (isNaN(id)) return res.status(400).json({ error: 'ID inválido' });

  // No puede desactivarse a sí mismo
  if (parseInt(id) === req.usuario.id) {
    return res.status(400).json({ error: 'No puedes desactivar tu propia cuenta' });
  }

  try {
    const result = await pool.query(
      'UPDATE usuarios SET activo = NOT activo WHERE id = $1 RETURNING id, nombre_usuario, activo',
      [id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Usuario no encontrado' });
    const u = result.rows[0];
    res.json({
      mensaje: `Usuario "${u.nombre_usuario}" ${u.activo ? 'activado' : 'desactivado'} correctamente`
    });
  } catch (err) {
    if (responderErrorBD(res, err)) return;
    console.error('[PATCH /usuarios/:id/toggle]', err.message);
    res.status(500).json({ error: 'Error al cambiar estado del usuario' });
  }
});

// =====================================================
// DELETE /usuarios/:id
// Eliminar permanentemente un usuario
// Auth: JWT (Solo Admin)
// =====================================================
router.delete('/:id', verificarToken, soloAdmin, async (req, res) => {
  const { id } = req.params;
  if (isNaN(id)) return res.status(400).json({ error: 'ID inválido' });

  if (parseInt(id) === req.usuario.id) {
    return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta' });
  }

  try {
    const result = await pool.query(
      'DELETE FROM usuarios WHERE id = $1 RETURNING id, nombre_usuario',
      [id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Usuario no encontrado' });
    registrarOperacion(req.usuario.id, 'ELIMINAR usuario', 'usuarios', id);
    res.json({ mensaje: `Usuario "${result.rows[0].nombre_usuario}" eliminado correctamente` });
  } catch (err) {
    if (responderErrorBD(res, err)) return;
    console.error('[DELETE /usuarios/:id]', err.message);
    res.status(500).json({ error: 'Error al eliminar usuario' });
  }
});

module.exports = router;
