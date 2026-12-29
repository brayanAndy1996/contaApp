import { describe, expect, it } from "vitest";
import { lineasDetalle } from "../../lib/auditoria";
import type { NotificacionVista } from "../../lib/notificaciones";
import { textoNotificacion } from "./texto-notificacion";

// Spec 060a · T10 (R-9): el motivo nuevo del trabajo tiene texto también en la notificación y en la auditoría.

describe("060a · motivo «rango_no_soportado» fuera de la pantalla de ventas", () => {
  it("la notificación de la descarga fallida dice la causa", () => {
    const n = {
      tipo: "trabajo_terminado",
      cliente: null,
      params: { tipoTrabajo: "sire.propuesta.descargar", estado: "error", motivo: "rango_no_soportado" },
    } as unknown as NotificacionVista;
    const texto = textoNotificacion(n);
    expect(texto).toContain("Nro Final (Rango)");
    expect(texto).not.toContain("rango_no_soportado");
  });

  it("la auditoría no lo llama «Otro motivo»", () => {
    const fila = { accion: "trabajo.fallido", datos: { motivo: "rango_no_soportado" }, objetivo: null };
    const lineas = lineasDetalle(fila as unknown as Parameters<typeof lineasDetalle>[0]).join(" · ");
    expect(lineas).toMatch(/^Motivo: .*rango/i);
  });
});
