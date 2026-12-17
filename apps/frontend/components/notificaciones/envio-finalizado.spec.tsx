import { describe, expect, it } from "vitest";
import { MENSAJES, mensajeDeError } from "../../lib/acceso";
import { destinoDe, MENSAJES_NOTIFICACIONES, notificacionDeFila, type NotificacionVista } from "../../lib/notificaciones";
import { TEXTO_HOSTIL } from "../../pruebas/compras";
import { textoNotificacion } from "./texto-notificacion";

// Spec 032 · T15 (plan D-23, D-24). Texto de `envio_finalizado`: el envío a SUNAT del creador llegó a un estado final.
//   {tipo: "envio_finalizado", cliente: {id, razonSocial}, trabajoId: null, params: {operacion, libro, periodo, estado}}.
//   «<Operación> de <razón social> (<libro> MM/AAAA): <final>.» Nunca el código crudo ni el RUC; un código desconocido da el genérico.

const CLIENTE = "00000000-0000-4000-8000-0000000000c1";
const NOTIF = "00000000-0000-4000-8000-0000000000a9";

const crudo = (params: Record<string, unknown>, razonSocial = "SAN JUAN SAC") => ({
  id: NOTIF,
  tipo: "envio_finalizado",
  creadaEn: "2026-12-08T08:00:00.000Z",
  leidaEn: null,
  cliente: { id: CLIENTE, razonSocial },
  trabajoId: null,
  params,
});
const vista = (params: Record<string, unknown>, razonSocial?: string) =>
  crudo(params, razonSocial) as unknown as NotificacionVista;
const base = { operacion: "reemplazar", libro: "compras", periodo: "202610" };

describe("texto de envio_finalizado", () => {
  it.each([
    ["sin_errores", "Envío a SUNAT de SAN JUAN SAC (compras 10/2026): terminó sin errores."],
    ["con_errores", "Envío a SUNAT de SAN JUAN SAC (compras 10/2026): terminó con errores; revísalos en el periodo."],
    ["rechazado", "Envío a SUNAT de SAN JUAN SAC (compras 10/2026): SUNAT rechazó el envío."],
    ["cancelado", "Envío a SUNAT de SAN JUAN SAC (compras 10/2026): se canceló; no se envió nada a SUNAT."],
    [
      "requiere_no_domiciliados",
      "Envío a SUNAT de SAN JUAN SAC (compras 10/2026): SUNAT pide completar los no domiciliados en el portal.",
    ],
  ])("%s", (estado, esperado) => {
    expect(textoNotificacion(vista({ ...base, estado }))).toBe(esperado);
  });

  it("nombra la operación y el libro", () => {
    expect(textoNotificacion(vista({ operacion: "aceptar", libro: "ventas", periodo: "202601", estado: "sin_errores" }))).toBe(
      "Aceptación de la propuesta en SUNAT de SAN JUAN SAC (ventas 01/2026): terminó sin errores.",
    );
    expect(textoNotificacion(vista({ ...base, operacion: "preliminar", estado: "cancelado" }))).toContain(
      "Registro del preliminar en SUNAT",
    );
  });

  it("un código desconocido da el texto genérico, sin el código crudo", () => {
    for (const p of [
      { ...base, estado: "otro_estado" },
      { ...base, operacion: "borrar", estado: "sin_errores" },
      { ...base, libro: "diario", estado: "sin_errores" },
      { ...base, periodo: "2026-10", estado: "sin_errores" },
    ]) {
      const t = textoNotificacion(vista(p));
      expect(t).toBe(MENSAJES_NOTIFICACIONES.genericoTexto);
    }
  });

  it("la razón social hostil sale literal y nunca aparecen los códigos", () => {
    const t = textoNotificacion(vista({ ...base, estado: "cancelado" }, TEXTO_HOSTIL));
    expect(t).toContain(TEXTO_HOSTIL);
    expect(t).not.toMatch(/envio_finalizado|reemplazar|cancelado\b|202610/);
  });

  it("el esquema de shared la trae como envio_finalizado y lleva a la ficha del cliente", () => {
    const n = notificacionDeFila(crudo({ ...base, estado: "sin_errores" }));
    expect(n?.tipo).toBe("envio_finalizado");
    expect(destinoDe(vista({ ...base, estado: "sin_errores" }))).toBe(`/clientes/${CLIENTE}`);
  });
});

describe("archivar con un envío en curso (D-24)", () => {
  it("409 envio_en_curso tiene su mensaje; otro 409 sigue siendo el genérico", () => {
    expect(mensajeDeError(409, { codigo: "envio_en_curso" })).toBe(MENSAJES.envioEnCurso);
    expect(mensajeDeError(409, { codigo: "otro" })).toBe(MENSAJES.errorGeneral);
  });
});
