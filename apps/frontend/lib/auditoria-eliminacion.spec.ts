import { describe, expect, it } from "vitest";
import { ACCIONES_FILTRABLES, textoAccion, textoDetalle } from "./auditoria";

// Spec 037 · T6 (rojo; CA-7 UI). Historial (031): las acciones de la eliminación salen en español, sin códigos ni la marca de anonimizado.
// Contrato (T12), `lib/auditoria.ts`:
//   cliente.eliminacion_solicitada → «Solicitó eliminar un cliente»  · detalle `{purgaEn}` → «Se eliminará el 6/12/2026»
//   cliente.eliminacion_cancelada  → «Canceló la eliminación de un cliente» · detalle `{purgaEn}` → «Estaba programada para el 6/12/2026»
//   cliente.eliminado              → «Cliente eliminado» (antes «Eliminó un cliente») · detalle `{anonimizado: true}` o `{}` → «» (nunca «anonimizado» ni «true»)
//   `purgaEn` que no es una fecha ISO válida → sin línea de detalle (nunca HTML ni «Invalid Date»).
//   Las dos acciones nuevas están en `ACCIONES_FILTRABLES` con su texto.
const GENERICO = "Realizó una acción";
const PURGA = "2026-12-06T08:00:00.000Z";

describe("textoAccion · eliminación de clientes", () => {
  it.each([
    ["cliente.eliminacion_solicitada", "Solicitó eliminar un cliente"],
    ["cliente.eliminacion_cancelada", "Canceló la eliminación de un cliente"],
    ["cliente.eliminado", "Cliente eliminado"],
  ])("%s → «%s»", (accion, texto) => {
    expect(textoAccion(accion)).toBe(texto);
    expect(textoAccion(accion, { anonimizado: true })).toBe(texto);
    expect(textoAccion(accion)).not.toBe(GENERICO);
  });

  it("las tres son distintas de archivar, reactivar y crear", () => {
    const nuevas = ["cliente.eliminacion_solicitada", "cliente.eliminacion_cancelada", "cliente.eliminado"].map((a) => textoAccion(a));
    const previas = ["cliente.archivado", "cliente.reactivado", "cliente.creado", "cliente.editado"].map((a) => textoAccion(a));
    expect(new Set([...nuevas, ...previas]).size).toBe(nuevas.length + previas.length);
  });

  it("las dos acciones nuevas son filtrables, con su texto", () => {
    const por = new Map<string, string>(ACCIONES_FILTRABLES.map((a) => [a.valor, a.texto]));
    expect(por.get("cliente.eliminacion_solicitada")).toBe("Solicitó eliminar un cliente");
    expect(por.get("cliente.eliminacion_cancelada")).toBe("Canceló la eliminación de un cliente");
    expect(por.get("cliente.eliminado")).toBe("Cliente eliminado");
  });
});

describe("textoDetalle · eliminación de clientes", () => {
  it("solicitada: la fecha de purga como día de Lima", () => {
    expect(textoDetalle({ accion: "cliente.eliminacion_solicitada", datos: { purgaEn: PURGA } })).toBe("Se eliminará el 6/12/2026");
  });

  it("cancelada: la fecha que estaba programada", () => {
    expect(textoDetalle({ accion: "cliente.eliminacion_cancelada", datos: { purgaEn: PURGA } })).toBe(
      "Estaba programada para el 6/12/2026",
    );
  });

  it("cliente eliminado y anonimizado: sin detalle, sin la marca interna", () => {
    expect(textoDetalle({ accion: "cliente.eliminado", datos: { anonimizado: true } })).toBe("");
    expect(textoDetalle({ accion: "cliente.eliminado", datos: {} })).toBe("");
  });

  it.each([
    ["HTML", "<img src=x onerror=alert(1)>"],
    ["texto", "ayer"],
    ["número", 5],
    ["null", null],
  ])("un purgaEn %s no genera línea de detalle", (_n, purgaEn) => {
    for (const accion of ["cliente.eliminacion_solicitada", "cliente.eliminacion_cancelada"]) {
      const d = textoDetalle({ accion, datos: { purgaEn } });
      expect(d).toBe("");
    }
  });
});
