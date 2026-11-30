# -*- coding: utf-8 -*-
"""Prueba de extremo a extremo del sistema (APIs 1-4).
   Uso: python scripts/test-sistema.py"""
import json
import subprocess
import urllib.request
import urllib.error
import sys
import datetime

sys.stdout.reconfigure(encoding="utf-8")
BASE1 = "http://localhost:3001"
BASE2 = "http://localhost:3002"
BASE3 = "http://localhost:3003"
BASE4 = "http://localhost:3004"

def llamar(metodo, url, body=None, token=None, raw=False):
    datos = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=datos, method=metodo)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            cuerpo = r.read()
            return r.status, cuerpo if raw else json.loads(cuerpo.decode("utf-8"))
    except urllib.error.HTTPError as e:
        cuerpo = e.read()
        try:
            return e.code, json.loads(cuerpo.decode("utf-8"))
        except Exception:
            return e.code, cuerpo[:120]

ok, fallos = 0, 0
def check(nombre, cond, detalle=""):
    global ok, fallos
    if cond:
        ok += 1
        print(f"  ✅ {nombre}")
    else:
        fallos += 1
        print(f"  ❌ {nombre} — {detalle}")

print("══ LOGIN ══")
st, r = llamar("POST", BASE1 + "/login", {"nombre_usuario": "admin", "password": "admin123"})
check("login admin", st == 200 and "token" in r, str(r)[:100])
TOKEN = r.get("token", "")

st, r = llamar("POST", BASE1 + "/login", {"nombre_usuario": "admin", "password": "incorrecta"})
check("login con clave mala → 401", st == 401, f"status {st}")

print("══ PARÁMETROS ══")
st, r = llamar("POST", BASE1 + "/parametros/bulk",
               [{"clave": "nombre_colegio", "valor": "Colegio San Martín"}], token=TOKEN)
check("bulk upsert con acentos", st == 200, str(r)[:100])
st, r = llamar("GET", BASE1 + "/parametros", token=TOKEN)
nombre = next((p["valor"] for p in r if p["clave"] == "nombre_colegio"), "")
check("acento guardado bien (Martín)", nombre == "Colegio San Martín", repr(nombre))
st, r = llamar("GET", BASE1 + "/parametros")  # sin token
check("parametros sin token → 401", st == 401, f"status {st}")
st, r = llamar("POST", BASE1 + "/parametros/bulk",
               [{"clave": "biometria_umbral", "valor": "2.5"}], token=TOKEN)
check("umbral biométrico inválido → 400", st == 400, f"status {st}")

print("══ BITÁCORA ══")
st, r = llamar("GET", BASE1 + "/bitacora?limite=50", token=TOKEN)
check("GET /bitacora responde lista", st == 200 and isinstance(r, list), str(r)[:80])
acciones = [b.get("accion", "") for b in r] if isinstance(r, list) else []
check("registra LOGIN", any(a.startswith("LOGIN") for a in acciones), str(acciones[:5]))
check("registra EDITAR parametros", any("parametros" in a for a in acciones), str(acciones[:5]))

print("══ API 2: VALIDACIONES DE FLUJO ══")
# 2026-06-11 es jueves → horario 4 (curso 1, jueves 10:00 Historia)
FECHA_JUE = "2026-06-11"
st, r = llamar("POST", BASE2 + "/asistencia/marcar-facial",
               {"id_alumno": 1, "id_horario": 4, "fecha": FECHA_JUE, "confianza": 0.9}, token=TOKEN)
check("marca facial válida (alumno 1, jueves)", st == 201, f"status {st}: {r}")
st, r = llamar("POST", BASE2 + "/asistencia/marcar-facial",
               {"id_alumno": 4, "id_horario": 4, "fecha": FECHA_JUE, "confianza": 0.9}, token=TOKEN)
check("alumno de otro curso → 409", st == 409 and "no pertenece" in str(r.get("error", "")),
      f"status {st}: {r}")
st, r = llamar("POST", BASE2 + "/asistencia/marcar-facial",
               {"id_alumno": 1, "id_horario": 1, "fecha": FECHA_JUE, "confianza": 0.9}, token=TOKEN)
check("fecha que no es el día de la clase → 400", st == 400 and "cae en" in str(r.get("error", "")),
      f"status {st}: {r}")
st, r = llamar("POST", BASE2 + "/asistencia/marcar",
               {"id_curso": 1, "id_horario": 1, "fecha": FECHA_JUE,
                "alumnos": [{"id_alumno": 1, "presente": True}]}, token=TOKEN)
check("marcar manual día equivocado → 400", st == 400, f"status {st}: {r}")
st, r = llamar("POST", BASE2 + "/asistencia/marcar",
               {"id_curso": 1, "id_horario": 4, "fecha": FECHA_JUE,
                "alumnos": [{"id_alumno": 1, "presente": True}, {"id_alumno": 2, "presente": False}]},
               token=TOKEN)
check("marcar manual válido", st == 201, f"status {st}: {r}")

print("══ API 3: SEGURIDAD ══")
descriptor_falso = [0.1] * 128
st, r = llamar("POST", BASE3 + "/rostros", {"id_alumno": 1, "descriptor": descriptor_falso})
check("POST /rostros sin token → 401", st == 401, f"status {st}: {r}")
st, r = llamar("POST", BASE3 + "/rostros",
               {"id_alumno": 1, "descriptores": [descriptor_falso, [0.11] * 128, [0.12] * 128]},
               token=TOKEN)
check("registro multi-rostro (3 capturas) con token", st == 200 and "3 capturas" in str(r),
      f"status {st}: {r}")
st, r = llamar("POST", BASE3 + "/rostros", {"id_alumno": 1, "descriptor": descriptor_falso}, token=TOKEN)
check("volver a registrar el rostro del mismo alumno lo reemplaza", st == 200, f"status {st}: {r}")
st, r = llamar("POST", BASE3 + "/rostros",
               {"id_alumno": 1, "descriptor": [0.1] * 64}, token=TOKEN)
check("descriptor de tamaño inválido → 400", st == 400, f"status {st}: {r}")
st, r = llamar("POST", BASE3 + "/rostros",
               {"id_alumno": 9999, "descriptor": descriptor_falso}, token=TOKEN)
check("alumno inexistente → 400", st == 400, f"status {st}: {r}")

print("══ API 4: REPORTES ══")
st, r = llamar("GET", BASE4 + "/reportes/pdf/curso/1", token=TOKEN, raw=True)
check("PDF de curso se genera", st == 200 and isinstance(r, bytes) and r[:4] == b"%PDF", f"status {st}: {str(r)[:60]}")
st, r = llamar("GET", BASE4 + "/reportes/pdf/alumno/1", token=TOKEN, raw=True)
check("PDF de alumno se genera", st == 200 and isinstance(r, bytes) and r[:4] == b"%PDF", f"status {st}: {str(r)[:60]}")
st, r = llamar("GET", BASE4 + "/reportes/csv/curso/1", token=TOKEN, raw=True)
check("CSV de curso sigue funcionando", st == 200 and b"RUT" in r[:50], f"status {st}")
st, r = llamar("GET", BASE4 + "/reportes/asistencia/riesgo", token=TOKEN)
check("reporte de riesgo JSON", st == 200 and "alumnos" in r, str(r)[:80])
st, r = llamar("GET", BASE4 + "/reportes/pdf/curso/1")  # sin token
check("PDF sin token → 401", st == 401, f"status {st}")

print("══ R.40: CONSENTIMIENTO BIOMÉTRICO ══")
st, r = llamar("GET", BASE1 + "/alumnos/5", token=TOKEN)
check("el seed deja consentimiento en alumno 5", r.get("consentimiento_biometrico") is True, str(r)[:90])
st, r = llamar("PUT", BASE1 + "/alumnos/5/consentimiento", {"otorgado": False}, token=TOKEN)
check("revocar consentimiento", st == 200 and r.get("consentimiento_biometrico") is False, f"status {st}: {r}")
st, r = llamar("POST", BASE3 + "/rostros", {"id_alumno": 5, "descriptor": descriptor_falso}, token=TOKEN)
check("registrar rostro SIN consentimiento → 403", st == 403 and "consentimiento" in str(r.get("error", "")),
      f"status {st}: {r}")
st, r = llamar("PUT", BASE1 + "/alumnos/5/consentimiento", {"otorgado": True}, token=TOKEN)
check("otorgar sin apoderado → 400", st == 400, f"status {st}: {r}")
st, ap = llamar("POST", BASE1 + "/apoderados",
                {"rut": "10101010-4", "nombre": "Rosa Herrera", "telefono": "+56911112222",
                 "email": "rherrera@correo.cl", "parentesco": "Madre"}, token=TOKEN)
st, r = llamar("PUT", BASE1 + "/alumnos/5/consentimiento",
               {"otorgado": True, "id_apoderado": ap.get("id")}, token=TOKEN)
check("otorgar con apoderado NO vinculado → 400", st == 400 and "vinculado" in str(r.get("error", "")),
      f"status {st}: {r}")
llamar("POST", BASE1 + f"/apoderados/{ap.get('id')}/vincular", {"id_alumno": 5}, token=TOKEN)
st, r = llamar("PUT", BASE1 + "/alumnos/5/consentimiento",
               {"otorgado": True, "id_apoderado": ap.get("id")}, token=TOKEN)
check("otorgar con apoderado vinculado", st == 200 and r.get("consentimiento_biometrico") is True,
      f"status {st}: {r}")
st, r = llamar("POST", BASE3 + "/rostros", {"id_alumno": 5, "descriptor": descriptor_falso}, token=TOKEN)
check("el rostro del alumno 1 no se puede registrar a otro alumno → 409",
      st == 409 and "ya está registrado" in str(r.get("error", "")), f"status {st}: {r}")
descriptor_otro = [-0.1] * 128          # otra persona: lejos del descriptor del alumno 1
st, r = llamar("POST", BASE3 + "/rostros", {"id_alumno": 5, "descriptor": descriptor_otro}, token=TOKEN)
check("registrar rostro CON consentimiento", st == 200, f"status {st}: {r}")
st, r = llamar("PUT", BASE1 + "/alumnos/5/consentimiento", {"otorgado": False}, token=TOKEN)
check("revocar elimina el rostro (derecho de cancelación)", st == 200 and r.get("rostro_eliminado") is True,
      f"status {st}: {r}")
st, r = llamar("GET", BASE3 + "/rostros/5", token=TOKEN)
check("el rostro ya no existe tras revocar", st == 404, f"status {st}: {r}")

# Eliminar un rostro lo borra de la base (no lo deja "desactivado" con el descriptor guardado)
st, r = llamar("DELETE", BASE3 + "/rostros/1", token=TOKEN)
check("eliminar rostro del alumno 1", st == 200, f"status {st}: {r}")
st, r = llamar("GET", BASE3 + "/rostros/1", token=TOKEN)
check("tras eliminarlo ya no aparece", st == 404, f"status {st}: {r}")
try:
    filas = subprocess.run(["docker", "exec", "colegio_db", "psql", "-U", "admin", "-d", "colegio_db", "-At", "-c",
                            "SELECT COUNT(*) FROM rostros WHERE id_alumno = 1"],
                           capture_output=True, text=True, timeout=20).stdout.strip()
    check("el descriptor se borró de la base, no solo se desactivó", filas == "0", f"filas: {filas!r}")
except (OSError, subprocess.TimeoutExpired) as e:
    print(f"  ⚠️ no se pudo consultar la base con docker ({e}); se omite esa verificación")
st, r = llamar("DELETE", BASE3 + "/rostros/1", token=TOKEN)
check("eliminar un rostro que ya no existe → 404", st == 404, f"status {st}: {r}")
st, r = llamar("POST", BASE1 + "/login", {"nombre_usuario": "profesor1", "password": "profesor123"})
TOKEN_PROF = r.get("token", "")
st, r = llamar("PUT", BASE1 + "/alumnos/5/consentimiento", {"otorgado": False}, token=TOKEN_PROF)
check("un profesor no puede gestionar consentimientos → 403", st == 403, f"status {st}")

print("══ R.23: PROFESOR SOLO VE SUS CURSOS ══")
check("login profesor1", bool(TOKEN_PROF))
# Asistencia en el curso 2 (4°B) para que el filtro por curso tenga datos que ocultar.
# 2026-06-09 es martes → horario 5 (4°B, martes). El alumno 5 tiene apoderado (creado arriba).
st, r = llamar("POST", BASE2 + "/asistencia/marcar",
               {"id_curso": 2, "id_horario": 5, "fecha": "2026-06-09", "definitivo": True,
                "alumnos": [{"id_alumno": 4, "presente": True}, {"id_alumno": 5, "presente": False}]},
               token=TOKEN)
check("preparación: asistencia en curso ajeno (4°B)", st == 201, f"status {st}: {r}")
st, r = llamar("GET", BASE4 + "/reportes/pdf/curso/1", token=TOKEN_PROF, raw=True)
check("profesor: PDF de su curso (3°A) → 200", st == 200 and isinstance(r, bytes) and r[:4] == b"%PDF", f"status {st}")
st, r = llamar("GET", BASE4 + "/reportes/pdf/curso/2", token=TOKEN_PROF, raw=True)
check("profesor: PDF de curso ajeno (4°B) → 403", st == 403, f"status {st}")
st, r = llamar("GET", BASE4 + "/reportes/csv/curso/2", token=TOKEN_PROF, raw=True)
check("profesor: CSV de curso ajeno → 403", st == 403, f"status {st}")
st, r = llamar("GET", BASE4 + "/reportes/pdf/alumno/4", token=TOKEN_PROF, raw=True)
check("profesor: PDF de alumno de curso ajeno → 403", st == 403, f"status {st}")
st, r = llamar("GET", BASE4 + "/reportes/pdf/alumno/1", token=TOKEN_PROF, raw=True)
check("profesor: PDF de alumno propio → 200", st == 200, f"status {st}")
st, r = llamar("GET", BASE4 + "/reportes/asistencia/curso/2", token=TOKEN_PROF)
check("profesor: asistencia de curso ajeno → 403", st == 403, f"status {st}")
st, r = llamar("GET", BASE4 + "/reportes/asignaturas", token=TOKEN_PROF)
check("profesor: estadística global de asignaturas → 403", st == 403, f"status {st}")
st, r = llamar("GET", BASE4 + "/reportes/asistencia/riesgo?umbral=101", token=TOKEN_PROF)
cursos_vistos = {a.get("curso") for a in r.get("alumnos", [])} if isinstance(r, dict) else {"?"}
check("profesor: riesgo ve su curso y NO el ajeno", st == 200 and cursos_vistos == {"3°A"}, f"{st} {cursos_vistos}")
st, r = llamar("GET", BASE4 + "/reportes/asistencia/riesgo?umbral=101", token=TOKEN)
cursos_admin = {a.get("curso") for a in r.get("alumnos", [])} if isinstance(r, dict) else set()
check("admin: riesgo ve ambos cursos", st == 200 and cursos_admin == {"3°A", "4°B"}, f"{st} {cursos_admin}")
st, r = llamar("GET", BASE4 + "/reportes/pdf/curso/2", token=TOKEN, raw=True)
check("admin: PDF de cualquier curso → 200", st == 200, f"status {st}")

print("══ R.26: ALERTA DE ASISTENCIA BAJO 85 % ══")
# alumno 2 queda ausente y definitivo → 0 % de asistencia → alerta para admin y profesor jefe
st, r = llamar("POST", BASE2 + "/asistencia/marcar",
               {"id_curso": 1, "id_horario": 4, "fecha": FECHA_JUE, "definitivo": True,
                "alumnos": [{"id_alumno": 1, "presente": True}, {"id_alumno": 2, "presente": False}]},
               token=TOKEN)
check("registro definitivo genera alertas", st == 201 and r.get("alertas_generadas", 0) >= 2, f"status {st}: {r}")
st, r = llamar("GET", BASE1 + "/notificaciones", token=TOKEN)
alertas = [n for n in r.get("notificaciones", []) if "Rojas" in n.get("titulo", "")] if isinstance(r, dict) else []
check("admin recibe la alerta del alumno", len(alertas) >= 1 and r.get("no_leidas", 0) >= 1, str(r)[:120])
st, rr = llamar("GET", BASE1 + "/notificaciones?limite=100", token=TOKEN)
con_apoderado = [n for n in rr.get("notificaciones", []) if "Herrera" in n.get("titulo", "")]
check("la alerta incluye nombre, teléfono y correo del apoderado",
      bool(con_apoderado) and all(x in con_apoderado[0]["mensaje"] for x in ("Rosa Herrera", "+56911112222", "rherrera@correo.cl")),
      con_apoderado[0]["mensaje"][:160] if con_apoderado else "sin alerta para alumno 5")
check("sin apoderado, la alerta lo indica",
      bool(alertas) and "no tiene apoderado registrado" in alertas[0].get("mensaje", ""),
      alertas[0].get("mensaje", "")[:120] if alertas else "")
st, r2 = llamar("GET", BASE1 + "/notificaciones", token=TOKEN_PROF)
check("el profesor jefe también la recibe", any("Rojas" in n.get("titulo", "") for n in r2.get("notificaciones", [])),
      str(r2)[:120])
st, r = llamar("POST", BASE2 + "/asistencia/marcar",
               {"id_curso": 1, "id_horario": 4, "fecha": FECHA_JUE, "definitivo": True,
                "alumnos": [{"id_alumno": 1, "presente": True}, {"id_alumno": 2, "presente": True}]},
               token=TOKEN)
check("asistencia definitiva NO se puede modificar → 409", st == 409 and "definitiva" in str(r.get("error", "")),
      f"status {st}: {r}")
# 2026-06-08 es lunes → horario 1 (3°A, lunes, Matemáticas)
st, r = llamar("POST", BASE2 + "/asistencia/marcar",
               {"id_curso": 1, "id_horario": 1, "fecha": "2026-06-08", "definitivo": True,
                "alumnos": [{"id_alumno": 1, "presente": True}, {"id_alumno": 2, "presente": False}]},
               token=TOKEN)
check("no se repite la alerta el mismo día", st == 201 and r.get("alertas_generadas") == 0, f"status {st}: {r}")
if alertas:
    st, r = llamar("PATCH", BASE1 + f"/notificaciones/{alertas[0]['id']}/leida", token=TOKEN)
    check("marcar notificación como leída", st == 200, f"status {st}: {r}")
st, r = llamar("PATCH", BASE1 + "/notificaciones/leer-todas", token=TOKEN)
check("marcar todas como leídas", st == 200, f"status {st}: {r}")
st, r = llamar("GET", BASE1 + "/notificaciones", token=TOKEN)
check("sin notificaciones pendientes", r.get("no_leidas") == 0, str(r)[:80])
st, r = llamar("GET", BASE1 + "/notificaciones")
check("notificaciones sin token → 401", st == 401, f"status {st}")

print("══ REGLAS DEL REGISTRO DE ASISTENCIA (las hace cumplir el servidor) ══")
st, r = llamar("POST", BASE2 + "/asistencia/marcar-facial",
               {"id_alumno": 1, "id_horario": 4, "fecha": FECHA_JUE, "confianza": 0.9}, token=TOKEN)
check("marca facial sobre asistencia definitiva → 409", st == 409, f"status {st}: {r}")
# horario 2 = lunes, Lenguaje 3°A, lo dicta el profesor 2 (no profesor1)
st, r = llamar("POST", BASE2 + "/asistencia/marcar",
               {"id_curso": 1, "id_horario": 2, "fecha": "2026-06-15",
                "alumnos": [{"id_alumno": 1, "presente": True}]}, token=TOKEN_PROF)
check("profesor no registra una clase ajena → 403", st == 403 and "asignada" in str(r.get("error", "")),
      f"status {st}: {r}")
st, r = llamar("POST", BASE2 + "/asistencia/marcar",
               {"id_curso": 1, "id_horario": 1, "fecha": "2026-06-15",
                "alumnos": [{"id_alumno": 1, "presente": True}]}, token=TOKEN_PROF)
check("profesor no registra un día que no es hoy → 403", st == 403 and "día que corresponde" in str(r.get("error", "")),
      f"status {st}: {r}")
hoy = datetime.date.today()
lunes_futuro = hoy + datetime.timedelta(days=(7 - hoy.weekday()) % 7 + 7)
st, r = llamar("POST", BASE2 + "/asistencia/marcar",
               {"id_curso": 1, "id_horario": 1, "fecha": lunes_futuro.isoformat(),
                "alumnos": [{"id_alumno": 1, "presente": True}]}, token=TOKEN)
check("ni el admin registra una fecha futura → 400", st == 400 and "futura" in str(r.get("error", "")),
      f"status {st}: {r}")
st, r = llamar("POST", BASE2 + "/asistencia/marcar",
               {"id_curso": 1, "id_horario": 1, "fecha": "2026-06-29",
                "alumnos": [{"id_alumno": 1, "presente": True}]}, token=TOKEN)
check("no se registra asistencia en un feriado → 400", st == 400 and "feriado" in str(r.get("error", "")),
      f"status {st}: {r}")
st, r = llamar("POST", BASE2 + "/asistencia/marcar",
               {"id_curso": 1, "id_horario": 4, "fecha": "2026-06-18",
                "alumnos": [{"id_alumno": 1, "presente": True}, {"id_alumno": 4, "presente": True}]}, token=TOKEN)
check("alumno de otro curso en la lista → 400", st == 400 and "no pertenecen" in str(r.get("error", "")),
      f"status {st}: {r}")

print("══ JUSTIFICACIONES ══")
st, hist = llamar("GET", BASE2 + "/asistencia/alumno/2", token=TOKEN)
falta = next((h for h in hist if not h.get("presente")), None) if isinstance(hist, list) else None
presente = next((h for h in (hist if isinstance(hist, list) else []) if h.get("presente")), None)
st, r = llamar("POST", BASE2 + "/asistencia/justificar",
               {"id_asistencia_detalle": (falta or {}).get("id_detalle"), "motivo": "Control médico con certificado"}, token=TOKEN)
check("justificar una inasistencia", st == 201, f"status {st}: {r}")
st, r = llamar("POST", BASE2 + "/asistencia/justificar",
               {"id_asistencia_detalle": (falta or {}).get("id_detalle"), "motivo": "Otra vez lo mismo"}, token=TOKEN)
check("no se justifica dos veces la misma falta → 409", st == 409, f"status {st}: {r}")
st, h1 = llamar("GET", BASE2 + "/asistencia/alumno/1", token=TOKEN)
pres1 = next((h for h in (h1 if isinstance(h1, list) else []) if h.get("presente")), None)
st, r = llamar("POST", BASE2 + "/asistencia/justificar",
               {"id_asistencia_detalle": (pres1 or {}).get("id_detalle"), "motivo": "No corresponde"}, token=TOKEN)
check("no se justifica una clase con el alumno presente → 400", st == 400, f"status {st}: {r}")

print("══ CALIFICACIONES ══")
st, per = llamar("POST", BASE1 + "/periodos",
                 {"nombre": "Prueba automática", "fecha_inicio": "2026-03-01", "fecha_fin": "2026-07-15"}, token=TOKEN)
st, ev = llamar("POST", BASE1 + "/evaluaciones",
                {"nombre": "Control 1", "fecha": "2026-05-10", "id_asignatura": 1,
                 "id_periodo": per.get("id"), "tipo_evaluacion": "control"}, token=TOKEN)
check("preparación: evaluación de Matemáticas", st == 201, f"status {st}: {ev}")
st, r = llamar("POST", BASE1 + f"/evaluaciones/{ev.get('id')}/calificaciones",
               {"calificaciones": [{"id_alumno": 1, "nota": 8}]}, token=TOKEN)
check("nota fuera de la escala 1.0–7.0 → 400 (no se ignora)", st == 400, f"status {st}: {r}")
st, r = llamar("POST", BASE1 + f"/evaluaciones/{ev.get('id')}/calificaciones",
               {"calificaciones": [{"id_alumno": 1, "nota": 6.5}]}, token=TOKEN_PROF)
check("profesor califica a su alumno", st == 200, f"status {st}: {r}")
st, r = llamar("POST", BASE1 + f"/evaluaciones/{ev.get('id')}/calificaciones",
               {"calificaciones": [{"id_alumno": 4, "nota": 6.0}]}, token=TOKEN_PROF)
check("profesor NO califica a alumno de curso ajeno → 403", st == 403, f"status {st}: {r}")
llamar("DELETE", BASE1 + f"/evaluaciones/{ev.get('id')}", token=TOKEN)
llamar("DELETE", BASE1 + f"/periodos/{per.get('id')}", token=TOKEN)

print("══ VALIDACIÓN DE DATOS EN EL SERVIDOR ══")
st, r = llamar("POST", BASE1 + "/alumnos",
               {"rut": "15000000-1", "nombre": "<img src=x onerror=alert(1)>", "apellido_paterno": "Prueba", "id_curso": 1},
               token=TOKEN)
check("nombre con HTML → 400 (no se guarda)", st == 400, f"status {st}: {r}")
st, r = llamar("POST", BASE1 + "/alumnos",
               {"rut": "12345678-9", "nombre": "Ana", "apellido_paterno": "Prueba", "id_curso": 1}, token=TOKEN)
check("RUT con dígito verificador malo → 400", st == 400 and "RUT" in str(r.get("error", "")), f"status {st}: {r}")
st, r = llamar("PUT", BASE1 + "/profesores/2", {"rut": "15000000-9"}, token=TOKEN)
check("editar el RUT de un profesor lo guarda", st == 200 and r.get("rut") == "15000000-9", f"status {st}: {r}")
st, r = llamar("PUT", BASE1 + "/profesores/2", {"rut": "15000000-1"}, token=TOKEN)
check("editar profesor con RUT inválido → 400", st == 400, f"status {st}: {r}")
st, r = llamar("POST", BASE1 + "/apoderados",
               {"rut": "15000000-9", "nombre": "Pedro Rojas", "parentesco": "Abuelo/a"}, token=TOKEN)
check("apoderado con parentesco Abuelo/a se acepta", st == 201, f"status {st}: {r}")
st, r = llamar("POST", BASE1 + "/apoderados",
               {"rut": "16000000-7", "nombre": "Luis Soto", "parentesco": "Vecino"}, token=TOKEN)
check("parentesco fuera de la lista → 400", st == 400, f"status {st}: {r}")
st, r = llamar("POST", BASE1 + "/apoderados",
               {"rut": "11111111-1", "nombre": "Pedro Soto", "parentesco": "Padre"}, token=TOKEN)
check("apoderado con el RUT de un alumno → 409", st == 409, f"status {st}: {r}")
st, r = llamar("POST", BASE1 + "/alumnos",
               {"rut": "15000000-9", "nombre": "Pedro", "apellido_paterno": "Rojas", "id_curso": 1}, token=TOKEN)
check("alumno con el RUT de un apoderado → 409", st == 409, f"status {st}: {r}")
st, r = llamar("POST", BASE1 + "/alumnos/importar",
               {"alumnos": [{"rut": "12345678-5", "nombre": "<b>x</b>", "apellido_paterno": "Prueba", "curso": "3°A"}]},
               token=TOKEN)
check("importación CSV con HTML se rechaza", st == 400 or (st == 200 and r.get("importados") == 0), f"status {st}: {r}")
st, r = llamar("POST", BASE2 + "/asistencia/justificar",
               {"id_asistencia_detalle": 1, "motivo": "<script>alert(1)</script> enfermo"}, token=TOKEN)
check("motivo de justificación con HTML → 400", st == 400 and "HTML" in str(r.get("error", "")), f"status {st}: {r}")
st, r = llamar("POST", BASE1 + "/comunicados",
               {"titulo": "Reunión", "contenido": "Traer notas < 4 para revisar <3"}, token=TOKEN)
check("un '<' suelto en un comunicado sí se acepta", st == 201, f"status {st}: {r}")
st, r = llamar("POST", BASE1 + "/alumnos",
               {"rut": "12345678-5", "nombre": "Dante", "apellido_paterno": "D'Angelo", "id_curso": 1}, token=TOKEN)
check("apellido con apóstrofe (D'Angelo) se acepta", st == 201, f"status {st}: {r}")

st, r = llamar("POST", BASE1 + "/usuarios",
               {"nombre_usuario": "prueba.clave", "password": "abc123", "tipo_persona": "admin"}, token=TOKEN)
check("contraseña débil al crear usuario → 400", st == 400 and "8 caracteres" in str(r.get("error", "")), f"status {st}: {r}")
st, r = llamar("POST", BASE1 + "/usuarios",
               {"nombre_usuario": "prueba.clave", "password": "Segura#2026", "tipo_persona": "admin"}, token=TOKEN)
check("contraseña que cumple la política → 201", st == 201, f"status {st}: {r}")
st, r = llamar("PATCH", BASE1 + f"/usuarios/{(r or {}).get('id')}/password", {"nueva_password": "sinmayus1!"}, token=TOKEN)
check("cambio a contraseña sin mayúscula → 400", st == 400, f"status {st}: {r}")

print("══ CRUD: FALLAS DE LA AUDITORÍA DEL 30-11 ══")
def rut(num):
    s, m = 0, 2
    for d in reversed(str(num)):
        s += int(d) * m
        m = 2 if m == 7 else m + 1
    dv = 11 - s % 11
    return f"{num}-{'0' if dv == 11 else 'K' if dv == 10 else dv}"

# Importación: una fila con error no tumba a las demás
rut_rep = llamar("GET", BASE1 + "/alumnos/1", token=TOKEN)[1].get("rut")
st, r = llamar("POST", BASE1 + "/alumnos/importar", {"alumnos": [
    {"rut": rut(17171717), "nombre": "Ana", "apellido_paterno": "Uno", "curso": "1"},
    {"rut": rut_rep, "nombre": "Repetido", "apellido_paterno": "Dos", "curso": "1"},
    {"rut": rut(18181818), "nombre": "Beto", "apellido_paterno": "Tres", "curso": "1"}]}, token=TOKEN)
ruts = [a.get("rut") for a in llamar("GET", BASE1 + "/alumnos", token=TOKEN)[1]]
check("importar alumnos: el RUT repetido no anula las filas válidas",
      st == 200 and r.get("importados") == 2 and rut(17171717) in ruts and rut(18181818) in ruts, f"status {st}: {r}")
st, r = llamar("POST", BASE1 + "/alumnos/importar", {"alumnos": [
    {"rut": rut(13131313), "nombre": "Ceci", "apellido_paterno": "Cuatro", "curso": "999"}]}, token=TOKEN)
check("importar alumnos: un curso por número inexistente se informa en la fila",
      st == 200 and r.get("importados") == 0 and "curso" in str(r.get("errores", "")), f"status {st}: {r}")
rut_prof = llamar("GET", BASE1 + "/profesores/1", token=TOKEN)[1].get("rut")
st, r = llamar("POST", BASE1 + "/profesores/importar", {"profesores": [
    {"rut": rut(19191919), "nombre": "Carla", "apellido_paterno": "Uno"},
    {"rut": rut_prof, "nombre": "Repetido", "apellido_paterno": "Dos"},
    {"rut": rut(16161616), "nombre": "Dario", "apellido_paterno": "Tres"}]}, token=TOKEN)
ruts = [p.get("rut") for p in llamar("GET", BASE1 + "/profesores", token=TOKEN)[1]]
check("importar profesores: el RUT repetido no anula las filas válidas",
      st == 200 and r.get("importados") == 2 and rut(19191919) in ruts and rut(16161616) in ruts, f"status {st}: {r}")

# Períodos
st, p_act = llamar("POST", BASE1 + "/periodos",
                   {"nombre": "Auditoría", "fecha_inicio": "2026-08-01", "fecha_fin": "2026-12-15", "activo": True}, token=TOKEN)
st, r = llamar("POST", BASE1 + "/periodos",
               {"nombre": "Malo", "fecha_inicio": "2026-13-45", "fecha_fin": "2026-12-15", "activo": True}, token=TOKEN)
activos = [p for p in llamar("GET", BASE1 + "/periodos", token=TOKEN)[1] if p.get("activo")]
check("período con fecha inválida → 400 y el período activo se mantiene", st == 400 and len(activos) == 1, f"status {st}: {r} · activos {len(activos)}")
st, r = llamar("POST", BASE1 + "/periodos", {"nombre": "Al revés", "fecha_inicio": "2026-12-01", "fecha_fin": "2026-03-01"}, token=TOKEN)
check("período con término antes del inicio → 400", st == 400, f"status {st}: {r}")

# Notas: una asignatura dictada en dos cursos se califica curso por curso
st, ev_len = llamar("POST", BASE1 + "/evaluaciones", {"nombre": "Prueba 1", "fecha": "2026-09-10", "id_asignatura": 2,
                                                      "id_periodo": p_act.get("id"), "tipo_evaluacion": "prueba"}, token=TOKEN)
st, r = llamar("GET", BASE1 + f"/evaluaciones/{ev_len.get('id')}/calificaciones", token=TOKEN)
check("notas: la evaluación ofrece los dos cursos donde se dicta la asignatura", st == 200 and len(r.get("cursos", [])) == 2, f"status {st}: {str(r)[:120]}")
st, r2 = llamar("GET", BASE1 + f"/evaluaciones/{ev_len.get('id')}/calificaciones?id_curso=2", token=TOKEN)
check("notas: se pueden cargar los alumnos del segundo curso", st == 200 and r2.get("evaluacion", {}).get("id_curso") == 2 and len(r2.get("calificaciones", [])) > 0,
      f"status {st}: {str(r2)[:120]}")
st, r = llamar("POST", BASE1 + "/evaluaciones", {"nombre": "X", "fecha": "2026-09-10", "id_asignatura": 2,
                                                 "id_periodo": p_act.get("id"), "porcentaje": 150}, token=TOKEN)
check("evaluación con ponderación 150 → 400", st == 400, f"status {st}: {r}")
st, r = llamar("PUT", BASE1 + f"/evaluaciones/{ev_len.get('id')}", {"tipo_evaluacion": "cualquiera"}, token=TOKEN)
check("editar evaluación con un tipo inválido → 400", st == 400, f"status {st}: {r}")
st, e60 = llamar("POST", BASE1 + "/evaluaciones", {"nombre": "P60", "fecha": "2026-09-01", "id_asignatura": 1, "id_periodo": p_act.get("id"), "porcentaje": 60}, token=TOKEN)
st, e40 = llamar("POST", BASE1 + "/evaluaciones", {"nombre": "P40", "fecha": "2026-09-02", "id_asignatura": 1, "id_periodo": p_act.get("id"), "porcentaje": 40}, token=TOKEN)
llamar("POST", BASE1 + f"/evaluaciones/{e60.get('id')}/calificaciones", {"calificaciones": [{"id_alumno": 1, "nota": 7.0}]}, token=TOKEN)
llamar("POST", BASE1 + f"/evaluaciones/{e40.get('id')}/calificaciones", {"calificaciones": [{"id_alumno": 1, "nota": 2.0}]}, token=TOKEN)
prom = [p for p in llamar("GET", BASE1 + "/evaluaciones/alumno/1", token=TOKEN)[1].get("promedios", []) if p.get("periodo") == "Auditoría"]
check("promedio ponderado: 7,0 al 60 % y 2,0 al 40 % dan 5,0", prom and float(prom[0].get("promedio")) == 5.0, str(prom))
st, r = llamar("PUT", BASE1 + f"/evaluaciones/{e60.get('id')}", {"id_asignatura": 2}, token=TOKEN)
check("una evaluación con notas no cambia de asignatura → 409", st == 409, f"status {st}: {r}")

# Usuarios
st, r = llamar("POST", BASE1 + "/usuarios", {"nombre_usuario": "profesorsuelto", "password": "Clave.Segura2026", "tipo_persona": "profesor"}, token=TOKEN)
check("cuenta de profesor sin profesor asociado → 400", st == 400, f"status {st}: {r}")
st, a2 = llamar("POST", BASE1 + "/usuarios", {"nombre_usuario": "admin.dos", "password": "Clave.Segura2026", "tipo_persona": "admin"}, token=TOKEN)
T2 = llamar("POST", BASE1 + "/login", {"nombre_usuario": "admin.dos", "password": "Clave.Segura2026"})[1].get("token")
st, r = llamar("PUT", BASE1 + f"/usuarios/{a2.get('id')}", {"activo": False}, token=T2)
check("un admin no se desactiva a sí mismo editando → 400", st == 400, f"status {st}: {r}")
st, r = llamar("PUT", BASE1 + f"/usuarios/{a2.get('id')}", {"tipo_persona": "nadie"}, token=TOKEN)
check("editar usuario con un tipo inválido → 400", st == 400, f"status {st}: {r}")

# Apoderado que dio el consentimiento
st, apo = llamar("POST", BASE1 + "/apoderados", {"rut": rut(15151515), "nombre": "Carmen Soto", "telefono": "+56922223333", "parentesco": "Madre"}, token=TOKEN)
llamar("POST", BASE1 + f"/apoderados/{apo.get('id')}/vincular", {"id_alumno": 3}, token=TOKEN)
llamar("PUT", BASE1 + "/alumnos/3/consentimiento", {"otorgado": True, "id_apoderado": apo.get("id")}, token=TOKEN)
st, r = llamar("DELETE", BASE1 + f"/apoderados/{apo.get('id')}", token=TOKEN)
check("no se elimina al apoderado que dio un consentimiento vigente → 409", st == 409 and "consentimiento" in str(r.get("error", "")), f"status {st}: {r}")
st, r = llamar("DELETE", BASE1 + f"/apoderados/{apo.get('id')}/desvincular/3", token=TOKEN)
check("ni se desvincula de ese alumno → 409", st == 409, f"status {st}: {r}")

# Historial: horarios, alumnos, cursos, profesores y asignaturas
st, r = llamar("PUT", BASE1 + "/horarios/4", {"id_curso": 2}, token=TOKEN)
check("un horario con asistencia no cambia de curso → 409", st == 409, f"status {st}: {r}")
st, r = llamar("DELETE", BASE1 + "/alumnos/1", token=TOKEN)
check("un alumno con asistencias o notas no se elimina: se indica desactivarlo → 409", st == 409 and "Desactív" in str(r.get("error", "")), f"status {st}: {r}")
st, r = llamar("PATCH", BASE1 + "/alumnos/2/desactivar", {}, token=TOKEN)
activo = llamar("GET", BASE1 + "/alumnos/2", token=TOKEN)[1].get("activo")
check("desactivar alumno conserva el registro como inactivo", st == 200 and activo is False, f"status {st}: {r}")
st, r = llamar("PATCH", BASE1 + "/alumnos/2/reactivar", {}, token=TOKEN)
check("y se puede reactivar", st == 200, f"status {st}: {r}")
st, r = llamar("PATCH", BASE1 + "/cursos/1/desactivar", {}, token=TOKEN)
check("un curso con alumnos activos no se desactiva → 409", st == 409, f"status {st}: {r}")
st, r = llamar("PATCH", BASE1 + "/profesores/1/desactivar", {}, token=TOKEN)
check("un profesor con clases asignadas no se desactiva → 409", st == 409, f"status {st}: {r}")
st, pnuevo = llamar("POST", BASE1 + "/profesores", {"rut": rut(12121212), "nombre": "Elena", "apellido_paterno": "Mora"}, token=TOKEN)
llamar("POST", BASE1 + "/usuarios", {"nombre_usuario": "emora", "password": "Clave.Segura2026", "tipo_persona": "profesor",
                                     "id_profesor": pnuevo.get("id")}, token=TOKEN)
st, r = llamar("DELETE", BASE1 + f"/profesores/{pnuevo.get('id')}", token=TOKEN)
check("un profesor con cuenta de acceso no se elimina (la cuenta quedaría suelta) → 409", st == 409 and "cuenta" in str(r.get("error", "")), f"status {st}: {r}")
st, r = llamar("PATCH", BASE1 + f"/profesores/{pnuevo.get('id')}/desactivar", {}, token=TOKEN)
cuenta_activa = [u for u in llamar("GET", BASE1 + "/usuarios", token=TOKEN)[1] if u.get("nombre_usuario") == "emora"]
check("desactivar al profesor bloquea también su cuenta", st == 200 and cuenta_activa and cuenta_activa[0].get("activo") is False, f"status {st}: {r}")
st, asz = llamar("POST", BASE1 + "/asignaturas", {"nombre": "Filosofia", "codigo": "FIL"}, token=TOKEN)
llamar("POST", BASE1 + "/evaluaciones", {"nombre": "Ensayo", "fecha": "2026-09-05", "id_asignatura": asz.get("id"), "id_periodo": p_act.get("id")}, token=TOKEN)
st, r = llamar("DELETE", BASE1 + f"/asignaturas/{asz.get('id')}", token=TOKEN)
check("una asignatura con evaluaciones no se elimina → 409", st == 409, f"status {st}: {r}")

# Datos mal enviados: mensaje claro (400), no error interno (500)
for nombre, metodo, url, body in [
        ("alumno con un curso inexistente", "POST", BASE1 + "/alumnos", {"rut": rut(14141414), "nombre": "Luis", "apellido_paterno": "Paz", "id_curso": 999}),
        ("ficha médica de un alumno inexistente", "POST", BASE1 + "/ficha-medica", {"id_alumno": 999}),
        ("id no numérico", "DELETE", BASE1 + "/comunicados/abc", None),
        ("feriado con fecha inexistente", "POST", BASE1 + "/feriados", {"fecha": "2026-02-30", "descripcion": "x"}),
        ("evaluación de una asignatura inexistente", "POST", BASE1 + "/evaluaciones",
         {"nombre": "x", "fecha": "2026-09-10", "id_asignatura": 999, "id_periodo": p_act.get("id")})]:
    st, r = llamar(metodo, url, body, token=TOKEN)
    check(f"{nombre} → 400 con mensaje", st == 400, f"status {st}: {r}")

print("══ CORS: SOLO LA RED LOCAL DEL COLEGIO ══")
def preflight(url, origen, metodo):
    req = urllib.request.Request(url, method="OPTIONS")
    req.add_header("Origin", origen); req.add_header("Access-Control-Request-Method", metodo)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.headers.get("Access-Control-Allow-Origin"), r.headers.get("Access-Control-Allow-Methods") or ""
    except urllib.error.HTTPError as e:
        return e.headers.get("Access-Control-Allow-Origin"), e.headers.get("Access-Control-Allow-Methods") or ""
o, m = preflight(BASE3 + "/rostros/1", "http://192.168.1.20:3000", "DELETE")
check("equipo de la red local puede eliminar un rostro (CORS con DELETE)", o == "http://192.168.1.20:3000" and "DELETE" in m, f"{o} {m}")
o, m = preflight(BASE1 + "/alumnos", "https://sitio-externo.com", "GET")
check("un sitio de internet queda bloqueado por CORS", o is None, f"{o}")

print("══ LOGIN: LÍMITE DE INTENTOS ══")
for _ in range(10):
    llamar("POST", BASE1 + "/login", {"nombre_usuario": "intruso_prueba", "password": "x"})
st, r = llamar("POST", BASE1 + "/login", {"nombre_usuario": "intruso_prueba", "password": "x"})
check("11.º intento fallido → 429", st == 429, f"status {st}: {r}")
st, r = llamar("POST", BASE1 + "/login", {"nombre_usuario": "admin", "password": "admin123"})
check("el bloqueo no afecta a otros usuarios", st == 200, f"status {st}")

print()
print(f"RESULTADO: {ok} pruebas OK, {fallos} fallos")
sys.exit(1 if fallos else 0)
