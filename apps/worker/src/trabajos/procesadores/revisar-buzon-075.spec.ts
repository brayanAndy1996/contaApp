// Spec 075 · T4 (rojo): aperturas automáticas dentro de `sol.buzon.revisar` (plan 075, D-4, D-5; CA-1, CA-4, CA-9). BD, portal y storage
// son dobles; el portal imita la sesión del adaptador real (una por objeto credencial; un error no limpio la cierra y la llamada
// siguiente haría otro login). Contrato que fijan estas pruebas para T7/T9:
//  - `@contapp/db` (contrato de T2): `leerLecturaCompleta(tx, clienteId): { activa, … } | null`, `candidatosAperturaBuzon(tx, clienteId,
//    tope): { id }[]` (sin contenido y sin fallo, más recientes primero; el id de SUNAT sale de `leerIdSunatBuzon`) y
//    `marcarAperturaFallidaBuzon(tx, mensajeId)`.
//  - `@contapp/domain`: `TOPE_APERTURAS_REVISION = 10` y `MS_APERTURAS_REVISION` (ms).
//  - `resultado` suma `aperturas` (guardadas) y `aperturasFallidas`. `revisarBuzon` gana las deps `storage` y `logger` (`LoggerTrabajos`).
import * as dominio from "@contapp/domain";
import { ErrorCredencial, ErrorDatos, ErrorTransitorio } from "@contapp/sunat";
import { ErrorMarcadoSol, ErrorPortalSol, MS_INACTIVIDAD_SESION_SOL } from "@contapp/sunat-sol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  autorizado: (): boolean => false,
  /** Orden global de hechos (para «el estado se guarda antes de abrir»). */
  hechos: [] as string[],
  leerLectura: vi.fn<(tx: unknown, clienteId: string) => Promise<unknown>>(),
  candidatos:
    vi.fn<
      (
        tx: unknown,
        clienteId: string,
        tope: number,
      ) => Promise<{ id: string }[]>
    >(),
  marcarFallida: vi.fn<(tx: unknown, mensajeId: string) => Promise<void>>(),
  guardarContenido:
    vi.fn<(tx: unknown, p: Record<string, unknown>) => Promise<void>>(),
  guardarEstado: vi.fn<(tx: unknown, c: string, e: unknown) => Promise<void>>(),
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
  guardarEstadoCapturaBuzon: h.guardarEstado,
  destinatariosNuevos: vi.fn(async (): Promise<string[]> => []),
  leerLecturaCompleta: h.leerLectura,
  candidatosAperturaBuzon: h.candidatos,
  marcarAperturaFallidaBuzon: h.marcarFallida,
  guardarContenidoBuzon: h.guardarContenido,
  leerMensajeBuzon: vi.fn(async (_tx: unknown, _c: string, id: string) => {
    const m = (h.mensajes as Msg[]).find((x) => x.id === id);
    return m
      ? {
          id,
          contenidoRuta: m.contenidoRuta,
          adjuntos: [],
          leidoEnSunat: m.leido,
        }
      : null;
  }),
  leerIdSunatBuzon: vi.fn(
    async (_tx: unknown, _c: string, id: string) =>
      (h.mensajes as Msg[]).find((x) => x.id === id)?.idSunat ?? null,
  ),
}));

import { revisarBuzon } from "./revisar-buzon.js";

const CLAVE = "clave-canario-075-no-debe-salir";
const CONTENIDO = "contenido-canario-075";
const ASUNTO = "asunto-canario-075";
const CLIENTE = "0190a000-0000-7000-8000-0000000000c1";
const ctx = {
  trabajo: {
    id: "j-075",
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

const uuid = (i: number): string =>
  `0190a000-0000-7000-8000-${String(i).padStart(12, "0")}`;
const idSunat = (i: number): string => String(7_000_000 + i);
/** `n` mensajes sin contenido; el 1 es el más reciente. Los impares, no leídos. */
function sembrar(n: number): void {
  h.mensajes = Array.from({ length: n }, (_, k): Msg => ({
    id: uuid(k + 1),
    idSunat: idSunat(k + 1),
    fecha: Date.UTC(2026, 11, 30) - k * 60_000,
    leido: (k + 1) % 2 === 0,
    contenidoRuta: null,
    fallida: false,
  })).reverse(); // el orden lo pone la consulta de candidatos, no el de inserción
}

type OpcionesObtener = {
  maxBytesAdjunto: number;
  maxBytesMensaje: number;
  lecturaCompleta?: true;
};

interface OpcionesArmar {
  /** Error que lanza `obtenerMensaje` para cada `idSunat`. */
  fallos?: Record<string, Error>;
  /** Error de `listarMensajes` en la página dada (1 = la primera). */
  listar?: { paginas: number; errorEn: number; error: Error };
  alObtener?: (idSunat: string) => void;
  mensajeSol?: (idSunat: string) => Record<string, unknown>;
  /** Número del `storage.guardar` que falla. */
  storageFallaEn?: number;
}

function armar(o: OpcionesArmar = {}) {
  const abiertas = new Set<unknown>();
  const cuenta = { logins: 0, salidas: 0, tx: 0, guardados: 0 };
  const txEnPortal: number[] = [];
  const txEnStorage: number[] = [];
  const contextos: unknown[] = [];
  const credenciales: unknown[] = [];
  const entrar = (cred: unknown): void => {
    credenciales.push(cred);
    txEnPortal.push(cuenta.tx);
    if (!abiertas.has(cred)) {
      cuenta.logins += 1;
      abiertas.add(cred);
    }
  };
  let paginas = 0;
  const solPortal = {
    listarMensajes: vi.fn<
      (cred: unknown, o: Record<string, unknown>) => Promise<unknown>
    >(async (cred) => {
      entrar(cred);
      paginas += 1;
      if (o.listar && paginas === o.listar.errorEn) throw o.listar.error;
      if (o.listar && paginas < o.listar.paginas)
        return {
          mensajes: [
            {
              idSunat: "1",
              asunto: ASUNTO,
              remitente: "SUNAT",
              fecha: new Date().toISOString(),
              codigoTipo: null,
              leidoEnSunat: true,
              adjuntos: [],
            },
          ],
          siguiente: `p${paginas + 1}`,
        };
      return { mensajes: [], siguiente: null };
    }),
    obtenerMensaje: vi.fn(
      async (cred: unknown, id: string, op: OpcionesObtener) => {
        entrar(cred);
        h.hechos.push(`obtener:${id}`);
        o.alObtener?.(id);
        const m = lista().find((x) => x.idSunat === id)!;
        const falla =
          o.fallos?.[id] ??
          (!m.leido && op.lecturaCompleta !== true
            ? new ErrorPortalSol("no_leido")
            : undefined);
        if (falla) {
          // Como el adaptador real: solo `ErrorDatos` y `no_leido` dejan viva la sesión.
          const limpio =
            falla instanceof ErrorDatos ||
            (falla instanceof ErrorPortalSol && falla.detalle === "no_leido");
          if (!limpio && abiertas.delete(cred)) cuenta.salidas += 1;
          throw falla;
        }
        return {
          idSunat: id,
          contenido: { formato: "texto", cuerpo: `${CONTENIDO}-${id}` },
          adjuntos: [],
          marcaLeido: !m.leido,
          ...o.mensajeSol?.(id),
        };
      },
    ),
    cerrarSesion: vi.fn(async (cred: unknown) => {
      h.hechos.push("salir");
      if (abiertas.delete(cred)) cuenta.salidas += 1;
    }),
  };
  const descifrarCredencial = vi.fn(async () => ({
    usar: <T>(f: (v: unknown) => T): T =>
      f({ usuario: "USUCANARIO", clave: CLAVE }),
    destruir: vi.fn(),
  }));
  const storage = {
    guardar: vi.fn<(ruta: string, bytes: Uint8Array) => Promise<void>>(
      async () => {
        txEnStorage.push(cuenta.tx);
        cuenta.guardados += 1;
        if (cuenta.guardados === o.storageFallaEn)
          throw new Error(`disco lleno ${CONTENIDO}`);
      },
    ),
    eliminar: vi.fn(async () => undefined),
  };
  const eventos: unknown[] = [];
  const logger = {
    debug: (e: unknown) => eventos.push(e),
    info: (e: unknown) => eventos.push(e),
    warn: (e: unknown) => eventos.push(e),
    error: (e: unknown) => eventos.push(e),
  };
  const proc = revisarBuzon({
    db: {
      withTenant: async (c: unknown, f: (tx: unknown) => unknown) => {
        cuenta.tx += 1;
        contextos.push(c);
        try {
          return await f({});
        } finally {
          cuenta.tx -= 1;
        }
      },
    },
    servicio: { descifrarCredencial },
    solPortal,
    storage,
    logger,
  } as never);
  const correr = async () =>
    (await proc(ctx as never)) as {
      aperturas?: number;
      aperturasFallidas?: number;
      pendientes: boolean;
    };
  const abiertos = () => solPortal.obtenerMensaje.mock.calls.map((c) => c[1]);
  return {
    correr,
    solPortal,
    storage,
    descifrarCredencial,
    cuenta,
    txEnPortal,
    txEnStorage,
    contextos,
    credenciales,
    eventos,
    abiertos,
  };
}

beforeEach(() => {
  h.mensajes = [];
  h.hechos = [];
  h.autorizado = () => true;
  h.leerLectura.mockReset();
  h.leerLectura.mockImplementation(async () => {
    const activa = h.autorizado();
    return {
      activa,
      activadaPor: null,
      activadaEn: activa ? new Date() : null,
    };
  });
  h.candidatos.mockReset();
  h.candidatos.mockImplementation(async (_tx, _c, tope) =>
    lista()
      .filter((m) => m.contenidoRuta === null && !m.fallida)
      .sort((a, b) => b.fecha - a.fecha)
      .slice(0, tope)
      .map((m) => ({ id: m.id })),
  );
  h.marcarFallida.mockReset();
  h.marcarFallida.mockImplementation(async (_tx, id) => {
    const m = lista().find((x) => x.id === id);
    if (m) m.fallida = true;
  });
  h.guardarContenido.mockReset();
  h.guardarContenido.mockImplementation(async (_tx, p) => {
    const m = lista().find((x) => x.id === p.mensajeId)!;
    m.contenidoRuta = p.contenidoRuta as string;
    m.leido ||= p.marcoLeido as boolean;
  });
  h.guardarEstado.mockReset();
  h.guardarEstado.mockImplementation(async () => {
    h.hechos.push("estado");
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const rango = (n: number): string[] =>
  Array.from({ length: n }, (_, k) => idSunat(k + 1));

describe("075 · CA-4 · revisión autorizada", () => {
  it("el dominio fija el tope de aperturas (10) y el límite de tiempo del lote", () => {
    const d = dominio as unknown as Record<string, unknown>;
    expect(d.TOPE_APERTURAS_REVISION).toBe(10);
    expect(d.MS_APERTURAS_REVISION).toBeGreaterThan(0);
  });

  it("abre como mucho 10, las más recientes primero, leídas y no leídas, y cada una queda con contenido y leída", async () => {
    sembrar(12);
    const a = armar();
    const r = await a.correr();
    expect(h.candidatos).toHaveBeenCalledWith(expect.anything(), CLIENTE, 10);
    expect(a.abiertos()).toEqual(rango(10));
    for (const c of a.solPortal.obtenerMensaje.mock.calls)
      expect(c[2]).toEqual({
        maxBytesAdjunto: dominio.TOPE_ADJUNTO_BYTES,
        maxBytesMensaje: dominio.TOPE_MENSAJE_BYTES,
        lecturaCompleta: true,
      });
    const porFecha = [...lista()].sort((x, y) => y.fecha - x.fecha);
    for (const m of porFecha.slice(0, 10)) {
      expect(m.contenidoRuta).not.toBeNull();
      expect(m.leido).toBe(true);
    }
    for (const m of porFecha.slice(10)) expect(m.contenidoRuta).toBeNull();
    // El 1 no estaba leído (queda «Leído en SUNAT»); el 2 ya lo estaba.
    expect(h.guardarContenido.mock.calls[0]![1]).toMatchObject({
      clienteId: CLIENTE,
      mensajeId: uuid(1),
      marcoLeido: true,
    });
    expect(h.guardarContenido.mock.calls[1]![1]).toMatchObject({
      mensajeId: uuid(2),
      marcoLeido: false,
    });
    expect(r).toMatchObject({
      aperturas: 10,
      aperturasFallidas: 0,
      pendientes: false,
    });
  });

  it("un solo descifrado, un solo ingreso y un solo «Salir», con la misma credencial y después de la última apertura", async () => {
    sembrar(3);
    const a = armar();
    await a.correr();
    expect(a.descifrarCredencial).toHaveBeenCalledTimes(1);
    expect(a.cuenta).toMatchObject({ logins: 1, salidas: 1 });
    expect(a.solPortal.cerrarSesion).toHaveBeenCalledTimes(1);
    for (const c of a.credenciales) expect(c).toBe(a.credenciales[0]);
    expect((a.solPortal.cerrarSesion.mock.calls[0] as unknown[])[0]).toBe(
      a.credenciales[0],
    );
    expect(h.hechos).toEqual([
      "estado",
      ...rango(3).map((i) => `obtener:${i}`),
      "salir",
    ]);
  });

  it("la revisión pide el listado con lecturaCompleta: true", async () => {
    const a = armar();
    await a.correr();
    expect(a.solPortal.listarMensajes.mock.calls[0]![1]).toMatchObject({
      lecturaCompleta: true,
    });
  });

  it("portal y storage sin transacción abierta; cada guardado queda a nombre del trabajo de revisión", async () => {
    sembrar(2);
    const a = armar();
    await a.correr();
    expect(a.abiertos()).toHaveLength(2);
    expect(a.txEnPortal.every((n) => n === 0)).toBe(true);
    expect(a.txEnStorage).toEqual([0, 0]);
    for (const c of a.contextos)
      expect(c).toEqual({ tenantId: ctx.trabajo.tenantId, trabajoId: "j-075" });
  });

  it("guarda como el botón: HTML a texto plano y el adjunto no descargable por nombre y tamaño", async () => {
    sembrar(1);
    const a = armar({
      mensajeSol: () => ({
        contenido: { formato: "html", cuerpo: "<p>Hola <b>mundo</b></p>" },
        adjuntos: [
          {
            idSunat: "55",
            nombre: "resolucion.pdf",
            descargable: false,
            tamanoKb: 2,
          },
        ],
      }),
    });
    await a.correr();
    const texto = Buffer.from(a.storage.guardar.mock.calls[0]![1]).toString(
      "utf8",
    );
    expect(texto).toContain("Hola mundo");
    expect(texto).not.toContain("<");
    expect(h.guardarContenido.mock.calls[0]![1]).toMatchObject({
      adjuntos: [
        {
          idSunat: "55",
          nombre: "resolucion.pdf",
          tamano: 2048,
          ruta: null,
          omitido: "no_descargable",
        },
      ],
    });
  });

  it("sin candidatos: termina bien, con 0 aperturas y un solo ingreso", async () => {
    const a = armar();
    const r = await a.correr();
    expect(h.candidatos).toHaveBeenCalled();
    expect(r).toMatchObject({ aperturas: 0, aperturasFallidas: 0 });
    expect(a.cuenta).toMatchObject({ logins: 1, salidas: 1 });
  });
});

describe("075 · CA-1 · sin autorización o sin captura buena no se abre nada", () => {
  it("casilla desactivada: listado sin la opción y 0 aperturas", async () => {
    sembrar(3);
    h.autorizado = () => false;
    const a = armar();
    const r = await a.correr();
    expect(h.leerLectura).toHaveBeenCalledWith(expect.anything(), CLIENTE);
    expect(a.solPortal.listarMensajes.mock.calls[0]![1]).not.toHaveProperty(
      "lecturaCompleta",
    );
    expect(a.solPortal.obtenerMensaje).not.toHaveBeenCalled();
    expect(r.aperturas ?? 0).toBe(0);
    expect(a.cuenta).toMatchObject({ logins: 1, salidas: 1 });
  });

  it.each([
    ["en la primera página", 1],
    ["a mitad del listado", 2],
  ])(
    "la captura falla %s: el error sigue y no se abre nada",
    async (_n, errorEn) => {
      sembrar(3);
      const error = new ErrorTransitorio();
      const a = armar({ listar: { paginas: 3, errorEn, error } });
      await expect(a.correr()).rejects.toBe(error);
      expect(h.leerLectura).toHaveBeenCalled();
      expect(a.solPortal.obtenerMensaje).not.toHaveBeenCalled();
    },
  );
});

describe("075 · D-4 · casilla desactivada durante la revisión", () => {
  it("se vuelve a leer antes de cada apertura: apagada tras la tercera, el lote termina", async () => {
    sembrar(8);
    let obtenidos = 0;
    h.autorizado = () => obtenidos < 3;
    const a = armar({ alObtener: () => void (obtenidos += 1) });
    const r = await a.correr();
    expect(a.abiertos()).toEqual(rango(3));
    expect(r).toMatchObject({ aperturas: 3, aperturasFallidas: 0 });
    expect(a.cuenta).toMatchObject({ logins: 1, salidas: 1 });
  });

  it("apagada entre el listado y la primera apertura: 0 aperturas", async () => {
    sembrar(3);
    let lecturas = 0;
    h.autorizado = () => (lecturas += 1) === 1;
    const a = armar();
    await a.correr();
    expect(a.solPortal.listarMensajes.mock.calls[0]![1]).toMatchObject({
      lecturaCompleta: true,
    });
    expect(a.solPortal.obtenerMensaje).not.toHaveBeenCalled();
    expect(lecturas).toBeGreaterThan(1);
  });
});

/** El 2.º de 4 candidatos falla. */
const conFallo = (error: Error) => {
  sembrar(4);
  return armar({ fallos: { [idSunat(2)]: error } });
};
const marcados = (): string[] => h.marcarFallida.mock.calls.map((c) => c[1]);

describe("075 · D-5 · fallos de una apertura", () => {
  it.each([
    ["ErrorDatos", () => new ErrorDatos()],
    ["no_leido", () => new ErrorPortalSol("no_leido")],
  ])(
    "fallo limpio (%s): sigue con el siguiente en la misma sesión y la revisión termina bien",
    async (_n, error) => {
      const a = conFallo(error());
      const r = await a.correr();
      expect(a.abiertos()).toEqual(rango(4));
      expect(a.cuenta).toMatchObject({ logins: 1, salidas: 1 });
      expect(r).toMatchObject({ aperturas: 3, aperturasFallidas: 1 });
    },
  );

  it("falla el storage en una apertura: sigue con las demás y no la marca", async () => {
    sembrar(3);
    const a = armar({ storageFallaEn: 2 });
    const r = await a.correr();
    expect(a.abiertos()).toEqual(rango(3));
    expect(r).toMatchObject({ aperturas: 2, aperturasFallidas: 1 });
    expect(h.marcarFallida).not.toHaveBeenCalled();
    expect(a.cuenta).toMatchObject({ logins: 1, salidas: 1 });
  });

  it("falla la BD al guardar una apertura: sigue con las demás y no la marca", async () => {
    sembrar(3);
    h.guardarContenido.mockRejectedValueOnce(new Error("BD caída"));
    const a = armar();
    const r = await a.correr();
    expect(a.abiertos()).toEqual(rango(3));
    expect(r).toMatchObject({ aperturas: 2, aperturasFallidas: 1 });
    expect(h.marcarFallida).not.toHaveBeenCalled();
  });

  it.each([
    ["formato", () => new ErrorPortalSol("formato")],
    ["marcado_por_sunat", () => new ErrorMarcadoSol()],
    [
      "buzon_demasiado_grande",
      () => new ErrorPortalSol("buzon_demasiado_grande"),
    ],
    ["transitorio", () => new ErrorTransitorio()],
    ["credencial", () => new ErrorCredencial()],
    ["desconocido", () => new Error("algo raro")],
  ])(
    "fallo no limpio (%s): el lote se detiene sin otro login y la revisión termina bien",
    async (_n, error) => {
      const a = conFallo(error());
      const r = await a.correr();
      expect(a.abiertos()).toEqual(rango(2));
      expect(a.cuenta).toMatchObject({ logins: 1, salidas: 1 });
      expect(r).toMatchObject({ aperturas: 1, aperturasFallidas: 1 });
    },
  );

  it.each([
    ["ErrorDatos", () => new ErrorDatos()],
    ["formato", () => new ErrorPortalSol("formato")],
    ["marcado_por_sunat", () => new ErrorMarcadoSol()],
    [
      "buzon_demasiado_grande",
      () => new ErrorPortalSol("buzon_demasiado_grande"),
    ],
    // T14-3 (decisión del orquestador): todo fallo del adaptador salvo los de credencial marca el mensaje.
    ["transitorio", () => new ErrorTransitorio()],
    ["pantalla_desconocida", () => new ErrorPortalSol("pantalla_desconocida")],
  ])(
    "fallo del adaptador (%s): el mensaje queda marcado para no reintentarse solo",
    async (_n, error) => {
      const a = conFallo(error());
      await a.correr();
      expect(h.marcarFallida).toHaveBeenCalledTimes(1);
      expect(marcados()).toEqual([uuid(2)]);
    },
  );

  it.each([
    ["credencial", () => new ErrorCredencial()],
    ["captcha", () => new ErrorPortalSol("captcha")],
  ])(
    "fallo %s: no se marca (se reintenta en la revisión siguiente)",
    async (_n, error) => {
      const a = conFallo(error());
      await a.correr();
      expect(a.abiertos()).toEqual(rango(2));
      expect(h.marcarFallida).not.toHaveBeenCalled();
    },
  );

  it("el lote se corta al pasar MS_APERTURAS_REVISION", async () => {
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    const limite =
      (dominio as unknown as { MS_APERTURAS_REVISION?: number })
        .MS_APERTURAS_REVISION ?? 3_600_000;
    sembrar(5);
    const a = armar({
      alObtener: () => void vi.advanceTimersByTime(limite + 1),
    });
    const r = await a.correr();
    expect(a.abiertos()).toEqual(rango(1));
    expect(r).toMatchObject({ aperturas: 1, aperturasFallidas: 0 });
  });

  // T14-b: tras una pausa del portal más larga que su inactividad, la sesión SOL se cerró sola; otra apertura sería otro login.
  it("el lote se corta si entre aperturas pasa la inactividad de la sesión SOL (sin otro login)", async () => {
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    sembrar(5);
    // La pausa cae DESPUÉS de la respuesta del portal (al guardar), cuando la sesión ya cuenta inactividad.
    const guardar = h.guardarContenido.getMockImplementation()!;
    h.guardarContenido.mockImplementation(async (tx, p) => {
      vi.advanceTimersByTime(MS_INACTIVIDAD_SESION_SOL);
      return guardar(tx, p);
    });
    const a = armar();
    const r = await a.correr();
    expect(a.abiertos()).toEqual(rango(1));
    expect(r).toMatchObject({ aperturas: 1, aperturasFallidas: 0 });
    expect(a.cuenta).toMatchObject({ logins: 1, salidas: 1 });
  });

  it("aperturas seguidas dentro de la inactividad: el lote sigue", async () => {
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    sembrar(3);
    const guardar = h.guardarContenido.getMockImplementation()!;
    h.guardarContenido.mockImplementation(async (tx, p) => {
      vi.advanceTimersByTime(MS_INACTIVIDAD_SESION_SOL / 4);
      return guardar(tx, p);
    });
    const a = armar({ alObtener: () => void vi.advanceTimersByTime(MS_INACTIVIDAD_SESION_SOL / 2) });
    const r = await a.correr();
    expect(r).toMatchObject({ aperturas: 3, aperturasFallidas: 0 });
  });
});

describe("075 · CA-9 · sin clave ni contenido en logs ni resultado", () => {
  it("un fallo se registra, sin credencial, contenido, asunto ni mensaje del error", async () => {
    const consola = (["log", "info", "warn", "error", "debug"] as const).map(
      (n) => vi.spyOn(console, n).mockImplementation(() => undefined),
    );
    sembrar(3);
    const a = armar({
      fallos: {
        [idSunat(2)]: new Error(`fallo ${CLAVE} ${CONTENIDO} ${ASUNTO}`),
      },
    });
    const r = await a.correr();
    expect(a.eventos.length).toBeGreaterThan(0);
    const salida = JSON.stringify([
      a.eventos,
      r,
      consola.flatMap((c) => c.mock.calls),
    ]);
    for (const secreto of [CLAVE, "USUCANARIO", CONTENIDO, ASUNTO])
      expect(salida).not.toContain(secreto);
  });
});
