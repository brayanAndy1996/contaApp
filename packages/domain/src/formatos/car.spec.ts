// Spec 043 (T2, rojo): CAR del RCE (R-6, D-5) y `armarCar` (Tabla 7 del Anexo 1 de la RS 040-2022, Apéndice A.3).
// Contrato fijado por la prueba:
//  - Parámetro `car` del formato: `"vacio"` (inicial) escribe el campo 4 vacío; `"propuesta"` escribe el CAR de la
//    propuesta (`datosOficiales.car`) tal cual y, si la fila no lo trae, el armado por la Tabla 7.
//  - El campo 37 (CAR original) va siempre vacío. En el RVIE el campo 4 va siempre vacío.
//  - `armarCar(documento, tipo, serie, numero)` de `./car`: E(11) + T(2) + S(4) + N(10) = 27 caracteres. En los
//    tipos 46 y 50 a 54 quien llama pasa en `documento` el RUC del declarante (así lo hace generarTxt).
//  - Con `car: "propuesta"`, un CAR de la propuesta que no cumple `^[0-9A-Z]{27}$` es un error de prevalidación
//    en el campo `car`.
import { describe, expect, it } from "vitest";
import { generarTxt, prevalidar } from "../index";
import type { FilaReemplazo } from "../index";
import { lineasCrlf } from "../../tests/ayudas/filas-reemplazo";
import {
  CAB_RCE,
  PROV_ADUANAS,
  PROV_DOS,
  compra,
  registroRce,
} from "../../tests/ayudas/oficial";
import { armarCar } from "./car";

/** CAR de la propuesta, inventado: 9 + 18 = 27 caracteres, distinto del que armaría la Tabla 7. */
const CAR_PROPUESTA = "CARPRUEBA000000000000000001";

const campos = (fila: FilaReemplazo, over: Record<string, unknown> = {}): string[] =>
  (lineasCrlf(generarTxt([fila], CAB_RCE, { permitirProvisional: true, registro: registroRce(over) }).bytes)[0] as string).split("|");

describe("armarCar · Tabla 7 (E + T + S + N, 27 caracteres)", () => {
  it("factura 01 F001-123 del proveedor 20700000045 (ejemplo del apéndice)", () => {
    expect(armarCar("20700000045", "01", "F001", "123")).toBe("2070000004501F0010000000123");
  });

  it("DAM 50, aduana 118, número 123456, declarante 20700000002 (ejemplo del apéndice)", () => {
    expect(armarCar("20700000002", "50", "118", "123456")).toBe("207000000025001180000123456");
  });

  it("un número de 12 caracteres conserva los 10 de la derecha", () => {
    expect(armarCar("20700000045", "01", "F001", "123456789012")).toBe("2070000004501F0013456789012");
  });

  it("la serie se completa con ceros a la izquierda hasta 4, o conserva los 4 de la derecha, o es 0000 si está vacía", () => {
    expect(armarCar("20700000045", "01", "1", "5")).toBe("207000000450100010000000005");
    expect(armarCar("20700000045", "01", "F1", "5")).toBe("2070000004501" + "00F1" + "0000000005");
    expect(armarCar("20700000045", "01", "F00123", "5")).toBe("2070000004501" + "0123" + "0000000005");
    expect(armarCar("20700000045", "14", "", "5")).toBe("2070000004514" + "0000" + "0000000005");
  });

  it("el documento del emisor con menos de 11 dígitos se completa con ceros; con más, deja los 11 de la derecha", () => {
    expect(armarCar("12345678", "03", "B001", "9")).toBe("00012345678" + "03" + "B001" + "0000000009");
    expect(armarCar("123456789012", "03", "B001", "9")).toBe("23456789012" + "03" + "B001" + "0000000009");
  });

  it("un número vacío son diez ceros", () => {
    expect(armarCar("20700000045", "01", "F001", "")).toBe("2070000004501F0010000000000");
  });

  it("siempre cumple el patrón del campo (27 caracteres, dígitos y mayúsculas)", () => {
    for (const [d, t, s, n] of [
      ["20700000045", "01", "F001", "1"],
      ["20700000002", "46", "0001", "1234"],
      ["20700000002", "54", "235", "99"],
      ["1", "00", "", ""],
    ] as const) {
      expect(armarCar(d, t, s, n)).toMatch(/^[0-9A-Z]{27}$/);
    }
  });
});

describe("R-6 · parámetro `car` del RCE", () => {
  const fila = compra({ biDg: "100.00", igvDg: "18.00" }, { proveedor: PROV_DOS });
  const filaConCar = compra({ biDg: "100.00", igvDg: "18.00" }, { proveedor: PROV_DOS, datosOficiales: { car: CAR_PROPUESTA } });
  const dam = compra(
    { biDg: "1000.00", igvDg: "180.00" },
    {
      tipo: "50", serie: "118", numero: "123456", fecha: "2026-10-06", proveedor: PROV_ADUANAS,
      datosOficiales: { fechaVencimiento: "2026-10-06", damAnio: "2026" },
    },
  );

  it("por defecto (`vacio`) el campo 4 va vacío, con o sin CAR en la fila", () => {
    expect(campos(fila)[3]).toBe("");
    expect(campos(filaConCar)[3]).toBe("");
    expect(campos(filaConCar, { car: "vacio" })[3]).toBe("");
  });

  it("con `propuesta` y CAR en la fila, se escribe tal cual", () => {
    expect(campos(filaConCar, { car: "propuesta" })[3]).toBe(CAR_PROPUESTA);
  });

  it("con `propuesta` y sin CAR en la fila (alta manual), lo arma la Tabla 7 con el RUC del proveedor", () => {
    expect(campos(fila, { car: "propuesta" })[3]).toBe("2070000004501F0010000000123");
  });

  it("con `propuesta` en una DAM (tipo 50), el emisor del CAR es el RUC del declarante", () => {
    expect(campos(dam, { car: "propuesta" })[3]).toBe("207000000025001180000123456");
  });

  it("el campo 37 (CAR original) siempre va vacío, con cualquier valor del parámetro", () => {
    for (const f of [fila, filaConCar, dam]) {
      expect(campos(f)[36]).toBe("");
      expect(campos(f, { car: "propuesta" })[36]).toBe("");
    }
  });

  it("el resto de la línea no cambia con el parámetro: solo difiere el campo 4", () => {
    const a = campos(filaConCar);
    const b = campos(filaConCar, { car: "propuesta" });
    expect(b.filter((_c, i) => i !== 3)).toEqual(a.filter((_c, i) => i !== 3));
  });

  it("con `propuesta`, un CAR de la propuesta mal formado es un error del campo `car`", () => {
    for (const malo of ["carprueba000000000000000001", "CARPRUEBA00000000000000001", "CARPRUEBA0000000000000000001", "CARPRUEBA-00000000000000001"]) {
      const f = compra({ biDg: "100.00", igvDg: "18.00" }, { proveedor: PROV_DOS, datosOficiales: { car: malo } });
      const r = prevalidar([f], { cabecera: CAB_RCE, registro: registroRce({ car: "propuesta" }) });
      expect(r.apto).toBe(false);
      expect(r.errores.some((e) => e.campo === "car")).toBe(true);
    }
  });

  it("con `vacio`, el CAR de la propuesta no se escribe y por tanto no bloquea", () => {
    const f = compra({ biDg: "100.00", igvDg: "18.00" }, { proveedor: PROV_DOS, datosOficiales: { car: "carprueba" } });
    expect(prevalidar([f], { cabecera: CAB_RCE, registro: registroRce({ car: "vacio" }) }).apto).toBe(true);
  });
});
