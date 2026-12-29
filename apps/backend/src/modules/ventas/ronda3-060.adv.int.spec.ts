/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 060 · T26, ronda adversarial 3 (API): P-6 y P-7 en la vida entera de una nota (corregir, poner en 0.00, volver al original). En cada
// paso, la vista previa, lo guardado, la grilla y el previo del archivo dan el mismo veredicto. Datos inventados.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { completarDatos, DOCE, filasCA1, trece, type Trece } from "../../../test/soporte-060.js";
import { rutaArchivos } from "../../../test/soporte-archivos.js";
import { abrirBancoCompras, type Actor, type BancoCompras, type Estudio } from "../../../test/soporte-compras.js";
import { base } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let v: BancoCompras;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoCompras();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await v?.cerrar();
});

/** Una nota del SIRE sola en un cliente nuevo; `modFecha` `null` la deja con el resto del modificado y sin fecha. */
async function conNota(montos: Partial<Trece>, modFecha: string | null) {
  const c: { id: string } = await v.cliente(E, { responsable: contador.id });
  const [id] = await v.sembrarVentas(E.tenantId, c.id, [{ ...filasCA1().nc, ...trece(montos) }], { usuarioId: E.titular.id });
  await completarDatos(v, c.id, { modFecha: modFecha ?? "2026-09-15" });
  if (modFecha === null) await v.b.sql("update venta set mod_fecha = null where id = $1", [id]);

  const pedir = async (metodo: "GET" | "POST", ruta: string, cuerpo?: unknown): Promise<any> => {
    const r = await v.llamar(contador, metodo, ruta, cuerpo);
    expect(r.status, `${ruta}: ${r.text.slice(0, 200)}`).toBe(200);
    return r.body;
  };
  let version = 1;
  const claves = (es: any[]): string[] => es.filter((e) => ["IGV", "PATRON"].includes(e.codigo)).map((e) => `${e.codigo}:${e.campo}`).sort();
  /** Lo que muestran la respuesta del guardado, la grilla y el previo después de escribir. */
  async function estado(guardada: any) {
    const fila = (await pedir("GET", base(c.id))).filas[0];
    const p = await pedir("GET", `${rutaArchivos(c.id, "202610", "ventas")}/previo`);
    expect(guardada.igvNoCuadra).toBe(fila.igvNoCuadra);
    return {
      corregida: fila.corregida as boolean,
      senal: fila.igvNoCuadra === true,
      errores: claves(p.errores),
      aviso: (p.avisos as any[]).some((a) => a.codigo === "DESCUENTO_SIN_IGV"),
      modificadas: p.resumen.modificadas as number,
    };
  }
  return {
    async corregir(m: Partial<Trece>) {
      const t = trece(m);
      const cuerpo = Object.fromEntries(DOCE.map((k) => [k, t[k]]));
      const vista = await pedir("POST", `${base(c.id)}/${id}/corregir/vista`, { montos: cuerpo });
      const r = await estado(await pedir("POST", `${base(c.id)}/${id}/corregir`, { versionBase: version++, montos: cuerpo }));
      expect({ errores: claves(vista.bloqueos), aviso: vista.avisos.includes("descuento_sin_igv") }).toEqual({ errores: r.errores, aviso: r.aviso });
      return r;
    },
    escribir: async (que: "cero" | "original") => estado(await pedir("POST", `${base(c.id)}/${id}/${que}`, { versionBase: version++ })),
  };
}
const bien = { senal: false, errores: [] as string[], aviso: false };

describe("060 adv 3 · una nota de un periodo anterior de principio a fin", () => {
  it("cruzada, signos cruzados, fuera de rango, en 0.00 y de vuelta al original: el mismo veredicto en cada paso", async () => {
    // Llega ya cruzada (base propia, IGV en el descuento): solo cuadra por la suma.
    const n = await conNota({ baseGravada: "-100.00", descuentoIgv: "-18.00", total: "-118.00" }, "2026-09-30");
    expect(await n.corregir({ baseGravada: "-40.00", igv: "-18.01", descuentoBase: "-60.00" })).toEqual({ ...bien, corregida: true, modificadas: 1 });
    expect(await n.corregir({ baseGravada: "-40.00", igv: "-18.02", descuentoBase: "-60.00" })).toMatchObject({ senal: true, errores: ["IGV:igv"], aviso: false });
    // La suma cuadra (−100.00 y −18.00), pero hay un monto positivo: el archivo no sale.
    expect(await n.corregir({ baseGravada: "50.00", igv: "9.00", descuentoBase: "-150.00", descuentoIgv: "-27.00" })).toMatchObject({
      senal: false, errores: ["PATRON:descuentoBase", "PATRON:descuentoIgv"],
    });
    // El IGV y su descuento se anulan: P-7 mira la suma, así que avisa.
    expect(await n.corregir({ igv: "18.00", descuentoBase: "-100.00", descuentoIgv: "-18.00" })).toMatchObject({
      senal: false, errores: ["PATRON:descuentoIgv"], aviso: true,
    });
    const TOPE = "-999999999999.99";
    expect(await n.corregir({ baseGravada: TOPE, descuentoBase: "-0.01", exportacion: "1.00" })).toMatchObject({
      senal: false, errores: ["PATRON:descuentoBase"], aviso: true,
    });
    expect(await n.escribir("cero")).toEqual({ ...bien, corregida: true, modificadas: 1 });
    expect(await n.escribir("original")).toEqual({ ...bien, corregida: false, modificadas: 0 });
  });

  it.each<[string, string | null]>([
    ["ausente", null],
    ["del mismo periodo", "2026-10-01"],
    ["posterior al periodo", "2026-11-02"],
  ])("fecha del modificado %s: por partes en la vista, lo guardado, la grilla y el previo", async (_n, fecha) => {
    const n = await conNota({ descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "-118.00" }, fecha);
    expect(await n.corregir({ baseGravada: "-100.00", descuentoIgv: "-18.00" })).toMatchObject({ senal: true, errores: ["IGV:descuentoIgv"], aviso: false });
    expect(await n.corregir({ baseGravada: "-100.00", igv: "-18.00", descuentoBase: "-100.00" })).toMatchObject({ ...bien, aviso: true });
    expect(await n.escribir("original")).toMatchObject({ ...bien, corregida: false });
  });
});
