// Spec 032 (T20c): ramas del servicio de envíos que la BD real no deja provocar (sin BD): la versión o el cliente que desaparecen entre
// `prepararEnvio` y su lectura, una versión que no se resuelve en el historial y el almacenamiento del reporte (P-8). Las funciones de BD
// y el almacenamiento son dobles; la autorización y el orden de las validaciones los fijan las pruebas de integración.
import "reflect-metadata";
import { ArchivoNoEncontradoError, RutaStorageError } from "@contapp/storage";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccesoError } from "../acceso/errores.js";
import { EnviosService } from "./envios.service.js";

const bd = vi.hoisted(() => ({
  prepararEnvio: vi.fn(),
  leerConfirmacionEnvio: vi.fn(),
  leerVersion: vi.fn(),
  leerClienteDto: vi.fn(),
  leerEnvio: vi.fn(),
  listarEnvios: vi.fn(),
  erroresDeEnvio: vi.fn(),
  avisosMonedaDeArchivos: vi.fn(),
  confirmarEnvio: vi.fn(),
  leerEstadoCredenciales: vi.fn(),
}));
vi.mock("@contapp/db", async (original) => ({ ...(await original<typeof import("@contapp/db")>()), ...bd }));
vi.mock("../compras/apoyo.js", async (original) => ({
  ...(await original<typeof import("../compras/apoyo.js")>()),
  exigirCliente: vi.fn(async () => undefined),
}));
vi.mock("../compras/autor.js", async (original) => ({
  ...(await original<typeof import("../compras/autor.js")>()),
  autoresDe: vi.fn(async () => new Map()),
}));

const TENANT = "0190a000-0000-7000-8000-0000000000a1";
const USUARIO = "0190a000-0000-7000-8000-0000000000f1";
const CLIENTE = "0190a000-0000-7000-8000-0000000000c1";
const ENVIO = "0190a000-0000-7000-8000-0000000000e1";
const VERSION = "0190a000-0000-7000-8000-0000000000b1";
const SESION = { usuarioId: USUARIO, tenantActivo: TENANT } as never;
const ALCANCE = { tipo: "global" } as const;
const PERMISOS = new Set(["clientes.ver", "sire.enviar"]);

const db = { withTenant: async (_c: unknown, fn: (tx: unknown) => unknown) => fn({}) };
const storage = { leer: vi.fn(), guardar: vi.fn(), eliminar: vi.fn() };
const servicio = () => new EnviosService(db as never, {} as never, storage as never, true);

const envio = (extra: Record<string, unknown> = {}) => ({
  id: ENVIO,
  clienteId: CLIENTE,
  periodo: "202610",
  libro: "compras",
  operacion: "reemplazar",
  archivoId: VERSION,
  sha256Zip: Buffer.alloc(32, 1),
  nomArchivo: "LE20700000002202610000804002111.zip",
  estado: "sin_errores",
  numTicket: "T1",
  codEstadoSunat: null,
  proximaConsulta: null,
  sinCoincidenciaEn: null,
  creadoPor: USUARIO,
  creadoEn: new Date("2026-10-05T10:00:00.000Z"),
  actualizadoEn: new Date("2026-10-05T10:00:01.000Z"),
  ...extra,
});

beforeEach(() => {
  for (const f of [...Object.values(bd), storage.leer]) f.mockReset();
  bd.erroresDeEnvio.mockResolvedValue({ errores: [], total: 0 });
  bd.avisosMonedaDeArchivos.mockResolvedValue(new Map());
});

describe("preparar: lo que desaparece entre `prepararEnvio` y su lectura es un 404 sin eco", () => {
  const cuerpo = { versionId: VERSION, operacion: "reemplazar" };
  const confirmacion = { id: "conf-1", expiraEn: new Date("2026-10-05T10:05:00.000Z") };
  const version = { periodo: "202610", libro: "compras", version: 1, sha256Zip: "a".repeat(64) };
  const cliente = { ruc: "20700000002", razonSocial: "Empresa SAC" };

  it.each([
    ["la confirmación", null, version, cliente],
    ["la versión", confirmacion, null, cliente],
    ["el cliente", confirmacion, version, null],
  ])("sin %s: AccesoError `no_encontrado`", async (_n, c, v, cl) => {
    bd.prepararEnvio.mockResolvedValue("env-1");
    bd.leerConfirmacionEnvio.mockResolvedValue(c);
    bd.leerVersion.mockResolvedValue(v);
    bd.leerClienteDto.mockResolvedValue(cl);
    const e = await servicio()
      .preparar(SESION, ALCANCE, PERMISOS, CLIENTE, "202610", "compras", cuerpo)
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AccesoError);
    expect((e as AccesoError).codigo).toBe("no_encontrado");
  });
});

describe("072: el aviso de moneda informa y no bloquea", () => {
  it("`preparar` lo devuelve en el resumen y `confirmar` encola el envío igual", async () => {
    const aviso = { agregadasEnDolares: true, impactoInexacto: false };
    bd.prepararEnvio.mockResolvedValue("env-1");
    bd.leerConfirmacionEnvio.mockResolvedValue({
      id: "conf-1",
      clienteId: CLIENTE,
      periodo: "202610",
      libro: "compras",
      operacion: "reemplazar",
      expiraEn: new Date("2026-10-05T10:05:00.000Z"),
    });
    bd.leerVersion.mockResolvedValue({ periodo: "202610", libro: "compras", version: 1, sha256Zip: "a".repeat(64), resumen: {} });
    bd.leerClienteDto.mockResolvedValue({ ruc: "20700000002", razonSocial: "Empresa SAC" });
    bd.avisosMonedaDeArchivos.mockResolvedValue(new Map([[VERSION, aviso]]));
    bd.confirmarEnvio.mockResolvedValue(ENVIO);
    bd.leerEstadoCredenciales.mockResolvedValue([{ tipo: "sire_api", estado: "valida" }]);
    const encolador = {
      encolarCon: async (_c: unknown, _e: unknown, antes: (tx: unknown) => Promise<void>) => {
        await antes({});
        return { trabajo: { id: "job-1" } };
      },
    };
    const s = new EnviosService(db as never, encolador as never, storage as never, true);
    const ruta = [SESION, ALCANCE, PERMISOS, CLIENTE, "202610", "compras"] as const;

    const prep = await s.preparar(...ruta, { versionId: VERSION, operacion: "reemplazar" });
    expect(prep.resumen.avisosMoneda).toEqual(aviso);
    const r = await s.confirmar(...ruta, { confirmacionId: ENVIO, sha256Zip: "a".repeat(64), periodoEscrito: "202610" });
    expect(r).toEqual({ envioId: ENVIO, jobId: "job-1" });
  });
});

describe("listar y detalle: la versión del envío", () => {
  it("un envío sin archivo (aceptar, preliminar) no tiene versión, y uno cuya versión no se resuelve tampoco (nunca un hueco ni un error)", async () => {
    bd.listarEnvios.mockResolvedValue([envio({ archivoId: null, operacion: "aceptar" }), envio({ id: "e2", archivoId: VERSION })]);
    bd.leerVersion.mockResolvedValue(null);
    const r = await servicio().listar(SESION, ALCANCE, CLIENTE, "202610", "compras");
    expect(r.map((v) => v.version)).toEqual([null, null]);
  });

  it("con la versión resuelta, el historial trae su número", async () => {
    bd.listarEnvios.mockResolvedValue([envio()]);
    bd.leerVersion.mockResolvedValue({ version: 4 });
    const r = await servicio().listar(SESION, ALCANCE, CLIENTE, "202610", "compras");
    expect(r[0]!.version).toBe(4);
  });

  it("el detalle de un envío sin archivo no pide versión; con un archivo que no se resuelve, la versión va en null", async () => {
    storage.leer.mockRejectedValue(new ArchivoNoEncontradoError());
    bd.leerEnvio.mockResolvedValue(envio({ archivoId: null, operacion: "aceptar" }));
    const sin = await servicio().detalle(SESION, ALCANCE, CLIENTE, "202610", "compras", ENVIO);
    expect(sin.version).toBeNull();
    expect(bd.leerVersion).not.toHaveBeenCalled();

    bd.leerEnvio.mockResolvedValue(envio());
    bd.leerVersion.mockResolvedValue(null);
    const huerfano = await servicio().detalle(SESION, ALCANCE, CLIENTE, "202610", "compras", ENVIO);
    expect(huerfano.version).toBeNull();
  });
});

describe("el reporte de errores en el almacenamiento (P-8)", () => {
  beforeEach(() => {
    bd.leerEnvio.mockResolvedValue(envio({ estado: "con_errores" }));
    bd.leerVersion.mockResolvedValue({ version: 1 });
  });
  const detalle = () => servicio().detalle(SESION, ALCANCE, CLIENTE, "202610", "compras", ENVIO);
  const reporte = () => servicio().reporte(SESION, ALCANCE, CLIENTE, "202610", "compras", ENVIO);

  it("con el reporte guardado el detalle lo anuncia y la descarga entrega sus bytes con un nombre propio del envío", async () => {
    storage.leer.mockResolvedValue(Uint8Array.from([80, 75]));
    expect((await detalle()).hayReporte).toBe(true);
    const r = await reporte();
    expect(r.nombre).toBe(`reporte-envio-${ENVIO}.zip`);
    expect(Array.from(r.bytes)).toEqual([80, 75]);
  });

  it.each([
    ["no está", new ArchivoNoEncontradoError()],
    ["tiene una ruta inválida", new RutaStorageError()],
  ])("si el reporte %s: el detalle dice que no hay y la descarga es 404 `no_encontrado`", async (_n, error) => {
    storage.leer.mockRejectedValue(error);
    expect((await detalle()).hayReporte).toBe(false);
    const e = await reporte().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AccesoError);
    expect((e as AccesoError).codigo).toBe("no_encontrado");
  });

  it("un fallo del almacenamiento que no es «no existe» NO se disfraza de «sin reporte»: se propaga", async () => {
    const caida = new Error("almacenamiento caído (prueba)");
    storage.leer.mockRejectedValue(caida);
    await expect(detalle()).rejects.toBe(caida);
    await expect(reporte()).rejects.toBe(caida);
  });
});
