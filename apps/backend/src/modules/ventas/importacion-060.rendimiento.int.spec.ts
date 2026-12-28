// Spec 060a · T8 (plan «Rendimiento»): importar y volver a importar 5.000 ventas, hasta 1,3 × lo de antes de la 060a. La línea base
// (mediana de 3 corridas, intercaladas con la rama) se midió el 2026-12-28 con el código de 9fedaea9, sin las columnas nuevas, sobre
// la base ya migrada; aquí cada fila las trae todas distintas de 0.00, el peor caso. Como la base es de una máquina concreta, el
// 1,3 × no se evalúa en CI; en CI queda el tope de 2 s. Bajo cobertura, ningún tope (DT-1); lo funcional, siempre.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fixtureSire, RUC_FIXTURE, VENTAS_REAL } from "../../../test/soporte-sire-archivo.js";
import { abrirBancoVentas, base, type BancoVentas } from "../../../test/soporte-ventas.js";
import { BAJO_COBERTURA } from "../../../test/tiempos.js";

vi.setConfig({ testTimeout: 900_000, hookTimeout: 120_000 });

const N = 5000;
const LINEA_BASE_MS = { importar: 356, reimportar: 210 };
const TOPE_CI_MS = 2000;
const MONTOS: Readonly<Record<string, string>> = {
  "BI Gravada": "100", "IGV / IPM": "18", "Dscto BI": "-10", "Dscto IGV / IPM": "-1.8", "Valor Facturado Exportación": "50",
  "BI Grav IVAP": "100", IVAP: "4", "Valor FOB Embarcado": "45", "Valor OP Gratuitas": "3", "Total CP": "260.2",
};

/** Las 5.000 boletas B001 a partir de la primera fila del TXT sintético, con los montos dados (lo no dado, en 0). */
function archivo(): Uint8Array {
  const [cabecera, primera] = Buffer.from(fixtureSire(VENTAS_REAL)).toString("utf8").replace("﻿", "").split("\n") as [string, string];
  const titulos = cabecera.replace(/\r$/, "").split("|");
  const molde = primera.replace(/\r$/, "").split("|");
  const desde = titulos.indexOf("Valor Facturado Exportación");
  const hasta = titulos.indexOf("Total CP");
  const fijas: Record<string, string> = {
    "Tipo CP/Doc.": "03", "Serie del CDP": "B001", "Nro Final (Rango)": "", "Tipo Doc Identidad": "", "Nro Doc Identidad": "",
    "Apellidos Nombres/ Razón Social": "", Moneda: "PEN",
  };
  const lineas = Array.from({ length: N }, (_, i) =>
    titulos
      .map((t, j) => {
        if (t === "Nro CP o Doc. Nro Inicial (Rango)") return String(i + 1);
        if (t in MONTOS) return MONTOS[t]!;
        if (j >= desde && j <= hasta) return "0";
        return fijas[t] ?? molde[j] ?? "";
      })
      .join("|"),
  );
  return new Uint8Array(Buffer.from([cabecera.replace(/\r$/, ""), ...lineas].join("\n") + "\n", "utf8"));
}

let v: BancoVentas;
beforeAll(async () => {
  v = await abrirBancoVentas();
});
afterAll(async () => {
  await v?.cerrar();
});

const mediana = (ms: number[]): number => [...ms].sort((a, b) => a - b)[Math.floor(ms.length / 2)]!;

describe("060 · importar 5.000 ventas del archivo del SIRE", () => {
  it("importar y volver a importar: 5.000 nuevas y luego 5.000 iguales, dentro de 1,3 × la línea base (mediana de 3)", async () => {
    const bytes = archivo();
    const importar: number[] = [];
    const reimportar: number[] = [];
    for (let vuelta = 0; vuelta < 3; vuelta++) {
      const E = await v.estudio();
      const c = await v.cliente(E, { ruc: RUC_FIXTURE });
      for (const [tiempos, esperado] of [
        [importar, { filasNuevas: N, filasIguales: 0, filasDistintas: 0 }],
        [reimportar, { filasNuevas: 0, filasIguales: N, filasDistintas: 0 }],
      ] as const) {
        const t0 = performance.now();
        const r = await v.bin(E.titular, "POST", `${base(c.id)}/importar/confirmar`, bytes);
        tiempos.push(performance.now() - t0);
        expect(r.status, r.texto.slice(0, 200)).toBe(201);
        expect(r.json.propuesta).toMatchObject(esperado);
      }
      if (vuelta === 0) {
        const [s] = await v.b.sql(
          `select sum(exportacion)::text as exportacion, sum(descuento_base)::text as descuento, sum(ivap)::text as ivap,
                  sum(valor_fob)::text as fob, sum(total)::text as total from venta where cliente_id = $1`,
          [c.id],
        );
        expect(s).toEqual({ exportacion: "250000.00", descuento: "-50000.00", ivap: "20000.00", fob: "225000.00", total: "1301000.00" });
      }
    }
    console.info(`060 importar ${mediana(importar).toFixed(0)} ms; volver a importar ${mediana(reimportar).toFixed(0)} ms`);
    if (BAJO_COBERTURA) return;
    for (const [que, ms, linea] of [
      ["importar", mediana(importar), LINEA_BASE_MS.importar],
      ["volver a importar", mediana(reimportar), LINEA_BASE_MS.reimportar],
    ] as const) {
      expect(ms, que).toBeLessThan(TOPE_CI_MS);
      if (process.env.CI === undefined) expect(ms, `${que}: 1,3 × ${linea} ms`).toBeLessThanOrEqual(1.3 * linea);
    }
  });
});
