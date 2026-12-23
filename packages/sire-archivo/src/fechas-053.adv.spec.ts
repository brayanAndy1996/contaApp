// Spec 053 · T6, ronda adversarial 1: las tasas de IGV comparan las fechas como texto AAAA-MM-DD, así que ninguna fecha con otra
// forma puede salir de la propuesta (descarga 041 o importación 044), ni en la emisión ni en el documento modificado de una nota.
import { tasasIgvDe } from "@contapp/domain";
import { describe, expect, it } from "vitest";
import { validarFilaCompraSire } from "./fila-compras.js";
import { fixture } from "./pruebas/ayudas-http.js";
import { conCelda, leerTabla } from "./pruebas/ayudas-txt.js";
import { leerTxt } from "./txt/leer-txt.js";
import { mapearCompras } from "./txt/mapeo-compras.js";
import { mapearVentas } from "./txt/mapeo-ventas.js";

const ESPERADO = { ruc: "20700000002", periodo: "202610" } as const;
const EMISION = "Fecha de emisión";
const MODIFICADO = "Fecha Emisión Doc Modificado";

interface FilaLeida {
  readonly tipo: string;
  readonly fechaEmision: string;
  readonly datosOficiales?: { readonly modificado?: { readonly fecha?: string } };
}
const LIBROS = [
  ["compras", fixture("compras-propuesta-202610.txt"), mapearCompras],
  ["ventas", fixture("ventas-propuesta-202610.txt"), mapearVentas],
] as const;

/** Número (desde 1) de la primera nota de crédito del TXT, por el índice de su fila mapeada. */
function filaDeNota(bytes: Uint8Array, mapear: (typeof LIBROS)[number][2]): number {
  const i = (mapear(leerTxt(bytes), ESPERADO) as readonly FilaLeida[]).findIndex((f) => f.tipo === "07");
  expect(i).toBeGreaterThanOrEqual(0);
  return i + 1;
}

const MAL_ESCRITAS = ["2026-10-15", "15/10/2026 00:00:00", "15-10-2026", "5/1/2026", "15/10/26", "31/02/2026", "20261015", "\u00a015/10/2026"];

describe.each(LIBROS)("propuesta de %s en TXT", (_libro, bytes, mapear) => {
  const leer = (b: Uint8Array) => mapear(leerTxt(b), ESPERADO) as readonly FilaLeida[];

  it("una emisión mal escrita o vacía no se lee; con espacios alrededor sale AAAA-MM-DD", () => {
    const columna = leerTabla(bytes).lineas[0]!.find((c) => c.toLowerCase() === EMISION.toLowerCase())!;
    for (const v of ["", ...MAL_ESCRITAS]) expect(() => leer(conCelda(bytes, 1, columna, v)), v).toThrow();
    expect(leer(conCelda(bytes, 1, columna, " 15/10/2026\t"))[0]!.fechaEmision).toBe("2026-10-15");
  });

  it("la fecha del documento modificado de una nota: mal escrita no se lee; vacía es desconocida, no una fecha", () => {
    const n = filaDeNota(bytes, mapear);
    // 01/01/0001, relleno de «sin fecha» de algunos sistemas: si entrara como fecha conocida, la nota perdería las tasas anteriores.
    for (const v of [...MAL_ESCRITAS, "01/01/0001"]) {
      if (v === "2026-10-15") continue; // ya es AAAA-MM-DD: se lee tal cual (043)
      expect(() => leer(conCelda(bytes, n, MODIFICADO, v)), v).toThrow();
    }
    expect(leer(conCelda(bytes, n, MODIFICADO, " 31/12/2025 "))[n - 1]!.datosOficiales?.modificado?.fecha).toBe("2025-12-31");

    const f = leer(conCelda(bytes, n, MODIFICADO, "  "))[n - 1]!;
    const modificado = f.datosOficiales?.modificado?.fecha;
    expect(tasasIgvDe({ tipo: "07", emision: "2027-01-10", modificado }).map((t) => t.texto)).toEqual(["18 %", "10 %", "10.5 %", "15 %"]);
  });
});

describe("fila de compras del puerto SIRE (JSON)", () => {
  const montos = Object.fromEntries(
    ["biDg", "igvDg", "biDgng", "igvDgng", "biDng", "igvDng", "noGravado", "isc", "icbper", "otros", "total"].map((c) => [c, "0.00"]),
  );
  const fila = (o: Record<string, unknown>) => ({
    tipo: "07", serie: "F001", numero: "6", rucContraparte: "20700000011", tipoDocContraparte: "6", moneda: "PEN", fechaEmision: "2027-01-10", ...montos, ...o,
  });

  it("solo AAAA-MM-DD de calendario en la emisión y en el documento modificado", () => {
    expect(validarFilaCompraSire(fila({}))?.fecha).toBe("2027-01-10");
    for (const v of ["2027-01-10T00:00:00", "2027-01-10\n", " 2027-01-10", "2027-01-10 ", "10/01/2027", "2027-1-10", "2027-02-30", "0000-01-01"]) {
      expect(validarFilaCompraSire(fila({ fechaEmision: v })), JSON.stringify(v)).toBeNull();
      const datosOficiales = { modificado: { fecha: v, tipo: "01", serie: "F001", numero: "9" } };
      expect(validarFilaCompraSire(fila({ datosOficiales })), JSON.stringify(v)).toBeNull();
    }
    expect(validarFilaCompraSire(fila({ fechaEmision: "" }))).toBeNull();
  });
});
