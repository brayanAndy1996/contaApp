// Spec 053 · T6, ronda adversarial 1 (dominio): las rutas de R-4 vistas por su API pública y, en caja blanca, los adaptadores
// que les entregan la fecha y las fechas mal escritas. En rojo solo queda lo que contradice la spec (ver `ESTADO.md`).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compraLeidaAFila, ventaAFila } from "./archivos/adaptadores";
import { aceptarSugerenciaGuardada } from "./compras/aceptar";
import { aplicarEdicion } from "./compras/edicion";
import { crearEvaluarCompras, type CompraEvaluable } from "./compras/evaluar";
import { REGISTRO_PROVISIONAL } from "./formatos/registro";
import { erroresDeFilaVenta, prevalidar } from "./prevalidacion/index";
import type { Moneda } from "./dinero/index";
import { montosDe, PROV } from "../tests/ayudas/filas";
import { CABECERA, filaReemplazo } from "../tests/ayudas/filas-reemplazo";
import { CABECERA_VENTAS, compraLeida, ventaLeida, ventaNum } from "../tests/ayudas/filas-venta";
import { detalleMixta } from "../tests/ayudas/ubl";

const PERIODO = "202912";
const DESTINOS = [["biDg", "igvDg"], ["biDgng", "igvDgng"], ["biDng", "igvDng"]] as const;
const CERO = { biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00" };

const dec = (c: number): string => {
  const a = Math.abs(c);
  return `${c < 0 ? "-" : ""}${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")}`;
};
const cent = (s: string): number => Math.round(Number(s) * 100);

interface Caso {
  readonly tipo?: string;
  readonly emision: string;
  readonly modificado?: string;
  readonly bi: string;
  readonly igv: string;
  readonly moneda?: Moneda;
  readonly destino?: (typeof DESTINOS)[number];
}

function compraDe({ tipo = "01", emision, modificado, bi, igv, moneda = "PEN", destino = DESTINOS[0] }: Caso): CompraEvaluable {
  return {
    docTipo: PROV.tipo,
    docNumero: PROV.numero,
    tipoDoc: tipo,
    serie: "F001",
    numero: "1",
    fecha: emision,
    moneda,
    tipoCambio: null, origen: "sire", monedaMontos: null,
    clasificada: false,
    montos: { ...CERO, [destino[0]]: bi, [destino[1]]: igv, total: dec(cent(bi) + cent(igv)) },
    ...(modificado === undefined ? {} : { datosOficiales: { modificado: { fecha: modificado } } }),
  };
}
interface Separar {
  readonly tipo: string;
  readonly min: string;
  readonly max: string;
  readonly estimado: string;
}
const separarDe = (h: { readonly sugerencia: unknown } | undefined): Separar | null => {
  const s = (h?.sugerencia ?? null) as Separar | null;
  return s?.tipo === "separar" ? s : null;
};
const mixDe = (c: CompraEvaluable) => crearEvaluarCompras([PROV])(c).find((h) => h.regla === "R-MIX");

/** Códigos de la prevalidación de compras para unos montos ya guardados. */
function erroresCompra(c: Caso, montos: Record<string, string>): string[] {
  const columnas = Object.fromEntries(Object.entries(montos).filter(([columna]) => columna !== "total"));
  return prevalidar(
    [
      filaReemplazo(columnas, {
        comprobante: { tipo: c.tipo ?? "01", serie: "F001", numero: "1" },
        fechaEmision: c.emision,
        moneda: c.moneda ?? "PEN",
        ...(c.moneda === "USD" ? { tipoCambio: "3.755" } : {}),
        ...(c.modificado === undefined
          ? {}
          : { datosOficiales: { modificado: { fecha: c.modificado, tipo: "01", serie: "F001", numero: "9" } } }),
      }),
    ],
    { registro: REGISTRO_PROVISIONAL, cabecera: { ...CABECERA, periodo: PERIODO } },
  ).errores.map((e) => e.codigo);
}

/** ¿Cuadra el IGV en cada ruta de R-4? */
function rutas(c: Caso) {
  const { tipo = "01", emision, modificado, bi, igv, moneda = "PEN", destino = DESTINOS[0] } = c;
  const columnas = { [destino[0]]: bi, [destino[1]]: igv };
  const venta = erroresDeFilaVenta(
    { ...CABECERA_VENTAS, periodo: PERIODO },
    ventaNum(tipo, "F001", "1", {
      fechaEmision: emision,
      moneda,
      ...(moneda === "USD" ? { tipoCambio: "3.755" } : {}),
      montos: { baseGravada: bi, igv },
      ...(modificado === undefined
        ? {}
        : { datosOficiales: { modificado: { fecha: modificado, tipo: "01", serie: "F001", numero: "9" } } }),
    }),
    REGISTRO_PROVISIONAL,
  );
  return {
    reglas: mixDe(compraDe(c)) === undefined,
    compras: !erroresCompra(c, columnas).includes("IGV"),
    ventas: !venta.some((e) => e.codigo === "IGV"),
    edicion: aplicarEdicion(montosDe(moneda, {}), columnas, {
      tipo,
      emision,
      ...(modificado === undefined ? {} : { modificado }),
    }, { moneda, tipoCambio: null }).cuadre.celdas.find((x) => x.columna === destino[1])!.cuadra,
  };
}
const todas = (v: boolean) => ({ reglas: v, compras: v, ventas: v, edicion: v });

describe("notas: orden raro de fechas y notas encadenadas (R-3)", () => {
  it.each([
    // Nota fechada antes que la factura que modifica: siguen valiendo las tasas de las dos fechas.
    ["07", "2026-12-30", "2027-01-05", "-15.00", true],
    ["07", "2026-12-30", "2027-01-05", "-10.50", true],
    ["07", "2026-12-30", "2027-01-05", "-10.00", false],
    ["08", "2025-12-31", "2026-01-01", "-10.50", true],
    ["87", "2022-08-31", "2022-09-01", "-10.00", true],
    // Nota de débito de 2027 sobre una nota de 2027 cuyo origen es de 2026: solo se conoce el documento
    // modificado directo, así que la regla escrita no llega a la factura original (caracterización).
    ["08", "2027-03-10", "2027-01-10", "-10.50", false],
    // Tasa futura respecto de las dos fechas: nunca.
    ["88", "2026-12-31", "2025-12-31", "-15.00", false],
    // Nota de 2028 (sin tasa especial) sobre una factura de 2027.
    ["07", "2028-02-01", "2027-12-31", "-15.00", true],
    ["07", "2028-02-01", "", "-15.00", true],
  ])("tipo %s emitida %s sobre documento %j con IGV %s: cuadra = %s en las cuatro rutas", (tipo, emision, modificado, igv, si) => {
    expect(rutas({ tipo, emision, modificado, bi: "-100.00", igv })).toEqual(todas(si));
  });
});

describe("bordes de año en USD y en los tres destinos", () => {
  it("la moneda y el destino no cambian la tasa que vale", () => {
    for (const moneda of ["PEN", "USD"] as const)
      for (const destino of DESTINOS)
        for (const [emision, igv, si] of [
          ["2025-12-31", "14.33", true],
          ["2025-12-31", "15.06", false],
          ["2026-01-01", "15.06", true],
          ["2026-12-31", "14.33", false],
          ["2027-01-01", "21.50", true],
          ["2027-01-01", "15.06", false],
          ["2028-01-01", "21.50", false],
        ] as const)
          expect(rutas({ emision, bi: "143.30", igv, moneda, destino }), `${moneda} ${destino[0]} ${emision} ${igv}`).toEqual(todas(si));
  });
});

describe("bases de céntimos: dos tasas cuadran a la vez (R-4)", () => {
  // Oráculo exhaustivo en enteros. 1..60 céntimos de base por 1..12 de IGV y los tres años.
  it("las cuatro rutas coinciden con el oráculo para toda base de 0.01 a 0.60, con ambos signos", () => {
    const porMil: Record<string, number> = { "2025-06-01": 100, "2026-06-01": 105, "2027-06-01": 150 };
    for (const [emision, especial] of Object.entries(porMil))
      for (const signo of [1, -1])
        for (let bi = 1; bi <= 60; bi += 1)
          for (let igv = 1; igv <= 12; igv += 1) {
            const si = [180, especial].some((t) => Math.abs(igv - Math.floor((bi * t + 500) / 1000)) <= 1);
            const caso = { emision, bi: dec(signo * bi), igv: dec(signo * igv) };
            const r = rutas(caso);
            if (Object.values(r).some((v) => v !== si)) expect(r, JSON.stringify(caso)).toEqual(todas(si));
          }
  });
});

describe("aceptar R-MIX no deja montos que la prevalidación rechaza", () => {
  const casos = fc.record({
    emision: fc.constantFrom("2025-12-31", "2026-01-01", "2026-12-31", "2027-01-01", "2028-01-01"),
    moneda: fc.constantFrom<Moneda>("PEN", "USD"),
    destino: fc.constantFrom(...DESTINOS),
    nota: fc.boolean(),
    bi: fc.integer({ min: 1, max: 5_000_000 }),
    porMil: fc.integer({ min: 1, max: 179 }),
    cual: fc.constantFrom("min", "max", "estimado"),
  });

  it("con el mínimo, el máximo o el estimado del rango, en 2025 a 2028", () => {
    let aceptadas = 0;
    fc.assert(
      fc.property(casos, ({ emision, moneda, destino, nota, bi, porMil, cual }) => {
        const igv = Math.max(1, Math.floor((bi * porMil + 500) / 1000));
        const signo = nota ? -1 : 1;
        const caso: Caso = {
          tipo: nota ? "07" : "01", emision, moneda, destino, bi: dec(signo * bi), igv: dec(signo * igv),
          ...(nota ? { modificado: emision } : {}),
        };
        const c = compraDe(caso);
        const h = mixDe(c);
        const separar = separarDe(h);
        if (separar === null) return;
        const gravado = separar[cual as "min" | "max" | "estimado"];
        const r = aceptarSugerenciaGuardada({ compra: c, hallazgo: h, proveedoresConocidos: [PROV], confirmar: true, dato: { gravado }, enMasa: false });
        expect(r.ok, JSON.stringify({ caso, gravado, r })).toBe(true);
        if (!r.ok) return;
        aceptadas += 1;
        expect(r.montos["total"]).toBe(c.montos["total"]);
        expect(erroresCompra(caso, r.montos as Record<string, string>), JSON.stringify({ caso, gravado })).toEqual([]);
        expect(mixDe({ ...c, montos: r.montos as typeof c.montos }), "R-MIX vuelve a dispararse").toBeUndefined();
      }),
      { seed: 53, numRuns: 1500 },
    );
    expect(aceptadas).toBeGreaterThan(400);
  });

  it("con el gravado exacto del XML a la tasa especial de 2025, 2026 y 2027", () => {
    let exactas = 0;
    fc.assert(
      fc.property(
        fc.constantFrom(["2025-12-31", 100], ["2026-06-01", 105], ["2027-01-01", 150]),
        fc.integer({ min: 1, max: 3_000_000 }),
        fc.integer({ min: 1, max: 3_000_000 }),
        fc.integer({ min: -2, max: 2 }),
        ([emision, porMil], grav, noGrav, delta) => {
          const igv = Math.floor((grav * (porMil as number) + 500) / 1000) + delta;
          if (igv <= 0) return;
          const caso: Caso = { emision: emision as string, bi: dec(grav + noGrav), igv: dec(igv) };
          const total = dec(grav + noGrav + igv);
          const c: CompraEvaluable = {
            ...compraDe(caso),
            docNumero: "20700000045",
            numero: "2056",
            xml: {
              origen: "subido",
              detalle: detalleMixta({
                totales: { gravado: dec(grav), igv: dec(igv), noGravado: dec(noGrav), isc: "0.00", icbper: "0.00", otros: "0.00", total },
              }),
            },
          };
          const conocidos = [{ tipo: "6", numero: "20700000045" }];
          const h = crearEvaluarCompras(conocidos)(c).find((x) => x.regla === "R-MIX");
          if (h === undefined || separarDe(h) === null || h.requiereConfirmacion) return;
          const r = aceptarSugerenciaGuardada({ compra: c, hallazgo: h, proveedoresConocidos: conocidos, confirmar: false, dato: undefined, enMasa: true });
          expect(r.ok, JSON.stringify({ caso, r })).toBe(true);
          if (!r.ok) return;
          exactas += 1;
          expect(r.montos).toMatchObject({ biDg: dec(grav), noGravado: dec(noGrav), igvDg: dec(igv), total });
          expect(erroresCompra(caso, r.montos as Record<string, string>)).toEqual([]);
        },
      ),
      { seed: 53, numRuns: 800 },
    );
    expect(exactas).toBeGreaterThan(100);
  });
});

describe("H-053-1 · IGV sin base o de signo contrario a céntimos (R-4, CA-9; preexistente)", () => {
  // La prevalidación y la edición lo rechazan antes de mirar tasas (H-012-1, plan D-2); R-MIX aplica solo la tolerancia.
  it.each([
    ["0.00", "0.01"],
    ["-0.02", "0.01"],
    ["0.04", "-0.01"],
    ["-100.00", "18.00"],
  ])("base %s con IGV %s: ninguna de las cuatro rutas lo da por bueno", (bi, igv) => {
    expect(rutas({ emision: "2026-06-01", bi, igv })).toEqual(todas(false));
  });
});

describe("caja blanca · la fecha llega desde la fila leída de la BD", () => {
  const datosOficiales = { modificado: { fecha: "2026-12-15", tipo: "01", serie: "F001", numero: "9" } };
  // 10 %: pasa si el documento modificado se pierde por el camino (desconocido) y no si llega con su fecha de 2026.
  it.each([
    ["sin documento modificado", {}, false],
    ["con documento modificado de 2026-12", { datosOficiales }, true],
  ])("nota de 2027 a 10 %% %s: error IGV = %s en compras y en ventas", (_n, extra, error) => {
    const { fila } = compraLeidaAFila(
      compraLeida({
        tipoDoc: "07", fecha: "2027-01-10",
        montos: { ...compraLeida().montos, biDg: "-100.00", igvDg: "-10.00", total: "-110.00" },
        ...extra,
      }),
    );
    const compras = prevalidar([fila], { registro: REGISTRO_PROVISIONAL, cabecera: { ...CABECERA, periodo: PERIODO } });
    const ventas = erroresDeFilaVenta(
      { ...CABECERA_VENTAS, periodo: PERIODO },
      ventaAFila(ventaLeida({ tipo: "07", serie: "F001", fecha: "2027-01-10", baseGravada: "-100.00", igv: "-10.00", total: "-110.00", ...extra })),
      REGISTRO_PROVISIONAL,
    );
    expect(compras.errores.some((e) => e.codigo === "IGV")).toBe(error);
    expect(ventas.some((e) => e.codigo === "IGV")).toBe(error);
  });

  it("una emisión que no es AAAA-MM-DD nunca pasa: FECHA_INVALIDA en compras y ventas aunque el IGV sea 18 %", () => {
    for (const fechaEmision of ["", " 2026-10-15", "2026-10-15 ", "2026-12-31T23:59:59", "15/10/2026", "20261015", "2026-1-5", "2026-02-30"]) {
      const compras = prevalidar([filaReemplazo(undefined, { fechaEmision })], {
        registro: REGISTRO_PROVISIONAL,
        cabecera: { ...CABECERA, periodo: PERIODO },
      });
      const ventas = erroresDeFilaVenta({ ...CABECERA_VENTAS, periodo: PERIODO }, ventaNum("01", "F001", "1", { fechaEmision }), REGISTRO_PROVISIONAL);
      expect(compras.apto, fechaEmision).toBe(false);
      expect(compras.errores.map((e) => e.codigo), fechaEmision).toEqual(["FECHA_INVALIDA"]);
      expect(ventas.map((e) => e.codigo), fechaEmision).toEqual(["FECHA_INVALIDA"]);
    }
  });
});
