// Spec 046 · T4 (rojo): `sol.buzon.revisar` con el portal real (plan 046, «Archivos» y «Decisiones»; CA-7, CA-11). BD y portal son dobles
// (mismo esquema que `revisar-buzon.ramas.spec.ts`). Contrato que fijan estas pruebas para T7:
//  - `solPortal.cerrarSesion?.(cred)` se llama en un `finally`, UNA vez por trabajo, con el MISMO objeto `CredencialSol` que recibieron todas las
//    llamadas a `listarMensajes` (la sesión del portal se guarda por ese objeto), después de la última lectura del portal: tras un éxito, un
//    error del portal, un fallo de la BD y una cancelación. Sin credencial o con parámetros inválidos no hay sesión que cerrar: no se llama.
//  - `cerrarSesion` es opcional (el mock no lo implementa). Su propio fallo no cambia el resultado de un trabajo bueno ni oculta el error
//    original de uno malo, y nada del error ni del secreto sale de ahí.
//  - Cada mensaje nuevo se guarda con `numeroDocumento` = `extraerNumeroDocumento(asunto)` (dominio) o `null`.
import { ErrorCredencial, ErrorDatos, ErrorTransitorio } from "@contapp/sunat";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  estado: null as unknown,
  tieneCredencial: true,
  insertar: vi.fn<(tx: unknown, m: unknown) => Promise<unknown>>(async () => ({ id: "m-1" })),
  guardarEstado: vi.fn<(tx: unknown, c: string, e: unknown) => Promise<void>>(async () => undefined),
}));
vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  leerLecturaCompleta: vi.fn(async () => ({ activa: false, activadaPor: null, activadaEn: null })), // 075: sin autorización
  estadoCredenciales: vi.fn(async () => (h.tieneCredencial ? [{ id: "cred-1", tipo: "sol" }] : [])),
  leerEstadoBuzon: vi.fn(async () => h.estado),
  relojBdBuzon: vi.fn(async () => new Date()),
  marcarRellenoBuzon: vi.fn(async () => undefined),
  conocidosBuzon: vi.fn(async () => new Map<string, boolean>()),
  actualizarConocidosBuzon: vi.fn(async () => 0),
  insertarMensajeBuzon: h.insertar,
  guardarEstadoCapturaBuzon: h.guardarEstado,
  destinatariosNuevos: vi.fn(async (): Promise<string[]> => []),
}));

import { revisarBuzon } from "./revisar-buzon.js";

const CLAVE = "clave-canario-046-no-debe-salir";
const trabajo = (parametros: unknown) => ({
  id: "j-1",
  tenantId: "0190a000-0000-7000-8000-0000000000e1",
  clienteId: "0190a000-0000-7000-8000-0000000000c1",
  ruc: "20700000002",
  tipo: "sol.buzon.revisar",
  parametros,
  intentos: 0,
  creadoPor: null,
});
const ctx = (parametros: unknown) => ({
  trabajo: trabajo(parametros),
  conToken: async <T>(f: (t: string) => Promise<T>) => f("tok"),
});
const msg = (idSunat: string, o: Record<string, unknown> = {}) => ({
  idSunat,
  asunto: "Aviso general",
  remitente: "SUNAT",
  fecha: new Date().toISOString(),
  codigoTipo: null,
  leidoEnSunat: false,
  adjuntos: [],
  ...o,
});

type Pagina = unknown | Error;
function armar(paginas: Pagina[], opciones: { cerrarSesion?: ReturnType<typeof vi.fn> | null } = {}) {
  const secreto = {
    usar: <T>(f: (v: unknown) => T): T => f({ usuario: "USUCANARIO", clave: CLAVE }),
    destruir: vi.fn(),
  };
  let n = 0;
  const cerrarSesion = opciones.cerrarSesion === undefined ? vi.fn(async () => undefined) : opciones.cerrarSesion;
  const solPortal = {
    listarMensajes: vi.fn(async () => {
      const p = paginas[Math.min(n++, paginas.length - 1)];
      if (p instanceof Error) throw p;
      return p;
    }),
    obtenerMensaje: vi.fn(),
    ...(cerrarSesion === null ? {} : { cerrarSesion }),
  };
  const proc = revisarBuzon({
    db: { withTenant: async (_c: unknown, f: (tx: unknown) => unknown) => f({}) } as never,
    servicio: { descifrarCredencial: vi.fn(async () => secreto) } as never,
    solPortal: solPortal as never,
  });
  return { proc, solPortal, cerrarSesion };
}

beforeEach(() => {
  h.estado = null;
  h.tieneCredencial = true;
  h.insertar.mockReset();
  h.insertar.mockResolvedValue({ id: "m-1" });
  h.guardarEstado.mockReset();
  h.guardarEstado.mockResolvedValue(undefined);
});

const orden = (f: ReturnType<typeof vi.fn>, i: number): number => f.mock.invocationCallOrder[i]!;

describe("046 · CA-7 · cerrarSesion en finally", () => {
  it("éxito de varias páginas: una sola vez, con la misma credencial de todas las lecturas y después de la última", async () => {
    const { proc, solPortal, cerrarSesion } = armar([
      { mensajes: [msg("m1")], siguiente: "p2" },
      { mensajes: [msg("m2")], siguiente: "p3" },
      { mensajes: [msg("m3")], siguiente: null },
    ]);
    await proc(ctx({}) as never);
    expect(solPortal.listarMensajes).toHaveBeenCalledTimes(3);
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
    const cred = (cerrarSesion!.mock.calls[0] as unknown[])[0];
    expect(cred).toMatchObject({ ruc: "20700000002", usuarioSol: "USUCANARIO" });
    for (const c of solPortal.listarMensajes.mock.calls) expect((c as unknown[])[0]).toBe(cred);
    expect(orden(cerrarSesion!, 0)).toBeGreaterThan(orden(solPortal.listarMensajes, 2));
  });

  it("buzón vacío: también se cierra la sesión", async () => {
    const { proc, cerrarSesion } = armar([{ mensajes: [], siguiente: null }]);
    await proc(ctx({}) as never);
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
  });

  it("el portal falla en la primera página: el error sigue tal cual y la sesión se cierra", async () => {
    const falla = new ErrorTransitorio();
    const { proc, cerrarSesion } = armar([falla]);
    await expect(proc(ctx({}) as never)).rejects.toBe(falla);
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
  });

  it("el portal falla a mitad: el cursor pendiente se guarda y la sesión se cierra", async () => {
    const falla = new ErrorTransitorio();
    const { proc, cerrarSesion } = armar([{ mensajes: [msg("m1")], siguiente: "p2" }, falla]);
    await expect(proc(ctx({}) as never)).rejects.toBe(falla);
    expect(h.guardarEstado).toHaveBeenCalled();
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
  });

  it("la BD falla al guardar un mensaje: el error sigue y la sesión se cierra", async () => {
    const caida = new Error("BD caída");
    h.insertar.mockRejectedValue(caida);
    const { proc, cerrarSesion } = armar([{ mensajes: [msg("m1")], siguiente: null }]);
    await expect(proc(ctx({}) as never)).rejects.toBe(caida);
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
  });

  it("cancelación (rechazo con AbortError) en medio de la lectura: la sesión se cierra", async () => {
    const abortado = Object.assign(new Error("abortado"), { name: "AbortError" });
    const { proc, cerrarSesion } = armar([{ mensajes: [msg("m1")], siguiente: "p2" }, abortado]);
    await expect(proc(ctx({}) as never)).rejects.toBe(abortado);
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
  });

  it("sin credencial SOL (ErrorCredencial) o con parámetros inválidos no hay sesión: no se llama", async () => {
    h.tieneCredencial = false;
    const a = armar([{ mensajes: [], siguiente: null }]);
    await expect(a.proc(ctx({}) as never)).rejects.toBeInstanceOf(ErrorCredencial);
    expect(a.cerrarSesion).not.toHaveBeenCalled();
    expect(a.solPortal.listarMensajes).not.toHaveBeenCalled();
    h.tieneCredencial = true;
    const b = armar([{ mensajes: [], siguiente: null }]);
    await expect(b.proc(ctx("texto") as never)).rejects.toBeInstanceOf(ErrorDatos);
    expect(b.cerrarSesion).not.toHaveBeenCalled();
  });

  it("un portal sin cerrarSesion (el mock) funciona como hoy", async () => {
    const { proc } = armar([{ mensajes: [msg("m1")], siguiente: null }], { cerrarSesion: null });
    await expect(proc(ctx({}) as never)).resolves.toMatchObject({ nuevos: 1 });
  });

  it("si cerrarSesion falla, un trabajo bueno sigue bueno y sin rastro del secreto", async () => {
    const cerrar = vi.fn(async () => {
      throw new Error(`fallo al salir ${CLAVE}`);
    });
    const { proc } = armar([{ mensajes: [msg("m1")], siguiente: null }], { cerrarSesion: cerrar });
    const r = await proc(ctx({}) as never);
    expect(r).toMatchObject({ nuevos: 1, pendientes: false });
    expect(JSON.stringify(r)).not.toContain(CLAVE);
    expect(cerrar).toHaveBeenCalledTimes(1);
  });

  it("si cerrarSesion falla, el error original del portal no se pierde", async () => {
    const original = new ErrorTransitorio();
    const cerrar = vi.fn(async () => {
      throw new Error(`fallo al salir ${CLAVE}`);
    });
    const { proc } = armar([original], { cerrarSesion: cerrar });
    await expect(proc(ctx({}) as never)).rejects.toBe(original);
    expect(cerrar).toHaveBeenCalledTimes(1);
  });

  it("la credencial que recibe cerrarSesion no se copia a resultado ni a errores", async () => {
    const { proc } = armar([{ mensajes: [msg("m1")], siguiente: null }]);
    const r = await proc(ctx({}) as never);
    expect(JSON.stringify(r)).not.toContain(CLAVE);
  });
});

describe("046 · CA-11 · numeroDocumento al guardar", () => {
  const guardado = (id: string) =>
    h.insertar.mock.calls.map((c) => c[1] as { idSunat: string; numeroDocumento?: string | null }).find((m) => m.idSunat === id);

  it("el número sale del asunto; sin número, null (la clave existe)", async () => {
    const { proc } = armar([
      {
        mensajes: [
          msg("m1", { asunto: "Resolución de Multa N° 0001-2026" }),
          msg("m2", { asunto: "Aviso general" }),
        ],
        siguiente: null,
      },
    ]);
    await proc(ctx({}) as never);
    expect(guardado("m1")).toHaveProperty("numeroDocumento", "0001-2026");
    expect(guardado("m2")).toHaveProperty("numeroDocumento", null);
  });
});

describe("046 T14-2 · adjuntos declarados del listado", () => {
  const guardado = (id: string) =>
    h.insertar.mock.calls.map((c) => c[1] as { idSunat: string; adjuntosDeclarados: number }).find((m) => m.idSunat === id);

  it("el conteo declarado por el portal (sin nombres) se guarda; sin él, vale el número de adjuntos con nombre", async () => {
    const { proc } = armar([
      {
        mensajes: [
          msg("m1", { adjuntos: [], adjuntosDeclarados: 2 }),
          msg("m2", { adjuntos: [{ idSunat: "A1", nombre: "a.pdf" }] }),
          msg("m3", { adjuntos: [] }),
        ],
        siguiente: null,
      },
    ]);
    await proc(ctx({}) as never);
    expect(guardado("m1")).toHaveProperty("adjuntosDeclarados", 2);
    expect(guardado("m2")).toHaveProperty("adjuntosDeclarados", 1);
    expect(guardado("m3")).toHaveProperty("adjuntosDeclarados", 0);
  });

  it("un conteo imposible (negativo, no entero o fuera de smallint) no se guarda: queda el de los nombres", async () => {
    const { proc } = armar([
      {
        mensajes: [
          msg("m1", { adjuntosDeclarados: -1 }),
          msg("m2", { adjuntosDeclarados: 1.5 }),
          msg("m3", { adjuntosDeclarados: 40_000, adjuntos: [{ idSunat: "A1", nombre: "a.pdf" }] }),
        ],
        siguiente: null,
      },
    ]);
    await proc(ctx({}) as never);
    expect(guardado("m1")).toHaveProperty("adjuntosDeclarados", 0);
    expect(guardado("m2")).toHaveProperty("adjuntosDeclarados", 0);
    expect(guardado("m3")).toHaveProperty("adjuntosDeclarados", 1);
  });
});
