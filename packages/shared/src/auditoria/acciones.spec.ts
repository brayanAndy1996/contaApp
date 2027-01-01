import { describe, expect, it } from "vitest";
import { ACCIONES_AUDITORIA, accionAuditoriaSchema } from "./acciones.js";

// Spec 017 · T1 (rojo). Catálogo cerrado de acciones de auditoría (D-3, CA-1; plan, 0041).
// Contrato fijado por estas pruebas (packages/shared/src/auditoria/acciones.ts):
//  ACCIONES_AUDITORIA = las 25 acciones de D-3 + las 4 de la ronda adversarial R1 (T16: H-017-1 y H-017-2) + `credencial.descifrada`
//  (solo para la vista, D-6) + `sunat.envio` (reservada R2)
//  accionAuditoriaSchema = z.enum(ACCIONES_AUDITORIA)
const CATALOGO_D3 = [
  // Sesión
  "sesion.ingreso",
  // Acceso (005)
  "invitacion.creada",
  "invitacion.revocada",
  "miembro.alta",
  "miembro.rol_cambiado",
  "miembro.desactivado",
  "miembro.reactivado",
  "asignacion.agregada",
  "asignacion.quitada",
  // Clientes (007a)
  "cliente.creado",
  "cliente.editado",
  "cliente.archivado",
  "cliente.reactivado",
  // Credenciales (007b/008)
  "credencial.guardada",
  "credencial.verificada",
  "credencial.invalidada",
  // Libros (013/014/016/012b)
  "propuesta.cargada",
  "compra.operacion",
  "venta.agregada",
  "venta.excluida",
  "venta.restaurada",
  "venta.salto_justificado",
  "xml.subido",
  "periodo.estado_cambiado",
  "archivo.generado",
];
// Ronda adversarial R1 (T16): cambio de tipo de asignación (H-017-1) y escrituras que los grants permiten, ahora auditadas (H-017-2).
const RONDA_R1 = ["asignacion.tipo_cambiado", "miembro.eliminado", "cliente.eliminado", "invitacion.modificada"];
const EXTRAS = ["credencial.descifrada", "sunat.envio"];
// Spec 021 (T8): 8 acciones de reglas aprendidas (31 + 8 = 39).
const REGLAS_021 = ["regla.creada", "regla.editada", "regla.activada", "regla.desactivada", "regla.eliminada", "estudio.regla_motor", "estudio.aporte_catalogo", "compra.historial"];
// Spec 023 (T9): 5 acciones del buzón SOL (39 + 5 = 44).
// Spec 024 (T6): 2 acciones de atención (44 + 2 = 46).
// Spec 025 (T2): 2 acciones del aprendizaje de arranque (46 + 2 = 48).
const REGLAS_025 = ["regla.historial_importado", "regla.candidata_descartada"];
const BUZON_024 = ["buzon.atendido", "buzon.atencion_deshecha"];
// Spec 026 (T2): 4 acciones de la prorrata (48 + 4 = 52).
const PRORRATA_026 = ["prorrata.declaraciones_obtenidas", "prorrata.mes_manual_guardado", "prorrata.mes_manual_eliminado", "prorrata.usada_guardada"];
// Spec 027 (T2): 8 acciones del diccionario de gastos no deducibles (52 + 8 = 60).
const GND_027 = ["gnd.palabra_agregada", "gnd.palabra_desactivada", "gnd.palabra_reactivada", "gnd.palabra_aprendida", "gnd.global_desactivada", "gnd.global_reactivada", "gnd.umbral_cambiado", "gnd.categorias_cliente"];
// Spec 028 (T2): 1 acción de las preferencias de correo (60 + 1 = 61).
const CORREO_028 = ["correo.preferencia_cambiada"];
// Spec 030 (T7): 3 acciones de roles propios (61 + 3 = 64).
const ROLES_030 = ["rol.creado", "rol.editado", "rol.eliminado"];
// Spec 035 (T1): 2 acciones del cruce de ventas con SOL (64 + 2 = 66).
const VENTAS_035 = ["ventas.cruce_solicitado", "ventas.cruce_ejecutado"];
// Spec 033 (T19): 2 acciones de plataforma (suscripción asignada y plan editado) (66 + 2 = 68).
const PLATAFORMA_033 = ["plataforma.suscripcion_asignada", "plataforma.plan_editado"];
// Spec 037 (T1): 2 acciones de la eliminación de clientes (68 + 2 = 70).
const CLIENTES_037 = ["cliente.eliminacion_solicitada", "cliente.eliminacion_cancelada"];
// Spec 044 (T4): 1 acción de la importación de la propuesta de compras (70 + 1 = 71).
const COMPRAS_044 = ["compras.propuesta_importada"];
// Spec 032 (T3): 9 acciones del envío a SUNAT (71 + 9 = 80): 8 `envio.*` y el cambio del interruptor por el super-admin.
const ENVIOS_032 = ["envio.preparado", "envio.confirmado", "envio.ticket_recibido", "envio.finalizado", "envio.incierto", "envio.verificado", "envio.propuesta_aceptada", "envio.preliminar_registrado", "plataforma.escritura_cambiada"];
// Spec 059b (C1): 1 acción de corregir ventas, incluye poner en 0.00 y volver al original (80 + 1 = 81).
const VENTAS_059 = ["venta.corregida"];
// Spec 075 (T6): 2 acciones de la casilla «Activar buzón» (81 + 2 = 83).
const BUZON_075 = ["buzon.lectura_activada", "buzon.lectura_desactivada"];
const BUZON_023 = ["buzon.contenido_obtenido", "buzon.captura_solicitada", "buzon.apertura_solicitada", "buzon.contenido_visto", "buzon.adjunto_descargado"];

describe("ACCIONES_AUDITORIA", () => {
  it("es exactamente el catálogo de D-3, las 4 de la ronda R1, credencial.descifrada, sunat.envio y las 8 de 021, las 5 de 023, las 2 de 024, las 2 de 025, las 4 de 026, las 8 de 027, la de 028 y las 3 de 030", () => {
    expect([...ACCIONES_AUDITORIA].sort()).toEqual([...CATALOGO_D3, ...RONDA_R1, ...EXTRAS, ...REGLAS_021, ...BUZON_023, ...BUZON_024, ...REGLAS_025, ...PRORRATA_026, ...GND_027, ...CORREO_028, ...ROLES_030, ...VENTAS_035, ...PLATAFORMA_033, ...CLIENTES_037, ...COMPRAS_044, ...ENVIOS_032, ...VENTAS_059, ...BUZON_075].sort());
  });

  it("no repite acciones", () => {
    expect(new Set(ACCIONES_AUDITORIA).size).toBe(ACCIONES_AUDITORIA.length);
    expect(ACCIONES_AUDITORIA).toHaveLength(83); // 075: + 2 acciones buzon.lectura_*; 035: + 2 acciones ventas.cruce_*; 033: + 2 acciones plataforma.*; 037: + 2 acciones cliente.eliminacion_*; 044: + compras.propuesta_importada; 032: + 9 (8 envio.* y plataforma.escritura_cambiada); 059b: + venta.corregida
  });

  it("todas son minúsculas con forma entidad.hecho", () => {
    for (const a of ACCIONES_AUDITORIA) expect(a).toMatch(/^[a-z]+\.[a-z_]+$/);
  });
});

describe("accionAuditoriaSchema", () => {
  it.each([...CATALOGO_D3, ...RONDA_R1, ...EXTRAS, ...VENTAS_059])("acepta %s", (a) => {
    expect(accionAuditoriaSchema.safeParse(a).success).toBe(true);
  });

  it.each(["cliente.borrado", "Cliente.creado", "cliente.creado ", "", "sunat", null, 1, undefined])("rechaza %j", (a) => {
    expect(accionAuditoriaSchema.safeParse(a).success).toBe(false);
  });
});
