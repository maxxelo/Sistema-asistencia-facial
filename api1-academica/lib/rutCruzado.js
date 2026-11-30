// Un alumno no puede ser apoderado: el mismo RUT no se repite entre alumnos y apoderados
async function rutUsadoEn(db, tabla, rut) {
  const r = await db.query(
    `SELECT 1 FROM ${tabla} WHERE upper(replace(rut, '.', '')) = upper(replace($1, '.', ''))`,
    [String(rut).trim()]
  );
  return r.rowCount > 0;
}

module.exports = { rutUsadoEn };
