// Spec 043 · T8: códigos y campos de las correcciones H-043-4, H-043-5, H-043-7 y H-043-8 (las pruebas adversariales de T7 fijan el
// «no genera»; aquí, el error que ve el contador).
import { describe, expect, it } from "vitest";
import { prevalidar } from "../index";
import { CAB_RCE, CAB_RVIE, CLIENTE_UNO, compra, registroRce, registroRvie, venta } from "../../tests/ayudas/oficial";

const errRce = (f: ReturnType<typeof compra>) => prevalidar([f], { cabecera: CAB_RCE, registro: registroRce() }).errores.map((e) => [e.codigo, e.campo]);
const errRvie = (f: ReturnType<typeof venta>) => prevalidar([f], { cabecera: CAB_RVIE, registro: registroRvie() }).errores.map((e) => [e.codigo, e.campo]);

describe("H-043-4 · fecha de un dato oficial que no es AAAA-MM-DD", () => {
  it("FECHA_INVALIDA en el campo, una sola vez (sin PATRON); una válida no da error", () => {
    const f = (fv: string) => compra({ biDg: "100.00", igvDg: "18.00" }, { tipo: "14", serie: "S001", numero: "1", datosOficiales: { fechaVencimiento: fv } });
    expect(errRce(f("31/10/2026"))).toEqual([["FECHA_INVALIDA", "fechaVencimiento"]]);
    expect(errRce(f("2026-10-31"))).toEqual([]);
    const nc = compra({ biDg: "-50.00", igvDg: "-9.00" }, { tipo: "07", serie: "F001", numero: "9", datosOficiales: { modificado: { fecha: "2026-02-30", tipo: "01", serie: "F001", numero: "1" } } });
    expect(errRce(nc)).toEqual([["FECHA_INVALIDA", "modFecha"]]);
  });
});

describe("H-043-5, H-043-7 y H-043-8 · RVIE", () => {
  it("cliente tipo 6 con dígito verificador inválido → RUC_INVALIDO en docContraparte; válido pasa", () => {
    const f = (numero: string) => venta({ baseGravada: "100.00", igv: "18.00" }, { tipo: "01", serie: "F001", contraparte: { tipo: "6", numero }, datosOficiales: { nombreContraparte: "CLIENTE SAC" } });
    expect(errRvie(f("20700000012"))).toEqual([["RUC_INVALIDO", "docContraparte"]]);
    expect(errRvie(f(CLIENTE_UNO.numero))).toEqual([]);
  });

  it("nombre del cliente solo con espacios → FALTA_NOMBRE_CLIENTE", () => {
    const f = venta({ baseGravada: "100.00", igv: "18.00" }, { tipo: "01", serie: "F001", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: " \t " } });
    expect(errRvie(f).map((x) => x[0])).toContain("FALTA_NOMBRE_CLIENTE");
  });

  it("NC de periodo anterior con base e IGV positivos → PATRON en descuentoBase y descuentoIgv; negativos pasan", () => {
    const nc = (bg: string, igv: string) =>
      venta({ baseGravada: bg, igv }, { tipo: "07", serie: "F001", numero: "1", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: "CLIENTE SAC", modificado: { fecha: "2026-09-15", tipo: "01", serie: "F001", numero: "5" } } });
    expect(errRvie(nc("50.00", "9.00"))).toEqual([["PATRON", "descuentoBase"], ["PATRON", "descuentoIgv"]]);
    expect(errRvie(nc("-50.00", "-9.00"))).toEqual([]);
  });
});
