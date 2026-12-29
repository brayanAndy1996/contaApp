// Spec 060a · T14, ronda adversarial 2 (adversario), lado de la BD: las sentencias de la versión anterior de la app sobre la 0116 y las formas
// indirectas de escribir los montos nuevos (ON CONFLICT, MERGE, UPDATE del historial) con cada rol. Datos inventados.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import { enRol, MIGRATOR, ROLES_APP } from "./cliente-purga-soporte";
import { intentar, type ContappDb } from "./soporte";
import { codigo, crearDb, type ClientePrueba } from "./trabajos-soporte";
import { EscenarioVentas, PERIODO } from "./ventas-soporte";

const NUEVAS = ["descuento_base", "descuento_igv", "exportacion", "base_ivap", "ivap"] as const;
const DOCE = {
  baseGravada: "1000.00", igv: "180.00", descuentoBase: "-100.00", descuentoIgv: "-18.00", exportacion: "2000.00", exonerada: "300.00",
  inafecta: "40.00", isc: "5.00", baseIvap: "500.00", ivap: "20.00", icbper: "0.50", otros: "3.00", total: "3930.50",
};

let admin: Pool;
let ec: EscenarioVentas;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let ux: string;
let c: ClientePrueba;

beforeAll(async () => {
  admin = abrirAdmin(4);
  ec = new EscenarioVentas(admin);
  X = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  c = await ec.cliente(X);
  backend = crearDb("contapp_backend", 2);
  worker = crearDb("contapp_worker", 2);
});
afterAll(async () => {
  await ec?.limpiar();
  await backend?.close().catch(() => undefined);
  await worker?.close().catch(() => undefined);
  await admin?.end();
});

let n = 0;
const venta = () => ec.venta(X, c, { tipo: "01", serie: "F001", numero: String(++n), montos: DOCE, valorFob: "1950.25", opGratuitas: "75.10" });
const foto = async (id: string) =>
  (
    await admin.query(
      `select to_jsonb(v)::text as venta, (select jsonb_agg(to_jsonb(x) order by x.n)::text from venta_version x where x.venta_id = v.id) as versiones
         from venta v where v.id = $1`,
      [id],
    )
  ).rows[0];

describe("060 adv 2 · la versión anterior de la app sobre la 0116", () => {
  // Las sentencias de `versiones.ts` y `escritura.ts` antes de la 060a: 8 montos, sin nombrar los nuevos.
  const OCHO = "base_gravada, igv, exonerada, inafecta, isc, icbper, otros, total";
  const VOLVER = `insert into venta_version (cliente_id, periodo, venta_id, n, usuario_id, accion, ${OCHO})
    select cliente_id, periodo, id, $4::int + 1, $5, 'original', ${OCHO} from venta where cliente_id = $1 and periodo = $2 and id = $3`;
  const INSERTAR = `insert into venta_version (cliente_id, periodo, venta_id, n, usuario_id, accion, ${OCHO})
    values ($1, $2, $3, $4::int + 1, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`;
  const LOTE = `insert into venta (cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero, numero_n, fecha, tipo_doc_contraparte,
      doc_contraparte, moneda, ${OCHO})
    select $1::uuid, $2, $3::uuid, 'sire', x.clave, '01', 'F009', x.numero, x.numero::int, '2026-10-05', '0', '-', 'PEN',
           x.base_gravada::numeric, 0, 0, 0, 0, 0, 0, x.total::numeric
      from jsonb_to_recordset($4::jsonb) as x(clave text, numero text, base_gravada text, total text)`;

  it("volver al original una venta con montos nuevos se rechaza (no los pierde en silencio); en 0.00 quedan los doce; un total que los cuenta no entra", async () => {
    const id = await venta();
    const base = [c.id, PERIODO, id];
    const cero = Array(8).fill("0.00") as string[];
    expect(await intentar(backend, { tenantId: X }, INSERTAR, [...base, 1, ux, "cero", ...cero])).toMatchObject({ ok: true, rowCount: 1 });
    const antes = await foto(id);
    expect(codigo(await intentar(backend, { tenantId: X }, VOLVER, [...base, 1, ux]))).toBe("23514");
    // Los 7 de antes con el total que ve en `venta` (3930.50): la suma de los doce no da.
    const siete = ["1000.00", "180.00", "300.00", "40.00", "5.00", "0.50", "3.00", "3930.50"];
    expect(codigo(await intentar(backend, { tenantId: X }, INSERTAR, [...base, 1, ux, "corregir", ...siete]))).toBe("23514");
    expect(await foto(id)).toEqual(antes);
  });

  it("el worker anterior inserta su lote: las cinco en 0.00, FOB y gratuitas sin dato", async () => {
    const propuesta = await ec.propuesta(X, c, { nuevas: 1 });
    const filas = await worker.withTenant({ tenantId: X }, async (tx) => {
      await tx.query(LOTE, [c.id, PERIODO, propuesta, JSON.stringify([{ clave: "01|F009|1", numero: "1", base_gravada: "10.00", total: "10.00" }])]);
      return (await tx.query(`select ${NUEVAS.map((x) => `${x}::text`).join(", ")}, valor_fob, op_gratuitas from venta where propuesta_id = $1`, [propuesta])).rows;
    });
    expect(filas).toEqual([{ ...Object.fromEntries(NUEVAS.map((x) => [x, "0.00"])), valor_fob: null, op_gratuitas: null }]);
  });
});

describe("060 adv 2 · escribir los montos nuevos por otro camino", () => {
  it.each([...ROLES_APP, MIGRATOR])("%s: ni ON CONFLICT, ni MERGE, ni UPDATE del historial, tampoco fingiendo una purga", async (rol) => {
    const id = await venta();
    await ec.versionVenta(X, c.id, id, { montos: { ...DOCE, exportacion: "2500.00", total: "4430.50" } });
    const antes = await foto(id);
    for (const ctx of [{ tenantId: X }, { tenantId: X, clientePurga: c.id, purgaModo: "cliente" }]) {
      await enRol(admin, rol, ctx, async (s) => {
        const sentencias = [
          ...[...NUEVAS, "valor_fob", "op_gratuitas"].flatMap((col) => [
            `insert into venta select * from venta where id = $1 on conflict (id) do update set ${col} = 7.77`,
            `merge into venta v using (select $1::uuid as id) x on v.id = x.id when matched then update set ${col} = 7.77`,
          ]),
          ...NUEVAS.flatMap((col) => [
            `update venta_version set ${col} = ${col} + 1, total = total + 1 where venta_id = $1`,
            `merge into venta_version v using (select $1::uuid as id) x on v.venta_id = x.id when matched then update set ${col} = 7.77`,
          ]),
        ];
        for (const sql of sentencias) {
          const r = await s.q(sql, [id]);
          expect(r.ok && r.filas > 0, `${rol}: ${sql}`).toBe(false);
        }
      });
    }
    expect(await foto(id)).toEqual(antes);
  });
});
