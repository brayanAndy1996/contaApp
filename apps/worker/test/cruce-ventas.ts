// Soporte de las pruebas del worker de la spec 035 (T4): trabajo `sol.ventas.cruzar` (cruce de ventas con los emitidos en SOL). No es
// código de producción ni una prueba. Usa la BD y Redis reales de las demás pruebas de integración.
//
// CONTRATO DEL WORKER QUE FIJAN ESTAS PRUEBAS (lo implementa T10; plan 035, Contratos; spec D-3, D-9; CA-4, CA-8):
// - `apps/worker/src/trabajos/procesadores/cruzar-emitidos.ts` exporta `cruzarEmitidosSol(deps): Procesador` con
//     deps = { db: Pick<ContappDb, "withTenant">, servicio: ServicioCredenciales, solEmitidos: SolEmitidos }
//   (mismo patrón que `obtenerDeclaraciones`; el nombre difiere de `cruzarEmitidos` del dominio a propósito). `iniciarTrabajos` lo
//   registra como `sol.ventas.cruzar` con `deps.solEmitidos ?? new MockSolEmitidos()` (`DepsTrabajos` gana `solEmitidos?: SolEmitidos`).
// - Parámetros `{periodo: AAAAMM}` (`.strict()`, de `SOL_VENTAS_CRUZAR.parametros`); inválidos -> `ErrorDatos` sin descifrar ni tocar SOL.
// - Ubica la credencial SOL del cliente en un `withTenant` corto, descifra UNA vez (servicio auditado de 003, motivo = tipo del trabajo) y
//   llama UNA vez a `solEmitidos.listarComprobantesEmitidos({ruc, usuarioSol, claveSol}, {periodo})` SIN transacción abierta (008 D6).
//   Cualquier error del puerto (`ErrorCredencial`, `ErrorTransitorio`, `ErrorPortal`, `ErrorDatos`) sale tal cual y sin escribir: el
//   ejecutor (008) lo clasifica como en 023 (credencial -> `credencial_invalida` sin reintento y credencial `invalida`; transitorio ->
//   reintenta; agotado -> `sunat_no_responde`).
// - Todo o nada: valida cada fila (montos y tipo de cambio como cadenas decimales o null, `total` obligatorio, fecha `AAAA-MM-DD`,
//   moneda PEN/USD, estado vigente/anulado, fuente portal/sistema_propio). Una fila ilegible -> `ErrorDatos`, sin llamar a `registrarCruce`.
//   Más de 20 000 filas -> `ErrorDatos` con `detalle === "cruce_demasiado_grande"`, sin llamar a `registrarCruce`. Un `22023` de
//   `registrarCruce` (la función rechazó las filas) es también `ErrorDatos`, sin reintento; cualquier otro SQLSTATE sale tal cual.
// - Escribe con UNA sola llamada a `registrarCruce(tx, {clienteId, periodo, trabajoId, emitidos})` de `@contapp/db` (función
//   `venta_cruce_registrar` de 0089) dentro de UN `withTenant`, sin SAVEPOINT, sin DML directo y sin tocar `venta`. Cada emitido lleva su
//   `clave` = `claveNormalizada(tipo, serie, numero)` de `@contapp/domain` (`03|b001|00291` -> `03|B001|291`). Repetir crea otro encabezado.
// - `resultado` = {emitidos, vigentes, anulados}: solo conteos enteros (D-9). Ni clave, ni RUC, ni documentos, nombres o montos en
//   logs, errores, `resultado` ni auditoría (`ventas.cruce_ejecutado` lleva solo conteos).
//
// El puerto de estas pruebas es un doble en memoria (`EmitidosControlado`), no `MockSolEmitidos`: así el rojo es del worker y no del mock.
import type { ContappDb } from "@contapp/db";
import * as cola from "@contapp/queue";
import {
  ErrorCredencial,
  ErrorTransitorio,
  type ComprobanteEmitidoSol,
  type CredencialSol,
  type SolEmitidos,
} from "@contapp/sunat";
import type { Redis } from "ioredis";
import { compuerta, dormir, encolarYPublicar } from "./trabajos.js";
import type { MundoProrrata } from "./prorrata.js";

export const TIPO_CRUCE = "sol.ventas.cruzar";
export const PERIODO_CRUCE = "202610";

// ---------------------------------------------------------------------------------------------------------------
// Guardas «no implementado» (para que el rojo sea por la razón correcta y no por un detalle del arnés)
// ---------------------------------------------------------------------------------------------------------------

/** Falla con «no implementado» mientras falte el tipo del catálogo (T7) o el procesador (T10). */
export async function exigirImplementadoCruce(): Promise<void> {
  if ((cola as Record<string, unknown>).SOL_VENTAS_CRUZAR === undefined)
    throw new Error(
      "no implementado: SOL_VENTAS_CRUZAR en @contapp/queue (spec 035, T7)",
    );
  const ruta = "../src/trabajos/procesadores/cruzar-emitidos.js";
  let modulo: Record<string, unknown>;
  try {
    modulo = (await import(/* @vite-ignore */ ruta)) as Record<string, unknown>;
  } catch {
    throw new Error(
      "no implementado: procesadores/cruzar-emitidos.ts (spec 035, T10)",
    );
  }
  if (typeof modulo.cruzarEmitidosSol !== "function")
    throw new Error(
      "no implementado: cruzarEmitidosSol en cruzar-emitidos.ts (spec 035, T10)",
    );
}

// ---------------------------------------------------------------------------------------------------------------
// Emitidos de prueba
// ---------------------------------------------------------------------------------------------------------------

/** Canarios de datos del cruce: ninguno debe salir de su tabla (logs, `resultado`, trazas ni auditoría). */
export const CANARIOS_EMITIDO = {
  docReceptor: "98765432",
  nombreReceptor: "Canario Receptor Sociedad Anonima",
  totalGrande: "31415926.53",
  igvGrande: "27182818.28",
} as const;

/** Un emitido vigente válido (la boleta B001-291 del caso real); `o` pisa los valores por omision. */
export function emitido(
  o: Partial<ComprobanteEmitidoSol> = {},
): ComprobanteEmitidoSol {
  return {
    tipo: "03",
    serie: "B001",
    numero: "291",
    fechaEmision: "2026-10-15",
    tipoDocReceptor: "1",
    docReceptor: "12345678",
    nombreReceptor: "Cliente de prueba",
    moneda: "PEN",
    tipoCambio: null,
    baseGravada: "100.00",
    igv: "18.00",
    exonerada: "0.00",
    inafecta: "0.00",
    isc: null,
    icbper: null,
    otros: null,
    total: "118.00",
    estado: "vigente",
    fuente: "portal",
    ...o,
  };
}

/**
 * Cuatro emitidos: la boleta B001-291 vigente, una nota de crédito 07 en negativo (signo del SIRE), una factura USD con tipo de cambio de
 * 3 decimales y un anulado con número con ceros a la izquierda y serie en minúscula. Esperado: 4 emitidos, 3 vigentes, 1 anulado.
 */
export function emitidosBase(): ComprobanteEmitidoSol[] {
  return [
    emitido(),
    emitido({
      tipo: "07",
      serie: "BC01",
      numero: "7",
      baseGravada: "-100.00",
      igv: "-18.00",
      total: "-118.00",
      fuente: "sistema_propio",
    }),
    emitido({
      tipo: "01",
      serie: "F001",
      numero: "55",
      tipoDocReceptor: "6",
      docReceptor: "20100070970",
      nombreReceptor: "<script>alert(1)</script>",
      moneda: "USD",
      tipoCambio: "3.752",
      baseGravada: "1000.00",
      igv: "180.00",
      total: "1180.00",
    }),
    emitido({
      serie: "b001",
      numero: "00292",
      estado: "anulado",
      baseGravada: null,
      igv: null,
      exonerada: null,
      inafecta: null,
      total: "0.00",
    }),
  ];
}

export const ESPERADO_BASE = { emitidos: 4, vigentes: 3, anulados: 1 } as const;

/** `n` emitidos válidos y distintos (para el tope de 20 000). */
export function emitidosMuchos(n: number): ComprobanteEmitidoSol[] {
  const filas: ComprobanteEmitidoSol[] = [];
  for (let i = 1; i <= n; i++)
    filas.push(emitido({ serie: "F001", numero: String(i), tipo: "01" }));
  return filas;
}

// ---------------------------------------------------------------------------------------------------------------
// Puerto controlado (doble de `SolEmitidos`)
// ---------------------------------------------------------------------------------------------------------------

type ModoFalla = "credencial" | "transitorio" | "error";

export interface LlamadaEmitidos {
  ruc: string;
  periodo: string;
  /** Transacciones del worker abiertas en el instante de la llamada. */
  tx: number;
}

/** Doble de `SolEmitidos`: filas por RUC (o las mismas para todos), fallos programables, pausa dentro de la llamada y demora fija. */
export class EmitidosControlado implements SolEmitidos {
  private readonly porRuc = new Map<string, unknown>();
  private paraTodos: unknown = [];
  private falla: {
    modo: ModoFalla;
    despuesDe: number;
    veces: number;
    error?: Error;
  } | null = null;
  private puerta: ReturnType<typeof compuerta> | null = null;
  private enPausa = 0;
  private desdeArmado = 0;
  readonly llamadas: LlamadaEmitidos[] = [];
  readonly credenciales: CredencialSol[] = [];
  /** Transacciones abiertas del worker en este instante (se conecta con `ProcesoWorker.dbEstado`). */
  contarTx: () => number = () => 0;
  demoraMs = 0;

  /** Lo que devuelve el puerto para el RUC (una lista, o cualquier valor para probar respuestas ajenas). */
  filas(ruc: string, filas: unknown): this {
    this.porRuc.set(ruc, filas);
    return this;
  }
  todos(filas: unknown): this {
    this.paraTodos = filas;
    return this;
  }

  fallar(
    modo: ModoFalla | null,
    o: { despuesDe?: number; veces?: number; error?: Error } = {},
  ): void {
    this.desdeArmado = 0;
    this.falla =
      modo === null
        ? null
        : {
            modo,
            despuesDe: o.despuesDe ?? 0,
            veces: o.veces ?? Number.POSITIVE_INFINITY,
            ...(o.error ? { error: o.error } : {}),
          };
  }

  pausar(): void {
    this.puerta = compuerta();
  }
  abrir(): void {
    this.puerta?.abrir();
    this.puerta = null;
  }
  /** Llamadas que están esperando dentro de la pausa. */
  enEspera(): number {
    return this.enPausa;
  }

  async listarComprobantesEmitidos(
    c: CredencialSol,
    o: { periodo: string },
  ): Promise<ComprobanteEmitidoSol[]> {
    this.llamadas.push({
      ruc: c.ruc,
      periodo: o.periodo,
      tx: this.contarTx(),
    });
    this.credenciales.push({ ...c });
    if (this.puerta) {
      this.enPausa += 1;
      try {
        await this.puerta.esperar();
      } finally {
        this.enPausa -= 1;
      }
    }
    if (this.demoraMs > 0) await dormir(this.demoraMs);
    const n = this.desdeArmado++;
    const f = this.falla;
    if (f && n >= f.despuesDe && n < f.despuesDe + f.veces) {
      if (f.modo === "credencial") throw new ErrorCredencial();
      if (f.modo === "transitorio") throw new ErrorTransitorio();
      throw f.error ?? new Error("falla del puerto de la prueba");
    }
    const r = this.porRuc.has(c.ruc) ? this.porRuc.get(c.ruc) : this.paraTodos;
    return structuredClone(r) as ComprobanteEmitidoSol[];
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Encolado
// ---------------------------------------------------------------------------------------------------------------

/** Encola como lo hace el backend (rol backend, `interactivo`). Devuelve el id del trabajo y si es nuevo. */
export async function encolarCruce(
  backend: ContappDb,
  redis: Redis,
  prefijo: string,
  m: Pick<MundoProrrata, "T" | "u" | "c">,
  periodo: string = PERIODO_CRUCE,
): Promise<{ id: string; nuevo: boolean }> {
  await exigirImplementadoCruce();
  const r = await encolarYPublicar(backend, redis, prefijo, m.T, {
    tipo: TIPO_CRUCE,
    clienteId: m.c.id,
    parametros: { periodo },
    prioridad: "interactivo",
    creadoPor: m.u,
  });
  return { id: r.trabajo.id, nuevo: r.nuevo };
}

// ---------------------------------------------------------------------------------------------------------------
// Lecturas con el rol administrativo (las tablas las crea T9, 0089)
// ---------------------------------------------------------------------------------------------------------------

export interface FilaCruce {
  id: string;
  periodo: string;
  trabajo_id: string | null;
  emitidos: number;
  vigentes: number;
  anulados: number;
}

export async function crucesDe(
  admin: ContappDb,
  clienteId: string,
): Promise<FilaCruce[]> {
  const r = await admin.pool.query(
    `select id, periodo::text as periodo, trabajo_id, emitidos, vigentes, anulados
       from venta_cruce where cliente_id = $1 order by ejecutado_en, id`,
    [clienteId],
  );
  return r.rows as FilaCruce[];
}

export interface FilaCruceEmitido {
  tipo: string;
  serie: string;
  numero: string;
  clave: string;
  fecha_emision: string;
  tipo_doc_receptor: string | null;
  doc_receptor: string;
  nombre_receptor: string | null;
  moneda: string;
  tipo_cambio: string | null;
  base_gravada: string | null;
  igv: string | null;
  exonerada: string | null;
  inafecta: string | null;
  isc: string | null;
  icbper: string | null;
  otros: string | null;
  total: string;
  estado: string;
  fuente: string;
}

/** Las filas de un encabezado, ordenadas por clave (montos como texto: sin pasar por number). */
export async function emitidosDeCruce(
  admin: ContappDb,
  cruceId: string,
): Promise<FilaCruceEmitido[]> {
  const r = await admin.pool.query(
    `select tipo, serie, numero, clave, fecha_emision::text as fecha_emision, tipo_doc_receptor, doc_receptor, nombre_receptor,
            moneda, tipo_cambio::text as tipo_cambio, base_gravada::text as base_gravada, igv::text as igv,
            exonerada::text as exonerada, inafecta::text as inafecta, isc::text as isc, icbper::text as icbper,
            otros::text as otros, total::text as total, estado, fuente
       from venta_cruce_emitido where cruce_id = $1 order by clave`,
    [cruceId],
  );
  return r.rows as FilaCruceEmitido[];
}

/** Lo que la prueba espera de la fila guardada de un emitido (cadenas del puerto tal cual; la clave la calcula `claveNormalizada`). */
export function comoFilaCruce(
  e: ComprobanteEmitidoSol,
  clave: string,
): FilaCruceEmitido {
  return {
    tipo: e.tipo,
    serie: e.serie,
    numero: e.numero,
    clave,
    fecha_emision: e.fechaEmision,
    tipo_doc_receptor: e.tipoDocReceptor,
    doc_receptor: e.docReceptor,
    nombre_receptor: e.nombreReceptor,
    moneda: e.moneda,
    tipo_cambio: e.tipoCambio,
    base_gravada: e.baseGravada,
    igv: e.igv,
    exonerada: e.exonerada,
    inafecta: e.inafecta,
    isc: e.isc,
    icbper: e.icbper,
    otros: e.otros,
    total: e.total,
    estado: e.estado,
    fuente: e.fuente,
  };
}

/** Filas escritas por el trabajo en los estudios dados (encabezados y emitidos) y las ventas existentes (no deben cambiar). */
export async function escriturasCruce(
  admin: ContappDb,
  estudios: string[],
): Promise<{ cruces: number; emitidos: number }> {
  const c = await admin.pool.query(
    "select count(*)::int as n from venta_cruce where tenant_id = any($1::uuid[])",
    [estudios],
  );
  const f = await admin.pool.query(
    "select count(*)::int as n from venta_cruce_emitido where tenant_id = any($1::uuid[])",
    [estudios],
  );
  return { cruces: c.rows[0].n, emitidos: f.rows[0].n };
}

/** Cantidad de ventas de los estudios (el cruce nunca las toca). */
export async function ventasDe(
  admin: ContappDb,
  estudios: string[],
): Promise<number> {
  const r = await admin.pool.query(
    "select count(*)::int as n from venta where tenant_id = any($1::uuid[])",
    [estudios],
  );
  return r.rows[0].n;
}

/** Borra las filas del cruce de los estudios (modo replica: los triggers de solo inserción no corren). Antes de `Escenario.limpiar`. */
export async function limpiarCruce(
  admin: ContappDb,
  estudios: string[],
): Promise<void> {
  if (estudios.length === 0) return;
  const c = await admin.pool.connect();
  try {
    await c.query("SET session_replication_role = replica");
    for (const sql of [
      "delete from venta_cruce_emitido where tenant_id = any($1::uuid[])",
      "delete from venta_cruce where tenant_id = any($1::uuid[])",
    ])
      await c.query(sql, [estudios]).catch(() => undefined);
  } catch {
    // limpieza de mejor esfuerzo
  } finally {
    c.release(true);
  }
}
