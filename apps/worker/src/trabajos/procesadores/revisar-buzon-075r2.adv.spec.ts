// 075 · T13 ronda 2 · ataques a las correcciones de T14 en las aperturas de `sol.buzon.revisar` (T14-3: qué fallo marca el mensaje;
// T14-b: corte del lote por inactividad de la sesión SOL). BD, portal y storage son dobles. El portal imita la sesión del adaptador
// real: una por objeto credencial, se cierra sola tras MS_INACTIVIDAD_SESION_SOL sin uso (contado desde el FIN de la última llamada
// que entró en la sesión), un error no limpio la cierra, y un `idSunat` no canónico se rechaza con `ErrorDatos` ANTES de entrar en la
// sesión (`sol-portal.playwright.ts`: `esCodigoCanonico` va antes de `enSesion`). El reloj (`Date` y `performance`, monótono) lo
// mueven los dobles.
// T14 r2 (decisiones 1 y 2 del orquestador): la marca `apertura_auto_fallida_en` es un ENFRIAMIENTO de 24 h (el doble de
// `candidatosAperturaBuzon` lo imita) y el corte por inactividad usa reloj monótono (los dobles avanzan `Date` y `performance`).
import { ErrorCredencial, ErrorDatos } from "@contapp/sunat";
import { ErrorMarcadoSol, ErrorPortalSol, ErrorTransitorioSol, MS_INACTIVIDAD_SESION_SOL } from "@contapp/sunat-sol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Msg {
  id: string;
  idSunat: string;
  fecha: number;
  leido: boolean;
  contenidoRuta: string | null;
  /** `Date.now()` de la marca de apertura automática fallida (enfriamiento de 24 h); null sin marca. */
  fallidaEn: number | null;
}

/** Enfriamiento de la marca (= HORAS_ENFRIAMIENTO_APERTURA, plan D-5 enmendado). */
const MS_ENFRIAMIENTO = 24 * 60 * 60 * 1000;

const h = vi.hoisted(() => ({
  mensajes: [] as unknown[],
  /** ms que «tarda» cada lectura de BD de la autorización antes de cada apertura (mueve el reloj). */
  msLecturaAutorizacion: 0,
  /** ms que «tarda» marcar un mensaje fallido. */
  msMarcar: 0,
  /** ms que «tarda» guardar estado de la captura (entre el listado y las aperturas). */
  msEstado: 0,
  avanzar: ((): void => undefined) as (ms: number) => void,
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
  guardarEstadoCapturaBuzon: vi.fn(async () => {
    h.avanzar(h.msEstado);
  }),
  destinatariosNuevos: vi.fn(async (): Promise<string[]> => []),
  leerLecturaCompleta: vi.fn(async () => {
    h.avanzar(h.msLecturaAutorizacion);
    return { activa: true, activadaPor: null, activadaEn: new Date() };
  }),
  candidatosAperturaBuzon: vi.fn(async (_tx: unknown, _c: string, tope: number) =>
    (h.mensajes as Msg[])
      .filter((m) => m.contenidoRuta === null && (m.fallidaEn === null || Date.now() - m.fallidaEn >= 24 * 60 * 60 * 1000))
      .sort((a, b) => Number(a.fallidaEn !== null) - Number(b.fallidaEn !== null) || b.fecha - a.fecha)
      .slice(0, tope)
      .map((m) => ({ id: m.id })),
  ),
  marcarAperturaFallidaBuzon: vi.fn(async (_tx: unknown, id: string) => {
    h.avanzar(h.msMarcar);
    const m = (h.mensajes as Msg[]).find((x) => x.id === id);
    if (m) m.fallidaEn = Date.now();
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

const CLIENTE = "0190a000-0000-7000-8000-0000000000c2";
const ctx = {
  trabajo: {
    id: "j-075r2-adv",
    tenantId: "0190a000-0000-7000-8000-0000000000e2",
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
    fallidaEn: null,
  }));
}

/** Código canónico como el del adaptador real (sin ceros a la izquierda). */
const canonico = (v: string): boolean => /^[1-9][0-9]{0,19}$/.test(v);

function armar(o: { falla?: (id: string, intento: number) => Error | undefined; relojSesion?: () => number } = {}) {
  const ahora = o.relojSesion ?? (() => performance.now());
  /** Sesión abierta por objeto credencial: fin de su último uso (reloj monótono de la sesión, como su setTimeout). */
  const sesiones = new Map<unknown, number>();
  const cuenta = { logins: 0, intentos: new Map<string, number>() };
  const entrar = (cred: unknown): void => {
    const ultimo = sesiones.get(cred);
    if (ultimo !== undefined && ahora() - ultimo >= MS_INACTIVIDAD_SESION_SOL) sesiones.delete(cred); // cerrada sola
    if (!sesiones.has(cred)) {
      cuenta.logins += 1;
      sesiones.set(cred, ahora());
    }
  };
  const usada = (cred: unknown): void => {
    if (sesiones.has(cred)) sesiones.set(cred, ahora());
  };
  const solPortal = {
    listarMensajes: vi.fn(async (cred: unknown) => {
      entrar(cred);
      usada(cred);
      return { mensajes: [], siguiente: null };
    }),
    obtenerMensaje: vi.fn(async (cred: unknown, id: string) => {
      if (!canonico(id)) throw new ErrorDatos(); // antes de la sesión: no la toca ni reinicia su reloj
      entrar(cred);
      const n = (cuenta.intentos.get(id) ?? 0) + 1;
      cuenta.intentos.set(id, n);
      const falla = o.falla?.(id, n);
      if (falla) {
        const limpio = falla instanceof ErrorDatos || (falla instanceof ErrorPortalSol && falla.detalle === "no_leido");
        if (limpio) usada(cred);
        else sesiones.delete(cred); // error no limpio: el adaptador cierra su sesión
        throw falla;
      }
      usada(cred);
      const m = lista().find((x) => x.idSunat === id)!;
      return { idSunat: id, contenido: { formato: "texto", cuerpo: `c-${id}` }, adjuntos: [], marcaLeido: !m.leido };
    }),
    cerrarSesion: vi.fn(async (cred: unknown) => {
      sesiones.delete(cred);
    }),
  };
  const proc = revisarBuzon({
    db: { withTenant: async (_c: unknown, f: (tx: unknown) => unknown) => f({}) },
    servicio: {
      descifrarCredencial: vi.fn(async () => ({
        usar: <T>(f: (v: unknown) => T): T => f({ usuario: "USU", clave: "clave-adv-075r2" }),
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
  };
}

const lecturaPorOmision = async () => {
  h.avanzar(h.msLecturaAutorizacion);
  return { activa: true, activadaPor: null, activadaEn: new Date() };
};
const leerLectura = async () =>
  (await import("@contapp/db")).leerLecturaCompleta as unknown as ReturnType<typeof vi.fn>;

beforeEach(async () => {
  (await leerLectura()).mockImplementation(lecturaPorOmision);
  vi.useFakeTimers({ toFake: ["Date", "performance"] });
  vi.setSystemTime(Date.UTC(2026, 11, 31, 15, 0, 0));
  h.avanzar = (ms: number) => {
    if (ms > 0) vi.advanceTimersByTime(ms); // tiempo real: pared y monótono
  };
  h.mensajes = [];
  h.msLecturaAutorizacion = 0;
  h.msMarcar = 0;
  h.msEstado = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

const conContenido = (): string[] => lista().filter((m) => m.contenidoRuta !== null).map((m) => m.idSunat);

describe("075r2 ADV · T14-3: un fallo PASAJERO del portal no debe dejar el mensaje sin contenido para siempre", () => {
  // DEFECTO (media): con T14-3 cualquier fallo del adaptador que no sea de credencial/cuenta marca `apertura_auto_fallida_en`, también
  // los transitorios (`timeout`, `red`, `navegador` —que T14-a ahora devuelve ante un renderer caído—, `retorno_oauth`). La marca no
  // se borra nunca (ni al recuperarse SUNAT, ni al desactivar/activar la casilla) y no llega a ninguna respuesta ni pantalla: el
  // mensaje queda «sin contenido» igual que uno que aún espera su turno. A-4 («el resto en las revisiones siguientes») y plan D-5
  // («Transitorio o credencial ⇒ sin marca», sin enmendar) se incumplen. Con SUNAT intermitente se pierde un mensaje por revisión.
  // T14 r2 (decisión 1): la marca pasa a ser un enfriamiento de 24 h. La revisión inmediata trae los demás (el marcado no encabeza
  // el lote) y, pasado el enfriamiento, una revisión trae también el que falló: nunca queda sin contenido para siempre.
  it.each([
    ["timeout", () => new ErrorTransitorioSol("timeout")],
    ["red", () => new ErrorTransitorioSol("red")],
    ["navegador (renderer caído, T14-a)", () => new ErrorTransitorioSol("navegador")],
    ["retorno_oauth (re-login de la cuenta, no del mensaje)", () => new ErrorTransitorioSol("retorno_oauth")],
  ])("falla UNA vez con %s y SUNAT se recupera: las revisiones siguientes traen los 3 mensajes", async (_n, error) => {
    sembrar(3);
    await armar({ falla: (id, n) => (id === idSunat(1) && n === 1 ? error() : undefined) }).correr();
    await armar().correr(); // SUNAT ya responde; el 1 está en enfriamiento y no bloquea a los demás
    expect(conContenido().sort()).toEqual([2, 3].map(idSunat));
    vi.setSystemTime(Date.now() + MS_ENFRIAMIENTO);
    await armar().correr();
    expect(conContenido().sort()).toEqual([1, 2, 3].map(idSunat));
  });

  // DEFECTO (media, mismo origen): SUNAT lento a ratos (cada revisión la primera apertura agota su plazo) y luego normal. Tras 3
  // revisiones malas, 3 mensajes quedan marcados y ninguna revisión posterior los trae.
  // T14 r2 (decisión 1): con el enfriamiento, la revisión normal trae el no marcado y, pasadas 24 h, la siguiente trae los 3
  // marcados (la marca que queda en un mensaje ya con contenido no lo excluye de nada: deja de ser candidato por el contenido).
  it("3 revisiones con el primer mensaje en timeout y luego SUNAT normal: al final los 4 tienen contenido", async () => {
    sembrar(4);
    let malas = 3;
    for (let i = 0; i < 3; i += 1) {
      let primera = true;
      await armar({
        falla: () => {
          if (malas > 0 && primera) {
            primera = false;
            return new ErrorTransitorioSol("timeout");
          }
          return undefined;
        },
      }).correr();
      malas -= 1;
    }
    await armar().correr();
    expect(lista().filter((m) => m.fallidaEn !== null).length).toBe(3);
    expect(conContenido()).toEqual([idSunat(4)]);
    vi.setSystemTime(Date.now() + MS_ENFRIAMIENTO);
    await armar().correr();
    expect(lista().filter((m) => m.contenidoRuta === null).length).toBe(0);
    expect(conContenido().length).toBe(4);
  });

  it.each([
    ["ErrorCredencial", () => new ErrorCredencial()],
    ["captcha", () => new ErrorPortalSol("captcha")],
    ["mfa_obligatorio", () => new ErrorPortalSol("mfa_obligatorio")],
    ["perfil_insuficiente", () => new ErrorPortalSol("perfil_insuficiente")],
    ["no_disponible", () => new ErrorPortalSol("no_disponible")],
  ])("(control) fallo de cuenta %s: no marca y la revisión siguiente lo trae", async (_n, error) => {
    sembrar(2);
    await armar({ falla: (id, n) => (id === idSunat(1) && n === 1 ? error() : undefined) }).correr();
    expect(lista().some((m) => m.fallidaEn !== null)).toBe(false);
    await armar().correr();
    expect(conContenido().sort()).toEqual([1, 2].map(idSunat));
  });

  it("(control) marcado_por_sunat sí marca y corta el lote sin segundo ingreso", async () => {
    sembrar(3);
    const a = armar({ falla: (id) => (id === idSunat(1) ? new ErrorMarcadoSol() : undefined) });
    await a.correr();
    expect(lista().find((m) => m.idSunat === idSunat(1))?.fallidaEn).not.toBeNull();
    expect(a.cuenta.logins).toBe(1);
  });
});

describe("075r2 ADV · T14-b: el corte por inactividad no debe poder saltarse", () => {
  // DEFECTO (baja): ante un fallo, `ultimaLlamadaPortal = seguimiento.respondioEn ?? Date.now()` reinicia el reloj aunque el
  // adaptador NO haya tocado la sesión (p. ej. `ErrorDatos` por un `idSunat` no canónico, que el real lanza antes de `enSesion`: la
  // sesión sigue contando su inactividad desde la llamada anterior). Como `ErrorDatos` es «limpio», el lote sigue y la apertura
  // siguiente llega con la sesión ya cerrada: segundo ingreso a SOL en la misma revisión (lo que T14-b debía impedir).
  it("ErrorDatos previo a la sesión a los 54 s y 7 s de BD: no hay segundo login", async () => {
    sembrar(3);
    lista()[0]!.idSunat = "07000001"; // no canónico (la BD admite 1–64 caracteres; p. ej. de una captura anterior o del mock)
    h.msEstado = 54_000; // tras el último listado
    let n = 0;
    (await leerLectura()).mockImplementation(async () => {
      n += 1;
      if (n > 2) h.avanzar(7_000); // 1.ª: la de la revisión; 2.ª: antes del no canónico; desde la 3.ª, BD lenta
      return { activa: true, activadaPor: null, activadaEn: new Date() };
    });
    const a = armar();
    await a.correr();
    expect(a.cuenta.logins).toBe(1);
  });

  // DEFECTO (baja): el corte compara `Date.now()` (reloj de pared) mientras el adaptador cierra con `setTimeout` (monótono). Si el
  // reloj se corrige hacia atrás (NTP) durante una pausa, el worker cree que pasó menos tiempo del real. Pausa de 70 s reales con el
  // reloj de pared corregido 20 s: el worker ve 50 s (< 55) y llama con la sesión ya cerrada.
  // T14 r2 (decisión 2): el tiempo real lo da el reloj monótono falso (`performance`, que `setSystemTime` no mueve); la sesión del
  // doble cuenta con él, como el `setTimeout` del adaptador.
  it("reloj de pared corregido hacia atrás durante una pausa: no hay segundo login", async () => {
    sembrar(2);
    let n = 0;
    (await leerLectura()).mockImplementation(async () => {
      n += 1;
      if (n === 2) {
        vi.advanceTimersByTime(70_000); // tiempo real
        vi.setSystemTime(Date.now() - 20_000); // pared: 70 s − 20 s de corrección
      }
      return { activa: true, activadaPor: null, activadaEn: new Date() };
    });
    const a = armar({ relojSesion: () => performance.now() });
    await a.correr();
    expect(a.cuenta.logins).toBe(1);
  });

  it("(control) 56 s de BD entre el listado y la 1.ª apertura: corta sin abrir ni marcar, un solo login", async () => {
    sembrar(2);
    h.msEstado = 56_000;
    const a = armar();
    const r = await a.correr();
    expect(a.solPortal.obtenerMensaje).not.toHaveBeenCalled();
    expect(r.aperturas).toBe(0);
    expect(lista().some((m) => m.fallidaEn !== null)).toBe(false);
    expect(a.cuenta.logins).toBe(1);
  });

  it("(control) 30 s de BD antes de cada apertura: abre la 1.ª, corta antes de la 2.ª, un solo login", async () => {
    sembrar(3);
    h.msLecturaAutorizacion = 30_000;
    const a = armar();
    const r = await a.correr();
    expect(a.cuenta.logins).toBe(1);
    expect(r.aperturas).toBeGreaterThanOrEqual(1);
  });

  it("(control) marcar un fallo tarda 56 s: la apertura siguiente no se intenta (un solo login)", async () => {
    sembrar(3);
    h.msMarcar = 56_000;
    const a = armar({ falla: (id) => (id === idSunat(1) ? new ErrorDatos() : undefined) });
    await a.correr();
    expect(a.cuenta.logins).toBe(1);
  });
});
