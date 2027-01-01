// 075 · T13 · ronda adversarial del botón «Abrir en SUNAT» (`sol.buzon.abrir`, D-3; CA-5, CA-6). Mismo armado que
// `abrir-mensaje-075.spec.ts`. Ataques: `lecturaCompleta` inyectada en los parámetros del trabajo, autorización no booleana.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  autorizado: false,
  leido: false,
  leerLectura: vi.fn<(tx: unknown, clienteId: string) => Promise<unknown>>(),
  guardar: vi.fn<(tx: unknown, p: unknown) => Promise<void>>(),
}));
vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  leerLecturaCompleta: h.leerLectura,
  leerMensajeBuzon: vi.fn(async () => ({
    contenidoRuta: null,
    adjuntos: [],
    leidoEnSunat: h.leido,
  })),
  leerIdSunatBuzon: vi.fn(async () => "7000001"),
  estadoCredenciales: vi.fn(async () => [{ id: "cred-1", tipo: "sol" }]),
  guardarContenidoBuzon: h.guardar,
}));

import { abrirMensaje } from "./abrir-mensaje.js";

const CLIENTE = "0190a000-0000-7000-8000-0000000000c1";
const MENSAJE = "0190a000-0000-7000-8000-00000000aaa1";
const ctx = {
  trabajo: {
    id: "j-1",
    tenantId: "0190a000-0000-7000-8000-0000000000e1",
    clienteId: CLIENTE,
    ruc: "20700000002",
    tipo: "sol.buzon.abrir",
    parametros: { mensajeId: MENSAJE },
    intentos: 0,
    creadoPor: "u-1",
  },
  conToken: async <T>(f: (t: string) => Promise<T>) => f("tok"),
};

function armar(soloLeidos: boolean) {
  const descifrarCredencial = vi.fn(async () => ({
    usar: <T>(f: (v: unknown) => T): T =>
      f({ usuario: "USUCANARIO", clave: "clave-canario-075" }),
    destruir: vi.fn(),
  }));
  const solPortal = {
    obtenerMensaje: vi.fn<
      (
        c: unknown,
        idSunat: string,
        o: Record<string, unknown>,
      ) => Promise<unknown>
    >(async (...[, idSunat]) => ({
      idSunat,
      contenido: { formato: "texto" as const, cuerpo: "Contenido" },
      adjuntos: [],
      marcaLeido: !h.leido,
    })),
    cerrarSesion: vi.fn(async () => undefined),
  };
  const storage = {
    guardar: vi.fn(async () => undefined),
    eliminar: vi.fn(async () => undefined),
  };
  const proc = abrirMensaje({
    db: {
      withTenant: async (_c: unknown, f: (tx: unknown) => unknown) => f({}),
    },
    servicio: { descifrarCredencial },
    solPortal,
    storage,
    soloLeidos,
  } as never);
  const opciones = () => solPortal.obtenerMensaje.mock.calls[0]![2];
  return { proc, solPortal, storage, descifrarCredencial, opciones };
}

beforeEach(() => {
  h.autorizado = false;
  h.leido = false;
  h.leerLectura.mockReset();
  h.leerLectura.mockImplementation(async () => ({
    activa: h.autorizado,
    activadaPor: null,
    activadaEn: h.autorizado ? new Date() : null,
  }));
  h.guardar.mockReset();
  h.guardar.mockResolvedValue(undefined);
});


describe("075 ADV · la autorización no viaja en el trabajo ni se acepta si no es el booleano true", () => {
  it("parámetros con lecturaCompleta: true y cliente sin autorización: nada a SUNAT ni descifrado", async () => {
    const a = armar(true);
    const conInyeccion = { ...ctx, trabajo: { ...ctx.trabajo, parametros: { mensajeId: MENSAJE, lecturaCompleta: true } } };
    await expect(a.proc(conInyeccion as never)).rejects.toBeDefined(); // ErrorDatos (parámetros estrictos) o no_leido
    expect(a.descifrarCredencial).not.toHaveBeenCalled();
    expect(a.solPortal.obtenerMensaje).not.toHaveBeenCalled();
  });

  it.each([
    ["texto", "true"],
    ["número", 1],
    ["objeto", {}],
  ])("activa %s con el portal real: no_leido sin descifrar ni portal", async (_n, valor) => {
    h.leerLectura.mockImplementation(async () => ({ activa: valor, activadaPor: null, activadaEn: new Date() }));
    const a = armar(true);
    await expect(a.proc(ctx as never)).rejects.toMatchObject({ detalle: "no_leido" });
    expect(a.descifrarCredencial).not.toHaveBeenCalled();
    expect(a.solPortal.obtenerMensaje).not.toHaveBeenCalled();
  });

  it("ya leído en BD y activa no booleana: se abre como en 046, SIN la opción", async () => {
    h.leido = true;
    h.leerLectura.mockImplementation(async () => ({ activa: "true", activadaPor: null, activadaEn: new Date() }));
    const a = armar(true);
    await a.proc(ctx as never);
    expect(Object.hasOwn(a.opciones(), "lecturaCompleta")).toBe(false);
  });
});
