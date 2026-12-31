// Spec 072 (T3, rojo): avisos de los archivos generados antes de la 072 (R-7, CA-6). Datos sintéticos.
//
// CONTRATO que fija (plan 072, «Contratos: BD»; lo implementa T4):
//   insertarVersion(tx, { …, montosEnSoles: true }) escribe `archivo_generado.montos_en_soles`.
//   avisosMonedaDeArchivos(tx, ids) → Map<id, { agregadasEnDolares: boolean; impactoInexacto: boolean }>; los archivos de compras
//   con `montos_en_soles` vacío y según la versión vigente de cada compra en `generado_en`. Un id sin aviso puede no estar.
//   Desde el corte 2, también los de ventas (`venta-moneda-072-archivos.spec.ts`).
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin, exportado } from "./auth-soporte";
import { datosArchivo, entradaVersion, EscenarioArchivos, PERIODO } from "./archivos-soporte";
import type { OpcionesCompra } from "./compras-soporte";
import type { ContappDb, Tx } from "./soporte";
import { crearDb, type ClientePrueba } from "./trabajos-soporte";

interface Aviso {
  agregadasEnDolares: boolean;
  impactoInexacto: boolean;
}
const avisosMonedaDeArchivos = (tx: Tx, ids: string[]) =>
  exportado<(tx: Tx, ids: string[]) => Promise<Map<string, Aviso>>>("avisosMonedaDeArchivos")(tx, ids);
const insertarVersion = (tx: Tx, v: unknown) => exportado<(tx: Tx, v: unknown) => Promise<unknown>>("insertarVersion")(tx, v);

let admin: Pool;
let ec: EscenarioArchivos;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let Y: string;
let ux: string;

beforeAll(async () => {
  admin = abrirAdmin(8);
  ec = new EscenarioArchivos(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  backend = crearDb("contapp_backend", 6);
  worker = crearDb("contapp_worker", 4);
});
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all([backend?.close(), worker?.close()].map((d) => d?.catch(() => undefined)));
  await admin?.end();
});

const NADA: Aviso = { agregadasEnDolares: false, impactoInexacto: false };
const AGREGADAS: Aviso = { agregadasEnDolares: true, impactoInexacto: false };
const IMPACTO: Aviso = { agregadasEnDolares: false, impactoInexacto: true };

const USD: Partial<OpcionesCompra> = { moneda: "USD", tipoCambio: "3.750", montos: { biDg: "100.00", igvDg: "18.00" } };
const SUBE = { biDg: "200.00", igvDg: "36.00" };
/** Los montos de `USD` convertidos con su TC (3.750), como los deja «Convertir a soles». */
const EN_SOLES = { biDg: "375.00", igvDg: "67.50" };

/** Prepara un cliente, deja que `antes` siembre compras, genera el archivo y devuelve su aviso. `despues` corre tras generar. */
async function avisoDe(
  antes: (c: ClientePrueba) => Promise<unknown>,
  opciones: { despues?: (c: ClientePrueba) => Promise<unknown>; libro?: "compras" | "ventas" } = {},
): Promise<Aviso> {
  const c = await ec.cliente(X);
  await antes(c);
  const libro = opciones.libro ?? "compras";
  const d = await ec.archivo(X, c, ux, {
    periodo: PERIODO,
    libro,
    ...(libro === "ventas" ? { impactoDg: null, impactoDgng: null, impactoDng: null } : {}),
  });
  await opciones.despues?.(c);
  const m = await backend.withTenant({ tenantId: X }, (tx) => avisosMonedaDeArchivos(tx, [d.id]));
  return m.get(d.id) ?? NADA;
}

const agregada = (c: ClientePrueba, o: Partial<OpcionesCompra> = {}) => ec.compra(X, c, { ...USD, origen: "agregada", ...o });
const sire = (c: ClientePrueba, o: Partial<OpcionesCompra> = {}) => ec.compra(X, c, { ...USD, ...o });

describe("avisosMonedaDeArchivos", () => {
  it("una agregada en dólares sin marca: el archivo pudo llevarla en dólares", async () => {
    expect(await avisoDe((c) => agregada(c))).toEqual(AGREGADAS);
  });

  it("una fila del SIRE en dólares modificada: el impacto en IGV se calculó mal", async () => {
    expect(
      await avisoDe(async (c) => {
        const k = await sire(c);
        await ec.version(X, k.id, 2, { montos: SUBE });
      }),
    ).toEqual(IMPACTO);
  });

  it("una fila del SIRE en dólares excluida: también altera el impacto", async () => {
    expect(
      await avisoDe(async (c) => {
        const k = await sire(c);
        await ec.version(X, k.id, 2, { excluida: true, motivo: "no es del giro", accion: "excluir" });
      }),
    ).toEqual(IMPACTO);
  });

  it("SIRE en dólares sin tocar, soles modificados y agregada en soles: sin aviso", async () => {
    expect(
      await avisoDe(async (c) => {
        await sire(c);
        const p = await ec.compra(X, c, {});
        await ec.version(X, p.id, 2, { montos: SUBE });
        await agregada(c, { moneda: "PEN", tipoCambio: null });
        await agregada(c, { monedaMontos: "PEN" });
      }),
    ).toEqual(NADA);
  });

  it("cuenta la versión vigente al generar: convertida antes no avisa; convertida después sí", async () => {
    expect(
      await avisoDe(async (c) => {
        const k = await agregada(c);
        await ec.version(X, k.id, 2, { monedaMontos: "PEN" });
      }),
    ).toEqual(NADA);
    let id = "";
    expect(
      await avisoDe(
        async (c) => {
          id = (await agregada(c)).id;
        },
        { despues: () => ec.version(X, id, 2, { montos: EN_SOLES, monedaMontos: "PEN" }) },
      ),
    ).toEqual(AGREGADAS);
  });

  it("lo que se agregó, modificó o descartó fuera del archivo no avisa", async () => {
    let id = "";
    expect(
      await avisoDe(
        async (c) => {
          id = (await sire(c)).id;
        },
        {
          despues: async (c) => {
            await ec.version(X, id, 2, { montos: SUBE });
            await agregada(c);
          },
        },
      ),
    ).toEqual(NADA);
    expect(
      await avisoDe(async (c) => {
        const k = await agregada(c);
        await admin.query("update compra set descartada_en = now() where id = $1", [k.id]);
      }),
    ).toEqual(NADA);
  });

  it("sin archivos que mirar no hay avisos", async () => {
    const m = await backend.withTenant({ tenantId: X }, (tx) => avisosMonedaDeArchivos(tx, []));
    expect(m.size).toBe(0);
  });

  // 072 corte 2: el archivo de ventas ya avisa, pero solo por sus ventas (`venta-moneda-072-archivos.spec.ts`).
  it("una compra en dólares no hace avisar al archivo de ventas", async () => {
    expect(await avisoDe((c) => agregada(c), { libro: "ventas" })).toEqual(NADA);
  });

  it("un archivo generado desde la 072 (montos_en_soles = true) no avisa; otro estudio no ve nada", async () => {
    const c = await ec.cliente(X);
    await agregada(c);
    const viejo = await ec.archivo(X, c, ux, { periodo: PERIODO });
    await ec.periodoDe("compras", X, c, PERIODO, "generado", ux);
    const nuevo = datosArchivo(X, c, ux, await ec.trabajoArchivo(X, c), { periodo: PERIODO, version: 2 });
    await worker.withTenant({ tenantId: X }, (tx) => insertarVersion(tx, { ...entradaVersion(nuevo), montosEnSoles: true }));
    const r = await admin.query("select montos_en_soles from archivo_generado where id = any($1::uuid[]) order by version", [
      [viejo.id, nuevo.id],
    ]);
    expect(r.rows).toEqual([{ montos_en_soles: null }, { montos_en_soles: true }]);
    const m = await backend.withTenant({ tenantId: X }, (tx) => avisosMonedaDeArchivos(tx, [viejo.id, nuevo.id]));
    expect([m.get(viejo.id) ?? NADA, m.get(nuevo.id) ?? NADA]).toEqual([AGREGADAS, NADA]);
    const ajeno = await backend.withTenant({ tenantId: Y }, (tx) => avisosMonedaDeArchivos(tx, [viejo.id]));
    expect(ajeno.get(viejo.id) ?? NADA).toEqual(NADA);
  });
});

// H-072-6: la agregada antigua ya estaba en soles. «Ya están en soles» no cambia ninguna cifra, el TXT sale igual y el worker
// devuelve la misma versión: el aviso de agregadas no puede quedarse. Lo inexacto fue el impacto, que se convirtió de más.
describe("H-072-6 · «Ya están en soles» después de generar", () => {
  /** Genera con las compras de `antes` y, ya generado, aplica `despues` sobre los ids que devolvió. */
  async function trasGenerar(
    antes: (c: ClientePrueba) => Promise<string[]>,
    despues: (ids: string[]) => Promise<unknown>,
  ): Promise<Aviso> {
    let ids: string[] = [];
    return avisoDe(
      async (c) => {
        ids = await antes(c);
      },
      { despues: () => despues(ids) },
    );
  }
  const una = async (c: ClientePrueba) => [(await agregada(c)).id];
  const dos = async (c: ClientePrueba) => [(await agregada(c)).id, (await agregada(c)).id];
  const yaEnSoles = (id: string, n = 2) => ec.version(X, id, n, { monedaMontos: "PEN", accion: "confirmar_soles" });
  const convertir = (id: string) => ec.version(X, id, 2, { montos: EN_SOLES, monedaMontos: "PEN", accion: "convertir_soles" });

  it("confirmada con los mismos montos: ya no cuenta como agregada en dólares; queda el impacto inexacto", async () => {
    expect(await trasGenerar(una, ([id]) => yaEnSoles(id!))).toEqual(IMPACTO);
  });

  it("compara con los montos que tenía al generar, no con los de la versión 1", async () => {
    expect(
      await trasGenerar(
        async (c) => {
          const [id] = await una(c);
          await ec.version(X, id!, 2, { montos: SUBE });
          return [id!];
        },
        ([id]) => yaEnSoles(id!, 3),
      ),
    ).toEqual(IMPACTO);
  });

  it("sin IGV en ningún destino y confirmada con los mismos montos: la versión anterior queda sin ningún aviso", async () => {
    const sinIgv = async (c: ClientePrueba) => [(await agregada(c, { montos: { noGravado: "100.00" } })).id];
    // Antes de confirmar sí avisa: la agregada está en el archivo.
    expect(await trasGenerar(sinIgv, async () => undefined)).toEqual(AGREGADAS);
    expect(await trasGenerar(sinIgv, ([id]) => yaEnSoles(id!))).toEqual(NADA);
  });

  it("control: «Convertir a soles» cambió los montos (aunque no tenga IGV): el aviso sigue", async () => {
    expect((await trasGenerar(una, ([id]) => convertir(id!))).agregadasEnDolares).toBe(true);
    expect(
      (
        await trasGenerar(
          async (c) => [(await agregada(c, { montos: { noGravado: "100.00" } })).id],
          ([id]) => ec.version(X, id!, 2, { montos: { noGravado: "375.00" }, monedaMontos: "PEN", accion: "convertir_soles" }),
        )
      ).agregadasEnDolares,
    ).toBe(true);
  });

  it("control: sin confirmar (otra versión con los mismos montos, o confirmación deshecha), el aviso sigue", async () => {
    expect(await trasGenerar(una, ([id]) => ec.version(X, id!, 2, { clasificada: true, accion: "clasificar" }))).toEqual(AGREGADAS);
    expect(
      await trasGenerar(una, async ([id]) => {
        await yaEnSoles(id!);
        await ec.version(X, id!, 3, { monedaMontos: null, accion: "deshacer" });
      }),
    ).toEqual(AGREGADAS);
  });

  it("control: con dos agregadas, basta que una no esté confirmada o que se haya convertido para que el aviso siga", async () => {
    expect((await trasGenerar(dos, ([a]) => yaEnSoles(a!))).agregadasEnDolares).toBe(true);
    expect(
      (
        await trasGenerar(dos, async ([a, b]) => {
          await yaEnSoles(a!);
          await convertir(b!);
        })
      ).agregadasEnDolares,
    ).toBe(true);
  });
});
