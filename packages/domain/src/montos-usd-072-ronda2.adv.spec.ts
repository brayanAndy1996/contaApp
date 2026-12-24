// Spec 072 · segunda ronda adversarial (dominio): lo que cambió tras la primera. Rango de R-MIX con tolerancia, R-5 en 0.015 × TC + 0.01
// y `MONTOS_EN_DOLARES`. Cifras inventadas; RUC sintéticos.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { NUM_RUNS, SEMILLA, centavosAString } from "../tests/ayudas/comprobante";
import { montosDe } from "../tests/ayudas/filas";
import { CABECERA } from "../tests/ayudas/filas-reemplazo";
import { compraLeida } from "../tests/ayudas/filas-venta";
import { TABLA_TASAS_IGV, holguraRango, toleranciaIgv } from "./dinero/tasas-igv";
import { textoTolerancia } from "./dinero/tolerancia";
import { REGISTRO_PROVISIONAL } from "./formatos/registro";
import { Money, aceptarSugerenciaGuardada, altaEnSoles, aplicarEdicion, compraLeidaAFila, crearEvaluarCompras, igvEsperado, prevalidar } from "./index";
import type { CompraEvaluable, CompraLeidaPlana, HallazgoJson } from "./index";
import { rangoGravado } from "./reglas/rango";

const OPC = { cabecera: CABECERA, registro: REGISTRO_PROVISIONAL };
const PROVEEDOR = { tipo: "6", numero: "20700000011" };
const pen = (c: number): Money => Money.desde(centavosAString(c), "PEN");
const cent = (m: Money): number => Number(m.toString().replace(".", ""));
/** TC en milésimas → «3.750». */
const tcDe = (m: number): string => `${Math.floor(m / 1000)}.${String(m % 1000).padStart(3, "0")}`;
const CERO = {
  biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00",
  noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00",
};
type Montos = typeof CERO;

const evaluable = (montos: Partial<Montos>, o: Partial<CompraEvaluable> = {}): CompraEvaluable => ({
  docTipo: PROVEEDOR.tipo, docNumero: PROVEEDOR.numero, tipoDoc: "01", serie: "F001", numero: "1040", fecha: "2028-03-02",
  moneda: "USD", tipoCambio: "3.750", origen: "sire", monedaMontos: "PEN", clasificada: false, montos: { ...CERO, ...montos }, ...o,
});
const mixDe = (c: CompraEvaluable): HallazgoJson | undefined => crearEvaluarCompras([PROVEEDOR])(c).find((h) => h.regla === "R-MIX");
const erroresDe = (c: CompraEvaluable, montos: Partial<Montos>): string[] => {
  const leida: CompraLeidaPlana = {
    ...compraLeida(), docNumero: c.docNumero, tipoDoc: c.tipoDoc, fecha: c.fecha, moneda: c.moneda, tipoCambio: c.tipoCambio,
    monedaMontos: "PEN", version: 2, montos: { ...CERO, ...montos },
  };
  return prevalidar([compraLeidaAFila(leida).fila], OPC).errores.map((e) => e.codigo);
};

describe("rango de R-MIX con la holgura de R-5", () => {
  it("propiedad: es exactamente el conjunto de gravados que entra en la holgura, recorrido céntimo a céntimo, con cada tasa; en 0.00 (soles) no cambió", () => {
    let conRango = 0;
    const holguras = [
      holguraRango(toleranciaIgv("PEN", { moneda: "PEN", tipoCambio: null })),
      ...["0.001", "1.000", "2.000", "3.333", "3.755", "17.999"].map((t) => holguraRango(toleranciaIgv("PEN", { moneda: "USD", tipoCambio: t }))),
    ];
    expect(holguras.map(textoTolerancia)).toEqual(["0.00", "0.02", "0.03", "0.04", "0.06", "0.07", "0.28"]);
    fc.assert(
      fc.property(
        fc.constantFrom(...TABLA_TASAS_IGV),
        fc.constantFrom(...holguras),
        fc.integer({ min: -1_500, max: 1_500 }),
        fc.integer({ min: -300, max: 300 }),
        (v, holgura, base, igv) => {
          const h = cent(Money.desde(textoTolerancia(holgura), "PEN"));
          const vale = (g: number): boolean => Math.abs(cent(igvEsperado(pen(g), v.tasa)) - Math.abs(igv)) <= h;
          const miembros: number[] = [];
          for (let g = 1; g <= Math.abs(base); g++) if (vale(g)) miembros.push(g);
          const r = rangoGravado(pen(base), pen(igv), v.tasa, holgura);
          const imposible = base === 0 || igv === 0 || base < 0 !== igv < 0;
          // Sin mezcla que separar: toda la base ya vale (o ni con toda la base se llega al IGV).
          if (imposible || miembros.length === 0 || vale(Math.abs(base))) {
            expect(r).toBeNull();
            return;
          }
          conRango += 1;
          const extremos = [miembros[0]!, miembros.at(-1)!].map((g) => (base < 0 ? -g : g)).sort((a, b) => a - b);
          expect([cent(r!.min), cent(r!.max)]).toEqual(extremos);
          expect(cent(r!.estimado) >= extremos[0]! && cent(r!.estimado) <= extremos[1]!).toBe(true);
        },
      ),
      { seed: SEMILLA, numRuns: NUM_RUNS },
    );
    expect(conRango).toBeGreaterThan(50);
  });

  it("propiedad: lo que acepta la sugerencia (los tres destinos, notas, montos chicos, 10.5 % y 15 %) no da error IGV en la edición ni en el previo; un céntimo fuera del rango no se acepta", () => {
    let aceptadas = 0;
    fc.assert(
      fc.property(
        fc.constantFrom(["biDg", "igvDg"] as const, ["biDgng", "igvDgng"] as const, ["biDng", "igvDng"] as const),
        fc.constantFrom("2025-10-02", "2026-10-02", "2027-03-02", "2028-03-02"),
        fc.integer({ min: 2, max: 20_000 }),
        fc.integer({ min: 1, max: 175 }),
        fc.integer({ min: 1, max: 12_000 }),
        fc.boolean(),
        fc.double({ min: 0, max: 1, noNaN: true }),
        ([bi, igv], fecha, base, porMil, milesimas, nota, donde) => {
          const signo = nota ? -1 : 1;
          const igvC = Math.max(1, Math.round((base * porMil) / 1000));
          const m = { [bi]: centavosAString(signo * base), [igv]: centavosAString(signo * igvC), total: centavosAString(signo * (base + igvC)) };
          const c = evaluable(m, { fecha, tipoCambio: tcDe(milesimas), tipoDoc: nota ? "07" : "01" });
          const h = mixDe(c);
          const previa = erroresDe(c, m).includes("IGV");
          // La regla marca exactamente lo que el previo rechaza.
          expect(h !== undefined).toBe(previa);
          if (h?.sugerencia == null) return;
          const s = h.sugerencia as unknown as { min: string; max: string };
          const [min, max] = [s.min, s.max].map((x) => cent(Money.desde(x, "PEN"))) as [number, number];
          const aceptar = (g: number) =>
            aceptarSugerenciaGuardada({ compra: c, hallazgo: h, proveedoresConocidos: [PROVEEDOR], confirmar: true, dato: { gravado: centavosAString(g) }, enMasa: false });
          for (const g of [min, max, Math.round(min + (max - min) * donde)]) {
            const r = aceptar(g);
            if (!r.ok) throw new Error(`rechazó ${g} de ${min} a ${max}: ${JSON.stringify(m)}`);
            aceptadas += 1;
            expect(erroresDe(c, r.montos as Partial<Montos>), JSON.stringify([m, g])).not.toContain("IGV");
            const editada = aplicarEdicion(montosDe("PEN", { [bi]: m[bi]!, [igv]: m[igv]! }), { [bi]: centavosAString(g) }, { tipo: c.tipoDoc, emision: fecha }, { moneda: "USD", tipoCambio: c.tipoCambio });
            expect(editada.cuadre.cuadra).toBe(true);
          }
          for (const g of [min - 1, max + 1, -min, 0]) expect(aceptar(g).ok, `${g} en ${min} a ${max}`).toBe(false);
        },
      ),
      { seed: SEMILLA, numRuns: NUM_RUNS },
    );
    expect(aceptadas).toBeGreaterThan(NUM_RUNS / 2);
  });
});

describe("R-5 en 0.015 × TC + 0.01 · qué puede esconder", () => {
  it("una mixta con US$ 1.00 o más no gravado se marca siempre (TC de 1.000 a 9999.999), y el 15 % en vez del 18 % desde US$ 2.00 de base también", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 500_000 }),
        fc.integer({ min: 100, max: 500_000 }),
        fc.oneof(fc.integer({ min: 1_000, max: 5_000 }), fc.integer({ min: 1_000, max: 9_999_999 })),
        (gravado, noGravado, milesimas) => {
          const d = { moneda: "USD", tipoCambio: tcDe(milesimas) } as const;
          const marcada = (bi: number, igv: Money, fecha: string): boolean => {
            const s = altaEnSoles(montosDe("USD", { biDg: centavosAString(bi), igvDg: igv.toString() }), d);
            return !aplicarEdicion(s, {}, { tipo: "01", emision: fecha }, d).cuadre.cuadra;
          };
          const usd = (c: number): Money => Money.desde(centavosAString(c), "USD");
          const [t18, , , t15] = TABLA_TASAS_IGV;
          const igv = igvEsperado(usd(gravado), t18!.tasa);
          if (!igv.esCero()) expect(marcada(gravado + noGravado, igv, "2028-03-02"), `${gravado}+${noGravado} a ${d.tipoCambio}`).toBe(true);
          // 15 % en 2028 (ya vencida): US$ 2.00 de base son US$ 0.06 de diferencia; por debajo se esconden a lo más 3 céntimos de dólar.
          const base = noGravado + 100;
          expect(marcada(base, igvEsperado(usd(base), t15!.tasa), "2028-03-02"), `15 % sobre ${base} a ${d.tipoCambio}`).toBe(true);
        },
      ),
      { seed: SEMILLA, numRuns: NUM_RUNS },
    );
  });
});

describe("MONTOS_EN_DOLARES no bloquea ninguna fila que se lee de la base", () => {
  it("todas las combinaciones de origen, moneda, TC, marca, versión y exclusión, positivas y negativas", () => {
    let vistas = 0;
    for (const origen of ["sire", "agregada"] as const)
      for (const [moneda, tipoCambio] of [["PEN", null], ["PEN", "3.750"], ["USD", null], ["USD", "3.750"], ["USD", "0.001"], ["USD", "9999.999"]] as const)
        for (const monedaMontos of [null, "PEN"] as const)
          for (const version of [1, 3])
            for (const excluida of [false, true])
              for (const signo of ["", "-"]) {
                const montos = { ...CERO, biDg: `${signo}375.00`, igvDg: `${signo}67.50`, total: `${signo}442.50` };
                const c: CompraLeidaPlana = { ...compraLeida(), origen, moneda, tipoCambio, monedaMontos, version, excluida, montos };
                const errores = prevalidar([compraLeidaAFila(c).fila], OPC).errores.map((e) => e.codigo).filter((x) => x !== "SIN_FILAS").sort();
                const caso = JSON.stringify([origen, moneda, tipoCambio, monedaMontos, version, excluida, signo]);
                const esperados = excluida || moneda === "PEN" ? [] : [
                  ...(origen === "agregada" && monedaMontos === null ? ["MONTOS_POR_CONFIRMAR"] : []),
                  ...(tipoCambio === null ? ["USD_SIN_TC"] : []),
                ];
                expect(errores, caso).toEqual(esperados);
                vistas += 1;
              }
    expect(vistas).toBe(192);
  });
});
