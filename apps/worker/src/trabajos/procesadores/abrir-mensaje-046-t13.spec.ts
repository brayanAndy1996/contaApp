// Spec 046 · T13: `sol.buzon.abrir` con adjuntos solo de metadatos (`descargable: false`: el portal real no los descarga en
// 046) y con la alerta `marcado_por_sunat` del portal. BD, portal y storage son dobles (esquema de `abrir-mensaje-046.spec.ts`).
import { ErrorPortal } from "@contapp/sunat";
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

function armar(recibido: unknown) {
  const cerrarSesion = vi.fn(async () => undefined);
  const solPortal = {
    obtenerMensaje: vi.fn(async () => {
      if (recibido instanceof Error) throw recibido;
      return recibido;
    }),
    cerrarSesion,
  };
  const st = { guardar: vi.fn(async () => undefined), eliminar: vi.fn(async () => undefined) };
  const proc = abrirMensaje({
    db: { withTenant: async (_c: unknown, f: (tx: unknown) => unknown) => f({}) } as never,
    servicio: { descifrarCredencial: vi.fn(async () => ({ usar: <T>(f: (v: unknown) => T): T => f({ usuario: "U", clave: "C" }), destruir: vi.fn() })) } as never,
    solPortal: solPortal as never,
    storage: st as never,
  });
  return { proc, cerrarSesion, st };
}

beforeEach(() => {
  h.guardar.mockReset();
  h.guardar.mockResolvedValue(undefined);
});

describe("046 T13 · adjuntos solo de metadatos y alerta del portal", () => {
  it("T14-2 (decisión del usuario, opción a): un adjunto descargable: false se guarda como no_descargable (nombre y tamaño declarado, sin archivo)", async () => {
    const { proc, st } = armar({
      idSunat: "7000020",
      contenido: { formato: "html", cuerpo: "<p>Hola</p>" },
      adjuntos: [
        { idSunat: "4321", nombre: "anexo.pdf", descargable: false, tamanoKb: 85 },
        { idSunat: "A1", nombre: "a.pdf", bytes: new Uint8Array(Buffer.from("%PDF-1.4 sintetico")) },
      ],
      marcaLeido: false,
    });
    const r = await proc(ctx as never);
    expect(r).toEqual({ adjuntos: 1, omitidos: 1, marcoLeido: false });
    expect(st.guardar).toHaveBeenCalledTimes(2); // contenido + el adjunto con bytes: el no descargable no escribe nada
    const guardado = h.guardar.mock.calls[0]![1] as { adjuntos: Record<string, unknown>[] };
    expect(guardado.adjuntos.map((a) => a.idSunat)).toEqual(["4321", "A1"]); // en el orden en que llegaron
    expect(guardado.adjuntos[0]).toEqual({
      idSunat: "4321",
      nombre: "anexo.pdf",
      mime: null,
      tamano: 85 * 1024,
      sha256: null,
      ruta: null,
      omitido: "no_descargable",
    });
  });

  it("el portal lanza marcado_por_sunat: el error sigue, nada se guarda y la sesión se cierra", async () => {
    const alerta = new ErrorPortal("marcado_por_sunat" as never);
    const { proc, cerrarSesion, st } = armar(alerta);
    await expect(proc(ctx as never)).rejects.toBe(alerta);
    expect(st.guardar).not.toHaveBeenCalled();
    expect(h.guardar).not.toHaveBeenCalled();
    expect(cerrarSesion).toHaveBeenCalledTimes(1);
  });
});
