// Spec 060 · T1 (rojo). Resumen, columnas en uso, corregir y el layout con los doce componentes (R-1, R-2, R-4, R-6, R-7;
// CA-1, CA-3, CA-4; plan, «Dominio» y «Consumidores»). Cifras calculadas a mano.
//
// Contrato que fija la prueba para T3:
//   - los componentes son 12: los 7 de antes y `descuentoBase`, `descuentoIgv`, `exportacion`, `baseIvap`, `ivap`;
//   - `columnasEnUso(filas)` (exportada por el índice): de las cinco nuevas (nunca las de antes: es el contrato de
//     `shared`, COLUMNAS_VENTA_OPCIONALES), las que son distintas de 0.00 en alguna fila, aunque sus sumas se anulen;
//   - `corregirVenta` exige los 12 (uno de menos lanza, nunca es 0.00) y puede avisar `ivap_no_cuadra`;
//   - `igvVentaCuadra` mira la base con su IGV y el descuento con el suyo;
//   - `validarFilaVenta`: las cinco nuevas son opcionales y ausente = «0.00».
import { describe, expect, it } from "vitest";
import { Money, corregirVenta, cuadraVenta, igvVentaCuadra, resumirVentas, validarFilaVenta } from "../index";
import type { MontosCorregirVenta, ResultadoCorreccionVenta, VentaLeidaPlana } from "../index";
import { COLUMNAS_NUEVAS, ventaLeida } from "../../tests/ayudas/filas-venta";
import {
  B1, CA1, CEROS_DOCE, DOCE, DOCE_DISTINTOS, F1, F2, F3, NC, TOTAL_DOCE, col, conClave, exportada, leida, nuevas,
} from "../../tests/ayudas/ventas-060";
import { LAYOUT_VENTAS_PROVISIONAL } from "./index";

const columnasEnUso = (filas: readonly object[]): string[] =>
  [...exportada<(f: readonly object[]) => readonly string[]>("columnasEnUso")(filas)];
const nuevasEnUso = (filas: readonly object[]): string[] => columnasEnUso(filas).sort();

const corregir = (v: VentaLeidaPlana, montos: Record<string, string>): ResultadoCorreccionVenta =>
  corregirVenta(v, montos as unknown as MontosCorregirVenta);
const doce = (over: Record<string, string> = {}): Record<string, string> => ({ ...CEROS_DOCE, ...over });
function bien(v: VentaLeidaPlana, montos: Record<string, string>) {
  const r = corregir(v, montos);
  expect(r).toMatchObject({ ok: true });
  return r as Extract<ResultadoCorreccionVenta, { ok: true }>;
}

describe("060 · CA-1: resumen del periodo con exportación, IVAP, exonerada y una nota con descuentos", () => {
  const r = resumirVentas(CA1.map(conClave));

  it("cada columna por separado y total 3882.00", () => {
    expect(r.total).toMatchObject({
      cantidad: 5,
      baseGravada: "1000.00",
      descuentoBase: "-100.00",
      igv: "180.00",
      descuentoIgv: "-18.00",
      exportacion: "2000.00",
      baseIvap: "500.00",
      ivap: "20.00",
      exonerada: "300.00",
      total: "3882.00",
    });
  });

  it("por tipo: la nota va en descuentos, no en base ni en IGV", () => {
    const nota = r.porTipo.find((t) => t.tipo === "07")!;
    expect(nota).toMatchObject({ baseGravada: "0.00", igv: "0.00", total: "-118.00" });
    expect([col(nota, "descuentoBase"), col(nota, "descuentoIgv")]).toEqual(["-100.00", "-18.00"]);
    const facturas = r.porTipo.find((t) => t.tipo === "01")!;
    expect(nuevas(facturas)).toEqual({ descuentoBase: "0.00", descuentoIgv: "0.00", exportacion: "2000.00", baseIvap: "500.00", ivap: "20.00" });
  });

  it("R-7: el IGV estimado de ventas es IGV + descuento de IGV = 162.00; el IVAP no suma al IGV", () => {
    const igv = Money.desde(r.total.igv, "PEN").sumar(Money.desde(col(r.total, "descuentoIgv"), "PEN"));
    expect(igv.toString()).toBe("162.00");
    expect(r.total.igv).toBe("180.00");
    expect(col(r.total, "ivap")).toBe("20.00");
  });

  it("doce valores distintos: cada uno sale en su columna y el total es su suma", () => {
    const v = leida({ tipo: "01", serie: "F001", numero: "7", ...DOCE_DISTINTOS, total: TOTAL_DOCE });
    const t = resumirVentas([conClave(v)]).total;
    for (const c of DOCE) expect(col(t, c), c).toBe(DOCE_DISTINTOS[c]);
    expect(t.total).toBe(TOTAL_DOCE);
  });

  // 072 (corte 2, R-6): las dos pruebas de redondeo pasan a una agregada sin confirmar; la del SIRE ya viene en soles.
  it("redondeo USD (caso real): cada columna nueva × 3.300 por separado; total 1.49 no sale de 0.45 × 3.300", () => {
    const usd = leida({ tipo: "01", serie: "F002", numero: "5", origen: "manual", moneda: "USD", tipoCambio: "3.300", baseGravada: "0.15", exportacion: "0.15", baseIvap: "0.15", total: "0.45" });
    const t = resumirVentas([conClave(usd)]).total;
    expect([t.baseGravada, col(t, "exportacion"), col(t, "baseIvap"), t.total]).toEqual(["0.50", "0.50", "0.50", "1.50"]);
  });

  it("redondeo USD: los descuentos se redondean alejándose de cero", () => {
    const usd = leida({ tipo: "07", serie: "F002", numero: "6", origen: "manual", moneda: "USD", tipoCambio: "3.300", descuentoBase: "-0.15", descuentoIgv: "-0.03", total: "-0.18" });
    const t = resumirVentas([conClave(usd)]).total;
    expect([col(t, "descuentoBase"), col(t, "descuentoIgv"), t.total]).toEqual(["-0.50", "-0.10", "-0.60"]);
  });
});

describe("060 · R-6: `columnasEnUso` del periodo", () => {
  it("CA-1 usa las cinco", () => {
    expect(nuevasEnUso(CA1)).toEqual([...COLUMNAS_NUEVAS].sort());
  });

  it("un periodo sin ellas (o en 0.00 y -0.00) no usa ninguna", () => {
    expect(nuevasEnUso([F1, B1])).toEqual([]);
    const menosCero = leida({ descuentoBase: "-0.00", descuentoIgv: "-0.00", exportacion: "-0.00", baseIvap: "-0.00", ivap: "-0.00" });
    expect(nuevasEnUso([menosCero])).toEqual([]);
    expect(nuevasEnUso([])).toEqual([]);
  });

  it.each(COLUMNAS_NUEVAS)("solo %s en una fila: solo esa", (c) => {
    expect(nuevasEnUso([F1, leida({ [c]: "1.00" })])).toEqual([c]);
  });

  it("sumas que se anulan (+100.00 y -100.00) siguen en uso", () => {
    expect(nuevasEnUso([leida({ exportacion: "100.00" }), leida({ exportacion: "-100.00" })])).toEqual(["exportacion"]);
  });

  it("una excluida también cuenta: son las filas del periodo entero", () => {
    expect(nuevasEnUso([F1, leida({ baseIvap: "500.00", ivap: "20.00", excluida: true })])).toEqual(["baseIvap", "ivap"]);
  });
});

describe("060 · CA-3: corregir con los doce componentes", () => {
  it("F001-2 a 2500.00: cambia la exportación y el total; volver a los montos originales da 2000.00", () => {
    const r = bien(F2, doce({ exportacion: "2500.00" }));
    expect([col(r.montos, "exportacion"), r.montos.total]).toEqual(["2500.00", "2500.00"]);
    expect(r.avisos).toEqual([]);
    const vuelta = bien({ ...F2, ...r.montos }, doce({ exportacion: "2000.00" }));
    expect([col(vuelta.montos, "exportacion"), vuelta.montos.total]).toEqual(["2000.00", "2000.00"]);
  });

  it("doce valores distintos: cada uno vuelve en su columna y el total es la suma", () => {
    const r = bien(F1, { ...DOCE_DISTINTOS });
    for (const c of DOCE) expect(col(r.montos, c), c).toBe(DOCE_DISTINTOS[c]);
    expect(r.montos.total).toBe(TOTAL_DOCE);
  });

  it.each(DOCE)("sin %s lanza: un componente que falta nunca vale 0.00", (c) => {
    const montos = doce({ baseGravada: "1.00" });
    delete montos[c];
    expect(() => corregir(F1, montos)).toThrow();
  });

  it("con los 7 montos antiguos lanza", () => {
    expect(() => corregir(F1, { baseGravada: "1.00", igv: "0.18", exonerada: "0.00", inafecta: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00" })).toThrow();
  });

  it("«Poner en 0.00» deja los doce y el total en 0.00", () => {
    const r = bien(NC, doce());
    for (const c of [...DOCE, "total"]) expect(col(r.montos, c), c).toBe("0.00");
  });

  it("los mismos doce son «sin_cambios»; una diferencia solo en una columna nueva no lo es", () => {
    const iguales = doce({ descuentoBase: "-100.00", descuentoIgv: "-18.00" });
    expect(corregir(NC, iguales)).toEqual({ ok: false, rechazo: "sin_cambios" });
    expect(corregir(NC, { ...iguales, descuentoIgv: "-17.99" })).toMatchObject({ ok: true });
  });

  it("el desborde también cuenta las columnas nuevas", () => {
    const max = "999999999999.99";
    expect(corregir(F1, doce({ exportacion: max, baseIvap: "0.01" }))).toEqual({ ok: false, rechazo: "fuera_de_rango" });
    expect(corregir(F1, doce({ descuentoBase: `-${max}`, descuentoIgv: "-0.01" }))).toEqual({ ok: false, rechazo: "fuera_de_rango" });
  });

  // 072 (corte 2, R-9): ya se corrigen las USD; la que sigue sin corregirse es la «por confirmar».
  it("una USD por confirmar no se corrige", () => {
    const usd = leida({ origen: "manual", moneda: "USD", tipoCambio: "3.300", exportacion: "10.00", total: "10.00" });
    expect(corregir(usd, doce({ exportacion: "11.00" }))).toEqual({ ok: false, rechazo: "montos_sin_confirmar" });
  });
});

describe("060 · R-2: avisos de signo al corregir", () => {
  const avisos = (v: VentaLeidaPlana, over: Record<string, string>) => bien(v, doce(over)).avisos as readonly string[];

  it("los descuentos en negativo no son «venta_en_negativo»", () => {
    const r = bien(F1, doce({ baseGravada: "1000.00", igv: "180.00", descuentoBase: "-100.00", descuentoIgv: "-18.00" }));
    expect(r.montos.total).toBe("1062.00");
    expect(r.avisos).toEqual([]);
  });

  it.each([
    ["exportacion", { baseGravada: "1000.00", exportacion: "-0.01" }],
    ["baseIvap e ivap", { baseGravada: "1000.00", baseIvap: "-500.00", ivap: "-20.00" }],
  ])("una factura con %s en negativo avisa", (_n, m) => {
    expect(avisos(F1, m)).toContain("venta_en_negativo");
  });

  it("una nota de crédito con exportación en positivo avisa; en negativo, no", () => {
    expect(avisos(NC, { exportacion: "200.00" })).toEqual(["nota_en_positivo"]);
    expect(avisos(NC, { exportacion: "-200.00" })).toEqual([]);
  });
});

describe("060 · R-4 y P-5: IVAP distinto del 4 % de su base (±0.01) avisa, no bloquea", () => {
  const conIvap = (base: string, ivap: string, v: VentaLeidaPlana = F3) => bien(v, doce({ baseIvap: base, ivap, otros: "1.00" })).avisos as readonly string[];

  it.each([
    ["19.99", false],
    ["20.00", false],
    ["20.01", false],
    ["19.98", true],
    ["20.02", true],
  ])("500.00 de base e IVAP %s → aviso: %s", (ivap, avisa) => {
    expect(conIvap("500.00", ivap).includes("ivap_no_cuadra")).toBe(avisa);
  });

  it("IVAP sin base avisa", () => {
    expect(conIvap("0.00", "20.00")).toContain("ivap_no_cuadra");
  });

  it("en una nota, en negativo: -500.00 con -20.00 no; con -20.02 sí", () => {
    expect(conIvap("-500.00", "-20.00", NC)).not.toContain("ivap_no_cuadra");
    expect(conIvap("-500.00", "-20.02", NC)).toContain("ivap_no_cuadra");
  });
});

describe("060 · R-4: la base con su IGV y el descuento con el suyo, por separado", () => {
  const cuadra = (montos: Record<string, string>) =>
    igvVentaCuadra({ tipo: "01", fecha: "2026-10-15", baseGravada: "0.00", igv: "0.00", ...montos } as Parameters<typeof igvVentaCuadra>[0]);

  it.each([
    ["-18.00", true],
    ["-18.01", true],
    ["-18.02", false],
    ["18.00", false],
  ])("descuento de base -100.00 con descuento de IGV %s → %s", (descuentoIgv, esperado) => {
    expect(cuadra({ baseGravada: "1000.00", igv: "180.00", descuentoBase: "-100.00", descuentoIgv })).toBe(esperado);
  });

  it("no basta que cuadre la suma: 100.00/19.00 con -50.00/-10.00 no cuadra", () => {
    expect(cuadra({ baseGravada: "100.00", igv: "19.00", descuentoBase: "-50.00", descuentoIgv: "-10.00" })).toBe(false);
  });

  it("descuento de IGV sin descuento de base no cuadra; el IVAP no entra en esta regla", () => {
    expect(cuadra({ baseGravada: "1000.00", igv: "180.00", descuentoIgv: "-18.00" })).toBe(false);
    expect(cuadra({ baseIvap: "500.00", ivap: "20.00" })).toBe(true);
  });
});

describe("060 · R-1 y plan «Consumidores»: cuadre exacto y layout provisional", () => {
  const montos = { ...DOCE_DISTINTOS, total: TOTAL_DOCE };

  it("cuadraVenta suma los doce", () => {
    expect(cuadraVenta(montos as unknown as Parameters<typeof cuadraVenta>[0], "PEN")).toBe(true);
    expect(cuadraVenta({ ...montos, total: "294.51" } as unknown as Parameters<typeof cuadraVenta>[0], "PEN")).toBe(false);
  });

  const cruda = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    tipo: "03", serie: "B001", numero: "290", docContraparte: "-", fechaEmision: "2026-10-03", moneda: "PEN",
    baseGravada: "100.00", igv: "18.00", exonerada: "0.00", inafecta: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00",
    total: "118.00", ...over,
  });

  it("sin las cinco nuevas sigue valiendo y la fila las trae en 0.00", () => {
    const r = validarFilaVenta(cruda());
    expect(r).toMatchObject({ ok: true, cuadra: true });
    if (r.ok) expect(nuevas(r.fila)).toEqual({ descuentoBase: "0.00", descuentoIgv: "0.00", exportacion: "0.00", baseIvap: "0.00", ivap: "0.00" });
  });

  it("con las cinco, cada una se conserva y entra en el cuadre", () => {
    const r = validarFilaVenta(cruda(montos));
    expect(r).toMatchObject({ ok: true, cuadra: true });
    if (r.ok) for (const c of DOCE) expect(col(r.fila, c), c).toBe(DOCE_DISTINTOS[c]);
  });

  it.each(COLUMNAS_NUEVAS)("%s ilegible da error en ese campo, sin devolver la celda", (c) => {
    for (const malo of ["1,5", "=1+1", 5]) {
      const r = validarFilaVenta(cruda({ [c]: malo }));
      expect(r).toEqual({ ok: false, errores: [{ campo: c, codigo: "MONTO_INVALIDO" }] });
    }
  });

  it("las cinco están en el layout como opcionales", () => {
    const por = Object.fromEntries(LAYOUT_VENTAS_PROVISIONAL.columnas.map((x) => [x.nombre, x.obligatoria]));
    for (const c of COLUMNAS_NUEVAS) expect(por[c], c).toBe(false);
  });

  it("una venta leída sin nada nuevo sigue siendo la boleta 291 de siempre", () => {
    const b291 = ventaLeida({ serie: "B001", numero: "291" });
    expect(resumirVentas([conClave(b291)]).total).toMatchObject({ baseGravada: "100.00", igv: "18.00", total: "118.00", exportacion: "0.00" });
  });
});
