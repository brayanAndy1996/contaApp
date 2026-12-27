/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 058b · B5. Toda acción que crea una versión sobre una fila corregida conserva la fecha y el tipo de cambio corregidos: si una los
// olvida, la corrección se pierde sin aviso. La tabla va por acción del contrato (`ACCIONES_VERSION`): una nueva no compila hasta decidir aquí
// cómo se prueba. Además, el céntimo al volver al TC del SIRE y que ninguna ruta ponga un TC a una compra en soles. Datos sintéticos.
import type { AccionVersion } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hallazgoIscSinXml, hallazgoIscXml, type OpcionesCompra } from "../../../test/soporte-compras.js";
import { abrirBancoReglas, base, montos, type BancoReglas, type Estudio } from "../../../test/soporte-reglas.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let v: BancoReglas;
let E: Estudio;
beforeAll(async () => {
  v = await abrirBancoReglas();
  E = await v.estudio();
});
afterAll(async () => {
  await v?.cerrar();
});

type Cliente = { id: string };
const nuevoCliente = (): Promise<Cliente> => v.cliente(E, {});
const FECHA = "2026-10-06";
const TC = "3.750";
let serial = 0;

/** Una fila ya corregida (versión 2 `corregir`); `sinTc`, solo la fecha: una fila sin confirmar no admite otro TC. */
async function corregida(c: Cliente, o: Partial<OpcionesCompra> & { sinTc?: boolean } = {}): Promise<string> {
  const { sinTc = false, versiones = [], ...resto } = o;
  const id = await v.sembrarCompra(E.tenantId, c.id, {
    serie: "F058", numero: String(++serial), usuarioId: E.titular.id, moneda: "USD", tipoCambio: "3.700",
    montos: { biDg: "375.00", igvDg: "67.50" },
    versiones: [...versiones, { accion: "corregir", monedaMontos: sinTc ? null : "PEN" }],
    ...resto,
  });
  // Las versiones son inmutables: la siembra apaga los triggers solo para esta sentencia.
  await v.b.sql(
    `do $$ begin
       set local session_replication_role = replica;
       update compra_version x set fecha_corregida = '${FECHA}', tipo_cambio_corregido = ${sinTc ? "null" : `'${TC}'`}
         from compra c where c.id = x.compra_id and c.version_vigente = x.n and c.id = '${id}';
     end $$`,
  );
  return id;
}
const post = async (c: Cliente, ruta: string, cuerpo: unknown): Promise<any> => {
  const r = await v.llamar(E.titular, "POST", `${base(c.id)}${ruta}`, cuerpo);
  expect(r.status, `${ruta}: ${r.text}`).toBe(200);
  return r.body;
};
const masiva = async (c: Cliente, ruta: string, compraId: string, versionBase: number, extra: Record<string, unknown> = {}) =>
  expect(await post(c, `/masivas/${ruta}`, { items: [{ compraId, versionBase }], ...extra })).toMatchObject({ aplicadas: 1 });
const vigente = async (id: string): Promise<any> =>
  (
    await v.b.sql(
      `select x.n::int as n, x.accion, x.fecha_corregida::text as fecha, x.tipo_cambio_corregido::text as tc, x.total::text as total,
              x.moneda_montos as marca
         from compra c join compra_version x on x.compra_id = c.id and x.n = c.version_vigente where c.id = $1`,
      [id],
    )
  )[0];

type Caso = [nombre: string, ejecutar: (c: Cliente) => Promise<{ id: string; tc: string | null }>];
const NO_APLICA = "crea la compra: aún no hay corrección que conservar";
const conTc = (ejecutar: (c: Cliente, id: string) => Promise<unknown>, o?: Partial<OpcionesCompra>): Caso[1] => async (c) => {
  const id = await corregida(c, o);
  await ejecutar(c, id);
  return { id, tc: TC };
};
const soloFecha = (ejecutar: (c: Cliente, id: string, n: number) => Promise<unknown>, o: Partial<OpcionesCompra>): Caso[1] => async (c) => {
  const id = await corregida(c, { ...o, sinTc: true });
  await ejecutar(c, id, (await vigente(id)).n);
  return { id, tc: null };
};
const ISC = { montos: { biDg: "770.00" } };
const AGREGADA_USD = { origen: "agregada", montos: { biDg: "100.00", igvDg: "18.00" } } as const;
const REVISAR = { versiones: [{ accion: "editar", montos: { biDg: "400.00" } }] };

const CASOS: Record<AccionVersion, Caso[] | typeof NO_APLICA> = {
  original: NO_APLICA,
  agregada: NO_APLICA,
  // El worker la aplica solo a la compra que acaba de insertar, dentro de la misma transacción (0052).
  historial: NO_APLICA,
  clasificar: [
    ["clasificar", conTc((c, id) => post(c, `/${id}/clasificar`, { versionBase: 2, destino: "DNG" }))],
    ["clasificar en lote", conTc((c, id) => masiva(c, "clasificar", id, 2, { destino: "DNG" }))],
  ],
  editar: [
    ["editar montos", conTc((c, id) => post(c, `/${id}/editar`, { versionBase: 2, cambios: { biDg: "400.00" } }))],
    [
      "editar solo los datos para SUNAT",
      conTc((c, id) => post(c, `/${id}/editar`, { versionBase: 2, cambios: { datosOficiales: { fechaVencimiento: "2026-11-05" } } })),
    ],
  ],
  sugerencia: [
    [
      "aceptar una sugerencia",
      conTc((c, id) => post(c, `/${id}/sugerencias/aceptar`, { versionBase: 2, regla: "R-ISC", confirmar: true }), {
        ...ISC,
        hallazgos: [hallazgoIscSinXml(montos(ISC.montos))],
      }),
    ],
    [
      "aceptar sugerencias en lote",
      conTc((c, id) => masiva(c, "aceptar", id, 2, { regla: "R-ISC" }), {
        ...ISC,
        hallazgos: [hallazgoIscXml(montos(ISC.montos), "770.00")],
      }),
    ],
  ],
  excluir: [
    ["excluir", conTc((c, id) => post(c, `/${id}/excluir`, { versionBase: 2, motivo: "gasto personal" }))],
    ["excluir en lote", conTc((c, id) => masiva(c, "excluir", id, 2, { motivo: "gasto personal" }))],
  ],
  restaurar: [
    [
      "restaurar",
      conTc(async (c, id) => {
        await post(c, `/${id}/excluir`, { versionBase: 2, motivo: "gasto personal" });
        await post(c, `/${id}/restaurar`, { versionBase: 3 });
      }),
    ],
    [
      "restaurar en lote",
      conTc(async (c, id) => {
        await masiva(c, "excluir", id, 2, { motivo: "gasto personal" });
        await masiva(c, "restaurar", id, 3);
      }),
    ],
  ],
  deshacer: [
    [
      "deshacer otra acción",
      conTc(async (c, id) => {
        await post(c, `/${id}/clasificar`, { versionBase: 2, destino: "DNG" });
        await post(c, "/deshacer", {});
      }),
    ],
  ],
  rehacer: [
    [
      "rehacer otra acción",
      conTc(async (c, id) => {
        await post(c, `/${id}/clasificar`, { versionBase: 2, destino: "DNG" });
        await post(c, "/deshacer", {});
        await post(c, "/rehacer", {});
      }),
    ],
  ],
  convertir_soles: [
    ["«Convertir a soles»", soloFecha((c, id, n) => masiva(c, "moneda-montos", id, n, { decision: "convertir" }), AGREGADA_USD)],
  ],
  confirmar_soles: [
    ["«Ya están en soles», agregada", soloFecha((c, id, n) => masiva(c, "moneda-montos", id, n, { decision: "ya_en_soles" }), AGREGADA_USD)],
    ["«Ya están en soles», del SIRE por revisar", soloFecha((c, id, n) => masiva(c, "moneda-montos", id, n, { decision: "ya_en_soles" }), REVISAR)],
  ],
  // Solo cambia lo que se pide: lo demás de la corrección anterior sigue.
  corregir: [
    [
      "corregir el TC conserva la fecha",
      async (c) => {
        const id = await corregida(c);
        await post(c, `/${id}/corregir`, { versionBase: 2, tipoCambio: "3.800" });
        return { id, tc: "3.800" };
      },
    ],
    [
      "corregir la fecha conserva el TC",
      conTc(async (c, id) => {
        await post(c, `/${id}/corregir`, { versionBase: 2, fecha: "2026-10-07" });
        expect(await vigente(id)).toMatchObject({ fecha: "2026-10-07", tc: TC });
        await post(c, `/${id}/corregir`, { versionBase: 3, fecha: FECHA });
      }),
    ],
  ],
};

describe("toda acción que crea una versión conserva la corrección", () => {
  const casos = (Object.entries(CASOS) as [AccionVersion, Caso[] | string][]).flatMap(([accion, xs]) =>
    typeof xs === "string" ? [] : xs.map(([nombre, ejecutar]) => ({ accion, nombre, ejecutar })),
  );
  it.each(casos)("$nombre", async ({ accion, ejecutar }) => {
    const { id, tc } = await ejecutar(await nuevoCliente());
    const x = await vigente(id);
    expect(x.accion).toBe(accion);
    expect(x.n).toBeGreaterThan(2);
    expect([x.fecha, x.tc]).toEqual([FECHA, tc]);
  });
});

describe("borde del céntimo: 100.00 + 18.00 a 3.700 no salen de dólares exactos", () => {
  it("de 3.700 a 3.750 y de vuelta da 117.99, y el cambio siguiente no pide elegir; tras editar, sí", async () => {
    const c = await nuevoCliente();
    const id = await v.sembrarCompra(E.tenantId, c.id, {
      serie: "F058", numero: String(++serial), usuarioId: E.titular.id, moneda: "USD", tipoCambio: "3.700",
      montos: { biDg: "100.00", igvDg: "18.00" },
    });
    await post(c, `/${id}/corregir`, { versionBase: 1, tipoCambio: "3.750" });
    // US$ 27.03 + 4.86 a 3.700 = 100.01 + 17.98.
    expect((await post(c, `/${id}/corregir`, { versionBase: 2, tipoCambio: "3.700" })).fila.montos).toMatchObject({ total: "117.99" });
    expect(await vigente(id)).toMatchObject({ tc: null, total: "117.99" });
    expect(await post(c, `/${id}/corregir/vista`, { tipoCambio: "3.800" })).toMatchObject({ eleccion: null });
    await post(c, `/${id}/corregir`, { versionBase: 3, tipoCambio: "3.800" });
    await post(c, `/${id}/editar`, { versionBase: 4, cambios: { biDg: "200.00" } });
    expect(await post(c, `/${id}/corregir/vista`, { tipoCambio: "3.700" })).toMatchObject({ eleccion: "soles_editados" });
  });
});

describe("una compra en soles nunca queda con TC corregido", () => {
  it("ni sola, ni con la fecha, ni con una elección: 400 en las dos rutas y nada escrito", async () => {
    const c = await nuevoCliente();
    for (const origen of ["sire", "agregada"] as const) {
      const id = await v.sembrarCompra(E.tenantId, c.id, {
        serie: "F058", numero: String(++serial), usuarioId: E.titular.id, origen, montos: { biDg: "100.00", igvDg: "18.00" },
      });
      for (const cambios of [{}, { fecha: FECHA }, { soles: "convertir" }, { soles: "mantener" }, { fecha: FECHA, soles: "mantener" }])
        for (const ruta of ["corregir", "corregir/vista"]) {
          const r = await v.llamar(E.titular, "POST", `${base(c.id)}/${id}/${ruta}`, { versionBase: 1, tipoCambio: TC, ...cambios });
          expect([r.status, r.body], `${origen} ${ruta} ${JSON.stringify(cambios)}`).toEqual([400, { codigo: "solicitud_invalida" }]);
        }
      // Las demás acciones no leen un TC del cuerpo.
      await post(c, `/${id}/editar`, { versionBase: 1, cambios: { biDg: "200.00" }, tipoCambio: TC });
      await post(c, `/${id}/clasificar`, { versionBase: 2, destino: "DNG", tipoCambioCorregido: TC });
      expect(await vigente(id)).toMatchObject({ n: 3, tc: null });
    }
  });
});
