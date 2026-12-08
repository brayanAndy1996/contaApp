/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 043 · T7 ronda 2 (adversario): `POST …/ventas/:ventaId/datos-sunat` (R-8). Filas con un documento modificado PARCIAL (lo que
// deja una propuesta con celdas vacías: sire-archivo guarda «» → NULL en las que faltan), reenvío idéntico y claves hostiles en el
// cuerpo. Datos sintéticos (R-7). Una prueba que falla señala un defecto; las que pasan caracterizan un límite.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoVentas, base, fila, type Actor, type BancoVentas, type Estudio } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let v: BancoVentas;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoVentas();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await v?.cerrar();
});

const NOMBRE = "PRUEBA CLIENTE SINTETICO S.A.C.";
let numero = 500;
/** Venta del SIRE con las columnas de datos dadas (el superusuario puede fijarlas: 0101). */
async function ventaCon(datos: Record<string, string | null>): Promise<{ clienteId: string; id: string }> {
  const c = await v.cliente(E, { responsable: contador.id });
  const [id] = await v.sembrarVentas(
    E.tenantId,
    c.id,
    [fila("F001", ++numero, { tipo: "07", tipoDocContraparte: "6", docContraparte: "20700000045", baseGravada: "-50.00", igv: "-9.00", total: "-59.00" })],
    { usuarioId: E.titular.id },
  );
  const cols = Object.keys(datos);
  if (cols.length > 0) {
    await v.b.sql(`update venta set ${cols.map((k, i) => `${k} = $${i + 2}`).join(", ")} where id = $1`, [id, ...cols.map((k) => datos[k])]);
  }
  return { clienteId: c.id, id: id! };
}
const editar = (clienteId: string, id: string, cuerpo: unknown) => v.llamar(contador, "POST", `${base(clienteId)}/${id}/datos-sunat`, cuerpo);
const columnas = async (id: string): Promise<Record<string, unknown>> =>
  (
    await v.b.sql(
      `select mod_fecha::text as mod_fecha, mod_tipo, mod_serie, mod_numero, nombre_contraparte, total::text as total from venta where id = $1`,
      [id],
    )
  )[0];
const auditorias = async (clienteId: string): Promise<any[]> =>
  v.b.sql("select datos from auditoria where cliente_id = $1 and accion = 'venta.datos_sunat_editados'", [clienteId]);

describe("R-8 · documento modificado parcial guardado por la descarga", () => {
  it("sin fecha del modificado (tipo, serie y número sí): editar SOLO el nombre del cliente responde 200 y no toca el modificado", async () => {
    const { clienteId, id } = await ventaCon({ mod_tipo: "01", mod_serie: "F001", mod_numero: "10" });
    const r = await editar(clienteId, id, { datosOficiales: { nombreContraparte: NOMBRE } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await columnas(id)).toMatchObject({ mod_fecha: null, mod_tipo: "01", mod_serie: "F001", mod_numero: "10", nombre_contraparte: NOMBRE });
  });

  it("solo con la fecha del modificado: editar el nombre deja tipo, serie y número en NULL (no en «»)", async () => {
    const { clienteId, id } = await ventaCon({ mod_fecha: "2026-10-01" });
    const r = await editar(clienteId, id, { datosOficiales: { nombreContraparte: NOMBRE } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await columnas(id)).toMatchObject({ mod_fecha: "2026-10-01", mod_tipo: null, mod_serie: null, mod_numero: null });
  });

  it("y con eso, la re-descarga ya no puede completar el modificado (las columnas dejaron de estar en NULL)", async () => {
    const { clienteId, id } = await ventaCon({ mod_fecha: "2026-10-01" });
    await editar(clienteId, id, { datosOficiales: { nombreContraparte: NOMBRE } });
    // El mismo UPDATE que hace completarDatosVentas: solo si las 4 columnas del modificado están en NULL.
    const r = await v.b.sql(
      `select (mod_tipo is null and mod_serie is null and mod_numero is null) as completable from venta where id = $1`,
      [id],
    );
    expect(r[0].completable).toBe(true);
  });
});

describe("R-8 · límites del cuerpo y de la mezcla", () => {
  it("reenviar los mismos valores: 200, sin auditoría y sin error de la BD (el trigger rechaza un UPDATE sin cambios)", async () => {
    const m = { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "10" };
    const { clienteId, id } = await ventaCon({ nombre_contraparte: NOMBRE, mod_fecha: m.fecha, mod_tipo: m.tipo, mod_serie: m.serie, mod_numero: m.numero });
    const r = await editar(clienteId, id, { datosOficiales: { nombreContraparte: `  ${NOMBRE} `, modificado: { numero: "10", serie: "F001", tipo: "01", fecha: "2026-10-01" } } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await auditorias(clienteId)).toEqual([]);
  });

  it.each([
    ['{"datosOficiales":{"__proto__":{"nombreContraparte":"X SAC"}}}'],
    ['{"datosOficiales":{"nombreContraparte":"X SAC","__proto__":{"total":"1.00"}}}'],
    ['{"datosOficiales":{"nombreContraparte":"X SAC","constructor":{"prototype":{"x":1}}}}'],
    ['{"__proto__":{"datosOficiales":{"nombreContraparte":"X SAC"}}}'],
    ['{"datosOficiales":{"nombreContraparte":"X SAC"},"datosOficiales2":{}}'],
  ])("claves hostiles → 400 y nada cambia: %s", async (crudo) => {
    const { clienteId, id } = await ventaCon({});
    const r = await editar(clienteId, id, JSON.parse(crudo));
    expect(r.status, JSON.stringify(r.body)).toBe(400);
    expect(await columnas(id)).toMatchObject({ nombre_contraparte: null, total: "-59.00" });
    expect(({} as any).total).toBeUndefined();
  });
});
