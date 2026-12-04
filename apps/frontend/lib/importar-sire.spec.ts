import { describe, expect, it } from "vitest";
import { MENSAJES_ARCHIVO_SIRE, mensajeDeArchivoSire } from "./importar-sire";
import { mensajeDeErrorImportacionCompras, type ErrorCompras } from "./compras";
import { mensajeDeErrorImportacionVentas } from "./ventas";

// Spec 044 (R-2, R-4): mensajes del archivo real del SIRE, iguales en ventas y compras.
describe("mensajes del archivo real del SIRE", () => {
  it("archivo_invalido manda al TXT o ZIP del portal SIRE, sin hablar del layout provisional", () => {
    const texto = mensajeDeArchivoSire(400, { codigo: "archivo_invalido" });
    expect(texto).toBe(MENSAJES_ARCHIVO_SIRE.archivoInvalido);
    expect(texto).toContain("portal SIRE");
    expect(texto).not.toMatch(/provisional/i);
  });

  it("layout_no_oficial dice que el formato es solo de pruebas y manda al archivo del portal", () => {
    const texto = mensajeDeArchivoSire(422, { codigo: "layout_no_oficial" });
    expect(texto).toBe(MENSAJES_ARCHIVO_SIRE.layoutNoOficial);
    expect(texto).toContain("solo existe para pruebas");
    expect(texto).toContain("portal SIRE");
  });

  it("ventas usa los textos nuevos", () => {
    expect(mensajeDeErrorImportacionVentas(400, { codigo: "archivo_invalido" })).toBe(
      MENSAJES_ARCHIVO_SIRE.archivoInvalido,
    );
    expect(mensajeDeErrorImportacionVentas(422, { codigo: "layout_no_oficial" })).toBe(
      MENSAJES_ARCHIVO_SIRE.layoutNoOficial,
    );
  });

  it.each([
    [422, "propuesta_demasiado_grande", MENSAJES_ARCHIVO_SIRE.propuestaGrande],
    [413, "archivo_demasiado_grande", MENSAJES_ARCHIVO_SIRE.archivoGrande],
  ])("compras y ventas coinciden en %i %s", (status, codigo, esperado) => {
    const errorCompras = { status, codigo, mensaje: "otro" } as unknown as ErrorCompras;
    expect(mensajeDeErrorImportacionCompras(errorCompras)).toBe(esperado);
    expect(mensajeDeErrorImportacionVentas(status, { codigo })).toBe(esperado);
  });
});
