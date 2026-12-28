// Spec 060 · T24 (rojo). P-6: en una nota de crédito de un periodo anterior se valida la suma (base + su descuento contra IGV + su
// descuento, ±0.01), que es lo que lleva el archivo (R-3, R-4). P-7: un descuento de base sin descuento de IGV avisa, no bloquea.
// Contrato que fija la prueba para T25:
//   - P-6: un solo error `IGV`; campo `igv`, o `descuentoIgv` si la base y el IGV propios son 0.00;
//   - P-7: aviso `DESCUENTO_SIN_IGV` en el previo y `descuento_sin_igv` en `corregirVenta`, con el texto de `TEXTO` en el previo.
import { describe, expect, it } from "vitest";
import { corregirVenta, generarTxt, prepararArchivo, prevalidar, ventaAFila } from "../index";
import type { VentaLeidaPlana } from "../index";
import { CAB_RVIE } from "../../tests/ayudas/oficial";
import { CEROS_DOCE, F1, F2, NC, leida, modifica } from "../../tests/ayudas/ventas-060";

const TEXTO = "Hay descuento de base y no hay descuento de IGV. Revisa si corresponde.";

/** Los cuatro montos de la nota: base, IGV, descuento de base y descuento de IGV. */
type Reparto = readonly [string, string, string, string];
const centimos = (s: string): bigint => BigInt(s.replace(".", ""));
const texto = (c: bigint): string => {
  const a = c < 0n ? -c : c;
  return `${c < 0n ? "-" : ""}${a / 100n}.${String(a % 100n).padStart(2, "0")}`;
};
const nota = ([baseGravada, igv, descuentoBase, descuentoIgv]: Reparto, over: Partial<VentaLeidaPlana> = {}): VentaLeidaPlana =>
  ({
    ...NC,
    baseGravada, igv, descuentoBase, descuentoIgv,
    total: texto([baseGravada, igv, descuentoBase, descuentoIgv].reduce((s, x) => s + centimos(x), 0n)),
    ...over,
  }) as VentaLeidaPlana;
const mismoPeriodo = { datosOficiales: modifica("2026-10-01") } as Partial<VentaLeidaPlana>;

const errores = (v: VentaLeidaPlana): string[] =>
  prevalidar([ventaAFila(v)], { cabecera: CAB_RVIE }).errores.map((e) => `${e.codigo}:${e.campo}`).sort();
const linea = (v: VentaLeidaPlana) => generarTxt([ventaAFila(v)], CAB_RVIE).bytes;

describe("060 · P-6: el mismo total repartido de otra forma da el mismo veredicto y la misma línea", () => {
  const BIEN: readonly (readonly [string, Reparto])[] = [
    ["en descuentos, como la propone el SIRE", ["0.00", "0.00", "-100.00", "-18.00"]],
    ["en base e IGV, escrita a mano", ["-100.00", "-18.00", "0.00", "0.00"]],
    ["base a mano e IGV en el descuento", ["-100.00", "0.00", "0.00", "-18.00"]],
    ["IGV a mano y base en el descuento", ["0.00", "-18.00", "-100.00", "0.00"]],
    ["base e IGV cruzados", ["-60.00", "-18.00", "-40.00", "0.00"]],
  ];

  it.each(BIEN)("%s: apta y con la línea de la nota en descuentos", (_n, r) => {
    expect(errores(nota(r))).toEqual([]);
    expect(linea(nota(r))).toEqual(linea(NC));
  });

  it.each<[string, Reparto, string]>([
    ["en descuentos", ["0.00", "0.00", "-100.00", "-18.02"], "IGV:descuentoIgv"],
    ["en base e IGV", ["-100.00", "-18.02", "0.00", "0.00"], "IGV:igv"],
    ["base propia y IGV en el descuento", ["-100.00", "0.00", "0.00", "-18.02"], "IGV:igv"],
    ["IGV propio y base en el descuento", ["0.00", "-18.02", "-100.00", "0.00"], "IGV:igv"],
    ["las dos partes mal", ["-100.00", "-10.00", "-100.00", "-10.00"], "IGV:igv"],
  ])("IGV que no cuadra, %s: un solo error", (_n, r, esperado) => {
    expect(errores(nota(r))).toEqual([esperado]);
  });

  it.each<[string, Reparto, string[]]>([
    ["cada parte cuadra (±0.01) y la suma no", ["-100.00", "-18.01", "-100.00", "-18.01"], ["IGV:igv"]],
    ["la suma difiere en 0.01", ["-100.00", "-18.01", "-100.00", "-18.00"], []],
    ["las partes no cuadran y la suma sí", ["-100.00", "-10.00", "-100.00", "-26.00"], []],
  ])("%s", (_n, r, esperado) => {
    expect(errores(nota(r))).toEqual(esperado);
  });

  it("zapatilla de la boleta B001-291 (84.75 + 15.25): base a mano e IGV en el descuento", () => {
    const datosOficiales = { ...modifica("2026-09-30"), modificado: { fecha: "2026-09-30", tipo: "03", serie: "B001", numero: "291" } };
    const enDescuentos = nota(["0.00", "0.00", "-84.75", "-15.25"], { datosOficiales });
    const cruzada = nota(["-84.75", "0.00", "0.00", "-15.25"], { datosOficiales });
    expect(errores(cruzada)).toEqual([]);
    expect(linea(cruzada)).toEqual(linea(enDescuentos));
  });

  it("nota en USD (0.83 + 0.15 a 3.300): base a mano e IGV en el descuento", () => {
    const usd = { moneda: "USD", tipoCambio: "3.300" } as Partial<VentaLeidaPlana>;
    expect(errores(nota(["-0.83", "0.00", "0.00", "-0.15"], usd))).toEqual([]);
  });

  it("una suma de base fuera de rango sigue siendo PATRON, no una excepción", () => {
    const max = "999999999999.99";
    const v = { ...nota([`-${max}`, "-1.00", `-${max}`, "0.00"]), exonerada: max, inafecta: max, total: "-1.00" } as VentaLeidaPlana;
    expect(errores(v)).toContain("PATRON:descuentoBase");
  });
});

describe("060 · P-6: lo demás se sigue validando por partes", () => {
  it.each<[string, Reparto, string[]]>([
    ["base a mano e IGV en el descuento", ["-100.00", "0.00", "0.00", "-18.00"], ["IGV:descuentoIgv"]],
    ["las partes no cuadran y la suma sí", ["-100.00", "-10.00", "-100.00", "-26.00"], ["IGV:descuentoIgv", "IGV:igv"]],
    ["cada parte cuadra (±0.01) y la suma no", ["-100.00", "-18.01", "-100.00", "-18.01"], []],
  ])("nota de crédito del mismo periodo: %s", (_n, r, esperado) => {
    expect(errores(nota(r, mismoPeriodo))).toEqual(esperado);
  });

  it.each(["01", "08"])("tipo %s (la nota de débito, aunque modifique otro periodo): por partes", (tipo) => {
    const v = nota(["100.00", "10.00", "-50.00", "-1.00"], { tipo, datosOficiales: modifica("2026-09-15") });
    expect(errores(v)).toEqual(["IGV:descuentoIgv", "IGV:igv"]);
  });
});

describe("060 · P-7: aviso DESCUENTO_SIN_IGV en el previo, sin bloquear", () => {
  const preparar = (...vs: VentaLeidaPlana[]) =>
    prepararArchivo({
      libro: "ventas", cabecera: CAB_RVIE, original: vs.map((v) => ventaAFila({ ...v, excluida: false })), vigente: vs.map(ventaAFila),
      permitirProvisional: false,
    });
  const factura = (descuentoBase: string, descuentoIgv: string, total: string, over: Partial<VentaLeidaPlana> = {}): VentaLeidaPlana =>
    ({ ...F1, descuentoBase, descuentoIgv, total, ...over }) as VentaLeidaPlana;
  const SIN_IGV = factura("-100.00", "0.00", "1080.00");
  const avisos = (p: ReturnType<typeof preparar>) => p.avisos.map((a) => [a.codigo as string, a.filaId]);

  it("factura con descuento de base y sin descuento de IGV: un aviso y sigue generable", () => {
    const p = preparar(SIN_IGV);
    expect(p).toMatchObject({ generable: true, motivo: null });
    expect(avisos(p)).toEqual([["DESCUENTO_SIN_IGV", "f1"]]);
    expect(p.avisos[0]!.explicacion).toBe(TEXTO);
  });

  it("nota del mismo periodo: igual", () => {
    expect(avisos(preparar(nota(["0.00", "0.00", "-100.00", "0.00"], mismoPeriodo)))).toEqual([["DESCUENTO_SIN_IGV", "nc"]]);
  });

  it("nota de periodo anterior sin IGV en ninguna de las dos columnas: avisa", () => {
    expect(avisos(preparar(nota(["0.00", "0.00", "-100.00", "0.00"])))).toEqual([["DESCUENTO_SIN_IGV", "nc"]]);
  });

  it("nota de periodo anterior con el IGV en su columna propia (la suma no es 0.00): apta y sin aviso", () => {
    const p = preparar(nota(["-100.00", "-36.00", "-100.00", "0.00"]));
    expect(p.resultado.errores).toEqual([]);
    expect(p.avisos).toEqual([]);
  });

  it.each([
    ["sin descuentos", F1],
    ["con descuento de base e IGV", factura("-100.00", "-18.00", "1062.00")],
    ["sin descuento de base", F2],
    ["excluida", { ...SIN_IGV, excluida: true }],
  ])("%s: sin aviso", (_n, v) => {
    expect(avisos(preparar(v)).filter(([c]) => c === "DESCUENTO_SIN_IGV")).toEqual([]);
  });

  it("va antes que los saltos de correlatividad (boleta 291 ausente)", () => {
    const boleta = (numero: string): VentaLeidaPlana =>
      leida({ id: `b${numero}`, tipo: "03", serie: "B001", numero, baseGravada: "100.00", igv: "18.00", total: "118.00" });
    const p = preparar(boleta("290"), boleta("292"), SIN_IGV);
    expect(p.avisos.map((a) => a.codigo as string)).toEqual(["DESCUENTO_SIN_IGV", "SALTO_CORRELATIVIDAD"]);
  });
});

describe("060 · P-7: aviso descuento_sin_igv al corregir", () => {
  it.each<[string, Partial<Record<keyof typeof CEROS_DOCE, string>>, string[]]>([
    ["descuento de base sin descuento de IGV", { baseGravada: "1000.00", igv: "180.00", descuentoBase: "-100.00" }, ["descuento_sin_igv"]],
    ["con los dos descuentos", { baseGravada: "1000.00", igv: "180.00", descuentoBase: "-100.00", descuentoIgv: "-18.00" }, []],
    ["sin descuento de base", { baseGravada: "900.00", igv: "162.00" }, []],
  ])("%s", (_n, montos, esperados) => {
    const r = corregirVenta(F1, { ...CEROS_DOCE, ...montos });
    expect(r).toMatchObject({ ok: true, avisos: esperados });
  });
});
