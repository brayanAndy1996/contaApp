// Spec 046 · T14-2 (decisión del usuario 2026-12-10, opción a): los adjuntos que el portal real da solo como metadatos
// (`descargable: false`) se guardan como `omitido = "no_descargable"` con nombre saneado y tamaño declarado (KB → bytes), sin
// archivo ni pedido de descarga. BD, portal y storage son dobles (esquema de `abrir-mensaje-046-t13.spec.ts`).
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  guardar: vi.fn<(tx: unknown, p: unknown) => Promise<void>>(async () => undefined),
}));
vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  leerLecturaCompleta: vi.fn(async () => ({ activa: false, activadaPor: null, activadaEn: null })), // 075: sin autorización
  leerMensajeBuzon: vi.fn(async () => ({ contenidoRuta: null, adjuntos: [] })),
  leerIdSunatBuzon: vi.fn(async () => "7000020"),
  estadoCredenciales: vi.fn(async () => [{ id: "cred-1", tipo: "sol" }]),
  guardarContenidoBuzon: h.guardar,
}));

import { abrirMensaje } from "./abrir-mensaje.js";

const ctx = {
  trabajo: {
    id: "j-1",
    tenantId: "0190a000-0000-7000-8000-0000000000e1",
    clienteId: "0190a000-0000-7000-8000-0000000000c1",
    ruc: "20700000002",
    tipo: "sol.buzon.abrir",
    parametros: { mensajeId: "0190a000-0000-7000-8000-00000000aaa1" },
    intentos: 0,
    creadoPor: "u-1",
  },
  conToken: async <T>(f: (t: string) => Promise<T>) => f("tok"),
};

function armar(adjuntos: unknown[]) {
  const solPortal = {
    obtenerMensaje: vi.fn(async () => ({
      idSunat: "7000020",
      contenido: { formato: "texto", cuerpo: "Hola" },
      adjuntos,
      marcaLeido: false,
    })),
    cerrarSesion: vi.fn(async () => undefined),
  };
  const st = { guardar: vi.fn(async () => undefined), eliminar: vi.fn(async () => undefined), leer: vi.fn() };
  const proc = abrirMensaje({
    db: { withTenant: async (_c: unknown, f: (tx: unknown) => unknown) => f({}) } as never,
    servicio: { descifrarCredencial: vi.fn(async () => ({ usar: <T>(f: (v: unknown) => T): T => f({ usuario: "U", clave: "C" }), destruir: vi.fn() })) } as never,
    solPortal: solPortal as never,
    storage: st as never,
  });
  return { proc, st };
}

const guardados = () => (h.guardar.mock.calls[0]![1] as { adjuntos: Record<string, unknown>[] }).adjuntos;
const nd = (idSunat: string, nombre: string, tamanoKb: number | null = 1) => ({ idSunat, nombre, descargable: false, tamanoKb });

beforeEach(() => {
  h.guardar.mockReset();
  h.guardar.mockResolvedValue(undefined);
});

describe("046 T14-2 · adjuntos no descargables al abrir", () => {
  it("todos solo de metadatos: se guardan todos, solo el contenido va a storage y el resultado los cuenta como omitidos", async () => {
    const { proc, st } = armar([nd("11", "resolucion.pdf", 120), nd("12", "anexo.zip", null)]);
    const r = await proc(ctx as never);
    expect(r).toEqual({ adjuntos: 0, omitidos: 2, marcoLeido: false });
    expect(st.guardar).toHaveBeenCalledTimes(1);
    expect(st.leer).not.toHaveBeenCalled();
    expect(guardados()).toEqual([
      { idSunat: "11", nombre: "resolucion.pdf", mime: null, tamano: 120 * 1024, sha256: null, ruta: null, omitido: "no_descargable" },
      { idSunat: "12", nombre: "anexo.zip", mime: null, tamano: null, sha256: null, ruta: null, omitido: "no_descargable" },
    ]);
  });

  it("sin numId (id vacío) recibe un id interno por su posición; no se inventa ningún nombre", async () => {
    const { proc } = armar([nd("", "a.pdf"), nd("", "b.pdf"), nd("7", "c.pdf")]);
    await proc(ctx as never);
    expect(guardados().map((a) => [a.idSunat, a.nombre])).toEqual([
      ["sin-id-1", "a.pdf"],
      ["sin-id-2", "b.pdf"],
      ["7", "c.pdf"],
    ]);
  });

  it("el nombre se sanea como en 023 (sin rutas ni invisibles) y el tamaño imposible queda null", async () => {
    const { proc } = armar([nd("1", "carpeta/../evil​.pdf", Number.POSITIVE_INFINITY), nd("2", "x.pdf", -5), nd("3", "y.pdf", 1.5)]);
    await proc(ctx as never);
    const [a, b, c] = guardados();
    expect(a!.nombre).toBe("evil.pdf");
    expect(a!.tamano).toBeNull();
    expect(b!.tamano).toBeNull();
    expect(c!.tamano).toBe(1536);
  });

  it("id repetido: queda uno (el primero); un id con NUL o de más de 64 caracteres se descarta", async () => {
    const { proc } = armar([nd("9", "uno.pdf"), nd("9", "dos.pdf"), nd("a\u0000b", "nul.pdf"), nd("x".repeat(65), "largo.pdf")]);
    const r = await proc(ctx as never);
    expect(guardados().map((a) => a.nombre)).toEqual(["uno.pdf"]);
    expect(r).toEqual({ adjuntos: 0, omitidos: 1, marcoLeido: false });
  });
});
