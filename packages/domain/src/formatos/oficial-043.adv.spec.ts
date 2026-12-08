// Spec 043 · T7 adversarial (ronda 1, dominio). Ataques de CA-9 y de la huella sobre los formatos oficiales (candidatos hasta T11).
// Una prueba que FALLA es un hallazgo (H-043-n); las que pasan caracterizan un límite y quedan como regresión.
// Solo datos sintéticos (R-7): RUC inventados con dígito verificador válido de tests/ayudas/oficial.ts.
import { validarRuc } from "@contapp/shared";
import { describe, expect, it } from "vitest";
import {
  ArchivoNoPrevalidadoError,
  FormatoProvisionalError,
  canonHuella,
  generarTxt,
  prevalidar,
} from "../index";
import type { CabeceraTxt, FilaReemplazo, FilaReemplazoVenta } from "../index";
import { lineasCrlf } from "../../tests/ayudas/filas-reemplazo";
import {
  CAB_RCE,
  CAB_RVIE,
  CLIENTE_UNO,
  PROV_ADUANAS,
  PROV_UNO,
  compra,
  palotes,
  registroRce,
  registroRvie,
  venta,
} from "../../tests/ayudas/oficial";
import { FORMATO_OFICIAL_RCE, POSICIONES as POS_RCE } from "./oficial-rce";
import { FORMATO_OFICIAL_RVIE, POSICIONES as POS_RVIE } from "./oficial-rve";
import { REGISTRO_PROVISIONAL } from "./registro";

const OPC_RCE = { permitirProvisional: true, registro: registroRce() } as const;
const OPC_RVIE = { permitirProvisional: true, registro: registroRvie() } as const;

const genRce = (filas: readonly FilaReemplazo[], cab: CabeceraTxt = CAB_RCE) => generarTxt(filas, cab, OPC_RCE);
const genRvie = (filas: readonly FilaReemplazoVenta[], cab: CabeceraTxt = CAB_RVIE) => generarTxt(filas, cab, OPC_RVIE);

/** Columna (1..n) del campo `nombre` en un mapa POSICIONES. */
const col = (pos: Readonly<Record<number, string>>, nombre: string): number => {
  const e = Object.entries(pos).find(([, n]) => n === nombre);
  if (e === undefined) throw new Error(`sin campo ${nombre}`);
  return Number(e[0]);
};
const campo = (linea: string, pos: Readonly<Record<number, string>>, nombre: string): string =>
  linea.split("|")[col(pos, nombre) - 1] as string;

/** O no genera (error), o la única línea cumple `ok`. Nada de un archivo inválido sin error (CA-9). */
function generaConErrorOValido(generar: () => { bytes: Uint8Array }, ok: (linea: string) => boolean): void {
  let bytes: Uint8Array;
  try {
    bytes = generar().bytes;
  } catch {
    return; // error explícito: aceptable
  }
  const [linea] = lineasCrlf(bytes);
  expect(ok(linea as string), `línea generada sin error: ${linea}`).toBe(true);
}

const FEC_REAL = (s: string): boolean => {
  const m = /^([0-9]{2})\/([0-9]{2})\/([0-9]{4})$/.exec(s);
  if (m === null) return false;
  const d = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
  return d.getUTCDate() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1;
};

// ------------------------------------------------------------------------------------------------- fechas de los datos nuevos
describe("H-043 · fechas de los datos nuevos en un formato que no es AAAA-MM-DD", () => {
  // Contrato (plan, «Dominio»): fechas AAAA-MM-DD. `fechaOpcional` deja pasar tal cual una fecha que no lo es, y el patrón FEC
  // del campo (DD/MM/AAAA) la acepta: una fecha imposible o fuera del límite se escribe sin error.
  it("tipo 14 RCE con vencimiento «31/02/2026»: no debe escribir una fecha imposible sin error", () => {
    const f = compra({ biDg: "100.00", igvDg: "18.00" }, { tipo: "14", serie: "S001", numero: "1", datosOficiales: { fechaVencimiento: "31/02/2026" } });
    generaConErrorOValido(() => genRce([f]), (l) => FEC_REAL(campo(l, POS_RCE, "fechaVencimiento")));
  });

  it("tipo 14 RCE con vencimiento «15/01/2099»: el límite «≤ mes siguiente del periodo» no se puede saltar", () => {
    const f = compra({ biDg: "100.00", igvDg: "18.00" }, { tipo: "14", serie: "S001", numero: "1", datosOficiales: { fechaVencimiento: "15/01/2099" } });
    const r = prevalidar([f], { cabecera: CAB_RCE, registro: registroRce() });
    expect(r.apto).toBe(false);
  });

  it("NC 07 RVIE con modificado «15/09/2026» (periodo anterior): R-5 exige base e IGV en 16 y 18, o un error", () => {
    const nc = venta(
      { baseGravada: "-50.00", igv: "-9.00" },
      {
        tipo: "07",
        serie: "F001",
        numero: "1",
        contraparte: CLIENTE_UNO,
        datosOficiales: { nombreContraparte: "CLIENTE UNO SAC", modificado: { fecha: "15/09/2026", tipo: "01", serie: "F001", numero: "5" } },
      },
    );
    generaConErrorOValido(
      () => genRvie([nc]),
      (l) => campo(l, POS_RVIE, "descuentoBase") === "-50.00" && campo(l, POS_RVIE, "baseGravada") === "0.00",
    );
  });

  it("control: la misma NC con «2026-09-15» va a 16 y 18 (R-5)", () => {
    const nc = venta(
      { baseGravada: "-50.00", igv: "-9.00" },
      {
        tipo: "07",
        serie: "F001",
        numero: "1",
        contraparte: CLIENTE_UNO,
        datosOficiales: { nombreContraparte: "CLIENTE UNO SAC", modificado: { fecha: "2026-09-15", tipo: "01", serie: "F001", numero: "5" } },
      },
    );
    const [l] = lineasCrlf(genRvie([nc]).bytes);
    expect(campo(l as string, POS_RVIE, "descuentoBase")).toBe("-50.00");
    expect(campo(l as string, POS_RVIE, "descuentoIgv")).toBe("-9.00");
    expect(campo(l as string, POS_RVIE, "baseGravada")).toBe("0.00");
    expect(palotes(l as string)).toBe(32);
  });

  it("límites de fecha: 14 RVIE vence el último día del mes siguiente (pasa) y el 1.º del subsiguiente (error); 2025-02-29 no existe", () => {
    const v = (fv: string) =>
      venta({ baseGravada: "100.00", igv: "18.00" }, { tipo: "14", serie: "S001", numero: "1", datosOficiales: { fechaVencimiento: fv } });
    expect(prevalidar([v("2026-11-30")], { cabecera: CAB_RVIE, registro: registroRvie() }).apto).toBe(true);
    expect(prevalidar([v("2026-12-01")], { cabecera: CAB_RVIE, registro: registroRvie() }).apto).toBe(false);
    expect(prevalidar([v("2025-02-29")], { cabecera: CAB_RVIE, registro: registroRvie() }).apto).toBe(false);
    const dic = { ...CAB_RVIE, periodo: "202612" };
    const vd = venta({ baseGravada: "100.00", igv: "18.00" }, { tipo: "14", serie: "S001", numero: "1", fecha: "2026-12-03", datosOficiales: { fechaVencimiento: "2027-01-31" } });
    expect(prevalidar([vd], { cabecera: dic, registro: registroRvie() }).apto).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------- DAM
describe("DAM (RCE 50) · año 1981/1982 y fecha de pago", () => {
  const dam = (damAnio: string, fv = "2026-10-31") =>
    compra({ biDg: "1000.00", igvDg: "180.00" }, { tipo: "50", serie: "118", numero: "123456", proveedor: PROV_ADUANAS, datosOficiales: { damAnio, fechaVencimiento: fv } });
  const errores = (f: FilaReemplazo) => prevalidar([f], { cabecera: CAB_RCE, registro: registroRce() }).errores.map((e) => e.codigo);

  it("1981 → DAM_ANIO; 1982 escribe «1982» en la columna 9; 2027 (> año del periodo) → DAM_ANIO; pago en el mes siguiente → error", () => {
    expect(errores(dam("1981"))).toContain("DAM_ANIO");
    expect(errores(dam("2027"))).toContain("DAM_ANIO");
    expect(errores(dam("0"))).not.toEqual([]);
    const [l] = lineasCrlf(genRce([dam("1982")]).bytes);
    expect(campo(l as string, POS_RCE, "damAnio")).toBe("1982");
    expect(campo(l as string, POS_RCE, "fechaVencimiento")).toBe("31/10/2026");
    expect(palotes(l as string)).toBe(36);
    expect(prevalidar([dam("1990", "2026-11-01")], { cabecera: CAB_RCE, registro: registroRce() }).apto).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------- caracteres
describe("CA-9 · caracteres hostiles en cada texto: siempre error, nunca una línea corrida", () => {
  const HOSTILES = ["A|B", "A/B", "A\\B", "A\r\nB", "A\nB", "A\tB", "A\u0000B", "José", "A B", "A B", "A’B", "\u{1F600}"];

  it.each(HOSTILES)("razón social del proveedor %j → no genera", (txt) => {
    const f = compra({ biDg: "100.00", igvDg: "18.00" }, { proveedor: { ...PROV_UNO, razonSocial: txt } });
    expect(() => genRce([f])).toThrow(ArchivoNoPrevalidadoError);
  });

  it.each(HOSTILES)("nombre del cliente %j en una factura → no genera", (txt) => {
    const f = venta({ baseGravada: "100.00", igv: "18.00" }, { tipo: "01", serie: "F001", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: txt } });
    expect(() => genRvie([f])).toThrow(ArchivoNoPrevalidadoError);
  });

  it.each(HOSTILES)("razón social del declarante %j → no genera (ni con 0 filas)", (txt) => {
    expect(() => genRce([compra({ biDg: "100.00", igvDg: "18.00" })], { ...CAB_RCE, razonSocialDeclarante: txt })).toThrow(ArchivoNoPrevalidadoError);
  });

  it("serie, número y documento modificado con «/», «|» o espacio → PATRON (no desplazan columnas)", () => {
    const nc = (m: { fecha: string; tipo: string; serie: string; numero: string }) =>
      compra({ biDg: "-50.00", igvDg: "-9.00" }, { tipo: "07", serie: "F001", numero: "9", datosOficiales: { modificado: m } });
    for (const m of [
      { fecha: "2026-10-01", tipo: "01", serie: "F0|1", numero: "1" },
      { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "1/2" },
      { fecha: "2026-10-01", tipo: "1", serie: "F001", numero: "1" },
      { fecha: "2026-10-01", tipo: "01", serie: "F 01", numero: "1" },
    ]) {
      expect(() => genRce([nc(m)]), JSON.stringify(m)).toThrow(ArchivoNoPrevalidadoError);
    }
  });

  it("latin1 precompuesto (Ñ, É) de 1500 caracteres y montos de 12 enteros: 36 «|» y cada campo en su columna", () => {
    const razon = "ÑANDÚ É".padEnd(1500, "Ñ");
    const f = compra({ biDg: "999999999999.99" }, { proveedor: { ...PROV_UNO, razonSocial: razon } });
    const [l] = lineasCrlf(genRce([f]).bytes);
    expect(palotes(l as string)).toBe(36);
    expect(campo(l as string, POS_RCE, "razonSocial")).toBe(razon);
    expect(campo(l as string, POS_RCE, "biDg")).toBe("999999999999.99");
    expect(campo(l as string, POS_RCE, "total")).toBe("999999999999.99");
    expect(campo(l as string, POS_RCE, "imb")).toBe("0.00");
  });

  it("nombre del cliente solo con espacios en una factura → FALTA_NOMBRE_CLIENTE (no es un nombre)", () => {
    const f = venta({ baseGravada: "100.00", igv: "18.00" }, { tipo: "01", serie: "F001", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: "   " } });
    const r = prevalidar([f], { cabecera: CAB_RVIE, registro: registroRvie() });
    expect(r.apto).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------- cliente (RVIE 11-13)
describe("RVIE 11 a 13 · documento del cliente", () => {
  it("factura a un RUC (tipo 6) con dígito verificador inválido → no debe generar", () => {
    const rucMalo = "20700000012";
    expect(validarRuc(rucMalo)).toBe(false);
    const f = venta({ baseGravada: "100.00", igv: "18.00" }, { tipo: "01", serie: "F001", contraparte: { tipo: "6", numero: rucMalo }, datosOficiales: { nombreContraparte: "CLIENTE SAC" } });
    expect(() => genRvie([f])).toThrow();
  });

  it("boleta < 700 con tipo de documento pero número «-»: no escribe tipo sin número", () => {
    const f = venta({ baseGravada: "100.00", igv: "18.00" }, { contraparte: { tipo: "1", numero: "-" } as FilaReemplazoVenta["contraparte"] });
    generaConErrorOValido(
      () => genRvie([f]),
      (l) => (campo(l, POS_RVIE, "tipoDocContraparte") === "") === (campo(l, POS_RVIE, "docContraparte") === ""),
    );
  });

  it("boleta de 700.00 exactos al consumidor final → FALTA_NOMBRE_CLIENTE y documento obligatorio; 699.99 pasa", () => {
    const b = (total: string) => venta({ baseGravada: total }, { datosOficiales: {} });
    const cods = prevalidar([b("700.00")], { cabecera: CAB_RVIE, registro: registroRvie() }).errores.map((e) => e.codigo);
    expect(cods).toContain("FALTA_NOMBRE_CLIENTE");
    expect(prevalidar([b("699.99")], { cabecera: CAB_RVIE, registro: registroRvie() }).apto).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------- montos
describe("montos en el borde", () => {
  it("NC con IGV «-0.00» sale «0.00» y el negativo de 12 enteros cabe en el campo", () => {
    const nc = compra(
      { biDg: "-999999999999.99", igvDg: "-0.00" },
      { tipo: "07", serie: "F001", numero: "9", datosOficiales: { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "1" } } },
    );
    const [l] = lineasCrlf(genRce([nc]).bytes);
    expect(campo(l as string, POS_RCE, "igvDg")).toBe("0.00");
    expect(campo(l as string, POS_RCE, "biDg")).toBe("-999999999999.99");
    expect(palotes(l as string)).toBe(36);
  });
});

// ------------------------------------------------------------------------------------------------- nombre, libro y D-2
describe("nombre, libro cruzado y formato no oficial (D-2)", () => {
  it("cabecera con RUC o periodo hostil → nunca genera un nombre", () => {
    for (const cab of [
      { ...CAB_RCE, rucDeclarante: "2070000000/" },
      { ...CAB_RCE, rucDeclarante: "20700000002\n" },
      { ...CAB_RCE, rucDeclarante: "../../etc/x" },
      { ...CAB_RCE, periodo: "202613" },
      { ...CAB_RCE, periodo: "2026-10" },
    ]) {
      expect(() => genRce([compra({ biDg: "100.00", igvDg: "18.00" })], cab), JSON.stringify(cab)).toThrow();
    }
  });

  it("filas de ventas con cabecera de compras (y al revés), o mezcladas → error", () => {
    const c = compra({ biDg: "100.00", igvDg: "18.00" });
    const v = venta({ baseGravada: "100.00", igv: "18.00" });
    expect(() => generarTxt([v] as unknown as FilaReemplazo[], CAB_RCE, OPC_RCE)).toThrow();
    expect(() => generarTxt([c] as unknown as FilaReemplazoVenta[], CAB_RVIE, OPC_RVIE)).toThrow();
    expect(() => generarTxt([c, v] as unknown as FilaReemplazo[], CAB_RCE, OPC_RCE)).toThrow();
  });

  // T11: el RCE y el RVIE ya son oficiales (PVSIRE válido). La garantía de D-2/R-9 se mantiene para todo formato
  // `oficial: false`: el provisional de REGISTRO_PROVISIONAL y un oficial que se registrara con `oficial: false`.
  it("un formato `oficial: false` no genera sin `permitirProvisional`, ni por omisión ni con `false`", () => {
    expect(FORMATO_OFICIAL_RCE.oficial).toBe(true);
    const f = compra({ biDg: "100.00", igvDg: "18.00" });
    for (const registro of [REGISTRO_PROVISIONAL, registroRce({ oficial: false })]) {
      expect(() => generarTxt([f], CAB_RCE, { registro })).toThrow(FormatoProvisionalError);
      expect(() => generarTxt([f], CAB_RCE, { registro, permitirProvisional: false })).toThrow(FormatoProvisionalError);
      expect(() => generarTxt([], CAB_RCE, { registro })).toThrow(FormatoProvisionalError);
    }
    for (const registro of [REGISTRO_PROVISIONAL, registroRvie({ oficial: false })]) {
      const v = venta({ baseGravada: "100.00", igv: "18.00" });
      expect(() => generarTxt([v], CAB_RVIE, { registro })).toThrow(FormatoProvisionalError);
      expect(() => generarTxt([v], CAB_RVIE, { registro, permitirProvisional: false })).toThrow(FormatoProvisionalError);
      expect(() => generarTxt([], CAB_RVIE, { registro })).toThrow(FormatoProvisionalError);
    }
  });
});

// ------------------------------------------------------------------------------------------------- huella
const mismosBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

describe("H-043 · huella (P-2) frente a los datos nuevos y la razón social", () => {
  const FORMATO = { id: FORMATO_OFICIAL_RCE.id, version: FORMATO_OFICIAL_RCE.version, oficial: FORMATO_OFICIAL_RCE.oficial };
  const nc = (fecha: string, numero: string) =>
    compra({ biDg: "-50.00", igvDg: "-9.00" }, { tipo: "07", serie: "F001", numero: "9", datosOficiales: { modificado: { fecha, tipo: "01", serie: "F001", numero } } });

  it("cambiar solo el documento modificado cambia el TXT: la huella también debe cambiar", () => {
    const a = nc("2026-10-01", "1");
    const b = nc("2026-09-01", "777");
    expect(mismosBytes(genRce([a]).bytes, genRce([b]).bytes)).toBe(false);
    const ha = canonHuella({ cabecera: CAB_RCE, formato: FORMATO, original: [a], vigente: [a] });
    const hb = canonHuella({ cabecera: CAB_RCE, formato: FORMATO, original: [a], vigente: [b] });
    expect(hb).not.toBe(ha);
  });

  it("cambiar solo la razón social del declarante cambia el TXT: la huella también debe cambiar", () => {
    const f = compra({ biDg: "100.00", igvDg: "18.00" });
    const otra = { ...CAB_RCE, razonSocialDeclarante: "OTRA RAZON SAC" };
    expect(mismosBytes(genRce([f]).bytes, genRce([f], otra).bytes)).toBe(false);
    const ha = canonHuella({ cabecera: CAB_RCE, formato: FORMATO, original: [f], vigente: [f] });
    const hb = canonHuella({ cabecera: otra, formato: FORMATO, original: [f], vigente: [f] });
    expect(hb).not.toBe(ha);
  });

  it("ventas: cambiar solo el nombre del cliente cambia el TXT: la huella también debe cambiar", () => {
    const FV = { id: FORMATO_OFICIAL_RVIE.id, version: FORMATO_OFICIAL_RVIE.version, oficial: FORMATO_OFICIAL_RVIE.oficial };
    const a = venta({ baseGravada: "100.00", igv: "18.00" }, { tipo: "01", serie: "F001", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: "CLIENTE UNO SAC" } });
    const b = venta({ baseGravada: "100.00", igv: "18.00" }, { tipo: "01", serie: "F001", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: "OTRO NOMBRE SAC" } });
    expect(mismosBytes(genRvie([a]).bytes, genRvie([b]).bytes)).toBe(false);
    expect(canonHuella({ cabecera: CAB_RVIE, formato: FV, original: [a], vigente: [b] })).not.toBe(
      canonHuella({ cabecera: CAB_RVIE, formato: FV, original: [a], vigente: [a] }),
    );
  });
});
