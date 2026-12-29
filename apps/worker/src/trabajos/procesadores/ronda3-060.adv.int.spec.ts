// Spec 060 · T26, ronda adversarial 3 (worker): P-8. Con el mismo TXT, cada mezcla de modificadas, excluidas y agregadas; «Aceptar propuesta»
// sobre la versión vigente; y el caso en que los conteos coinciden y se reutiliza la versión, que conserva la huella anterior. Datos
// inventados.
import { bloquearPeriodoLibro, corregirVenta, leerFilaVenta, volverVentaAlOriginal, type ContappDb } from "@contapp/db";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AlmacenEspia,
  ctxDe,
  encolarGenerar,
  estadoDe,
  fijarEstado,
  leerZipUnico,
  limpiarArchivos,
  previoDe,
  REGISTRO_FORMATOS,
  sembrarExclusion,
  sembrarVentaSire,
  sha256Hex,
  ventaFactura,
  versionesDe,
  type Libro,
  type ParametrosGenerar,
} from "../../../test/archivos.js";
import { descartarCompra, filaCompra, limpiarCompras, nuevaVersion, sembrarCompra } from "../../../test/compras.js";
import { ColaEspia, ctxEnvio, EscrituraControlada, envioDe, fijarBandera, limpiarEnvios, sembrarEnvio, TIPO_ACEPTAR } from "../../../test/envios.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, limpiarPrefijo, nuevoPrefijo } from "../../../test/trabajos.js";
import {
  limpiarVentas,
  mundoVentas,
  PERIODO,
  RUC_FIXTURE,
  sembrarManual,
  sembrarPropuesta,
  type FilaVenta,
  type MundoVentas,
} from "../../../test/ventas.js";
import { aceptarPropuesta } from "./aceptar-propuesta.js";
import { generarArchivo, type ResultadoGenerarArchivo } from "./generar-archivo.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

let admin: ContappDb;
let backend: ContappDb;
let dbWorker: ContappDb;
let redis: Redis;
let e: Escenario;
const prefijo = nuevoPrefijo();

beforeAll(() => {
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend", 4);
  dbWorker = crearDbRol("contapp_worker", 4);
  redis = conectarRedis();
  e = new Escenario(admin);
});
afterAll(async () => {
  await admin.pool.query(
    `update job_registro set estado = 'cancelado', terminado_en = now(), actualizado_en = now()
      where tenant_id = any($1::uuid[]) and estado = 'en_cola'`,
    [e?.estudios ?? []],
  );
  await limpiarEnvios(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarArchivos(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await limpiarPrefijo(redis, prefijo).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

const CERO = {
  baseGravada: "0.00", igv: "0.00", exonerada: "0.00", inafecta: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", exportacion: "0.00",
  descuentoBase: "0.00", descuentoIgv: "0.00", baseIvap: "0.00", ivap: "0.00", total: "0.00",
};
const EN_BASE = { ...CERO, baseGravada: "-100.00", igv: "-18.00", total: "-118.00" };
const NOTA = { ...CERO, tipo: "07", descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "-118.00" };

const previo = (m: MundoVentas, libro: Libro) => previoDe(admin, m, libro, PERIODO, REGISTRO_FORMATOS);
const conteo = (x: { modificadas: number; excluidas: number; agregadas: number }) => [x.modificadas, x.excluidas, x.agregadas];
const vigente = async (m: MundoVentas) => (await versionesDe(admin, m.c.id)).at(-1)!;

async function parametros(m: MundoVentas, libro: Libro): Promise<ParametrosGenerar> {
  return { periodo: PERIODO, libro, estadoVisto: "abierto", huella: (await previo(m, libro)).huella };
}
/** Encola un trabajo con ese previo y devuelve cómo correrlo. */
async function encolar(m: MundoVentas, almacen: AlmacenEspia, p: ParametrosGenerar): Promise<() => Promise<ResultadoGenerarArchivo>> {
  const id = await encolarGenerar(admin, backend, redis, prefijo, m, p);
  return async () => (await generarArchivo({ db: dbWorker, storage: almacen, nodeEnv: "production" })(ctxDe(m, id, p))) as ResultadoGenerarArchivo;
}
const generar = async (m: MundoVentas, almacen: AlmacenEspia, libro: Libro) => (await encolar(m, almacen, await parametros(m, libro)))();

async function aceptar(m: MundoVentas, almacen: AlmacenEspia, libro: Libro): Promise<string> {
  await fijarBandera(admin, m.T, true);
  const envioId = await sembrarEnvio(admin, m, { libro, periodo: PERIODO, operacion: "aceptar", estado: "pendiente" });
  const deps = { db: dbWorker, storage: almacen, sireEscritura: new EscrituraControlada(), encolar: new ColaEspia().encolar };
  await aceptarPropuesta(deps)(ctxEnvio(m, envioId, TIPO_ACEPTAR));
  return (await envioDe(admin, envioId)).estado as string;
}

/** Entra una fila del SIRE con los datos que pide el formato oficial. */
async function entraVenta(m: MundoVentas, propuesta: string, f: FilaVenta): Promise<string> {
  const id = await sembrarVentaSire(admin, m, propuesta, f);
  await completar(id, f.tipo === "07");
  return id;
}
async function completar(id: string, nota: boolean): Promise<void> {
  await admin.pool.query("update venta set nombre_contraparte = 'PRUEBA CLIENTE S.A.C.' where id = $1", [id]);
  if (!nota) return;
  await admin.pool.query("update venta set mod_fecha = '2026-09-15', mod_tipo = '01', mod_serie = 'F002', mod_numero = '5' where id = $1", [id]);
}
const cambiar = (m: MundoVentas, ventaId: string, que: "original" | typeof EN_BASE): Promise<void> =>
  backend.withTenant({ tenantId: m.T, userId: m.u }, async (tx) => {
    await bloquearPeriodoLibro(tx, m.c.id, PERIODO, "ventas");
    const venta = (await leerFilaVenta(tx, m.c.id, PERIODO, ventaId))!;
    const d = { clienteId: m.c.id, periodo: PERIODO, ventaId, versionBase: venta.version, usuarioId: m.u };
    if (que === "original") await volverVentaAlOriginal(tx, d);
    else await corregirVenta(tx, { ...d, montos: que });
  });

/** F001-1 del SIRE y F001-2 a mano. `reemplazar`: la de a mano se quita y llega la misma del SIRE; `entraExcluida`: llega otra y se excluye. */
async function conAgregada(m: MundoVentas, libro: Libro) {
  if (libro === "compras") {
    await sembrarCompra(admin, m, filaCompra("1"));
    const aMano = await sembrarCompra(admin, m, filaCompra("2"), { origen: "agregada" });
    return {
      reemplazar: async () => {
        await descartarCompra(admin, aMano);
        await sembrarCompra(admin, m, filaCompra("2"));
      },
      entraExcluida: async () => {
        const id = await sembrarCompra(admin, m, filaCompra("3"));
        await nuevaVersion(admin, m, id, { excluida: true, motivo: "No corresponde", accion: "excluir" });
      },
    };
  }
  const prop = await sembrarPropuesta(admin, m, { filas: 3 });
  await entraVenta(m, prop, ventaFactura("F001", "1"));
  const aMano = await sembrarManual(admin, m, ventaFactura("F001", "2"));
  await completar(aMano, false);
  return {
    reemplazar: async () => {
      await admin.pool.query("delete from venta where id = $1 and origen = 'manual'", [aMano]);
      await entraVenta(m, prop, ventaFactura("F001", "2"));
    },
    entraExcluida: async () => {
      await sembrarExclusion(admin, m, await entraVenta(m, prop, ventaFactura("F001", "3")), "No corresponde");
    },
  };
}

describe.each<Libro>(["compras", "ventas"])("060 adv 3 · P-8 en %s: cada mezcla de conteos con el mismo TXT", (libro) => {
  it("1 agregada → 1 excluida en un solo paso: la suma es la misma y aun así hay versión nueva, y «Aceptar propuesta» no sigue", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenEspia();
    const { reemplazar, entraExcluida } = await conAgregada(m, libro);
    await generar(m, almacen, libro);
    await fijarEstado(admin, libro, m, "abierto");
    await reemplazar();
    await entraExcluida();
    expect(await generar(m, almacen, libro)).toMatchObject({ version: 2, nueva: true });
    const [v1, v2] = await versionesDe(admin, m.c.id);
    expect([conteo(v1!), conteo(v2!), v2!.sha_txt === v1!.sha_txt]).toEqual([[0, 0, 1], [0, 1, 0], true]);
    expect(v2!.huella).toBe((await previo(m, libro)).huella);
    expect(await aceptar(m, almacen, libro)).toBe("cancelado");
  });

  it("la agregada que llega igual del SIRE deja 0 cambios: versión nueva y «Aceptar propuesta» sigue", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenEspia();
    const { reemplazar } = await conAgregada(m, libro);
    await generar(m, almacen, libro);
    await fijarEstado(admin, libro, m, "abierto");
    await reemplazar();
    expect(await generar(m, almacen, libro)).toMatchObject({ version: 2, nueva: true });
    expect(await aceptar(m, almacen, libro)).toBe("en_proceso");
  });
});

describe("060 adv 3 · P-8: dos notas de un periodo anterior, una vuelve al original y la otra se reparte distinto", () => {
  /** Versión 1 con la nota 1 repartida; después, reabierto, la 1 vuelve al original y la 2 se reparte: mismo TXT y mismos conteos. */
  async function intercambiadas() {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenEspia();
    const prop = await sembrarPropuesta(admin, m, { filas: 3 });
    await entraVenta(m, prop, ventaFactura("F001", "1"));
    const n1 = await entraVenta(m, prop, ventaFactura("FC01", "1", NOTA));
    const n2 = await entraVenta(m, prop, ventaFactura("FC01", "2", NOTA));
    await cambiar(m, n1, EN_BASE);
    const primera = await generar(m, almacen, "ventas");
    await fijarEstado(admin, "ventas", m, "abierto");
    await cambiar(m, n1, "original");
    await cambiar(m, n2, EN_BASE);
    return { m, almacen, primera, n1, n2 };
  }

  it("se reutiliza la versión: el resumen, el ZIP y «Aceptar propuesta» siguen siendo los correctos", async () => {
    const { m, almacen, primera, n2 } = await intercambiadas();
    const p = await previo(m, "ventas");
    expect(await generar(m, almacen, "ventas")).toEqual({ ...primera, nueva: false });
    const v = await vigente(m);
    // Lo único viejo es la huella: el conteo, el impacto y el archivo son los del previo de ahora.
    expect(v.huella).not.toBe(p.huella);
    expect([conteo(v), v.impacto_total]).toEqual([conteo(p.resumen), "0.00"]);
    expect(sha256Hex(leerZipUnico(await almacen.leer(v.ruta)).contenido)).toBe(v.sha_txt);
    expect(await estadoDe(admin, "ventas", m.c.id)).toMatchObject({ estado: "generado" });
    expect(await aceptar(m, almacen, "ventas")).toBe("cancelado");
    // Y al volver las dos al original sí hay versión nueva y se puede aceptar.
    await fijarEstado(admin, "ventas", m, "abierto");
    await cambiar(m, n2, "original");
    expect(await generar(m, almacen, "ventas")).toMatchObject({ version: 2, nueva: true });
    expect(await aceptar(m, almacen, "ventas")).toBe("en_proceso");
  });

  // Hallazgo (baja): 012b D6, el segundo de dos trabajos con el mismo previo devuelve la versión del primero. Lo reconoce por la huella de la última versión.
  it("dos trabajos con el mismo previo: el segundo devuelve la versión que dejó el primero, como en cualquier otro periodo", async () => {
    const { m, almacen, primera } = await intercambiadas();
    const p = await parametros(m, "ventas");
    const uno = await encolar(m, almacen, p);
    const dos = await encolar(m, almacen, p);
    expect(await uno()).toEqual({ ...primera, nueva: false });
    await expect(dos()).resolves.toEqual({ ...primera, nueva: false });
  });

  /** Dos trabajos encolados con el mismo previo y el primero ya corrido: el periodo quedó marcado después de encolar el segundo. */
  async function segundoPendiente() {
    const caso = await intercambiadas();
    const p = await parametros(caso.m, "ventas");
    const uno = await encolar(caso.m, caso.almacen, p);
    const id = await encolarGenerar(admin, backend, redis, prefijo, caso.m, p);
    const dos = () => generarArchivo({ db: dbWorker, storage: caso.almacen, nodeEnv: "production" })(ctxDe(caso.m, id, p));
    expect(await uno()).toEqual({ ...caso.primera, nueva: false });
    return { ...caso, p, id, dos };
  }

  /** El segundo termina en `estado_invalido` y no toca versiones, ZIP, estado del periodo ni su `resultado`. */
  async function rechazadoSinRastro(c: Awaited<ReturnType<typeof segundoPendiente>>): Promise<void> {
    const foto = async () => ({
      versiones: await versionesDe(admin, c.m.c.id),
      periodo: await estadoDe(admin, "ventas", c.m.c.id),
      guardados: c.almacen.intentosGuardar.length,
      zips: c.almacen.rutas(),
      resultado: (await admin.pool.query("select resultado from job_registro where id = $1", [c.id])).rows[0]?.resultado,
    });
    const antes = await foto();
    expect(antes.periodo).toMatchObject({ estado: "generado" });
    expect(antes.resultado).toBeNull();
    await expect(c.dos()).rejects.toMatchObject({ codigo: "datos_invalidos", detalle: "estado_invalido" });
    expect(await foto()).toEqual(antes);
  }

  it("H-060-7: si entre tanto se reabrió y se generó con otros montos, el previo del segundo ya no coincide: estado_invalido", async () => {
    const c = await segundoPendiente();
    await fijarEstado(admin, "ventas", c.m, "abierto");
    await cambiar(c.m, c.n2, "original");
    expect(await generar(c.m, c.almacen, "ventas")).toMatchObject({ version: 2, nueva: true });
    // La versión 2 es la de los datos de ahora: sin comparar la huella del trabajo, se le entregaría como si fuera la suya.
    expect((await previo(c.m, "ventas")).huella).not.toBe(c.p.huella);
    await rechazadoSinRastro(c);
  });

  it("H-060-7: si el previo de ahora ya no se puede armar (impacto en IGV fuera de rango): estado_invalido, no resumen_fuera_de_rango", async () => {
    const c = await segundoPendiente();
    await fijarEstado(admin, "ventas", c.m, "abierto");
    // Cada venta cabe y cuadra al 18 %; la suma del impacto en IGV no cabe en NUMERIC(14,2) (H-012b-2).
    for (let i = 10; i < 17; i++) {
      const enorme = { baseGravada: "800000000000.00", igv: "144000000000.00", total: "944000000000.00" };
      await sembrarManual(admin, c.m, ventaFactura("F001", String(i), enorme));
    }
    await fijarEstado(admin, "ventas", c.m, "generado");
    await expect(previo(c.m, "ventas")).rejects.toThrow();
    await rechazadoSinRastro(c);
  });
});
