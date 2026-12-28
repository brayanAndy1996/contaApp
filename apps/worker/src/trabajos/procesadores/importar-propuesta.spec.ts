// Spec 044 · cobertura de ramas de `importar-propuesta.ts` sin BD ni Redis (la lógica feliz y los errores de datos ya los fijan las
// `importar-propuesta*.int.spec.ts`). Aquí, con dobles de storage y de persistidores:
//  - `borrarImportacionDescartada` solo borra para el tipo de importación y un trabajo con cliente.
//  - un libro sin persistidor, y los errores del lector del archivo que el trabajo debe traducir o dejar pasar.
// El lector (`leerArchivoCompras`) es el único colaborador sustituido: delega en el real salvo cuando una prueba le pide lanzar un error.
import { randomUUID } from "node:crypto";
import { ErrorDatosSire, leerArchivoCompras } from "@contapp/sire-archivo";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clasificarFallo } from "../clasificar-fallo.js";
import { ErrorPropuesta } from "../persistidores/errores.js";
import { borrarImportacionDescartada, importarPropuesta } from "./importar-propuesta.js";

vi.mock("@contapp/sire-archivo", async (importOriginal) => {
  const real = await importOriginal<typeof import("@contapp/sire-archivo")>();
  return { ...real, leerArchivoCompras: vi.fn(real.leerArchivoCompras) };
});

const TENANT = randomUUID();
const CLIENTE = randomUUID();
const USUARIO = randomUUID();
const OBJETO = `importaciones/${TENANT}/${CLIENTE}/${randomUUID()}`;
const RUC = "20700000002";
const PERIODO = "202610";

const storage = () => ({
  leer: vi.fn(async () => new Uint8Array([1, 2, 3])),
  eliminar: vi.fn(async () => undefined),
});

const contexto = (extra: Record<string, unknown> = {}) =>
  ({
    trabajo: {
      id: randomUUID(),
      tenantId: TENANT,
      clienteId: CLIENTE,
      ruc: RUC,
      tipo: "sire.propuesta.importar",
      parametros: { periodo: PERIODO, libro: "compras", objeto: OBJETO },
      intentos: 0,
      creadoPor: USUARIO,
      ...extra,
    },
    conToken: () => Promise.reject(new Error("importar no usa el token SIRE")),
  }) as never;

const falla = async (p: Promise<unknown>): Promise<{ detalle?: string }> => {
  try {
    await p;
  } catch (e) {
    return e as { detalle?: string };
  }
  throw new Error("se esperaba que el trabajo fallara");
};

describe("borrarImportacionDescartada", () => {
  const fila = (o: Record<string, unknown> = {}) => ({
    tipo: "sire.propuesta.importar",
    tenantId: TENANT,
    clienteId: CLIENTE as string | null,
    parametros: { objeto: OBJETO } as unknown,
    ...o,
  });

  it("un trabajo de importación del cliente: borra su objeto", async () => {
    const s = storage();
    await borrarImportacionDescartada(s)(fila());
    expect(s.eliminar).toHaveBeenCalledExactlyOnceWith(OBJETO);
  });

  it("otro tipo de trabajo, aunque traiga una ruta de importación: no borra nada", async () => {
    const s = storage();
    await borrarImportacionDescartada(s)(fila({ tipo: "sire.propuesta.descargar" }));
    expect(s.eliminar).not.toHaveBeenCalled();
  });

  it("un trabajo sin cliente: no borra nada", async () => {
    const s = storage();
    await borrarImportacionDescartada(s)(fila({ clienteId: null }));
    expect(s.eliminar).not.toHaveBeenCalled();
  });

  it("parámetros nulos o con una ruta de otro cliente: no borra nada", async () => {
    const s = storage();
    await borrarImportacionDescartada(s)(fila({ parametros: null }));
    await borrarImportacionDescartada(s)(fila({ parametros: { objeto: `importaciones/${TENANT}/${randomUUID()}/${randomUUID()}` } }));
    expect(s.eliminar).not.toHaveBeenCalled();
  });
});

describe("importarPropuesta · errores que no necesitan BD", () => {
  beforeEach(() => {
    vi.mocked(leerArchivoCompras).mockClear();
  });

  it("un libro sin persistidor: libro_no_soportado, sin leer el objeto y con el objeto borrado (error de datos)", async () => {
    const s = storage();
    const proc = importarPropuesta({ db: {} as never, storage: s, persistidores: {} as never });
    const e = await falla(proc(contexto()));
    expect(e).toBeInstanceOf(ErrorPropuesta);
    expect(e.detalle).toBe("libro_no_soportado");
    expect(s.leer).not.toHaveBeenCalled();
    expect(s.eliminar).toHaveBeenCalledExactlyOnceWith(OBJETO);
  });

  it("un error de datos del lector que la importación no distingue (p. ej. sin_datos): archivo_invalido y objeto borrado", async () => {
    vi.mocked(leerArchivoCompras).mockImplementationOnce(() => {
      throw new ErrorDatosSire("sin_datos");
    });
    const s = storage();
    const proc = importarPropuesta({ db: {} as never, storage: s, persistidores: { compras: {} } as never });
    const e = await falla(proc(contexto()));
    expect(e).toBeInstanceOf(ErrorPropuesta);
    expect(e.detalle).toBe("archivo_invalido");
    expect(s.eliminar).toHaveBeenCalledExactlyOnceWith(OBJETO);
  });

  it("un error inesperado del lector sale tal cual (no se disfraza de error del archivo)", async () => {
    const inesperado = new Error("fallo inesperado");
    vi.mocked(leerArchivoCompras).mockImplementationOnce(() => {
      throw inesperado;
    });
    const proc = importarPropuesta({ db: {} as never, storage: storage(), persistidores: { compras: {} } as never });
    expect(await falla(proc(contexto()))).toBe(inesperado);
  });

  it("sin usuario que confirmó: usuario_requerido y no lee el objeto", async () => {
    const s = storage();
    const proc = importarPropuesta({ db: {} as never, storage: s, persistidores: { compras: {} } as never });
    const e = await falla(proc(contexto({ creadoPor: null })));
    expect(e.detalle).toBe("usuario_requerido");
    expect(s.leer).not.toHaveBeenCalled();
  });
});

// Spec 060a (R-9): al importar, el rango termina con el mismo motivo que al descargar. El lector de compras no lo lanza hoy (compras no
// cambia en la 060a), así que se le pide al doble.
describe("importarPropuesta · comprobantes por rango (060a)", () => {
  it("el error del lector se clasifica como «rango» y el objeto se borra (es definitivo)", async () => {
    vi.mocked(leerArchivoCompras).mockImplementationOnce(() => {
      throw new ErrorDatosSire("rango_no_soportado");
    });
    const s = storage();
    const proc = importarPropuesta({ db: {} as never, storage: s, persistidores: { compras: {} } as never });
    const e = await falla(proc(contexto()));
    expect(clasificarFallo(e)).toBe("rango");
    expect(s.eliminar).toHaveBeenCalledExactlyOnceWith(OBJETO);
  });
});
