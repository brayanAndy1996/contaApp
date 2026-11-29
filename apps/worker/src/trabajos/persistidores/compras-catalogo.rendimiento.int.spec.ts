import type { ContappDb } from "@contapp/db";
import type { Redis } from "ioredis";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  limpiarCatalogoMasivo,
  marcarMasivo,
  sembrarCatalogoMasivo,
  sembrarComprasConRucs,
} from "../../../test/catalogo-033.js";
import { RUC_FIXTURE, fijarEstadoPeriodo, limpiarCompras, mundoVentas } from "../../../test/compras.js";
import { cancelarPendientes, contarEvaluacionesN, ctxReevaluar, encolarReevaluar } from "../../../test/gastos.js";
import { BAJO_COBERTURA, medirMediana } from "../../../test/tiempos.js";
import {
  Escenario,
  conectarRedis,
  crearDbAdmin,
  crearDbRol,
  limpiarPrefijo,
  nuevoPrefijo,
} from "../../../test/trabajos.js";
import { reevaluarPeriodo } from "../procesadores/reevaluar-periodo.js";

// Spec 033, T4 (rojo; integración con PostgreSQL y Redis reales): CA-10, rendimiento de la lectura de marcas del catálogo en la
// evaluación del worker. 5.000 compras de 5.000 proveedores distintos y 10.000 entradas en `proveedor_global` (5.000 de ellos
// proveedores de esas compras, activos y sin marca; 5.000 que no coinciden con ninguna) se re-evalúan en ≤ 1,2 × lo que tarda la
// misma re-evaluación con el catálogo vacío (021 T25b: razón con la corrida sin la función, no un tope de reloj).
//
// CONTRATO que fija (T11): `leerMarcasProveedores` se llama con los RUC del lote que se evalúa (200 por transacción en
// `compras.reevaluar`), una consulta con `text[]` por lote; nunca una consulta por compra ni por entrada del catálogo.
// La parte funcional corre siempre; la razón solo se aserta sin instrumentar (`CONTAPP_COBERTURA`), sobre la mediana de 3 corridas.
//
// Hasta T9–T11 falla por ausencia: la tabla `proveedor_global` no existe.

vi.setConfig({ testTimeout: 600_000, hookTimeout: 120_000 });

const COMPRAS = 5000;
const ENTRADAS = 10_000;
const PERIODO = "202610";
const RAZON_MAXIMA = 1.2;

let admin: ContappDb;
let backend: ContappDb;
let dbWorker: ContappDb;
let redis: Redis;
let e: Escenario;
let prefijo = nuevoPrefijo();
const prefijos = [prefijo];
beforeEach(() => {
  prefijo = nuevoPrefijo();
  prefijos.push(prefijo);
});
afterEach(async () => {
  await cancelarPendientes(admin, e?.estudios ?? []);
});

beforeAll(async () => {
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend");
  dbWorker = crearDbRol("contapp_worker", 8);
  redis = conectarRedis();
  e = new Escenario(admin);
  // La BD de pruebas puede traer entradas de una corrida anterior: la medición «sin catálogo» parte de vacío.
  await limpiarCatalogoMasivo(admin, ENTRADAS);
});

afterAll(async () => {
  await limpiarCatalogoMasivo(admin, ENTRADAS).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  for (const x of prefijos) await limpiarPrefijo(redis, x).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

describe("CA-10 · 5.000 compras con 10.000 entradas del catálogo se re-evalúan en ≤ 1,2 × sin catálogo", () => {
  it("la razón con/sin catálogo es ≤ 1,2 (mediana de 3) y, al marcar a los 5.000 proveedores, todas reciben R-ISC", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await sembrarComprasConRucs(admin, m, COMPRAS, { periodo: PERIODO });
    await fijarEstadoPeriodo(admin, m, "abierto", PERIODO);

    const reevaluar = async (): Promise<{ revisadas: number; cambiadas: number; detenido: boolean }> => {
      const { id } = await encolarReevaluar(admin, backend, redis, prefijo, m, PERIODO, { liberar: true });
      return (await reevaluarPeriodo({ db: dbWorker })(ctxReevaluar(m, id, { periodo: PERIODO }))) as {
        revisadas: number;
        cambiadas: number;
        detenido: boolean;
      };
    };
    const cronometrada = async (): Promise<number> => {
      const t0 = performance.now();
      const r = await reevaluar();
      const ms = performance.now() - t0;
      expect(r, "sin cambios de contexto no se agrega nada").toEqual({ revisadas: COMPRAS, cambiadas: 0, detenido: false });
      return ms;
    };

    // Calentamiento: la primera re-evaluación crea la evaluación 1 de las 5.000 (y calienta caché y JIT).
    const primera = await reevaluar();
    expect(primera.revisadas).toBe(COMPRAS);
    expect(primera.detenido).toBe(false);
    expect(await contarEvaluacionesN(admin, m.c.id, PERIODO, 1)).toBe(COMPRAS);

    const sin = await medirMediana(cronometrada, 3);

    // 10.000 entradas: las 5.000 primeras son proveedores de las compras (activos, sin marca: no cambian el hallazgo).
    await sembrarCatalogoMasivo(admin, ENTRADAS, { coincidentes: COMPRAS });
    const con = await medirMediana(cronometrada, 3);

    const razon = con / sin;
    if (!BAJO_COBERTURA) {
      expect(razon, `con catálogo ${Math.round(con)} ms, sin ${Math.round(sin)} ms (razón ${razon.toFixed(2)})`).toBeLessThanOrEqual(
        RAZON_MAXIMA,
      );
    }

    // Funcional: al marcar con ISC a los 5.000 proveedores, la siguiente evaluación da R-ISC a cada compra (IGV ≠ 0 que cuadra).
    await marcarMasivo(admin, COMPRAS, { isc: true });
    const r = await reevaluar();
    expect(r).toEqual({ revisadas: COMPRAS, cambiadas: COMPRAS, detenido: false });
    expect(await contarEvaluacionesN(admin, m.c.id, PERIODO, 2)).toBe(COMPRAS);
    const iscs = await admin.pool.query(
      `select count(*)::int as n from compra_hallazgo h join compra c on c.id = h.compra_id
        where c.cliente_id = $1 and c.periodo = $2 and h.regla = 'R-ISC' and h.evaluacion_n = 2`,
      [m.c.id, PERIODO],
    );
    expect(iscs.rows[0].n).toBe(COMPRAS);
  });
});
