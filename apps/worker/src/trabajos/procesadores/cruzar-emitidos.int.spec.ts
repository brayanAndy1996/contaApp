import { claveNormalizada } from "@contapp/domain";
import type { ContappDb } from "@contapp/db";
import { ErrorPortal } from "@contapp/sunat";
import type { Redis } from "ioredis";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  arrancar007b,
  esperarTerminal,
  type FilaTrabajo,
} from "../../../test/procesadores-007b.js";
import { descifradosDe, notificacionesTipo, volcarTrazas } from "../../../test/buzon.js";
import {
  CANARIOS_EMITIDO,
  ESPERADO_BASE,
  EmitidosControlado,
  PERIODO_CRUCE,
  TIPO_CRUCE,
  comoFilaCruce,
  crucesDe,
  emitido,
  emitidosBase,
  emitidosDeCruce,
  emitidosMuchos,
  encolarCruce,
  escriturasCruce,
  limpiarCruce,
  ventasDe,
} from "../../../test/cruce-ventas.js";
import { auditoriaDe, limpiarFilas017 } from "../../../test/notificaciones.js";
import {
  DML_PROHIBIDO,
  espiarSentencias,
  mundoProrrata,
  transaccionDe,
  type MundoProrrata,
} from "../../../test/prorrata.js";
import { fugas, loggerEspia, volcado } from "../../../test/soporte.js";
import {
  Escenario,
  conectarRedis,
  crearDbAdmin,
  crearDbRol,
  esperarHasta,
  fijarConfig,
  limpiarPrefijo,
  minimoTx,
  nuevoPrefijo,
  restaurarConfig,
  volcarPrefijo,
  type ProcesoWorker,
} from "../../../test/trabajos.js";

// Spec 035, T4 (rojo; integración con PostgreSQL y Redis reales, BullMQ real y un doble de `SolEmitidos`): el procesador
// `sol.ventas.cruzar` (D-3, D-9; CA-4, CA-8). Se encola como lo hace el backend (rol backend, `interactivo`) y lo ejecuta el worker,
// que es quien descifra con la KEK `mock`. Requiere la migración 0089 (T9) para leer las tablas del cruce.
// CONTRATO que fija (T10): el de test/cruce-ventas.ts (cabecera). Lo esencial:
// - Una llamada a SOL sin transacción abierta; una sola escritura (`registrarCruce`), sin SAVEPOINT ni DML directo, sin tocar `venta`.
// - Todo o nada: fila ilegible o más de 20 000 -> `error/datos_invalidos` sin reintento y nada escrito; `ErrorTransitorio` se reintenta;
//   agotado -> `error/sunat_no_responde`; `ErrorCredencial` -> `error/credencial_invalida` (023 D-9), credencial `invalida`, aviso.
// - Repetir el cruce crea un encabezado nuevo; `resultado` = {emitidos, vigentes, anulados}; sin canarios en logs, trazas ni `resultado`.

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const REINTENTOS = 2;
let admin: ContappDb;
let backend: ContappDb;
let redis: Redis;
let e: Escenario;
let prefijo = nuevoPrefijo();
const prefijos = [prefijo];
let entornoAnterior: string | undefined;

beforeEach(() => {
  prefijo = nuevoPrefijo();
  prefijos.push(prefijo);
});

beforeAll(async () => {
  entornoAnterior = process.env.BUZON_PROGRAMADOR;
  process.env.BUZON_PROGRAMADOR = "off";
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend");
  redis = conectarRedis();
  e = new Escenario(admin);
  await fijarConfig(admin, "sol", {
    global: 4,
    tenant: 2,
    espera: 0,
    reintentos: REINTENTOS,
    base: 100,
  });
});

afterAll(async () => {
  if (entornoAnterior === undefined) delete process.env.BUZON_PROGRAMADOR;
  else process.env.BUZON_PROGRAMADOR = entornoAnterior;
  await restaurarConfig(admin).catch(() => undefined);
  await limpiarCruce(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarFilas017(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  for (const x of prefijos)
    await limpiarPrefijo(redis, x).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), admin?.close()]);
});

// ---------------------------------------------------------------------------------------------------------------
// Soporte local
// ---------------------------------------------------------------------------------------------------------------

const mundo = (): Promise<MundoProrrata> => mundoProrrata(e, admin, backend);

/** Arranca el worker con el puerto de la prueba, corre `fn` y lo detiene. */
async function conWorker<T>(
  puerto: EmitidosControlado,
  fn: (w: ProcesoWorker) => Promise<T>,
  extra: Record<string, unknown> = {},
): Promise<T> {
  const w = await arrancar007b({
    prefijo,
    solEmitidos: puerto,
    ...extra,
  } as Parameters<typeof arrancar007b>[0]);
  puerto.contarTx = () => w.dbEstado.envolventes;
  try {
    return await fn(w);
  } finally {
    await w.detener({ esperaMs: 2000 });
  }
}

/** Encola un cruce (como el backend) y espera su fin. */
async function correr(
  m: MundoProrrata,
  periodo: string = PERIODO_CRUCE,
  timeoutMs = 40_000,
): Promise<FilaTrabajo> {
  const { id } = await encolarCruce(backend, redis, prefijo, m, periodo);
  return esperarTerminal(e, id, timeoutMs);
}

const resultadoDe = (f: FilaTrabajo): Record<string, unknown> =>
  (f as { resultado?: Record<string, unknown> }).resultado ?? {};

const sinFilas = { cruces: 0, emitidos: 0 };

/** La clave que debe llevar cada emitido guardado. */
const claveDe = (x: { tipo: string; serie: string; numero: string }): string =>
  claveNormalizada(x.tipo, x.serie, x.numero);

// ---------------------------------------------------------------------------------------------------------------
// CA-4: cruce feliz y repetición
// ---------------------------------------------------------------------------------------------------------------

describe("CA-4: el cruce guarda la foto de SOL en un encabezado nuevo", () => {
  it("guarda el encabezado con conteos y las filas con sus montos exactos, audita solo conteos y no toca ventas", async () => {
    const m = await mundo();
    const filas = emitidosBase();
    const puerto = new EmitidosControlado().filas(m.c.ruc, filas);
    const ventasAntes = await ventasDe(admin, [m.T]);
    const f = await conWorker(puerto, () => correr(m));
    expect([f.estado, f.motivo, f.intentos]).toEqual(["completado", null, 0]);
    expect(resultadoDe(f)).toEqual(ESPERADO_BASE);

    // Una sola lectura de SOL, con el periodo y la credencial exactos.
    expect(puerto.llamadas).toEqual([
      { ruc: m.c.ruc, periodo: PERIODO_CRUCE, tx: 0 },
    ]);
    expect(puerto.credenciales).toEqual([
      {
        ruc: m.c.ruc,
        usuarioSol: m.secretos.usuario,
        claveSol: m.secretos.clave,
      },
    ]);

    // Encabezado: del trabajo, con los conteos.
    const cruces = await crucesDe(admin, m.c.id);
    expect(cruces).toHaveLength(1);
    expect(cruces[0]).toMatchObject({
      periodo: PERIODO_CRUCE,
      trabajo_id: f.id,
      ...ESPERADO_BASE,
    });

    // Filas: la foto de SOL tal cual (montos como texto: la 07 en negativo, USD con 3.752, nulos sin inventar ceros).
    const guardadas = await emitidosDeCruce(admin, cruces[0]!.id);
    expect(guardadas).toHaveLength(filas.length);
    const porClave = new Map(guardadas.map((g) => [g.clave, g]));
    for (const origen of filas) {
      const g = porClave.get(claveDe(origen));
      expect(g, claveDe(origen)).toBeDefined();
      // serie y número se comparan por su clave normalizada (el anulado trae `b001` y `00292`).
      const { serie: _s, numero: _n, ...resto } = g!;
      const { serie: _so, numero: _no, ...esperado } = comoFilaCruce(
        origen,
        claveDe(origen),
      );
      void _s;
      void _n;
      void _so;
      void _no;
      expect(resto, claveDe(origen)).toEqual(esperado);
    }
    expect(porClave.get("01|F001|55")).toMatchObject({
      tipo_cambio: "3.752",
      total: "1180.00",
      nombre_receptor: "<script>alert(1)</script>",
    });
    expect(porClave.get("07|BC01|7")).toMatchObject({
      total: "-118.00",
      igv: "-18.00",
      fuente: "sistema_propio",
    });
    expect(porClave.get("03|B001|292")).toMatchObject({
      estado: "anulado",
      igv: null,
    });

    // D-9: una auditoría con actor trabajo y solo conteos (sin RUC, documentos, nombres ni montos).
    const aud = await auditoriaDe(admin, m.T, "ventas.cruce_ejecutado");
    expect(aud).toHaveLength(1);
    expect(aud[0]).toMatchObject({
      actor_tipo: "trabajo",
      trabajo_id: f.id,
      cliente_id: m.c.id,
    });
    expect(aud[0]!.datos).toMatchObject(ESPERADO_BASE);
    const datos = JSON.stringify(aud[0]!.datos);
    for (const prohibido of [
      m.c.ruc,
      "12345678",
      "Cliente de prueba",
      "118.00",
      "3.752",
    ])
      expect(datos).not.toContain(prohibido);

    // No toca `venta` y descifró una sola vez, con auditoría (D6 de 003).
    expect(await ventasDe(admin, [m.T])).toBe(ventasAntes);
    expect(await descifradosDe(admin, m.c.id)).toEqual([
      expect.objectContaining({ resultado: "ok" }),
    ]);
  });

  it("repetir el cruce crea un encabezado nuevo con sus propias filas (no reemplaza ni duplica el anterior)", async () => {
    const m = await mundo();
    const puerto = new EmitidosControlado().filas(m.c.ruc, emitidosBase());
    await conWorker(puerto, async () => {
      expect((await correr(m)).estado).toBe("completado");
      puerto.filas(m.c.ruc, [emitido()]);
      expect((await correr(m)).estado).toBe("completado");
    });
    const cruces = await crucesDe(admin, m.c.id);
    expect(cruces).toHaveLength(2);
    expect(cruces.map((c) => c.emitidos)).toEqual([4, 1]);
    expect(await emitidosDeCruce(admin, cruces[0]!.id)).toHaveLength(4);
    expect(await emitidosDeCruce(admin, cruces[1]!.id)).toHaveLength(1);
    expect(await escriturasCruce(admin, [m.T])).toEqual({
      cruces: 2,
      emitidos: 5,
    });
    expect(await auditoriaDe(admin, m.T, "ventas.cruce_ejecutado")).toHaveLength(2);
  });

  it("un periodo sin emitidos en SOL deja un encabezado con 0/0/0 y ninguna fila", async () => {
    const m = await mundo();
    const puerto = new EmitidosControlado().filas(m.c.ruc, []);
    const f = await conWorker(puerto, () => correr(m));
    expect(f.estado).toBe("completado");
    expect(resultadoDe(f)).toEqual({ emitidos: 0, vigentes: 0, anulados: 0 });
    expect(await escriturasCruce(admin, [m.T])).toEqual({
      cruces: 1,
      emitidos: 0,
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// CA-4: todo o nada
// ---------------------------------------------------------------------------------------------------------------

describe("CA-4: una fila ilegible o demasiadas filas no guardan nada", () => {
  it("una fila ilegible entre filas buenas: `datos_invalidos` sin reintento y nada escrito", async () => {
    const m = await mundo();
    const puerto = new EmitidosControlado().filas(m.c.ruc, [
      ...emitidosBase(),
      emitido({ serie: "F009", numero: "1", total: "doce con cincuenta" }),
    ]);
    const f = await conWorker(puerto, () => correr(m));
    expect([f.estado, f.motivo, f.intentos]).toEqual([
      "error",
      "datos_invalidos",
      0,
    ]);
    expect(puerto.llamadas, "una sola lectura, sin reintento").toHaveLength(1);
    expect(await escriturasCruce(admin, [m.T])).toEqual(sinFilas);
    expect(await auditoriaDe(admin, m.T, "ventas.cruce_ejecutado")).toEqual([]);
    expect(await e.credencialEstado(m.c.id)).toMatchObject({
      estado: "configurada",
    });
  });

  it("más de 20 000 emitidos: `datos_invalidos` sin reintento y nada escrito", async () => {
    const m = await mundo();
    const puerto = new EmitidosControlado().filas(
      m.c.ruc,
      emitidosMuchos(20_001),
    );
    const f = await conWorker(puerto, () => correr(m, PERIODO_CRUCE, 60_000));
    expect([f.estado, f.motivo, f.intentos]).toEqual([
      "error",
      "datos_invalidos",
      0,
    ]);
    expect(puerto.llamadas).toHaveLength(1);
    expect(await escriturasCruce(admin, [m.T])).toEqual(sinFilas);
    expect(await auditoriaDe(admin, m.T, "ventas.cruce_ejecutado")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Errores del puerto: nada escrito (CA-4, 023 D-9)
// ---------------------------------------------------------------------------------------------------------------

describe("fallos del puerto no dejan nada escrito", () => {
  it("credencial inválida (023 D-9): error `credencial_invalida` sin reintento, credencial `invalida`, aviso y nada escrito", async () => {
    const m = await mundo();
    const puerto = new EmitidosControlado().filas(m.c.ruc, emitidosBase());
    puerto.fallar("credencial");
    const f = await conWorker(puerto, () => correr(m));
    expect([f.estado, f.motivo, f.intentos]).toEqual([
      "error",
      "credencial_invalida",
      0,
    ]);
    expect(puerto.llamadas, "una sola llamada, sin reintento").toHaveLength(1);
    expect(await e.credencialEstado(m.c.id)).toMatchObject({
      estado: "invalida",
    });
    expect(
      await notificacionesTipo(admin, m.T, m.c.id, "credencial_invalida"),
    ).toHaveLength(1);
    expect(await escriturasCruce(admin, [m.T])).toEqual(sinFilas);
    expect(await auditoriaDe(admin, m.T, "ventas.cruce_ejecutado")).toEqual([]);
  });

  it("ErrorTransitorio una vez: se reintenta, termina bien y hay un solo encabezado", async () => {
    const m = await mundo();
    const puerto = new EmitidosControlado().filas(m.c.ruc, emitidosBase());
    puerto.fallar("transitorio", { veces: 1 });
    const f = await conWorker(puerto, () => correr(m));
    expect([f.estado, f.motivo]).toEqual(["completado", null]);
    expect(f.intentos).toBeGreaterThanOrEqual(1);
    expect(puerto.llamadas.length, "hubo un reintento").toBeGreaterThan(1);
    expect(resultadoDe(f)).toEqual(ESPERADO_BASE);
    expect(await escriturasCruce(admin, [m.T])).toEqual({
      cruces: 1,
      emitidos: 4,
    });
    expect(await e.credencialEstado(m.c.id)).toMatchObject({
      estado: "configurada",
    });
  });

  it("ErrorTransitorio persistente: agota los reintentos, `sunat_no_responde` y nada escrito", async () => {
    const m = await mundo();
    const puerto = new EmitidosControlado().filas(m.c.ruc, emitidosBase());
    puerto.fallar("transitorio");
    const f = await conWorker(puerto, () => correr(m, PERIODO_CRUCE, 60_000));
    expect([f.estado, f.motivo, f.intentos]).toEqual([
      "error",
      "sunat_no_responde",
      REINTENTOS,
    ]);
    expect(await escriturasCruce(admin, [m.T])).toEqual(sinFilas);
    expect(await e.credencialEstado(m.c.id)).toMatchObject({
      estado: "configurada",
    });
  });

  it("ErrorPortal (SOL cambió): `portal_cambio` sin reintento y nada escrito", async () => {
    const m = await mundo();
    const puerto = new EmitidosControlado().filas(m.c.ruc, emitidosBase());
    puerto.fallar("error", { error: new ErrorPortal() });
    const f = await conWorker(puerto, () => correr(m));
    expect([f.estado, f.motivo, f.intentos]).toEqual([
      "error",
      "portal_cambio",
      0,
    ]);
    expect(puerto.llamadas).toHaveLength(1);
    expect(await escriturasCruce(admin, [m.T])).toEqual(sinFilas);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 008 D6: lectura fuera de la transacción, una sola escritura sin SAVEPOINT
// ---------------------------------------------------------------------------------------------------------------

describe("008 D6: SOL se lee sin transacción y se escribe una sola vez", () => {
  it("la llamada a SOL ocurre sin ninguna transacción del worker abierta", async () => {
    const m = await mundo();
    const puerto = new EmitidosControlado().filas(m.c.ruc, emitidosBase());
    puerto.pausar();
    await conWorker(puerto, async (w) => {
      const { id } = await encolarCruce(backend, redis, prefijo, m);
      await esperarHasta(
        () => puerto.enEspera() > 0,
        "SOL recibe el pedido",
      );
      expect(
        await minimoTx(w.dbEstado, 400),
        "una transacción abierta dejaría el mínimo en ≥ 1",
      ).toBe(0);
      puerto.abrir();
      expect((await esperarTerminal(e, id)).estado).toBe("completado");
    });
    expect(puerto.llamadas.map((l) => l.tx)).toEqual([0]);
  });

  it("escribe con UNA sola llamada a venta_cruce_registrar, en una transacción sin SAVEPOINT ni DML directo", async () => {
    const m = await mundo();
    const puerto = new EmitidosControlado().filas(m.c.ruc, emitidosBase());
    await conWorker(puerto, async (w) => {
      const espia = espiarSentencias(w.db.pool);
      try {
        expect((await correr(m)).estado).toBe("completado");
      } finally {
        espia.restaurar();
      }
      const llamadas = espia.sentencias.filter((s) =>
        /venta_cruce_registrar/i.test(s.texto),
      );
      expect(llamadas, "una sola escritura").toHaveLength(1);
      const tx = transaccionDe(espia.sentencias, llamadas[0]!);
      expect(tx.some((s) => /^\s*savepoint/i.test(s.texto))).toBe(false);
      expect(tx.some((s) => DML_PROHIBIDO.test(s.texto))).toBe(false);
      expect(
        espia.sentencias.some((s) => DML_PROHIBIDO.test(s.texto)),
        "el worker no hace DML directo sobre venta*",
      ).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Dedupe por cliente y periodo (D-3)
// ---------------------------------------------------------------------------------------------------------------

describe("D-3: dedupe por cliente y periodo", () => {
  it("dos pedidos del mismo cliente y periodo comparten trabajo; otro periodo es otro trabajo", async () => {
    const m = await mundo();
    const puerto = new EmitidosControlado().todos(emitidosBase());
    puerto.pausar();
    await conWorker(puerto, async () => {
      const a = await encolarCruce(backend, redis, prefijo, m);
      expect(a.nuevo).toBe(true);
      await esperarHasta(
        () => puerto.enEspera() > 0,
        "SOL recibe el pedido",
      );
      const b = await encolarCruce(backend, redis, prefijo, m);
      expect(b).toEqual({ id: a.id, nuevo: false });
      const otro = await encolarCruce(backend, redis, prefijo, m, "202609");
      expect(otro.nuevo).toBe(true);
      expect(otro.id).not.toBe(a.id);
      puerto.abrir();
      expect((await esperarTerminal(e, a.id)).estado).toBe("completado");
      expect((await esperarTerminal(e, otro.id)).estado).toBe("completado");
    });
    const trabajos = await admin.pool.query(
      "select count(*)::int as n from job_registro where cliente_id = $1 and tipo = $2",
      [m.c.id, TIPO_CRUCE],
    );
    expect(trabajos.rows[0].n).toBe(2);
    expect(
      (await crucesDe(admin, m.c.id)).map((c) => c.periodo).sort(),
    ).toEqual(["202609", "202610"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// CA-8, D-9: sin secretos, montos ni documentos en trazas
// ---------------------------------------------------------------------------------------------------------------

describe("CA-8: canarios en usuario, clave, RUC, documento, nombre y montos", () => {
  it("no aparecen en logs, `resultado`, trabajos, Redis, notificaciones ni auditoría, ni siquiera cuando SOL falla con ellos", async () => {
    const m = await mundo();
    const filas = emitidosBase();
    filas.push(
      emitido({
        serie: "F777",
        numero: "9",
        tipo: "01",
        tipoDocReceptor: "1",
        docReceptor: CANARIOS_EMITIDO.docReceptor,
        nombreReceptor: CANARIOS_EMITIDO.nombreReceptor,
        total: CANARIOS_EMITIDO.totalGrande,
        igv: CANARIOS_EMITIDO.igvGrande,
      }),
    );
    const puerto = new EmitidosControlado().filas(m.c.ruc, filas);
    // Un fallo cuyo mensaje trae todos los canarios: el ejecutor no debe copiarlo a ningún lado.
    puerto.fallar("error", {
      veces: 1,
      error: new Error(
        `sol: ${m.secretos.usuario} ${m.secretos.clave} ${m.c.ruc} ${CANARIOS_EMITIDO.docReceptor} ${CANARIOS_EMITIDO.nombreReceptor} ${CANARIOS_EMITIDO.totalGrande} ${CANARIOS_EMITIDO.igvGrande}`,
      ),
    });
    const espiaLog = loggerEspia();
    const f = await conWorker(puerto, () => correr(m), {
      logger: espiaLog.logger,
    });
    expect([f.estado, f.motivo]).toEqual(["completado", null]);
    const cruces = await crucesDe(admin, m.c.id);
    expect(
      (await emitidosDeCruce(admin, cruces[0]!.id)).find(
        (x) => x.doc_receptor === CANARIOS_EMITIDO.docReceptor,
      ),
      "el dato sí está, en su tabla",
    ).toMatchObject({
      nombre_receptor: CANARIOS_EMITIDO.nombreReceptor,
      total: CANARIOS_EMITIDO.totalGrande,
    });

    const secretos = [
      m.secretos.usuario,
      m.secretos.clave,
      CANARIOS_EMITIDO.docReceptor,
      CANARIOS_EMITIDO.nombreReceptor,
      CANARIOS_EMITIDO.totalGrande,
      CANARIOS_EMITIDO.igvGrande,
    ];
    const dondeBuscar: Record<string, unknown> = {
      logs: volcado(espiaLog.llamadas),
      trazasBd: await volcarTrazas(admin, e.estudios),
      redis: await volcarPrefijo(redis, prefijo),
      resultado: JSON.stringify(resultadoDe(f)),
    };
    for (const [donde, texto] of Object.entries(dondeBuscar))
      expect(fugas(texto as string, secretos), donde).toEqual([]);

    // El RUC tampoco: ni en logs, ni en `resultado`, ni en los `datos` de la auditoría del cruce.
    const auditoria = (await auditoriaDe(admin, m.T))
      .filter((a) => a.accion.startsWith("ventas.cruce"))
      .map((a) => a.datos);
    expect(auditoria.length).toBeGreaterThan(0);
    for (const v of [m.c.ruc, ...secretos])
      expect(JSON.stringify(auditoria)).not.toContain(v);
    expect(volcado(espiaLog.llamadas)).not.toContain(m.c.ruc);
    expect(JSON.stringify(resultadoDe(f))).not.toContain(m.c.ruc);
  });

  it("una fila ilegible con canarios: ni el error del trabajo ni las trazas los copian", async () => {
    const m = await mundo();
    const puerto = new EmitidosControlado().filas(m.c.ruc, [
      emitido({
        docReceptor: CANARIOS_EMITIDO.docReceptor,
        nombreReceptor: CANARIOS_EMITIDO.nombreReceptor,
        total: `${CANARIOS_EMITIDO.totalGrande}x`,
      }),
    ]);
    const espiaLog = loggerEspia();
    const f = await conWorker(puerto, () => correr(m), {
      logger: espiaLog.logger,
    });
    expect([f.estado, f.motivo]).toEqual(["error", "datos_invalidos"]);
    const secretos = [
      m.secretos.usuario,
      m.secretos.clave,
      CANARIOS_EMITIDO.docReceptor,
      CANARIOS_EMITIDO.nombreReceptor,
      CANARIOS_EMITIDO.totalGrande,
    ];
    const dondeBuscar: Record<string, unknown> = {
      logs: volcado(espiaLog.llamadas),
      trazasBd: await volcarTrazas(admin, e.estudios),
      redis: await volcarPrefijo(redis, prefijo),
      fila: volcado(f),
    };
    for (const [donde, texto] of Object.entries(dondeBuscar))
      expect(fugas(texto as string, secretos), donde).toEqual([]);
    expect(await escriturasCruce(admin, [m.T])).toEqual(sinFilas);
  });
});
