// Spec 072 · T12 (ronda adversarial, dominio). Ataca la conversión única al entrar (R-2), la tolerancia del IGV (R-5) y la última
// compuerta antes del TXT. Lo que está en rojo es un hallazgo (H-072-n, `docs/specs/ESTADO.md`). Cifras inventadas; RUC sintéticos.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { NUM_RUNS, SEMILLA, centavosAString } from "../tests/ayudas/comprobante";
import { montosDe } from "../tests/ayudas/filas";
import { CABECERA, filaReemplazo } from "../tests/ayudas/filas-reemplazo";
import { compraLeida } from "../tests/ayudas/filas-venta";
import { detalleSanJuan } from "../tests/ayudas/ubl";
import { TABLA_TASAS_IGV } from "./dinero/tasas-igv";
import { REGISTRO_PROVISIONAL } from "./formatos/registro";
import {
  DineroError,
  Money,
  aceptarSugerenciaGuardada,
  altaEnSoles,
  aplicarEdicion,
  compraLeidaAFila,
  crearEvaluarCompras,
  igvEsperado,
  prevalidar,
  resumirCompras,
} from "./index";
import type { CompraEvaluable, CompraLeidaPlana, HallazgoJson } from "./index";

const OPC = { cabecera: CABECERA, registro: REGISTRO_PROVISIONAL };
const USD = { moneda: "USD", tipoCambio: "3.750" } as const;
const CERO = {
  biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00",
  noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00",
};
const compra = (montos: Partial<typeof CERO>, o: Partial<CompraEvaluable> = {}): CompraEvaluable => ({
  docTipo: "6", docNumero: "20700000011", tipoDoc: "01", serie: "F001", numero: "1040", fecha: "2026-10-02",
  ...USD, origen: "sire", monedaMontos: "PEN", clasificada: false, montos: { ...CERO, ...montos }, ...o,
});
const evaluar = (c: CompraEvaluable): HallazgoJson[] => crearEvaluarCompras([{ tipo: c.docTipo, numero: c.docNumero }])(c);
const mix = (c: CompraEvaluable) => evaluar(c).find((h) => h.regla === "R-MIX");

/** TC en milésimas → «3.750». */
const tcDe = (m: number): string => `${Math.floor(m / 1000)}.${String(m % 1000).padStart(3, "0")}`;
const FECHAS: Record<string, string> = { "18 %": "2026-10-02", "10 %": "2025-10-02", "10.5 %": "2026-10-02", "15 %": "2027-03-02" };

describe("R-2 · altaEnSoles convierte una vez, por componente", () => {
  it("propiedad: total = Σ, cada componente a ±0.005 de la suya, signo conservado y convertir otra vez no cambia nada (TC de 0.001 a 9999.999)", () => {
    const monto = fc.integer({ min: -50_000_000, max: 50_000_000 });
    fc.assert(
      fc.property(monto, monto, monto, fc.integer({ min: 1, max: 9_999_999 }), (a, b, x, milesimas) => {
        const d = { moneda: "USD", tipoCambio: tcDe(milesimas) } as const;
        const dolares = montosDe("USD", { biDg: centavosAString(a), igvDg: centavosAString(b), noGravado: centavosAString(x) });
        const s = altaEnSoles(dolares, d);
        const cent = (m: Money): bigint => BigInt(m.toString().replace(".", ""));
        const pares = [["biDg", a], ["igvDg", b], ["noGravado", x]] as const;
        let suma = 0n;
        for (const [col, c] of pares) {
          const guardado = cent(s.obtener(col));
          suma += guardado;
          const error = guardado * 1000n - BigInt(c) * BigInt(milesimas);
          expect((error < 0n ? -error : error) <= 500n).toBe(true);
          expect(guardado === 0n || guardado < 0n === c < 0).toBe(true);
        }
        expect(s.moneda).toBe("PEN");
        expect(cent(s.total)).toBe(suma);
        expect(altaEnSoles(s, d).toJSON()).toEqual(s.toJSON());
      }),
      { seed: SEMILLA, numRuns: NUM_RUNS },
    );
  });

  it("cerca del tope: un componente o solo el total fuera de NUMERIC(14,2) es DineroError, nunca un monto recortado", () => {
    const max = "999999999999.99";
    expect(altaEnSoles(montosDe("USD", { biDg: max }), { moneda: "USD", tipoCambio: "1.000" }).total.toString()).toBe(max);
    expect(() => altaEnSoles(montosDe("USD", { biDg: max }), { moneda: "USD", tipoCambio: "1.001" })).toThrow(DineroError);
    const mitad = montosDe("USD", { biDg: "200000000000.00", noGravado: "200000000000.00" });
    expect(() => altaEnSoles(mitad, USD)).toThrow(DineroError);
  });
});

describe("R-5 · tolerancia del IGV en documentos USD", () => {
  // Con el IGV del XML a un céntimo de dólar (US$ 100.03 + 18.02) ya no cuadra: 375.11 / 67.58 es error por la fórmula de R-5 (CA-3).
  it("propiedad: toda factura o nota en dólares con su IGV redondeado cuadra después de convertirla, con cada tasa de la 053 y cualquier TC", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...TABLA_TASAS_IGV),
        fc.integer({ min: 100, max: 5_000_000 }),
        fc.integer({ min: 1, max: 9_999_999 }),
        fc.boolean(),
        (v, base, milesimas, nota) => {
          const bi = Money.desde(centavosAString(base), "USD");
          const igv = igvEsperado(bi, v.tasa);
          const conSigno = (m: Money): string => (nota ? m.negar() : m).toString();
          const d = { moneda: "USD", tipoCambio: tcDe(milesimas) } as const;
          const fechas = { tipo: "01", emision: FECHAS[v.texto]! };
          const soles = altaEnSoles(montosDe("USD", { biDg: conSigno(bi), igvDg: conSigno(igv) }), d);
          expect(aplicarEdicion(soles, {}, fechas, d).cuadre.cuadra).toBe(true);
        },
      ),
      { seed: SEMILLA, numRuns: NUM_RUNS },
    );
  });

  it("no esconde una mixta: 21.48 / 1.61 se marca con todo TC de 1.000 a 10.000; ni salva un IGV sin base o de signo contrario", () => {
    for (let m = 1000; m <= 10_000; m += 25) {
      const tipoCambio = tcDe(m);
      const s = altaEnSoles(montosDe("USD", { biDg: "21.48", igvDg: "1.61" }), { moneda: "USD", tipoCambio });
      expect(mix(compra({ biDg: s.obtener("biDg").toString(), igvDg: s.obtener("igvDg").toString(), total: s.total.toString() }, { tipoCambio })), tipoCambio).toBeDefined();
    }
    for (const montos of [{ igvDg: "0.03", total: "0.03" }, { biDg: "-0.10", igvDg: "0.03", total: "-0.07" }])
      expect(mix(compra(montos)), JSON.stringify(montos)).toBeDefined();
  });

  it("lo más que puede esconder es su propia cifra: con TC 3.750 un IGV 0.06 por encima de la tasa se marca hasta en bases de céntimos", () => {
    for (const [bi, igv] of [["0.50", "0.15"], ["1.00", "0.24"], ["4.00", "0.78"]] as const) {
      const f = filaReemplazo({ biDg: bi, igvDg: igv }, { ...USD, montosEn: "PEN" });
      expect(prevalidar([f], OPC).errores.map((e) => e.codigo), `${bi} / ${igv}`).toEqual(["IGV"]);
    }
  });

  // H-072-2: la edición y la prevalidación usan la tolerancia de R-5, pero el rango del gravado de R-MIX sigue saliendo del IGV exacto.
  it("H-072-2: R-MIX acepta el gravado real de una mixta en dólares ya convertida (US$ 8.97 a 3.750 = 33.64)", () => {
    const c = compra({ biDg: "80.55", igvDg: "6.04", total: "86.59" });
    const h = mix(c);
    expect(h).toBeDefined();
    // Con 33.64 gravado y 46.91 no gravado la fila cuadra para la edición.
    const m = montosDe("PEN", { biDg: "80.55", igvDg: "6.04" });
    const editada = aplicarEdicion(m, { biDg: "33.64", noGravado: "46.91" }, { tipo: "01", emision: c.fecha }, USD);
    expect(editada.cuadre.cuadra).toBe(true);
    const r = aceptarSugerenciaGuardada({
      compra: c,
      hallazgo: h!,
      proveedoresConocidos: [{ tipo: "6", numero: "20700000011" }],
      confirmar: true,
      dato: { gravado: "33.64" },
      enMasa: false,
    });
    expect(r).toMatchObject({ ok: true, montos: { biDg: "33.64", noGravado: "46.91", igvDg: "6.04", total: "86.59" } });
  });
});

describe("R-1 · la marca vacía de lo guardado antes de la 072", () => {
  const leida = (o: Partial<CompraLeidaPlana>, signo = ""): CompraLeidaPlana => {
    const b = compraLeida();
    return { ...b, ...USD, monedaMontos: null, montos: { ...b.montos, biDg: `${signo}100.00`, igvDg: `${signo}18.00`, total: `${signo}118.00` }, ...o };
  };
  const codigos = (c: CompraLeidaPlana): string[] => prevalidar([compraLeidaAFila(c).fila], OPC).errores.map((e) => e.codigo);

  it("agregada en dólares (también una nota de crédito negativa o editada) nunca llega al archivo sin confirmarse; SIRE y soles, sí", () => {
    for (const signo of ["", "-"])
      for (const version of [1, 4]) {
        expect(codigos(leida({ origen: "agregada", version }, signo))).toContain("MONTOS_POR_CONFIRMAR");
        expect(codigos(leida({ origen: "sire", version }, signo))).toEqual([]);
        expect(codigos(leida({ origen: "agregada", version, monedaMontos: "PEN" }, signo))).toEqual([]);
        expect(codigos(leida({ origen: "agregada", version, moneda: "PEN", tipoCambio: null }, signo))).toEqual([]);
      }
    expect(codigos(leida({ origen: "sire", tipoCambio: null }))).toContain("USD_SIN_TC");
  });

  it("una agregada sin tipo de cambio no se da por soles: ni suma sin avisar ni pasa la prevalidación", () => {
    const { fila } = compraLeidaAFila(leida({ origen: "agregada", tipoCambio: null }));
    expect(fila.montos.moneda).toBe("USD");
    expect(prevalidar([fila], OPC).errores.map((e) => e.codigo).sort()).toEqual(["MONTOS_POR_CONFIRMAR", "USD_SIN_TC"]);
    const r = resumirCompras([{ id: fila.id, origen: "agregada", excluida: false, descartada: false, original: fila.montos, vigente: fila.montos }], new Map());
    expect(r.filasSinConvertir).toEqual([fila.id]);
  });

  // H-072-3: hoy `monedaDeMontos` no arma filas así, pero esta es la última compuerta antes del TXT y las deja pasar.
  it.each([
    ["documento en soles con los montos en dólares", { moneda: "PEN", montosEn: "USD", tipoCambio: null }],
    ["fila del SIRE en dólares, con TC, y los montos en dólares", { moneda: "USD", montosEn: "USD", tipoCambio: "3.750" }],
    ["fila modificada en dólares, con TC, y los montos en dólares", { estado: "modificada", moneda: "USD", montosEn: "USD", tipoCambio: "3.750" }],
  ] as const)("H-072-3: el previo no es apto si el TXT llevaría dólares: %s", (_, o) => {
    expect(prevalidar([filaReemplazo(undefined, o)], OPC).apto).toBe(false);
  });
});

describe("R-4 · un documento en soles con el XML en dólares se comporta como antes", () => {
  it("el XML no respalda montos ni glosas, y la tolerancia sigue en ±0.01", () => {
    const soles = { moneda: "PEN", tipoCambio: null } as const;
    const sinXml = compra({ biDg: "770.00", total: "770.00" }, soles);
    const conXml: CompraEvaluable = { ...sinXml, xml: { origen: "real", detalle: detalleSanJuan({ moneda: "USD" }) } };
    expect(evaluar(conXml)).toEqual(evaluar(sinXml));
    expect(mix(compra({ biDg: "375.11", igvDg: "67.54", total: "442.65" }, soles))).toBeDefined();
    expect(mix(compra({ biDg: "375.11", igvDg: "67.53", total: "442.64" }, soles))).toBeUndefined();
  });
});
