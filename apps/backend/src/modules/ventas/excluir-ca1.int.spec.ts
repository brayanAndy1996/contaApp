/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 059a · CA-1: excluir una venta del SIRE que cuadra (sin error) la saca del resumen, del archivo y de la prorrata, y restaurar lo
// revierte. 202610: F001-10 1000.00 + 180.00; F001-11 200.00 + 36.00; F001-12 500.00 + 90.00; B001-20 exonerada 300.00; los otros
// 11 meses de la ventana, 0.00. Con el formato oficial (registro de producción). Las 3 líneas del TXT las prueba el worker.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirArchivos, rutaArchivos, type SoporteArchivos } from "../../../test/soporte-archivos.js";
import { abrirBancoProrrata, M, rutaVista, VENTANA_M, type Actor, type BancoProrrata, type Estudio } from "../../../test/soporte-prorrata.js";
import { base, fila } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let v: BancoProrrata;
let A: SoporteArchivos;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoProrrata();
  A = await abrirArchivos(v);
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await A?.cerrar();
  await v?.cerrar();
});

const MOTIVO = "Emitida por error: se dio de baja en facturación";
const factura = (numero: number, baseGravada: string, igv: string, total: string) =>
  fila("F001", numero, { tipo: "01", tipoDocContraparte: "6", docContraparte: "20700000011", baseGravada, igv, total });

async function periodoCA1(): Promise<{ c: { id: string }; ids: string[] }> {
  const c = await v.cliente(E, { responsable: contador.id });
  const ids = await v.sembrarVentas(
    E.tenantId,
    c.id,
    [
      factura(10, "1000.00", "180.00", "1180.00"),
      factura(11, "200.00", "36.00", "236.00"),
      factura(12, "500.00", "90.00", "590.00"),
      fila("B001", 20, { baseGravada: "0.00", igv: "0.00", exonerada: "300.00", total: "300.00" }),
    ],
    { usuarioId: E.titular.id },
  );
  // El formato oficial pide el nombre del cliente en las facturas (043 R-4).
  await v.b.sql("update venta set nombre_contraparte = 'PRUEBA CLIENTE S.A.C.' where cliente_id = $1 and tipo = '01'", [c.id]);
  for (const periodo of VENTANA_M.filter((p) => p !== M)) {
    await v.sembrarManual(E.tenantId, c.id, { periodo, gravadas: "0.00", exportaciones: "0.00", noGravadas: "0.00", autor: E.titular.id });
  }
  return { c, ids };
}

async function leer(ruta: string): Promise<any> {
  const r = await v.llamar(contador, "GET", ruta);
  expect(r.status, r.text).toBe(200);
  return r.body;
}
const resumen = (c: { id: string }) => leer(`${base(c.id)}/resumen`);
const previo = (c: { id: string }) => leer(`${rutaArchivos(c.id, M, "ventas")}/previo`);
const prorrata = (c: { id: string }) => leer(rutaVista(c.id, M));

/** Resumen, previo y prorrata con las 4 ventas, antes de excluir y después de restaurar. */
async function comprobarCompleto(c: { id: string }): Promise<void> {
  expect(await resumen(c)).toMatchObject({ excluidas: 0, total: { cantidad: 4, baseGravada: "1700.00", igv: "306.00", total: "2306.00" } });
  expect(await previo(c)).toMatchObject({ apto: true, errores: [], excluidas: [], resumen: { excluidas: 0, impactoIgv: { total: "0.00" } } });
  expect((await prorrata(c)).coeficiente).toMatchObject({ estado: "calculado", porcentaje: "85.00" });
}

describe("059 CA-1 · excluir F001-11, que cuadra", () => {
  it("resumen 1500.00, 270.00 y 2070.00; impacto -36.00; prorrata 83.33 %; restaurar lo revierte", async () => {
    const { c, ids } = await periodoCA1();
    await comprobarCompleto(c);

    const r = await v.llamar(contador, "POST", `${base(c.id)}/${ids[1]}/excluir`, { motivo: MOTIVO });
    expect(r.status, r.text).toBe(200);

    expect(await resumen(c)).toMatchObject({ excluidas: 1, total: { cantidad: 3, baseGravada: "1500.00", igv: "270.00", total: "2070.00" } });
    const p = await previo(c);
    expect(p).toMatchObject({ apto: true, generable: true, errores: [], resumen: { excluidas: 1, impactoIgv: { total: "-36.00" } } });
    expect(p.excluidas).toEqual([{ filaId: ids[1], comprobante: "F001-11", motivo: MOTIVO }]);
    expect((p.avisos as any[]).filter((a) => a.codigo === "SALTO_CORRELATIVIDAD")).toEqual([]);
    expect((await prorrata(c)).coeficiente).toMatchObject({ estado: "calculado", porcentaje: "83.33" });
    const g = await v.llamar(contador, "POST", rutaArchivos(c.id, M, "ventas"), { estadoVisto: "abierto", huella: p.huella });
    expect(g.status, g.text).toBe(202);

    const restaurada = await v.llamar(contador, "POST", `${base(c.id)}/${ids[1]}/restaurar`, {});
    expect(restaurada.status, restaurada.text).toBe(200);
    await comprobarCompleto(c);
  });
});
