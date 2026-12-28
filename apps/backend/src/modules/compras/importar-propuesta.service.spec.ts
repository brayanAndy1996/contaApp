// Spec 044 · cobertura de ramas de `ImportarPropuestaComprasService` sin BD ni Redis (el camino real con PG y el archivo del SIRE lo fijan
// las `importar-propuesta*.int.spec.ts`). Dobles de db, storage y encolador; el lector del archivo (`leerArchivoCompras`) y las lecturas de BD
// del servicio (`leerEstadoPeriodo`, `leerClienteDto`, auditoría) y `exigirCliente` son los colaboradores sustituidos.
// Comportamiento público: lo que devuelven `vistaPrevia` y `confirmar`, el código del error y lo que se guarda, encola y audita.
import { randomUUID } from "node:crypto";
import { ErrorArchivoDemasiadoGrande, ErrorDatosSire, ErrorPortalSire, leerArchivoCompras } from "@contapp/sire-archivo";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SesionResuelta } from "../auth/auth.service.js";
import { ImportarPropuestaComprasService } from "./importar-propuesta.service.js";

const { leerEstadoPeriodo, leerClienteDto, auditarImportacionCompras } = vi.hoisted(() => ({
  leerEstadoPeriodo: vi.fn(),
  leerClienteDto: vi.fn(),
  auditarImportacionCompras: vi.fn(),
}));
vi.mock("@contapp/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@contapp/db")>()),
  leerEstadoPeriodo,
  leerClienteDto,
  auditarImportacionCompras,
}));
vi.mock("./apoyo.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./apoyo.js")>()),
  exigirCliente: vi.fn(async () => undefined),
}));
vi.mock("@contapp/sire-archivo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@contapp/sire-archivo")>()),
  leerArchivoCompras: vi.fn(),
}));

const TENANT = randomUUID();
const USUARIO = randomUUID();
const CLIENTE = randomUUID();
const PERIODO = "202601";
const RUC = "20700000002";
const CUERPO = new Uint8Array([1, 2, 3]);
const ALCANCE = { tipo: "global" } as const;
const PERMISOS = new Set<string>();

const sesion = { sesionId: "s", usuarioId: USUARIO, tenantActivo: TENANT, estudioRevocado: false, token: "t" } as unknown as SesionResuelta;

const valida = (n: number) => ({ n, fila: {} as never, valida: true });
const invalida = (n: number) => ({ n, fila: {} as never, valida: false });

function armar(o: { nuevo?: boolean; encolar?: () => Promise<void>; eliminar?: () => Promise<void> } = {}) {
  const storage = {
    guardar: vi.fn(async () => undefined),
    eliminar: vi.fn(o.eliminar ?? (async () => undefined)),
  };
  const trabajoId = randomUUID();
  const encolarCon = vi.fn(async (_ctx: unknown, _e: unknown, antes: (tx: unknown) => Promise<void>, despues: (tx: unknown, r: unknown) => Promise<void>) => {
    await o.encolar?.();
    await antes({});
    await despues({}, { nuevo: o.nuevo ?? true, trabajo: { id: trabajoId } });
    return { trabajo: { id: trabajoId } };
  });
  const db = { withTenant: vi.fn(async (_c: unknown, fn: (tx: unknown) => unknown) => fn({})) };
  const s = new ImportarPropuestaComprasService(db as never, { encolarCon } as never, storage as never);
  return { s, storage, encolarCon, trabajoId };
}

const vistaPrevia = (s: ImportarPropuestaComprasService, cuerpo: unknown = CUERPO) =>
  s.vistaPrevia(sesion, ALCANCE, PERMISOS, CLIENTE, PERIODO, cuerpo);
const confirmar = (s: ImportarPropuestaComprasService, cuerpo: unknown = CUERPO) =>
  s.confirmar(sesion, ALCANCE, PERMISOS, CLIENTE.toUpperCase(), PERIODO, cuerpo);

beforeEach(() => {
  vi.mocked(leerArchivoCompras).mockReset().mockReturnValue([valida(2)]);
  leerEstadoPeriodo.mockReset().mockResolvedValue({ estado: "abierto" });
  leerClienteDto.mockReset().mockResolvedValue({ ruc: RUC });
  auditarImportacionCompras.mockReset().mockResolvedValue(undefined);
});

describe("vistaPrevia", () => {
  it("cuenta las filas válidas y las con error (n = línea del archivo) y no escribe nada", async () => {
    vi.mocked(leerArchivoCompras).mockReturnValue([valida(2), invalida(3), valida(4)]);
    const { s, storage, encolarCon } = armar();
    expect(await vistaPrevia(s)).toEqual({
      filas: [
        { n: 2, estado: "valida", motivos: [] },
        { n: 3, estado: "error", motivos: ["fila_invalida"] },
        { n: 4, estado: "valida", motivos: [] },
      ],
      validas: 2,
      conError: 1,
    });
    expect(leerArchivoCompras).toHaveBeenCalledWith(CUERPO, { ruc: RUC, periodo: PERIODO });
    expect(storage.guardar).not.toHaveBeenCalled();
    expect(encolarCon).not.toHaveBeenCalled();
  });

  it("un cuerpo que no es el archivo crudo: archivo_invalido sin llegar al lector", async () => {
    const { s } = armar();
    await expect(vistaPrevia(s, "no son bytes")).rejects.toMatchObject({ codigo: "archivo_invalido" });
    expect(leerArchivoCompras).not.toHaveBeenCalled();
  });

  it("un periodo generado: periodo_generado antes de leer el archivo", async () => {
    leerEstadoPeriodo.mockResolvedValue({ estado: "generado" });
    const { s } = armar();
    await expect(vistaPrevia(s)).rejects.toMatchObject({ codigo: "periodo_generado" });
    expect(leerArchivoCompras).not.toHaveBeenCalled();
  });

  it.each([
    ["respuesta_ajena -> archivo_ajeno", () => new ErrorDatosSire("respuesta_ajena"), "archivo_ajeno"],
    ["fila_invalida -> filas_con_errores", () => new ErrorDatosSire("fila_invalida"), "filas_con_errores"],
    ["columna_no_soportada -> columna_sin_equivalente", () => new ErrorDatosSire("columna_no_soportada"), "columna_sin_equivalente"],
    ["otro detalle de datos (sin_datos) -> archivo_invalido", () => new ErrorDatosSire("sin_datos"), "archivo_invalido"],
    ["encabezado del portal -> columnas_faltantes", () => new ErrorPortalSire("encabezado"), "columnas_faltantes"],
    ["otro error del portal (zip_invalido) -> archivo_invalido", () => new ErrorPortalSire("zip_invalido"), "archivo_invalido"],
    ["archivo demasiado grande -> propuesta_demasiado_grande", () => new ErrorArchivoDemasiadoGrande(), "propuesta_demasiado_grande"],
  ] as const)("el lector rechaza el archivo (%s)", async (_n, error, codigo) => {
    vi.mocked(leerArchivoCompras).mockImplementation(() => {
      throw error();
    });
    const { s } = armar();
    await expect(vistaPrevia(s)).rejects.toMatchObject({ codigo });
  });

  // 060a (T22): el 422 nombra la columna que trae el error del lector, en la vista previa y al confirmar.
  const rechazoDe = async (columna?: string) => {
    vi.mocked(leerArchivoCompras).mockImplementation(() => {
      throw Object.assign(new ErrorDatosSire("columna_no_soportada"), columna === undefined ? {} : { columna });
    });
    const cuerpos: unknown[] = [];
    for (const paso of [vistaPrevia, confirmar]) {
      const e = (await paso(armar().s).catch((x: unknown) => x)) as { cuerpo?: unknown; getStatus?: () => number };
      expect(e.getStatus?.()).toBe(422);
      cuerpos.push(e.cuerpo);
    }
    return cuerpos;
  };

  it.each(["IMB", "Nro Final (Rango)"])("columna sin equivalente «%s»: el cuerpo es el código y la columna", async (columna) => {
    const esperado = { codigo: "columna_sin_equivalente", columna };
    expect(await rechazoDe(columna)).toStrictEqual([esperado, esperado]);
  });

  it("si el error del lector no trae columna, el cuerpo es solo el código", async () => {
    const esperado = { codigo: "columna_sin_equivalente" };
    expect(await rechazoDe()).toStrictEqual([esperado, esperado]);
  });

  it("un error inesperado del lector sale tal cual", async () => {
    const inesperado = new Error("fallo inesperado");
    vi.mocked(leerArchivoCompras).mockImplementation(() => {
      throw inesperado;
    });
    const { s } = armar();
    await expect(vistaPrevia(s)).rejects.toBe(inesperado);
  });
});

describe("confirmar", () => {
  it("archivo válido: lo guarda tal cual bajo importaciones/{estudio}/{cliente}/, encola el trabajo y audita", async () => {
    const { s, storage, encolarCon, trabajoId } = armar();
    expect(await confirmar(s)).toEqual({ trabajoId });
    const objeto = (storage.guardar.mock.calls[0] as unknown[])[0] as string;
    expect(objeto).toMatch(new RegExp(`^importaciones/${TENANT}/${CLIENTE}/[0-9a-f-]{36}$`));
    expect((storage.guardar.mock.calls[0] as unknown[])[1]).toBe(CUERPO);
    expect(encolarCon.mock.calls[0]![1]).toMatchObject({
      tipo: "sire.propuesta.importar",
      clienteId: CLIENTE,
      parametros: { periodo: PERIODO, libro: "compras", objeto },
      prioridad: "interactivo",
      creadoPor: USUARIO,
    });
    expect(auditarImportacionCompras).toHaveBeenCalledExactlyOnceWith(expect.anything(), { clienteId: CLIENTE, periodo: PERIODO, trabajoId });
    expect(storage.eliminar).not.toHaveBeenCalled();
  });

  it("un trabajo que ya existía (no es nuevo): no audita otra vez", async () => {
    const { s } = armar({ nuevo: false });
    await confirmar(s);
    expect(auditarImportacionCompras).not.toHaveBeenCalled();
  });

  it("una fila inválida: filas_con_errores y no se guarda ni se encola nada", async () => {
    vi.mocked(leerArchivoCompras).mockReturnValue([valida(2), invalida(3)]);
    const { s, storage, encolarCon } = armar();
    await expect(confirmar(s)).rejects.toMatchObject({ codigo: "filas_con_errores" });
    expect(storage.guardar).not.toHaveBeenCalled();
    expect(encolarCon).not.toHaveBeenCalled();
  });

  it("un cliente que ya no existe: no_encontrado y no se guarda nada", async () => {
    leerClienteDto.mockResolvedValue(null);
    const { s, storage } = armar();
    await expect(confirmar(s)).rejects.toMatchObject({ codigo: "no_encontrado" });
    expect(storage.guardar).not.toHaveBeenCalled();
  });

  it("falla al encolar: el archivo guardado se borra y el error sale", async () => {
    const caida = new Error("cola caída");
    const { s, storage } = armar({ encolar: () => Promise.reject(caida) });
    await expect(confirmar(s)).rejects.toBe(caida);
    const objeto = (storage.guardar.mock.calls[0] as unknown[])[0];
    expect(storage.eliminar).toHaveBeenCalledExactlyOnceWith(objeto);
  });

  it("falla al encolar y también al borrar el archivo: sale el error de encolar", async () => {
    const caida = new Error("cola caída");
    const { s, storage } = armar({ encolar: () => Promise.reject(caida), eliminar: () => Promise.reject(new Error("storage caído")) });
    await expect(confirmar(s)).rejects.toBe(caida);
    expect(storage.eliminar).toHaveBeenCalledTimes(1);
  });
});
