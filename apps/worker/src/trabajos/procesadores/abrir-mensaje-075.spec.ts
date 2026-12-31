// Spec 075 · T4 (rojo): botón «Abrir en SUNAT» (`sol.buzon.abrir`) con la autorización de lectura completa del cliente (plan 075, D-3;
// CA-5, CA-6). BD, portal y storage son dobles. Contrato que fijan estas pruebas para T7/T9:
//  - `leerLecturaCompleta(tx, clienteId)` (`@contapp/db`, contrato de T2: `{ activa, activadaPor, activadaEn } | null`), leída AL EJECUTAR.
//  - `abrirMensaje` gana la dep `soloLeidos?: boolean` (`true` con `SOL_PORTAL=playwright`).
//  - `soloLeidos` + mensaje no leído en BD (`leidoEnSunat: false`) + sin autorización ⇒ `ErrorPortalSol("no_leido")` antes de descifrar.
//  - `lecturaCompleta: true` va a `obtenerMensaje` solo si el cliente está autorizado; si no, la opción no se manda.
import { ErrorPortal } from "@contapp/sunat";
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

describe("075 · CA-5 · la autorización se lee al ejecutar", () => {
  it("casilla apagada después de encolar: no_leido sin descifrar, sin portal y sin escribir nada", async () => {
    h.autorizado = true; // así estaba al encolar
    const a = armar(true);
    h.autorizado = false; // se desactiva antes de ejecutar
    const error = await a.proc(ctx as never).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ErrorPortal);
    expect(error).toMatchObject({ detalle: "no_leido" });
    expect(h.leerLectura).toHaveBeenCalledWith(expect.anything(), CLIENTE);
    expect(a.descifrarCredencial).not.toHaveBeenCalled();
    expect(a.solPortal.obtenerMensaje).not.toHaveBeenCalled();
    expect(a.solPortal.cerrarSesion).not.toHaveBeenCalled();
    expect(a.storage.guardar).not.toHaveBeenCalled();
    expect(h.guardar).not.toHaveBeenCalled();
  });

  it("autorizado: el no leído se abre con lecturaCompleta: true y queda leído en SUNAT", async () => {
    h.autorizado = true;
    const a = armar(true);
    const r = await a.proc(ctx as never);
    expect(h.leerLectura).toHaveBeenCalledWith(expect.anything(), CLIENTE);
    expect(a.opciones()).toMatchObject({ lecturaCompleta: true });
    expect(h.guardar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ mensajeId: MENSAJE, marcoLeido: true }),
    );
    expect(r).toMatchObject({ marcoLeido: true });
    expect(a.solPortal.cerrarSesion).toHaveBeenCalledTimes(1);
  });

  it("autorizado y ya leído: también manda la autorización vigente", async () => {
    h.autorizado = true;
    h.leido = true;
    const a = armar(true);
    await a.proc(ctx as never);
    expect(a.opciones()).toMatchObject({ lecturaCompleta: true });
  });

  it("sin autorización y ya leído: se abre como en 046, sin la opción", async () => {
    h.leido = true;
    const a = armar(true);
    await a.proc(ctx as never);
    expect(h.leerLectura).toHaveBeenCalled();
    expect(a.opciones()).not.toHaveProperty("lecturaCompleta");
  });

  it("portal simulado (soloLeidos false) sin autorización: el no leído se abre como hoy, sin la opción", async () => {
    const a = armar(false);
    await a.proc(ctx as never);
    expect(h.leerLectura).toHaveBeenCalled();
    expect(a.solPortal.obtenerMensaje).toHaveBeenCalledTimes(1);
    expect(a.opciones()).not.toHaveProperty("lecturaCompleta");
  });
});
