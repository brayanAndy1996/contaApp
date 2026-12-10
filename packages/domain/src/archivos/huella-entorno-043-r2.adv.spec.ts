// Spec 043 · T7 ronda 2 (adversario). Huella «h2» (H-043-2) y R-9 (`permiteProvisional`). Solo API pública del dominio y datos
// sintéticos (R-7). Las pruebas que fallan señalan un defecto; las que pasan caracterizan un límite.
import { describe, expect, it } from "vitest";
import { canonHuella, permiteProvisional } from "../index";
import type { EntradaCanonHuella, FilaReemplazoVenta } from "../index";
import { CABECERA_VENTAS, filaVenta } from "../../tests/ayudas/filas-venta";

const FORMATO = { id: "RVIE-OFICIAL", version: "anexo11-rs040-2022-candidato", oficial: false };
const NOMBRE = "PRUEBA CLIENTE SINTETICO S.A.C.";

const entrada = (filas: FilaReemplazoVenta[], razon: string | undefined = "DECLARANTE SINTETICO SAC"): EntradaCanonHuella => ({
  cabecera: { ...CABECERA_VENTAS, ...(razon === undefined ? {} : { razonSocialDeclarante: razon }) },
  formato: FORMATO,
  original: filas,
  vigente: filas,
});
const conDatos = (d: unknown): FilaReemplazoVenta => ({ ...filaVenta(), datosOficiales: d } as unknown as FilaReemplazoVenta);

describe("R-9 · permiteProvisional falla cerrado ante NODE_ENV mal escrito", () => {
  // R-9: «sin NODE_ENV definido no se genera con un formato oficial: false». Un valor que no es exactamente un entorno de desarrollo
  // conocido (espacios de un .env, mayúsculas de un orquestador) es producción mal escrita, no desarrollo.
  it.each([
    ["ausente", undefined],
    ["vacío", ""],
    ["production", "production"],
  ])("%s → false (lo ya corregido en T8)", (_n, v) => {
    expect(permiteProvisional(v)).toBe(false);
  });

  it.each([
    ["con espacios", " production "],
    ["con salto de línea", "production\n"],
    ["en mayúsculas", "PRODUCTION"],
    ["capitalizado", "Production"],
    ["abreviado", "prod"],
    ["solo espacios", "   "],
  ])("%s → false (producción mal escrita no habilita un formato `oficial: false`)", (_n, v) => {
    expect(permiteProvisional(v)).toBe(false);
  });

  it.each([["development"], ["test"]])("%s → true (límite: dev, vitest y E2E)", (v) => {
    expect(permiteProvisional(v)).toBe(true);
  });
});

describe("Huella h2 · datos oficiales y razón social del declarante", () => {
  it("ausente, `undefined` y «» son el mismo dato (mismo TXT) → misma huella", () => {
    const a = canonHuella(entrada([filaVenta()]));
    const b = canonHuella(entrada([conDatos({ nombreContraparte: undefined })]));
    const c = canonHuella(entrada([conDatos({ nombreContraparte: "" })]));
    const d = canonHuella(entrada([conDatos({ modificado: {} })]));
    expect(new Set([a, b, c, d]).size).toBe(1);
  });

  it("el orden de las claves de datosOficiales y de modificado no cambia la huella", () => {
    const m = { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9" };
    const x = canonHuella(entrada([conDatos({ nombreContraparte: NOMBRE, modificado: m, fechaVencimiento: "2026-11-05" })]));
    const y = canonHuella(
      entrada([conDatos({ fechaVencimiento: "2026-11-05", modificado: { numero: "9", serie: "F001", tipo: "01", fecha: "2026-10-01" }, nombreContraparte: NOMBRE })]),
    );
    expect(x).toBe(y);
  });

  it("un dato movido entre campos del modificado o al nombre no colisiona", () => {
    const base = { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9" };
    const canones = [
      conDatos({ modificado: base }),
      conDatos({ modificado: { ...base, serie: "9", numero: "F001" } }),
      conDatos({ modificado: { ...base, serie: "F0019", numero: "" } }),
      conDatos({ modificado: { ...base, numero: "" }, nombreContraparte: "9" }),
      conDatos({ nombreContraparte: "F001" }),
      conDatos({ fechaVencimiento: "2026-10-01" }),
      conDatos({ modificado: { fecha: "2026-10-01" } }),
    ].map((f) => canonHuella(entrada([f])));
    expect(new Set(canones).size).toBe(canones.length);
  });

  it("razón social extrema (comillas, barra invertida, U+2028, NFC frente a NFD, 1500+ caracteres) no colisiona", () => {
    const razones = [
      'A"B',
      "A\\B",
      'A\\"B',
      "A B",
      "JOSÉ",
      "JOSÉ",
      "X".repeat(1500),
      "X".repeat(1500) + "Y",
      "",
      "null",
    ];
    const canones = razones.map((r) => canonHuella(entrada([filaVenta()], r)));
    expect(new Set(canones).size).toBe(razones.length);
    // Sin razón social (ausente) y la cadena «null» tampoco se confunden.
    expect(canonHuella(entrada([filaVenta()], undefined))).not.toBe(canonHuella(entrada([filaVenta()], "null")));
  });

  it("la razón social del declarante no se mezcla con el nombre del cliente de una fila", () => {
    const a = canonHuella(entrada([conDatos({ nombreContraparte: "UNO" })], "DOS"));
    const b = canonHuella(entrada([conDatos({ nombreContraparte: "DOS" })], "UNO"));
    expect(a).not.toBe(b);
  });
});
