// 075 · T13 · ronda adversarial de las aperturas dentro de `sol.buzon.revisar` (A-4, D-4, D-5; CA-4, CA-5). BD, portal y storage son
// dobles; el portal imita la sesión del adaptador real (una por objeto credencial; un error no limpio la cierra).
// Ataques: un mensaje «veneno» (fallo no determinista que se repite) que bloquea el lote para siempre, la autorización no booleana y
// la casilla apagada a mitad del listado.
import { ErrorTransitorio } from "@contapp/sunat";
import { ErrorPortalSol } from "@contapp/sunat-sol";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface Msg {
  id: string;
  idSunat: string;
  fecha: number;
  leido: boolean;
  contenidoRuta: string | null;
  fallida: boolean;
}

const h = vi.hoisted(() => ({
  mensajes: [] as unknown[],
  lectura: (): unknown => ({ activa: true, activadaPor: null, activadaEn: new Date() }),
}));
const lista = (): Msg[] => h.mensajes as Msg[];

vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  estadoCredenciales: vi.fn(async () => [{ id: "cred-1", tipo: "sol" }]),
  leerEstadoBuzon: vi.fn(async () => null),
  relojBdBuzon: vi.fn(async () => new Date()),
  marcarRellenoBuzon: vi.fn(async () => undefined),
  conocidosBuzon: vi.fn(async () => new Map<string, boolean>()),
  actualizarConocidosBuzon: vi.fn(async () => 0),
  insertarMensajeBuzon: vi.fn(async () => null),
  guardarEstadoCapturaBuzon: vi.fn(async () => undefined),
  destinatariosNuevos: vi.fn(async (): Promise<string[]> => []),
  leerLecturaCompleta: vi.fn(async () => h.lectura()),
  candidatosAperturaBuzon: vi.fn(async (_tx: unknown, _c: string, tope: number) =>
    (h.mensajes as Msg[])
      .filter((m) => m.contenidoRuta === null && !m.fallida)
      .sort((a, b) => b.fecha - a.fecha)
      .slice(0, tope)
      .map((m) => ({ id: m.id })),
  ),
  marcarAperturaFallidaBuzon: vi.fn(async (_tx: unknown, id: string) => {
    const m = (h.mensajes as Msg[]).find((x) => x.id === id);
    if (m) m.fallida = true;
  }),
  guardarContenidoBuzon: vi.fn(async (_tx: unknown, p: { mensajeId: string; contenidoRuta: string; marcoLeido: boolean }) => {
    const m = (h.mensajes as Msg[]).find((x) => x.id === p.mensajeId)!;
    m.contenidoRuta = p.contenidoRuta;
    m.leido ||= p.marcoLeido;
  }),
  leerMensajeBuzon: vi.fn(async (_tx: unknown, _c: string, id: string) => {
    const m = (h.mensajes as Msg[]).find((x) => x.id === id);
    return m ? { id, contenidoRuta: m.contenidoRuta, adjuntos: [], leidoEnSunat: m.leido } : null;
  }),
  leerIdSunatBuzon: vi.fn(
    async (_tx: unknown, _c: string, id: string) => (h.mensajes as Msg[]).find((x) => x.id === id)?.idSunat ?? null,
  ),
}));

import { revisarBuzon } from "./revisar-buzon.js";

const CLIENTE = "0190a000-0000-7000-8000-0000000000c1";
const ctx = {
  trabajo: {
    id: "j-075-adv",
    tenantId: "0190a000-0000-7000-8000-0000000000e1",
    clienteId: CLIENTE,
    ruc: "20700000002",
    tipo: "sol.buzon.revisar",
    parametros: {},
    intentos: 0,
    creadoPor: null,
  },
  conToken: async <T>(f: (t: string) => Promise<T>) => f("tok"),
};
const uuid = (i: number): string => `0190a000-0000-7000-8000-${String(i).padStart(12, "0")}`;
const idSunat = (i: number): string => String(7_000_000 + i);

/** `n` mensajes sin contenido, no leídos; el 1 es el más reciente. */
function sembrar(n: number): void {
  h.mensajes = Array.from({ length: n }, (_, k): Msg => ({
    id: uuid(k + 1),
    idSunat: idSunat(k + 1),
    fecha: Date.UTC(2026, 11, 30) - k * 60_000,
    leido: false,
    contenidoRuta: null,
    fallida: false,
  }));
}

function armar(o: { fallaSiempre?: Record<string, () => Error>; paginas?: number; alListar?: (pagina: number) => void } = {}) {
  const abiertas = new Set<unknown>();
  const cuenta = { logins: 0 };
  const entrar = (cred: unknown): void => {
    if (!abiertas.has(cred)) {
      cuenta.logins += 1;
      abiertas.add(cred);
    }
  };
  let pagina = 0;
  const listados: Array<Record<string, unknown>> = [];
  const solPortal = {
    listarMensajes: vi.fn(async (cred: unknown, op: Record<string, unknown>) => {
      entrar(cred);
      pagina += 1;
      listados.push(op);
      o.alListar?.(pagina);
      const total = o.paginas ?? 1;
      if (pagina < total)
        return {
          mensajes: [
            {
              idSunat: String(8_000_000 + pagina),
              asunto: "a",
              remitente: "SUNAT",
              fecha: new Date().toISOString(),
              codigoTipo: null,
              leidoEnSunat: true,
              adjuntos: [],
            },
          ],
          siguiente: `p${pagina + 1}`,
        };
      return { mensajes: [], siguiente: null };
    }),
    obtenerMensaje: vi.fn(async (cred: unknown, id: string, op: { lecturaCompleta?: unknown }) => {
      entrar(cred);
      const falla = o.fallaSiempre?.[id]?.();
      const m = lista().find((x) => x.idSunat === id)!;
      if (!falla && !m.leido && op.lecturaCompleta !== true) throw new ErrorPortalSol("no_leido");
      if (falla) {
        abiertas.delete(cred); // error no limpio: el adaptador cierra su sesión
        throw falla;
      }
      return { idSunat: id, contenido: { formato: "texto", cuerpo: `c-${id}` }, adjuntos: [], marcaLeido: !m.leido };
    }),
    cerrarSesion: vi.fn(async (cred: unknown) => {
      abiertas.delete(cred);
    }),
  };
  const proc = revisarBuzon({
    db: { withTenant: async (_c: unknown, f: (tx: unknown) => unknown) => f({}) },
    servicio: {
      descifrarCredencial: vi.fn(async () => ({
        usar: <T>(f: (v: unknown) => T): T => f({ usuario: "USU", clave: "clave-adv-075" }),
        destruir: vi.fn(),
      })),
    },
    solPortal,
    storage: { guardar: vi.fn(async () => undefined), eliminar: vi.fn(async () => undefined) },
    logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
  } as never);
  return {
    correr: async () => (await proc(ctx as never)) as { aperturas: number; aperturasFallidas: number },
    solPortal,
    cuenta,
    listados,
  };
}

beforeEach(() => {
  h.mensajes = [];
  h.lectura = () => ({ activa: true, activadaPor: null, activadaEn: new Date() });
});

describe("075 ADV · un mensaje «veneno» no debe bloquear para siempre el resto (A-4: «el resto en las revisiones siguientes»)", () => {
  // DEFECTO (media): un fallo NO determinista que se repite en el mismo mensaje (p. ej. su visor da `pantalla_desconocida` o
  // `selector`, o su gendoc agota `timeout` siempre) no marca `apertura_auto_fallida_en` (D-5) y detiene el lote (la sesión se
  // cerró). Como los candidatos van «más recientes primero», ese mensaje encabeza TODAS las revisiones siguientes: ninguno de los
  // demás se abre nunca, y cada revisión gasta su tiempo y un cierre de sesión en el mismo mensaje.
  it.each([
    ["pantalla_desconocida", () => new ErrorPortalSol("pantalla_desconocida")],
    ["selector", () => new ErrorPortalSol("selector")],
    ["transitorio", () => new ErrorTransitorio()],
  ])("el más reciente falla siempre con %s: tras 5 revisiones los otros 4 tienen contenido", async (_n, error) => {
    sembrar(5);
    for (let i = 0; i < 5; i += 1) {
      const a = armar({ fallaSiempre: { [idSunat(1)]: error } });
      await a.correr();
      expect(a.cuenta.logins).toBe(1); // nunca un segundo ingreso dentro de una revisión
    }
    const conContenido = lista().filter((m) => m.contenidoRuta !== null).map((m) => m.idSunat);
    expect(conContenido).toEqual([2, 3, 4, 5].map(idSunat));
  });
});

describe("075 ADV · autorización que no es el booleano true", () => {
  it.each([
    ["texto", { activa: "true" }],
    ["número", { activa: 1 }],
    ["objeto", { activa: {} }],
    ["null (cliente ajeno)", null],
  ])("activa %s: el listado va sin la opción y no se abre nada", async (_n, lectura) => {
    sembrar(3);
    h.lectura = () => lectura;
    const a = armar();
    const r = await a.correr();
    expect(a.listados.every((op) => !Object.hasOwn(op, "lecturaCompleta"))).toBe(true);
    expect(a.solPortal.obtenerMensaje).not.toHaveBeenCalled();
    expect(r).toMatchObject({ aperturas: 0, aperturasFallidas: 0 });
  });
});

describe("075 ADV · casilla apagada a mitad del listado (P-2: el listado de un no autorizado sigue tras la puerta)", () => {
  it("apagada tras la página 1: no se abre nada aunque el listado haya empezado autorizado", async () => {
    sembrar(3);
    let activa = true;
    h.lectura = () => ({ activa, activadaPor: null, activadaEn: activa ? new Date() : null });
    const a = armar({
      paginas: 3,
      alListar: (p) => {
        if (p === 1) activa = false;
      },
    });
    const r = await a.correr();
    expect(a.solPortal.obtenerMensaje).not.toHaveBeenCalled();
    expect(r.aperturas).toBe(0);
  });
});
