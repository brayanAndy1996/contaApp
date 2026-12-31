import { describe, expect, it } from "vitest";
import { ACCIONES_AUDITORIA, accionAuditoriaSchema } from "./acciones.js";

// Spec 032 · T3 (rojo). Acciones de auditoría del envío a SUNAT (spec 032 CA-10, R-8; plan 032, Contratos: shared).
// Contrato fijado por estas pruebas (packages/shared/src/auditoria/acciones.ts): ACCIONES_AUDITORIA suma estas 9 (71 + 9 = 80), con forma
// entidad.hecho. CA-10 pide auditar preparar, confirmar, ticket recibido, estado final, incierto, verificación, aceptar, registrar preliminar
// y el cambio de interruptor:
//  - `envio.preparado` (preparar), `envio.confirmado` (confirmar, actor usuario), `envio.ticket_recibido` (el worker recibe el numTicket),
//    `envio.finalizado` (estado final del ticket o rechazo), `envio.incierto` (corte tras la creación TUS), `envio.verificado` («Verificar en SUNAT»),
//    `envio.propuesta_aceptada` y `envio.preliminar_registrado` (acciones separadas, P-7).
//  - `plataforma.escritura_cambiada`: el super-admin enciende o apaga la bandera de escritura de un estudio (P-6); `datos` = solo el estudio y el valor.
//  `sunat.envio` (reservada desde 017) no se toca ni se reutiliza.
const ENVIO = [
  "envio.preparado",
  "envio.confirmado",
  "envio.ticket_recibido",
  "envio.finalizado",
  "envio.incierto",
  "envio.verificado",
  "envio.propuesta_aceptada",
  "envio.preliminar_registrado",
];
const NUEVAS = [...ENVIO, "plataforma.escritura_cambiada"];

describe("acciones de auditoría de 032", () => {
  it.each(NUEVAS)("ACCIONES_AUDITORIA incluye %s", (a) => {
    expect(ACCIONES_AUDITORIA as readonly string[]).toContain(a);
  });
  it.each(NUEVAS)("accionAuditoriaSchema acepta %s", (a) => {
    expect(accionAuditoriaSchema.safeParse(a).success).toBe(true);
  });
  it("suma exactamente ocho acciones con prefijo envio.", () => {
    expect(ACCIONES_AUDITORIA.filter((a) => a.startsWith("envio.")).sort()).toEqual([...ENVIO].sort());
  });
  it("las acciones plataforma.* de antes siguen y se suma plataforma.escritura_cambiada", () => {
    expect(ACCIONES_AUDITORIA.filter((a) => a.startsWith("plataforma.")).sort()).toEqual(
      ["plataforma.escritura_cambiada", "plataforma.plan_editado", "plataforma.suscripcion_asignada"].sort(),
    );
  });
  it("el catálogo queda en 81, sin repetidos y todas con forma entidad.hecho", () => {
    expect(ACCIONES_AUDITORIA).toHaveLength(83); // 075: + 2 acciones buzon.lectura_*; 059b: + venta.corregida
    expect(new Set(ACCIONES_AUDITORIA).size).toBe(ACCIONES_AUDITORIA.length);
    for (const a of ACCIONES_AUDITORIA) expect(a).toMatch(/^[a-z]+\.[a-z_]+$/);
  });
  it.each([
    "envio",
    "envio.",
    "envio.enviado",
    "envio.preparada",
    "Envio.preparado",
    "envio.preparado ",
    "envios.preparado",
    "plataforma.escritura",
    "plataforma.escritura_apagada",
  ])("accionAuditoriaSchema rechaza %j", (a) => {
    expect(accionAuditoriaSchema.safeParse(a).success).toBe(false);
  });
  it("las acciones previas siguen: sesion.ingreso, periodo.estado_cambiado, archivo.generado, compras.propuesta_importada y sunat.envio", () => {
    for (const a of ["sesion.ingreso", "periodo.estado_cambiado", "archivo.generado", "compras.propuesta_importada", "sunat.envio"]) {
      expect(ACCIONES_AUDITORIA as readonly string[]).toContain(a);
    }
  });
});
