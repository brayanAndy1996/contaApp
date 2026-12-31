// Spec 046 · T4 (rojo): `sol.buzon.abrir` con el portal real (plan 046; CA-7, CA-8). BD, portal y storage son dobles (esquema de
// `abrir-mensaje.ramas.spec.ts`). Contrato que fijan estas pruebas para T7:
//  - `solPortal.cerrarSesion?.(cred)` en un `finally`, UNA vez, con el mismo `CredencialSol` que recibió `obtenerMensaje`, después de la lectura
//    del portal: tras un éxito, un error del portal (p. ej. `no_leido`), un fallo de storage y un fallo de BD.
//  - Si no se llega al portal (parámetros inválidos, mensaje inexistente, ya obtenido, sin credencial) no hay sesión: no se llama.
//  - Un fallo de `cerrarSesion` ni cambia un trabajo bueno ni oculta el error original.
import { ErrorCredencial, ErrorDatos, ErrorPortal } from "@contapp/sunat";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  mensaje: null as unknown,
  idSunat: null as string | null,
  tieneCredencial: true,
  guardar: vi.fn<(tx: unknown, p: unknown) => Promise<void>>(async () => undefined),
}));
vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  leerLecturaCompleta: vi.fn(async () => ({ activa: false, activadaPor: null, activadaEn: null })), // 075: sin autorización
  leerMensajeBuzon: vi.fn(async () => h.mensaje),
  leerIdSunatBuzon: vi.fn(async () => h.idSunat),
  estadoCredenciales: vi.fn(async () => (h.tieneCredencial ? [{ id: "cred-1", tipo: "sol" }] : [])),
  guardarContenidoBuzon: h.guardar,
}));

import { abrirMensaje } from "./abrir-mensaje.js";

const CLAVE = "clave-canario-046-no-debe-salir";
const MENSAJE = "0190a000-0000-7000-8000-00000000aaa1";
const VALIDOS = { mensajeId: MENSAJE };
const trabajo = (parametros: unknown) => ({
  id: "j-1",
  tenantId: "0190a000-0000-7000-8000-0000000000e1",
  clienteId: "0190a000-0000-7000-8000-0000000000c1",
  ruc: "20700000002",
  tipo: "sol.buzon.abrir",
  parametros,
  intentos: 0,
  creadoPor: "u-1",
});
const ctx = (parametros: unknown) => ({
  trabajo: trabajo(parametros),
  conToken: async <T>(f: (t: string) => Promise<T>) => f("tok"),
});
const BUENO = { contenido: { formato: "texto", cuerpo: "Hola" }, marcaLeido: false, adjuntos: [] };

function armar(
  recibido: unknown | Error,
  o: { cerrarSesion?: ReturnType<typeof vi.fn> | null; guardarStorage?: ReturnType<typeof vi.fn> } = {},
) {
  const secreto = {
    usar: <T>(f: (v: unknown) => T): T => f({ usuario: "USUCANARIO", clave: CLAVE }),
    destruir: vi.fn(),
  };
  const cerrarSesion = o.cerrarSesion === undefined ? vi.fn(async () => undefined) : o.cerrarSesion;
  const solPortal = {
    obtenerMensaje: vi.fn(async () => {
      if (recibido instanceof Error) throw recibido;
      return recibido;
    }),
    ...(cerrarSesion === null ? {} : { cerrarSesion }),
  };
  const st = { guardar: o.guardarStorage ?? vi.fn(async () => undefined), eliminar: vi.fn(async () => undefined) };
  const proc = abrirMensaje({
    db: { withTenant: async (_c: unknown, f: (tx: unknown) => unknown) => f({}) } as never,
    servicio: { descifrarCredencial: vi.fn(async () => secreto) } as never,
    solPortal: solPortal as never,
    storage: st as never,
  });
  return { proc, solPortal, cerrarSesion, st };
}

beforeEach(() => {
  h.mensaje = { contenidoRuta: null, adjuntos: [] };
  h.idSunat = "M-0001";
  h.tieneCredencial = true;
  h.guardar.mockReset();
  h.guardar.mockResolvedValue(undefined);
});

describe("046 · CA-7 · cerrarSesion en finally", () => {
  it("éxito: una vez, con la misma credencial que obtenerMensaje y después de leer el portal", async () => {
    const { proc, solPortal, cerrarSesion } = armar(BUENO);
    await proc(ctx(VALIDOS) as never);
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
    const cred = (cerrarSesion!.mock.calls[0] as unknown[])[0];
    expect(cred).toMatchObject({ ruc: "20700000002", usuarioSol: "USUCANARIO" });
    expect((solPortal.obtenerMensaje.mock.calls[0] as unknown[])[0]).toBe(cred);
    expect(cerrarSesion!.mock.invocationCallOrder[0]).toBeGreaterThan(solPortal.obtenerMensaje.mock.invocationCallOrder[0]!);
  });

  it("el portal rechaza (ErrorPortal no_leido, sin reintento ni guardado): el error sigue y la sesión se cierra", async () => {
    const noLeido = new ErrorPortal("no_leido" as never);
    const { proc, cerrarSesion, st } = armar(noLeido);
    await expect(proc(ctx(VALIDOS) as never)).rejects.toBe(noLeido);
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
    expect(st.guardar).not.toHaveBeenCalled();
    expect(h.guardar).not.toHaveBeenCalled();
  });

  it("falla el storage: el error sigue y la sesión se cierra una sola vez", async () => {
    const caido = new Error("storage caído");
    const { proc, cerrarSesion } = armar(BUENO, { guardarStorage: vi.fn(async () => Promise.reject(caido)) });
    await expect(proc(ctx(VALIDOS) as never)).rejects.toBe(caido);
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
  });

  it("falla la BD al guardar el contenido: el error sigue y la sesión se cierra", async () => {
    const caida = new Error("BD caída");
    h.guardar.mockRejectedValue(caida);
    const { proc, cerrarSesion } = armar(BUENO);
    await expect(proc(ctx(VALIDOS) as never)).rejects.toBe(caida);
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["parámetros inválidos", () => ({ args: { mensajeId: "no-es-uuid" }, err: ErrorDatos })],
    ["mensaje inexistente", () => ((h.mensaje = null), { args: VALIDOS, err: ErrorDatos })],
    ["mensaje sin id de SUNAT", () => ((h.idSunat = null), { args: VALIDOS, err: ErrorDatos })],
    ["cliente sin credencial SOL", () => ((h.tieneCredencial = false), { args: VALIDOS, err: ErrorCredencial })],
  ])("%s: no se llega al portal y no se llama cerrarSesion", async (_n, preparar) => {
    const { args, err } = preparar();
    const { proc, solPortal, cerrarSesion } = armar(BUENO);
    await expect(proc(ctx(args) as never)).rejects.toBeInstanceOf(err);
    expect(solPortal.obtenerMensaje).not.toHaveBeenCalled();
    expect(cerrarSesion).not.toHaveBeenCalled();
  });

  it("mensaje ya obtenido: termina sin portal y sin cerrar una sesión que nunca se abrió", async () => {
    h.mensaje = { contenidoRuta: "buzon/x.txt", adjuntos: [] };
    const { proc, solPortal, cerrarSesion } = armar(BUENO);
    await proc(ctx(VALIDOS) as never);
    expect(solPortal.obtenerMensaje).not.toHaveBeenCalled();
    expect(cerrarSesion).not.toHaveBeenCalled();
  });

  it("un portal sin cerrarSesion (el mock) funciona como hoy", async () => {
    const { proc } = armar(BUENO, { cerrarSesion: null });
    await expect(proc(ctx(VALIDOS) as never)).resolves.toMatchObject({ adjuntos: 0, marcoLeido: false });
  });

  it("si cerrarSesion falla, un trabajo bueno sigue bueno y sin rastro del secreto", async () => {
    const cerrar = vi.fn(async () => {
      throw new Error(`fallo al salir ${CLAVE}`);
    });
    const { proc } = armar(BUENO, { cerrarSesion: cerrar });
    const r = await proc(ctx(VALIDOS) as never);
    expect(r).toMatchObject({ adjuntos: 0, omitidos: 0, marcoLeido: false });
    expect(JSON.stringify(r)).not.toContain(CLAVE);
    expect(cerrar).toHaveBeenCalledTimes(1);
  });

  it("si cerrarSesion falla, el error original del portal no se pierde", async () => {
    const original = new ErrorPortal("no_leido" as never);
    const cerrar = vi.fn(async () => {
      throw new Error(`fallo al salir ${CLAVE}`);
    });
    const { proc } = armar(original, { cerrarSesion: cerrar });
    await expect(proc(ctx(VALIDOS) as never)).rejects.toBe(original);
    expect(cerrar).toHaveBeenCalledTimes(1);
  });
});
