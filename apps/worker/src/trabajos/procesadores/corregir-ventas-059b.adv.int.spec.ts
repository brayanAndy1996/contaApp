/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD dinámicas en pruebas */
// Spec 059b · C9, ronda adversarial (adversario), lado del worker: volver a descargar el SIRE con ventas corregidas (otros montos, ausentes,
// nuevas), el estado `enviado`, el TXT real contra resumen y prorrata, generar a la vez que se corrige, «Aceptar propuesta» cerrada y reabierta,
// y la purga del cliente con versiones. Cifras calculadas a mano. Datos inventados. Solo pruebas.
import {
  bloquearPeriodoLibro,
  corregirVenta,
  leerEstadoPeriodoVentas,
  leerFilasReemplazoVentas,
  leerFilasVentas,
  leerFilaVenta,
  leerTotalesVentasProrrata,
  ponerVentaEnCero,
  volverVentaAlOriginal,
  type ContappDb,
} from "@contapp/db";
import { prepararArchivo, resumirVentas, ventaAFila } from "@contapp/domain";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AlmacenEspia,
  ctxDe,
  encolarGenerar,
  estadoDe,
  fijarEstado,
  leerZipUnico,
  limpiarArchivos,
  lineasDeTxt,
  sembrarExclusion,
  sembrarVentaSire,
  sha256Hex,
  ventaFactura,
  versionesDe,
  type ParametrosGenerar,
} from "../../../test/archivos.js";
import { ColaEspia, ctxEnvio, EscrituraControlada, envioDe, fijarBandera, limpiarEnvios, sembrarEnvio, TIPO_ACEPTAR } from "../../../test/envios.js";
import { arrancar007b, esperarTerminal } from "../../../test/procesadores-007b.js";
import { limpiarEliminaciones, sembrarEliminacion } from "../../../test/purga.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, fijarConfig, limpiarPrefijo, nuevoPrefijo, restaurarConfig } from "../../../test/trabajos.js";
import {
  contarVentas,
  encolarDescarga,
  fila,
  limpiarVentas,
  mundoVentas,
  PERIODO,
  RUC_FIXTURE,
  sembrarManual,
  sembrarPropuesta,
  SireApiControlado,
  ventasDe,
  type FilaVenta,
  type MundoVentas,
} from "../../../test/ventas.js";
import { aceptarPropuesta } from "./aceptar-propuesta.js";
import { ErrorArchivo, generarArchivo } from "./generar-archivo.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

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

beforeAll(async () => {
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend", 4);
  dbWorker = crearDbRol("contapp_worker", 6);
  redis = conectarRedis();
  e = new Escenario(admin);
  await fijarConfig(admin, "sire", { global: 4, tenant: 2, espera: 0, reintentos: 3, base: 100 });
});
afterAll(async () => {
  await restaurarConfig(admin).catch(() => undefined);
  await admin.pool.query(
    `update job_registro set estado = 'cancelado', terminado_en = now(), actualizado_en = now()
      where tenant_id = any($1::uuid[]) and estado = 'en_cola'`,
    [e?.estudios ?? []],
  );
  await limpiarEliminaciones(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarEnvios(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarArchivos(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  for (const x of prefijos) await limpiarPrefijo(redis, x).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

const montos = (baseGravada: string, igv: string, total: string, exonerada = "0.00") => ({ baseGravada, igv, exonerada, total });
const CERO = { exonerada: "0.00", inafecta: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", exportacion: "0.00", descuentoBase: "0.00", descuentoIgv: "0.00", baseIvap: "0.00", ivap: "0.00" };

type Paso = "cero" | "original" | { baseGravada: string; igv: string; total: string };
/** Corregir como el servicio del backend: advisory del libro, estado compartido, relectura e inserción. `false` si el periodo no lo admite. */
const cambiar = (m: MundoVentas, ventaId: string, que: Paso): Promise<boolean> =>
  backend.withTenant({ tenantId: m.T, userId: m.u }, async (tx) => {
    await bloquearPeriodoLibro(tx, m.c.id, PERIODO, "ventas");
    const { estado } = await leerEstadoPeriodoVentas(tx, m.c.id, PERIODO, { compartido: true });
    if (estado !== "abierto") return false;
    const venta = (await leerFilaVenta(tx, m.c.id, PERIODO, ventaId))!;
    const d = { clienteId: m.c.id, periodo: PERIODO, ventaId, versionBase: venta.version, usuarioId: m.u };
    if (que === "cero") await ponerVentaEnCero(tx, d);
    else if (que === "original") await volverVentaAlOriginal(tx, d);
    else await corregirVenta(tx, { ...d, montos: { ...CERO, ...que } });
    return true;
  });
const leer = <T>(m: MundoVentas, fn: (tx: any) => Promise<T>): Promise<T> => backend.withTenant({ tenantId: m.T, userId: m.u }, fn);
const vigentes = (m: MundoVentas) => leer(m, (tx) => leerFilasVentas(tx, m.c.id, PERIODO));

async function sembrar(filas: FilaVenta[]): Promise<{ m: MundoVentas; ids: string[] }> {
  const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
  const prop = await sembrarPropuesta(admin, m, { filas: filas.length });
  const ids: string[] = [];
  for (const f of filas) ids.push(await sembrarVentaSire(admin, m, prop, f));
  await admin.pool.query("update venta set nombre_contraparte = 'PRUEBA CLIENTE S.A.C.' where cliente_id = $1 and tipo <> '03'", [m.c.id]);
  return { m, ids };
}
/** El previo del backend: la misma lectura y composición, con el formato oficial. */
async function previo(m: MundoVentas) {
  const razonSocialDeclarante = (await admin.pool.query("select razon_social from cliente where id = $1", [m.c.id])).rows[0].razon_social as string;
  const f = await leer(m, (tx) => leerFilasReemplazoVentas(tx, m.c.id, PERIODO, (v) => ventaAFila({ ...v, excluida: v.exclusion !== null } as any)));
  const p = prepararArchivo({
    libro: "ventas",
    cabecera: { rucDeclarante: m.c.ruc, periodo: PERIODO, libro: "ventas", razonSocialDeclarante },
    original: f.original,
    vigente: f.vigente,
    saltos: [],
    permitirProvisional: false,
  });
  return { p, huella: sha256Hex(p.canon) };
}
async function generar(m: MundoVentas, almacen: AlmacenEspia, huella: string): Promise<any> {
  const p: ParametrosGenerar = { periodo: PERIODO, libro: "ventas", estadoVisto: "abierto", huella };
  const id = await encolarGenerar(admin, backend, redis, prefijo, m, p);
  return generarArchivo({ db: dbWorker, storage: almacen, nodeEnv: "production" })(ctxDe(m, id, p));
}
const centimos = (s: string): bigint => BigInt(s.replace(".", ""));

/** Descargas reales por la cola, con lo que responda el SIRE simulado. */
async function conWorker<T>(api: SireApiControlado, fn: () => Promise<T>): Promise<T> {
  const w = await arrancar007b({ prefijo, sireApi: api } as Parameters<typeof arrancar007b>[0]);
  api.contarTx = () => w.dbEstado.envolventes;
  try {
    return await fn();
  } finally {
    await w.detener({ esperaMs: 2000 });
  }
}
const descargar = async (m: MundoVentas) => esperarTerminal(e, await encolarDescarga(backend, redis, prefijo, m, { libro: "ventas", periodo: PERIODO }), 30_000);

describe("ADV-059b-5 · volver a descargar el SIRE con ventas corregidas", () => {
  it("una llega con los montos que ya puso el contador, otra con otros, otra ya no viene y hay una nueva: nada pisa ni borra la corrección", async () => {
    const [b1, b2, b3] = ["1", "2", "3"].map((n) => fila("B001", n)) as [FilaVenta, FilaVenta, FilaVenta];
    const api = new SireApiControlado().responder([b1, b2, b3]);
    await conWorker(api, async () => {
      const m = await mundoVentas(e, backend);
      expect((await descargar(m)).resultado).toMatchObject({ nuevas: 3 });
      const [v1, v2, v3] = await ventasDe(admin, m.c.id);
      await cambiar(m, v1!.id, montos("200.00", "36.00", "236.00"));
      await cambiar(m, v2!.id, "cero");
      await cambiar(m, v3!.id, montos("50.00", "9.00", "59.00"));
      const antes = await vigentes(m);

      api.responder([fila("B001", "1", montos("200.00", "36.00", "236.00")), fila("B001", "2", montos("300.00", "54.00", "354.00")), fila("B001", "4")]);
      const r = await descargar(m);
      expect(r.estado).toBe("completado");
      expect(r.resultado).toMatchObject({ recibidas: 3, nuevas: 1, iguales: 0, distintas: 2 });
      const despues = await vigentes(m);
      expect(despues.filter((x) => x.numero !== "4")).toEqual(antes);
      expect(despues.map((x) => [x.numero, x.total, x.version, x.corregida])).toEqual([
        ["1", "236.00", 2, true],
        ["2", "0.00", 2, true],
        ["3", "59.00", 2, true],
        ["4", "118.00", 1, false],
      ]);
      await cambiar(m, v3!.id, "original");
      expect((await vigentes(m)).find((x) => x.numero === "3")).toMatchObject({ total: "118.00", version: 3, corregida: false });
    });
  });

  it("H-059b-1 · periodo `enviado`: la descarga encolada antes de enviar no agrega ventas a lo que SUNAT ya tiene (como con `generado`)", async () => {
    const api = new SireApiControlado().responder([fila("B001", "1")]);
    await conWorker(api, async () => {
      const m = await mundoVentas(e, backend);
      expect((await descargar(m)).estado).toBe("completado");
      await fijarEstado(admin, "ventas", m, "enviado" as never);
      api.responder([fila("B001", "1"), fila("B001", "2")]);
      const r = await descargar(m);
      expect([r.estado, r.motivo, await contarVentas(admin, m.c.id)], "estado, motivo y ventas guardadas").toEqual(["error", "datos_invalidos", 1]);
    });
  });
});

describe("ADV-059b-6 · el archivo real", () => {
  it("nota de periodo anterior en 0.00, corregida, manual corregida, 0.00 y corregida-excluida: el TXT suma lo mismo que resumen y prorrata", async () => {
    const { m, ids } = await sembrar([
      ventaFactura("F001", "1", montos("1000.00", "180.00", "1180.00")),
      ventaFactura("F001", "2", montos("500.00", "90.00", "590.00")),
      ventaFactura("F001", "3", montos("200.00", "36.00", "236.00")),
      ventaFactura("FC01", "1", { tipo: "07", ...montos("-100.00", "-18.00", "-118.00") }),
      ventaFactura("FC01", "2", { tipo: "07", ...montos("-40.00", "-7.20", "-47.20") }),
    ]);
    // Las dos notas modifican una factura de setiembre: base e IGV van a los descuentos (campos 16 y 18).
    await admin.pool.query("update venta set mod_fecha = '2026-09-10', mod_tipo = '01', mod_serie = 'F001', mod_numero = '99' where cliente_id = $1 and tipo = '07'", [m.c.id]);
    const manual = await sembrarManual(admin, m, fila("B009", "1"));
    await cambiar(m, ids[0]!, montos("1100.00", "198.00", "1298.00"));
    await cambiar(m, ids[1]!, "cero");
    await cambiar(m, ids[2]!, montos("300.00", "54.00", "354.00"));
    await sembrarExclusion(admin, m, ids[2]!, "Emitida por error");
    await cambiar(m, ids[3]!, "cero");
    await cambiar(m, ids[4]!, montos("-50.00", "-9.00", "-59.00"));
    await cambiar(m, manual, montos("40.00", "7.20", "47.20"));

    const { p, huella } = await previo(m);
    expect(p.resultado.errores).toEqual([]);
    const almacen = new AlmacenEspia();
    await generar(m, almacen, huella);
    const [ver] = await versionesDe(admin, m.c.id, { libro: "ventas" });
    // Vigente 198 + 0 + 0 - 9 + 7.20 = 196.20; original 180 + 90 + 36 - 18 - 7.20 = 280.80.
    expect(ver).toMatchObject({ lineas: 5, modificadas: 4, excluidas: 1, agregadas: 1, impacto_total: "-84.60" });
    const texto = leerZipUnico(await almacen.leer(ver!.ruta)).contenido;
    const lineas = lineasDeTxt(texto).map((l) => l.split("|"));
    expect(lineas.flat()).not.toContain("-0.00");
    const suma = (...campos: number[]) => lineas.reduce((s, l) => campos.reduce((x, n) => x + centimos(l[n - 1]!), s), 0n);
    expect([suma(15, 16), suma(17, 18), suma(26)]).toEqual([109000n, 19620n, 128620n]);
    const { filas, totales } = await leer(m, async (tx) => ({
      filas: await leerFilasVentas(tx, m.c.id, PERIODO),
      totales: await leerTotalesVentasProrrata(tx, m.c.id, [PERIODO]),
    }));
    expect(resumirVentas(filas.filter((f) => f.exclusion === null)).total).toMatchObject({ cantidad: 5, baseGravada: "1090.00", igv: "196.20", total: "1286.20" });
    expect(totales[0]!.pen).toMatchObject({ baseGravada: "1090.00", igv: "196.20" });
  });

  it("generar y corregir a la vez (8 rondas): o el archivo lleva la corrección avisada, o no se genera; nunca un archivo que no dice lo vigente", async () => {
    for (let i = 0; i < 8; i++) {
      const { m, ids } = await sembrar([ventaFactura("F001", "1"), ventaFactura("F001", "2")]);
      const { huella } = await previo(m);
      const almacen = new AlmacenEspia();
      const [g, entro] = await Promise.all([generar(m, almacen, huella).catch((x: unknown) => x), cambiar(m, ids[0]!, "cero")]);
      const vs = await versionesDe(admin, m.c.id, { libro: "ventas" });
      const estado = (await estadoDe(admin, "ventas", m.c.id))?.estado;
      if (entro) {
        expect(g).toBeInstanceOf(ErrorArchivo);
        expect((g as ErrorArchivo).detalle).toBe("resumen_cambiado");
        expect([vs.length, estado]).toEqual([0, "abierto"]);
      } else {
        expect(vs.map((x) => [x.modificadas, x.lineas])).toEqual([[0, 2]]);
        expect(estado).toBe("generado");
        expect((await vigentes(m)).every((x) => !x.corregida)).toBe(true);
      }
    }
  });
});

describe("ADV-059b-7 · «Aceptar propuesta»", () => {
  it("cerrada con solo el total corregido (los 7 iguales), también si el TXT sale idéntico al de la versión anterior", async () => {
    // El SIRE la trajo con un total que no cuadra: lo único que cambia es el total.
    const { m, ids } = await sembrar([ventaFactura("F001", "1", montos("100.00", "18.00", "118.50")), ventaFactura("F001", "2")]);
    await cambiar(m, ids[0]!, montos("100.00", "18.00", "118.00"));
    const almacen = new AlmacenEspia();
    await generar(m, almacen, (await previo(m)).huella);
    await fijarBandera(admin, m.T, true);
    const aceptar = async () => {
      const envioId = await sembrarEnvio(admin, m, { libro: "ventas", periodo: PERIODO, operacion: "aceptar", estado: "pendiente" });
      const puerto = new EscrituraControlada();
      await aceptarPropuesta({ db: dbWorker, storage: almacen, sireEscritura: puerto, encolar: new ColaEspia().encolar })(ctxEnvio(m, envioId, TIPO_ACEPTAR));
      const f = await envioDe(admin, envioId);
      return [f.estado, puerto.llamadas.length];
    };
    expect(await aceptar()).toEqual(["cancelado", 0]);

    // Otra venta corregida y devuelta no cambia el TXT: es la misma versión 1, y sigue cerrada.
    await fijarEstado(admin, "ventas", m, "abierto");
    await cambiar(m, ids[1]!, "cero");
    await cambiar(m, ids[1]!, "original");
    const r = await generar(m, almacen, (await previo(m)).huella);
    expect(r).toMatchObject({ version: 1, nueva: false });
    expect(await aceptar()).toEqual(["cancelado", 0]);

    // Devuelta al original vuelve a no cuadrar: el previo la bloquea.
    await fijarEstado(admin, "ventas", m, "abierto");
    await cambiar(m, ids[0]!, "original");
    expect((await previo(m)).p.generable).toBe(false);
  });

  it("corregir, generar, reabrir, volver al original y generar: archivo 2 sin cambios y la propuesta se puede aceptar", async () => {
    const { m, ids } = await sembrar([ventaFactura("F001", "1"), ventaFactura("F001", "2")]);
    await cambiar(m, ids[0]!, montos("200.00", "36.00", "236.00"));
    const almacen = new AlmacenEspia();
    await generar(m, almacen, (await previo(m)).huella);
    await fijarEstado(admin, "ventas", m, "abierto");
    await cambiar(m, ids[0]!, "original");
    await generar(m, almacen, (await previo(m)).huella);
    expect((await versionesDe(admin, m.c.id)).map((x) => [x.version, x.modificadas])).toEqual([
      [1, 1],
      [2, 0],
    ]);
    await fijarBandera(admin, m.T, true);
    const envioId = await sembrarEnvio(admin, m, { libro: "ventas", periodo: PERIODO, operacion: "aceptar", estado: "pendiente" });
    const puerto = new EscrituraControlada();
    await aceptarPropuesta({ db: dbWorker, storage: almacen, sireEscritura: puerto, encolar: new ColaEspia().encolar })(ctxEnvio(m, envioId, TIPO_ACEPTAR));
    expect((await envioDe(admin, envioId)).estado).toBe("en_proceso");
    expect(puerto.de("aceptar")).toHaveLength(1);
  });
});

describe("ADV-059b-8 · eliminar el cliente", () => {
  it("con versiones del SIRE, a mano y de una excluida: se borra todo lo suyo y nada del otro cliente; la auditoría queda sin rastro", async () => {
    const { m, ids } = await sembrar([ventaFactura("F001", "1"), ventaFactura("F001", "2")]);
    const manual = await sembrarManual(admin, m, fila("B009", "1"));
    await cambiar(m, ids[0]!, "cero");
    await cambiar(m, ids[1]!, montos("200.00", "36.00", "236.00"));
    await sembrarExclusion(admin, m, ids[1]!, "Emitida por error");
    await cambiar(m, manual, "cero");
    await cambiar(m, manual, "original");
    const otro = await sembrar([ventaFactura("F001", "1")]);
    await cambiar(otro.m, otro.ids[0]!, "cero");

    await sembrarEliminacion(admin, m.T, m.c.id, m.u);
    await dbWorker.withTenant({ tenantId: m.T } as any, (tx) => tx.query("select public.cliente_eliminacion_purgar($1::uuid)", [m.c.id]));
    const quedan = async (id: string) =>
      (
        await admin.pool.query(
          `select (select count(*)::int from venta_version where cliente_id = $1) as versiones, (select count(*)::int from venta where cliente_id = $1) as ventas,
                  (select count(*)::int from cliente where id = $1) as clientes`,
          [id],
        )
      ).rows[0];
    expect(await quedan(m.c.id)).toEqual({ versiones: 0, ventas: 0, clientes: 0 });
    expect(await quedan(otro.m.c.id)).toEqual({ versiones: 1, ventas: 1, clientes: 1 });
    const aud = (await admin.pool.query("select datos from auditoria where cliente_id = $1 and accion = 'venta.corregida'", [m.c.id])).rows;
    expect(aud).toHaveLength(4);
    for (const x of aud) expect(x.datos).toEqual({ anonimizado: true });
  });
});
