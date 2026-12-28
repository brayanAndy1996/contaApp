// Spec 060a · T12, ronda adversarial 1 (dominio y archivo). Ataques sobre R-1 a R-5 y CA-2, CA-4, CA-5, CA-7. Datos inventados;
// RUC de fixtures/rucs-prueba.json.
import { describe, expect, it } from "vitest";
import {
  canonHuella, corregirVenta, cuadraVenta, generarTxt, notaEquivalente, planificarComplemento, prepararArchivo, prevalidar, resolverMes,
  resumirCambios, resumirVentas, ventaAFila,
} from "../index";
import type { CabeceraTxt, VentaLeidaPlana } from "../index";
import { lineasCrlf } from "../../tests/ayudas/filas-reemplazo";
import { CAB_RVIE } from "../../tests/ayudas/oficial";
import { CEROS_DOCE, DOCE, DOCE_DISTINTOS, F1, F2, NC, TOTAL_DOCE, conClave, leida, modifica } from "../../tests/ayudas/ventas-060";
import type { Componente } from "../../tests/ayudas/ventas-060";

type Montos = Partial<Record<Componente, string>>;
const TOPE = "999999999999.99";

// Céntimos exactos con BigInt: ningún monto pasa por `number`.
const aCentimos = (s: string): bigint => BigInt(s.replace(".", ""));
const aTexto = (c: bigint): string => {
  const abs = (c < 0n ? -c : c).toString().padStart(3, "0");
  return `${c < 0n ? "-" : ""}${abs.slice(0, -2)}.${abs.slice(-2)}`;
};
const suma = (valores: readonly string[]): string => aTexto(valores.reduce((a, v) => a + aCentimos(v), 0n));

/** La venta con solo esos montos (los demás, 0.00) y el total que cuadra. */
function con(v: VentaLeidaPlana, m: Montos, over: Partial<VentaLeidaPlana> = {}): VentaLeidaPlana {
  const doce = { ...CEROS_DOCE, ...m };
  return { ...v, ...doce, total: suma(DOCE.map((c) => doce[c])), ...over };
}
const errores = (v: VentaLeidaPlana, cab: CabeceraTxt = CAB_RVIE): string[][] =>
  prevalidar([ventaAFila(v)], { cabecera: cab }).errores.map((e) => [e.codigo, e.campo ?? ""]);
/** Campos 1 a 33 de la línea (el campo n es el índice n − 1). */
const linea = (v: VentaLeidaPlana, cab: CabeceraTxt = CAB_RVIE): string[] => lineasCrlf(generarTxt([ventaAFila(v)], cab).bytes)[0]!.split("|");
const campos1426 = (v: VentaLeidaPlana, cab?: CabeceraTxt): string[] => linea(v, cab).slice(13, 26);
const comparables = (v: VentaLeidaPlana): Record<string, string> => ({
  total: v.total,
  ...Object.fromEntries(DOCE.filter((c) => !["descuentoBase", "descuentoIgv", "exportacion", "baseIvap", "ivap"].includes(c) || v[c] !== "0.00").map((c) => [c, v[c]])),
});

/** Generador determinista (LCG de 32 bits). */
function azar(semilla: number): (n: number) => number {
  let s = semilla >>> 0;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s % n;
  };
}

describe("060 adv · nota de un periodo anterior: archivo y equivalencia dicen lo mismo", () => {
  it("600 repartos al azar: Σ campos 14 a 25 = campo 26, y «igual» si y solo si la línea es la misma", () => {
    const r = azar(60);
    const base = [["0.00", "0.00"], ["-50.00", "-9.00"], ["-100.00", "-18.00"], ["-33.33", "-6.00"], ["-66.67", "-12.00"]] as const;
    let iguales = 0;
    for (let i = 0; i < 600; i++) {
      const una = (): VentaLeidaPlana => {
        const [bg, igv] = base[r(5)]!;
        const [db, di] = base[r(5)]!;
        return con(NC, { baseGravada: bg, igv, descuentoBase: db, descuentoIgv: di, ...(r(3) === 0 ? { exportacion: "-7.00" } : {}), ...(r(3) === 0 ? { baseIvap: "-200.00", ivap: "-8.00" } : {}) });
      };
      const [a, b] = [una(), una()];
      const [la, lb] = [campos1426(a), campos1426(b)];
      expect(suma(la.slice(0, 12))).toBe(la[12]);
      expect([la[1], la[3]]).toEqual(["0.00", "0.00"]);
      const plan = planificarComplemento(
        [{ clave: "07|FC01|1", origen: "sire", campos: comparables(a), modFecha: "2026-09-15" }],
        [{ clave: "07|FC01|1", campos: comparables(b) }],
        notaEquivalente("202610"),
      );
      expect(plan.distintas.length === 0, JSON.stringify([la, lb])).toBe(JSON.stringify(la) === JSON.stringify(lb));
      iguales += plan.iguales;
    }
    expect(iguales).toBeGreaterThan(10);
  });

  it.each(["07", "87"])("tipo %s y cambio de año: modificado de 2025-12-31 en 202601, con doce valores distintos, cada uno en su campo", (tipo) => {
    const cab: CabeceraTxt = { ...CAB_RVIE, periodo: "202601" };
    const m: Record<Componente, string> = {
      baseGravada: "-100.00", descuentoBase: "-50.00", igv: "-18.00", descuentoIgv: "-9.00", exportacion: "-7.00", exonerada: "-5.00",
      inafecta: "-3.00", isc: "-11.00", baseIvap: "-200.00", ivap: "-8.00", icbper: "-0.50", otros: "-1.00",
    };
    const v = con(NC, m, { tipo, fecha: "2026-01-05", datosOficiales: modifica("2025-12-31") });
    expect(campos1426(v, cab)).toEqual(["-7.00", "0.00", "-150.00", "0.00", "-27.00", "-5.00", "-3.00", "-11.00", "-200.00", "-8.00", "-0.50", "-1.00", "-412.50"]);
    // El primer día del periodo ya no es «anterior».
    const enCurso = { ...v, datosOficiales: modifica("2026-01-01") };
    expect(campos1426(enCurso, cab).slice(1, 5)).toEqual(["-100.00", "-50.00", "-18.00", "-9.00"]);
  });

  it.each([
    ["base positiva tapada por su descuento", { baseGravada: "50.00", igv: "9.00", descuentoBase: "-150.00", descuentoIgv: "-27.00" }],
    ["descuento positivo tapado por su base", { baseGravada: "-150.00", igv: "-27.00", descuentoBase: "50.00", descuentoIgv: "9.00" }],
  ])("signos opuestos (%s): bloquea aunque la suma del campo 16 sea negativa", (_n, m) => {
    const v = con(NC, m);
    expect(errores(v)).toEqual([["PATRON", "descuentoBase"], ["PATRON", "descuentoIgv"]]);
    expect(() => linea(v)).toThrow();
  });

  it.each(["", "2026-13-01"])("sin fecha válida del modificado (%s) no se genera: nunca sale en un campo adivinado", (fecha) => {
    const v = { ...NC, datosOficiales: modifica(fecha) };
    expect(errores(v).map(([, campo]) => campo)).toContain("modFecha");
    expect(() => linea(v)).toThrow();
  });
});

describe("060 adv · la equivalencia no oculta una diferencia real", () => {
  const plan = (existente: object, recibidas: object[]) =>
    planificarComplemento(
      [{ clave: "07|FC01|1", origen: "sire", campos: {}, ...existente }],
      recibidas.map((r) => ({ clave: "07|FC01|1", campos: {}, ...r })),
      notaEquivalente("202610"),
    ).distintas.map((d) => d.campos);
  const enBase = { fecha: "2026-10-05", moneda: "PEN", baseGravada: "-100.00", igv: "-18.00", total: "-118.00" };
  const enDescuento = { ...enBase, baseGravada: "0.00", igv: "0.00", descuentoBase: "-100.00", descuentoIgv: "-18.00" };
  const modFecha = "2026-09-15";

  it("moneda, total o fecha distintos siguen señalados, sin arrastrar base ni IGV", () => {
    expect(plan({ campos: enBase, modFecha }, [{ campos: { ...enDescuento, moneda: "USD" } }])).toEqual([["moneda"]]);
    expect(plan({ campos: enBase, modFecha }, [{ campos: { ...enDescuento, total: "-118.01" } }])).toEqual([["total"]]);
  });

  it("base que pasa a IGV, o a exportación, con el mismo total: distinta", () => {
    expect(plan({ campos: enBase, modFecha }, [{ campos: { ...enBase, baseGravada: "-18.00", igv: "-100.00" } }])).toEqual([["baseGravada", "igv"]]);
    expect(plan({ campos: enDescuento, modFecha }, [{ campos: { ...enBase, baseGravada: "0.00", exportacion: "-100.00" } }])).toEqual([["descuentoBase", "exportacion"]]);
  });

  it("una fecha guardada que no es del calendario no abre la equivalencia, aunque la recibida sí valga", () => {
    expect(plan({ campos: enBase, modFecha: "2026-02-30" }, [{ campos: enDescuento, modFecha }])).toHaveLength(1);
  });

  // H-060-1: la guardada no tiene fecha y lo recibido trae la nota dos veces, con fechas de periodos distintos. `completar` no escribe una
  // fecha contradictoria, así que no se sabe si la nota es de un periodo anterior y no hay equivalencia que aplicar.
  it("sin fecha guardada y con dos fechas recibidas que se contradicen, la diferencia se señala", () => {
    expect(plan({ campos: enBase }, [{ campos: enDescuento, modFecha }, { campos: enDescuento, modFecha: "2026-10-01" }])).not.toEqual([]);
  });

  it("montos en el tope: la suma del par no cabe en NUMERIC(14,2) y se compara exacta, sin lanzar ni recortar", () => {
    const tope = { baseGravada: `-${TOPE}`, descuentoBase: `-${TOPE}` };
    expect(plan({ campos: tope, modFecha }, [{ campos: { ...tope, descuentoBase: "-999999999999.98" } }])).toEqual([["descuentoBase"]]);
  });
});

describe("060 adv · desbordes que el total compensa", () => {
  it("campo 16 fuera de rango con total dentro: error PATRON en su campo, nunca excepción ni línea", () => {
    const v = con(NC, { baseGravada: `-${TOPE}`, descuentoBase: "-0.01", exonerada: TOPE });
    expect(v.total).toBe("-0.01");
    expect(errores(v)).toEqual([["PATRON", "descuentoBase"]]);
    expect(() => linea(v)).toThrow();
  });

  it("la suma parcial pasa del tope y el total no: cuadra igual en las cuatro reglas que suman los doce", () => {
    const m: Montos = { exportacion: TOPE, exonerada: "500.00", descuentoBase: "-500.00" };
    const v = con({ ...F1 }, m);
    expect(v.total).toBe(TOPE);
    expect(cuadraVenta(v, "PEN")).toBe(true);
    expect(errores(v)).toEqual([]);
    expect(corregirVenta(F1, { ...CEROS_DOCE, ...m })).toMatchObject({ ok: true, montos: { total: TOPE } });
    expect(resumirVentas([conClave(v)]).total.total).toBe(TOPE);
  });
});

describe("060 adv · -0.00, céntimos y dólares", () => {
  it("«-0.00» en las doce no cambia la huella, no exime del cliente y no es descuento positivo", () => {
    const menos = Object.fromEntries(DOCE.map((c) => [c, "-0.00"])) as Record<Componente, string>;
    const sinCliente = { ...F2, ...CEROS_DOCE, total: "0.00" };
    const canon = (v: VentaLeidaPlana) => canonHuella({ cabecera: CAB_RVIE, formato: { id: "x", version: "1", oficial: true }, original: [ventaAFila(v)], vigente: [ventaAFila(v)] });
    expect(canon({ ...sinCliente, ...menos, total: "-0.00" })).toBe(canon(sinCliente));
    expect(errores({ ...sinCliente, ...menos })).toEqual(errores(sinCliente));
    expect(errores(sinCliente).map((e) => e[1])).toEqual(["docContraparte", "tipoDocContraparte", "nombreContraparte"]);
    expect(campos1426({ ...F1, ...menos, total: "-0.00" })).toEqual(Array<string>(13).fill("0.00"));
  });

  it("la exportación que exime del cliente es la positiva: 0.01 sí, -0.01 no; y no tapa un RUC inválido", () => {
    expect(errores(con(F2, { exportacion: "0.01" }))).toEqual([]);
    expect(errores(con(F2, { exportacion: "-0.01" }))).toHaveLength(3);
    // Boleta de 700.00 sin cliente: la exime la exportación, no el IVAP.
    const boleta = leida({ id: "b", tipo: "03", serie: "B001", numero: "9" });
    expect(errores(con(boleta, { exportacion: "700.00" }))).toEqual([]);
    expect(errores(con(boleta, { baseIvap: "673.08", ivap: "26.92" }))).toHaveLength(3);
    expect(errores(con({ ...F2, tipoDocContraparte: "6", docContraparte: "123" }, { exportacion: "10.00" }))).toEqual([["RUC_INVALIDO", "docContraparte"]]);
  });

  it("300 ventas USD al azar: resumen, impacto en IGV y prorrata dan los mismos céntimos con descuentos", () => {
    const r = azar(7);
    const monto = (signo: string): string => `${signo}${r(90)}.${String(r(100)).padStart(2, "0")}`.replace(/^-0\.00$/, "0.00");
    for (let i = 0; i < 300; i++) {
      const tipoCambio = `3.${String(r(1000)).padStart(3, "0")}`;
      const v = con(leida({ id: "u", origen: "manual", moneda: "USD", tipoCambio }), {
        baseGravada: monto(""), igv: monto(""), descuentoBase: monto("-"), descuentoIgv: monto("-"), exportacion: monto(""), baseIvap: monto(""), ivap: monto(""),
      });
      const { total } = resumirVentas([conClave(v)]);
      expect(suma(DOCE.map((c) => total[c]))).toBe(total.total);
      const impacto = resumirCambios([], [ventaAFila(v)], CAB_RVIE).impactoIgv.total.toString();
      expect(impacto).toBe(suma([total.igv, total.descuentoIgv]));
      const mes = resolverMes({ periodo: "202610", declaraciones: [], manual: null, sire: { pen: { baseGravada: "0.00", descuentoBase: "0.00", exonerada: "0.00", inafecta: "0.00" }, usd: [v] } });
      expect(mes.gravadas.toString()).toBe(suma([total.baseGravada, total.descuentoBase]));
    }
  });
});

describe("060 adv · R-4 y huella", () => {
  it("el IGV del descuento no se compensa con el de la base, ni el IVAP con el IGV", () => {
    expect(errores(con(F1, { baseGravada: "1000.00", igv: "180.02", descuentoBase: "-100.00", descuentoIgv: "-18.02" }))).toEqual([["IGV", "descuentoIgv"], ["IGV", "igv"]]);
    expect(errores(con(F1, { baseIvap: "500.00", igv: "20.00" }))).toEqual([["IGV", "igv"]]);
    expect(errores(con(F1, { baseIvap: "500.00", descuentoIgv: "-0.01" }))).toEqual([["IGV", "descuentoIgv"]]);
  });

  it("las doce en doce posiciones rotadas dan doce huellas, y mover montos entre original y vigente también cambia", () => {
    const valores = DOCE.map((c) => DOCE_DISTINTOS[c]);
    const rotada = (n: number): VentaLeidaPlana => ({ ...F1, ...(Object.fromEntries(DOCE.map((c, i) => [c, valores[(i + n) % 12]!])) as Record<Componente, string>), total: TOTAL_DOCE });
    const canon = (o: VentaLeidaPlana, v: VentaLeidaPlana) =>
      prepararArchivo({ libro: "ventas", cabecera: CAB_RVIE, original: [ventaAFila(o)], vigente: [ventaAFila(v)], permitirProvisional: false }).canon;
    const ventas = DOCE.map((_c, n) => rotada(n));
    expect(new Set(ventas.map((v) => canon(v, v))).size).toBe(12);
    expect(canon(ventas[0]!, ventas[1]!)).not.toBe(canon(ventas[1]!, ventas[0]!));
  });
});
