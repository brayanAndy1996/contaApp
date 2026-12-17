import { describe, expect, it } from "vitest";
import {
  ErrorCredencial,
  ErrorDatos,
  ErrorPortalSire,
  ErrorSunat,
  ErrorTransitorio,
  clasificarError,
} from "../errores.js";
import type { EstadoTicketSire } from "../puertos.js";
import {
  PERIODO,
  RUC,
  RUC_OTRO,
  RUC_TERMINA_7,
  RUC_TERMINA_8,
  RUC_TERMINA_9,
  TOKEN,
  claseEscritura,
  nombreZipOficial,
  solicitudReemplazo,
  zipOficial,
} from "../http/pruebas/ayudas-escritura.js";
import { CANARIOS, capturar } from "../http/pruebas/ayudas-http.js";
import { MockSireEscritura } from "./sire-escritura.mock.js";

// Contrato (plan 032 «Archivos»: «Mock con guion de estados y errores, centinelas por RUC como 009»), análogo a `MockSireApiClient`:
//  - `new MockSireEscritura()` implementa `SireEscritura`. Todo en memoria, determinista, sin red y sin dormir. No conserva el token
//    ni los bytes del ZIP (solo su cantidad).
//  - Orden de validación: entrada (RUC 11 dígitos, periodo AAAAMM con mes 01-12, libro, nombre oficial coherente con RUC, periodo y
//    libro, ZIP no vacío) → `ErrorDatos`; token vacío → `ErrorCredencial`; `fallar()`; centinela por último dígito del RUC
//    (7 `ErrorTransitorio`, 8 `ErrorDatos`, 9 `ErrorCredencial`).
//  - `fallar(modo, { veces? })` con modo "401" (ErrorCredencial) | "timeout" | "5xx" (ErrorTransitorio) | "datos" (ErrorDatos) |
//    "incierto" (reemplazarPropuesta lanza `ErrorEnvioIncierto` y SIN haber recibido el archivo) | "incierto_recibido" (lanza
//    `ErrorEnvioIncierto` pero SÍ quedó registrado el envío: `buscarTicketPorArchivo` lo encuentra) | null. Los dos «incierto*» solo
//    afectan a `reemplazarPropuesta`. Tiene prioridad sobre los centinelas. Sin `veces` dura hasta `fallar(null)`.
//  - Tickets: `reemplazarPropuesta`, `aceptarPropuesta` y `registrarPreliminar` devuelven `{ numTicket }` (`^[A-Za-z0-9_-]{1,64}$`),
//    distintos entre sí y deterministas por orden de creación. `consultarTicket` sin guion avanza 01 → 02 → sin_errores y se queda en
//    sin_errores. `guionarTicket(numTicket, ...estados)` / `guionarProximoTicket(...estados)` fijan la secuencia (cada consulta consume
//    un estado y el último se repite). Un ticket desconocido o con gramática inválida → `ErrorDatos`.
//  - `buscarTicketPorArchivo` devuelve el ticket del envío recibido con ese `nomArchivoImportacion` y ese periodo, o `null`.
//    D-8: acepta `excluirTickets?`; considera TODOS los envíos recibidos con ese nombre y periodo, descarta los excluidos: 0 → `null`,
//    1 → `{numTicket}`, ≥ 2 → `ErrorPortalSire("respuesta_inesperada")`.
//  - `descargarReporte` devuelve los bytes de un ZIP (empiezan por «PK») para un ticket conocido; desconocido → `ErrorDatos`.
//  - `marcarNoDomiciliados(ruc)`: `registrarPreliminar` de ese RUC responde `{ requiereNoDomiciliados: true }` (CA-9).
//  - `registro()` lista lo recibido SIN token ni bytes; `llamadas`/`llamadasDe(ruc)` cuentan todo, también los fallos.
const COMPRAS = { ruc: RUC, periodo: PERIODO, libro: "compras" } as const;
const VENTAS = { ruc: RUC, periodo: PERIODO, libro: "ventas" } as const;
const GRAMATICA_TICKET = /^[A-Za-z0-9_-]{1,64}$/;
const TOKEN_VACIO = { token: "", expiraEn: TOKEN.expiraEn };

function numTicketDe(r: unknown): string {
  expect(r).toEqual({ numTicket: expect.stringMatching(GRAMATICA_TICKET) });
  return (r as { numTicket: string }).numTicket;
}

describe("errores del puerto de escritura", () => {
  it("ErrorEnvioIncierto es un ErrorTransitorio con mensaje fijo y sin causa (el ejecutor lo trata como final)", () => {
    const Clase = claseEscritura("ErrorEnvioIncierto");
    const e = new (Clase as unknown as new (causa?: unknown) => Error)(new Error(`causa con ${CANARIOS.token}`));
    expect(e).toBeInstanceOf(ErrorTransitorio);
    expect(e).toBeInstanceOf(ErrorSunat);
    expect(e.name).toBe("ErrorEnvioIncierto");
    expect((e as { cause?: unknown }).cause).toBeUndefined();
    expect(JSON.stringify(e) + e.message + (e.stack ?? "")).not.toContain(CANARIOS.token);
    expect(clasificarError(e).clase).toBe("transitorio");
  });

  it("ErrorEnvioRechazado es un ErrorDatos (permanente) con la lista `errores` congelada; no es transitorio", () => {
    const Clase = claseEscritura("ErrorEnvioRechazado");
    const lista = [{ cod: "1024", mensaje: "previamente enviado" }];
    const e = new (Clase as unknown as new (errores: typeof lista) => Error)(lista);
    expect(e).toBeInstanceOf(ErrorDatos);
    expect(e).not.toBeInstanceOf(ErrorTransitorio);
    expect(e.name).toBe("ErrorEnvioRechazado");
    expect((e as unknown as { errores: unknown }).errores).toEqual(lista);
    expect(Object.isFrozen((e as unknown as { errores: unknown[] }).errores)).toBe(true);
    expect(clasificarError(e).clase).toBe("datos");
  });
});

describe("MockSireEscritura · reemplazarPropuesta", () => {
  it("devuelve un ticket válido, distinto en cada envío y determinista entre instancias", async () => {
    const a = new MockSireEscritura();
    const t1 = numTicketDe(await a.reemplazarPropuesta(TOKEN, solicitudReemplazo()));
    const t2 = numTicketDe(await a.reemplazarPropuesta(TOKEN, solicitudReemplazo({ libro: "ventas" })));
    expect(t1).not.toBe(t2);
    const b = new MockSireEscritura();
    expect(numTicketDe(await b.reemplazarPropuesta(TOKEN, solicitudReemplazo()))).toBe(t1);
  });

  it("registra lo recibido sin el token ni los bytes del ZIP", async () => {
    const m = new MockSireEscritura();
    const s = solicitudReemplazo();
    await m.reemplazarPropuesta({ token: CANARIOS.token, expiraEn: TOKEN.expiraEn }, s);
    const [r] = m.registro();
    expect(r).toMatchObject({ operacion: "reemplazar", ruc: RUC, periodo: PERIODO, libro: "compras", nombreArchivo: s.nombreArchivo, bytes: s.zip.length });
    const volcado = JSON.stringify(m.registro());
    expect(volcado).not.toContain(CANARIOS.token);
    expect(volcado).not.toContain(Buffer.from(s.zip).toString("base64"));
    expect(m.llamadas).toBe(1);
    expect(m.llamadasDe(RUC)).toBe(1);
  });

  it("no conserva referencia al ZIP: cambiar el arreglo después no altera lo registrado", async () => {
    const m = new MockSireEscritura();
    const s = solicitudReemplazo();
    await m.reemplazarPropuesta(TOKEN, s);
    const antes = JSON.stringify(m.registro());
    s.zip.fill(0);
    expect(JSON.stringify(m.registro())).toBe(antes);
  });

  const invalidas: Array<[string, Partial<ReturnType<typeof solicitudReemplazo>>]> = [
    ["RUC de 10 dígitos", { ruc: "2070000000" }],
    ["RUC con letras", { ruc: "2070000000X" }],
    ["periodo con mes 13", { periodo: "202613" }],
    ["periodo con mes 00", { periodo: "202600" }],
    ["libro desconocido", { libro: "otro" as never }],
    ["nombre no oficial", { nombreArchivo: "propuesta.zip" }],
    ["nombre de otro RUC", { nombreArchivo: nombreZipOficial({ ruc: RUC_OTRO }) }],
    ["nombre de otro periodo", { nombreArchivo: nombreZipOficial({ periodo: "202609" }) }],
    ["nombre del otro libro", { nombreArchivo: nombreZipOficial({ libro: "ventas" }) }],
    ["nombre .TXT en vez de .zip", { nombreArchivo: "LE2070000000220261000080400021112.TXT" }],
    ["ZIP vacío", { zip: new Uint8Array(0) }],
  ];
  it.each(invalidas)("entrada inválida (%s) → ErrorDatos y no queda registrada", async (_caso, cambio) => {
    const m = new MockSireEscritura();
    const e = await capturar(m.reemplazarPropuesta(TOKEN, { ...solicitudReemplazo(), ...cambio }));
    expect(e).toBeInstanceOf(ErrorDatos);
    expect(e).not.toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    expect(m.registro()).toHaveLength(0);
  });

  it("acepta el nombre de un periodo sin operaciones (I=0) con su ZIP", async () => {
    const m = new MockSireEscritura();
    const s = solicitudReemplazo({ conOperaciones: false, zip: zipOficial({ conOperaciones: false }, new Uint8Array(0)) });
    numTicketDe(await m.reemplazarPropuesta(TOKEN, s));
  });

  it("token vacío → ErrorCredencial", async () => {
    const m = new MockSireEscritura();
    expect(await capturar(m.reemplazarPropuesta(TOKEN_VACIO, solicitudReemplazo()))).toBeInstanceOf(ErrorCredencial);
    expect(m.registro()).toHaveLength(0);
  });

  it.each([
    ["7", RUC_TERMINA_7, ErrorTransitorio],
    ["8", RUC_TERMINA_8, ErrorDatos],
    ["9", RUC_TERMINA_9, ErrorCredencial],
  ] as const)("centinela por RUC terminado en %s", async (_d, ruc, clase) => {
    const m = new MockSireEscritura();
    expect(await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo({ ruc })))).toBeInstanceOf(clase);
    expect(m.llamadasDe(ruc)).toBe(1);
  });

  it("el centinela 7 es un transitorio común, NO un envío incierto (el mock distingue los dos casos)", async () => {
    const m = new MockSireEscritura();
    const e = await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo({ ruc: RUC_TERMINA_7 })));
    expect(e).not.toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
  });
});

describe("MockSireEscritura · fallar()", () => {
  it.each([
    ["401", ErrorCredencial],
    ["timeout", ErrorTransitorio],
    ["5xx", ErrorTransitorio],
    ["datos", ErrorDatos],
  ] as const)("modo %s fuerza el error en todas las operaciones de escritura y de lectura", async (modo, clase) => {
    const m = new MockSireEscritura();
    m.fallar(modo);
    expect(await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo()))).toBeInstanceOf(clase);
    expect(await capturar(m.aceptarPropuesta(TOKEN, COMPRAS))).toBeInstanceOf(clase);
    expect(await capturar(m.registrarPreliminar(TOKEN, COMPRAS))).toBeInstanceOf(clase);
    expect(await capturar(m.consultarTicket(TOKEN, { periodo: PERIODO, numTicket: "T1" }))).toBeInstanceOf(clase);
    expect(await capturar(m.buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: "x.zip" }))).toBeInstanceOf(clase);
    m.fallar(null);
    numTicketDe(await m.reemplazarPropuesta(TOKEN, solicitudReemplazo()));
  });

  it("`veces` limita cuántas llamadas fallan; después vuelve a funcionar", async () => {
    const m = new MockSireEscritura();
    m.fallar("5xx", { veces: 2 });
    expect(await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo()))).toBeInstanceOf(ErrorTransitorio);
    expect(await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo()))).toBeInstanceOf(ErrorTransitorio);
    numTicketDe(await m.reemplazarPropuesta(TOKEN, solicitudReemplazo()));
  });

  it("tiene prioridad sobre el centinela del RUC", async () => {
    const m = new MockSireEscritura();
    m.fallar("datos");
    expect(await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo({ ruc: RUC_TERMINA_9 })))).toBeInstanceOf(ErrorDatos);
  });

  it("«incierto»: lanza ErrorEnvioIncierto y el envío NO queda recibido (verificar no lo encuentra)", async () => {
    const m = new MockSireEscritura();
    const s = solicitudReemplazo();
    m.fallar("incierto", { veces: 1 });
    const e = await capturar(m.reemplazarPropuesta(TOKEN, s));
    expect(e).toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    expect(e).toBeInstanceOf(ErrorTransitorio);
    expect(await m.buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: s.nombreArchivo })).toBeNull();
  });

  it("«incierto_recibido»: lanza ErrorEnvioIncierto pero SUNAT sí lo recibió (verificar encuentra su ticket)", async () => {
    const m = new MockSireEscritura();
    const s = solicitudReemplazo();
    m.fallar("incierto_recibido", { veces: 1 });
    expect(await capturar(m.reemplazarPropuesta(TOKEN, s))).toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    const t = await m.buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: s.nombreArchivo });
    numTicketDe(t);
  });

  it("los modos «incierto*» no afectan a las demás operaciones ni gastan sus `veces`", async () => {
    const m = new MockSireEscritura();
    m.fallar("incierto", { veces: 1 });
    numTicketDe(await m.aceptarPropuesta(TOKEN, COMPRAS));
    numTicketDe(await m.registrarPreliminar(TOKEN, COMPRAS));
    expect(await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo()))).toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    numTicketDe(await m.reemplazarPropuesta(TOKEN, solicitudReemplazo()));
  });
});

describe("MockSireEscritura · seguimiento del ticket (R-6, CA-6)", () => {
  it("sin guion avanza 01 → 02 → sin_errores y se queda ahí", async () => {
    const m = new MockSireEscritura();
    const { numTicket } = await m.reemplazarPropuesta(TOKEN, solicitudReemplazo());
    const consultas: EstadoTicketSire[] = [];
    for (let i = 0; i < 5; i += 1) consultas.push(await m.consultarTicket(TOKEN, { periodo: PERIODO, numTicket }));
    expect(consultas).toEqual([
      { estado: "en_proceso", codigo: "01" },
      { estado: "en_proceso", codigo: "02" },
      { estado: "sin_errores" },
      { estado: "sin_errores" },
      { estado: "sin_errores" },
    ]);
  });

  it("guionarTicket: cada consulta consume un estado y el último se repite", async () => {
    const m = new MockSireEscritura();
    const reportes = [
      { nombre: "e1.zip", codTipo: "01" },
      { nombre: "e2.zip", codTipo: null },
    ];
    m.guionarTicket("T-1", { estado: "en_proceso", codigo: "05" }, { estado: "con_errores", reportes });
    const lee = () => m.consultarTicket(TOKEN, { periodo: PERIODO, numTicket: "T-1" });
    expect(await lee()).toEqual({ estado: "en_proceso", codigo: "05" });
    expect(await lee()).toEqual({ estado: "con_errores", reportes });
    expect(await lee()).toEqual({ estado: "con_errores", reportes });
  });

  it("guionarProximoTicket se aplica al ticket del siguiente envío; los demás usan el avance por defecto", async () => {
    const m = new MockSireEscritura();
    m.guionarProximoTicket({ estado: "desconocido" });
    const t1 = (await m.reemplazarPropuesta(TOKEN, solicitudReemplazo())).numTicket;
    const t2 = (await m.reemplazarPropuesta(TOKEN, solicitudReemplazo({ libro: "ventas" }))).numTicket;
    expect(await m.consultarTicket(TOKEN, { periodo: PERIODO, numTicket: t1 })).toEqual({ estado: "desconocido" });
    expect(await m.consultarTicket(TOKEN, { periodo: PERIODO, numTicket: t2 })).toEqual({ estado: "en_proceso", codigo: "01" });
  });

  it("CA-14: primer envío con 2 errores, segundo envío (tras regenerar) procesado", async () => {
    const m = new MockSireEscritura();
    const reportes = [{ nombre: "errores.zip", codTipo: "01" }];
    m.guionarProximoTicket({ estado: "en_proceso", codigo: "02" }, { estado: "con_errores", reportes });
    const a = (await m.reemplazarPropuesta(TOKEN, solicitudReemplazo())).numTicket;
    const b = (await m.reemplazarPropuesta(TOKEN, solicitudReemplazo({ zip: zipOficial({}, Uint8Array.from([9, 9])) }))).numTicket;
    const lee = (t: string) => m.consultarTicket(TOKEN, { periodo: PERIODO, numTicket: t });
    expect(await lee(a)).toEqual({ estado: "en_proceso", codigo: "02" });
    expect(await lee(a)).toEqual({ estado: "con_errores", reportes });
    await lee(b);
    await lee(b);
    expect(await lee(b)).toEqual({ estado: "sin_errores" });
  });

  it("un ticket desconocido o con gramática inválida → ErrorDatos", async () => {
    const m = new MockSireEscritura();
    for (const numTicket of ["no-existe", "../x", "", "A".repeat(65)]) {
      expect(await capturar(m.consultarTicket(TOKEN, { periodo: PERIODO, numTicket }))).toBeInstanceOf(ErrorDatos);
    }
  });

  it("periodo inválido o token vacío en consultarTicket → ErrorDatos / ErrorCredencial", async () => {
    const m = new MockSireEscritura();
    const { numTicket } = await m.reemplazarPropuesta(TOKEN, solicitudReemplazo());
    expect(await capturar(m.consultarTicket(TOKEN, { periodo: "202613", numTicket }))).toBeInstanceOf(ErrorDatos);
    expect(await capturar(m.consultarTicket(TOKEN_VACIO, { periodo: PERIODO, numTicket }))).toBeInstanceOf(ErrorCredencial);
  });

  it("guionarTicket sin estados es un error de uso (no deja un guion vacío)", () => {
    const m = new MockSireEscritura();
    expect(() => m.guionarTicket("T-9")).toThrow();
  });
});

describe("MockSireEscritura · buscarTicketPorArchivo y descargarReporte", () => {
  it("encuentra el envío por nombre y periodo; otro nombre u otro periodo → null", async () => {
    const m = new MockSireEscritura();
    const s = solicitudReemplazo();
    const { numTicket } = await m.reemplazarPropuesta(TOKEN, s);
    expect(await m.buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: s.nombreArchivo })).toEqual({ numTicket });
    expect(await m.buscarTicketPorArchivo(TOKEN, { periodo: "202609", nomArchivoImportacion: s.nombreArchivo })).toBeNull();
    expect(await m.buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: nombreZipOficial({ libro: "ventas" }) })).toBeNull();
    expect(await m.buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: s.nombreArchivo.toLowerCase() })).toBeNull();
  });

  describe("D-8 · mismo nombre repetido y excluirTickets", () => {
    type Buscar = (t: unknown, s: { periodo: string; nomArchivoImportacion: string; excluirTickets?: readonly string[] }) => Promise<unknown>;
    const buscar = (m: MockSireEscritura, nom: string, excluirTickets?: readonly string[]) =>
      (m.buscarTicketPorArchivo as unknown as Buscar).call(m, TOKEN, {
        periodo: PERIODO,
        nomArchivoImportacion: nom,
        ...(excluirTickets === undefined ? {} : { excluirTickets }),
      });

    it("dos envíos con el mismo nombre y periodo, sin excluir → ErrorPortalSire respuesta_inesperada", async () => {
      const m = new MockSireEscritura();
      const s = solicitudReemplazo();
      await m.reemplazarPropuesta(TOKEN, s);
      await m.reemplazarPropuesta(TOKEN, s);
      const e = await capturar(buscar(m, s.nombreArchivo));
      expect(e).toBeInstanceOf(ErrorPortalSire);
      expect((e as ErrorPortalSire).detalle).toBe("respuesta_inesperada");
    });

    it("excluyendo el ticket anterior queda el nuevo", async () => {
      const m = new MockSireEscritura();
      const s = solicitudReemplazo();
      const t1 = numTicketDe(await m.reemplazarPropuesta(TOKEN, s));
      const t2 = numTicketDe(await m.reemplazarPropuesta(TOKEN, s));
      expect(await buscar(m, s.nombreArchivo, [t1])).toEqual({ numTicket: t2 });
      expect(await buscar(m, s.nombreArchivo, [t2])).toEqual({ numTicket: t1 });
    });

    it("excluyendo todos los coincidentes → null", async () => {
      const m = new MockSireEscritura();
      const s = solicitudReemplazo();
      const t1 = numTicketDe(await m.reemplazarPropuesta(TOKEN, s));
      const t2 = numTicketDe(await m.reemplazarPropuesta(TOKEN, s));
      expect(await buscar(m, s.nombreArchivo, [t1, t2])).toBeNull();
    });

    it("un solo envío conocido (excluido) con ese nombre → null, igual que sin él", async () => {
      const m = new MockSireEscritura();
      const s = solicitudReemplazo();
      const t1 = numTicketDe(await m.reemplazarPropuesta(TOKEN, s));
      expect(await buscar(m, s.nombreArchivo, [t1])).toBeNull();
      expect(await buscar(m, s.nombreArchivo, ["otro-ticket"])).toEqual({ numTicket: t1 });
      expect(await buscar(m, s.nombreArchivo, [])).toEqual({ numTicket: t1 });
    });

    it("el envío incierto_recibido más uno posterior igual: ambiguo si no se excluye ninguno", async () => {
      const m = new MockSireEscritura();
      const s = solicitudReemplazo();
      m.fallar("incierto_recibido", { veces: 1 });
      expect(await capturar(m.reemplazarPropuesta(TOKEN, s))).toBeInstanceOf(Error);
      numTicketDe(await m.reemplazarPropuesta(TOKEN, s));
      expect(await capturar(buscar(m, s.nombreArchivo))).toBeInstanceOf(ErrorPortalSire);
    });
  });

  it("entradas inválidas → ErrorDatos; token vacío → ErrorCredencial", async () => {
    const m = new MockSireEscritura();
    expect(await capturar(m.buscarTicketPorArchivo(TOKEN, { periodo: "2026", nomArchivoImportacion: "x.zip" }))).toBeInstanceOf(ErrorDatos);
    expect(await capturar(m.buscarTicketPorArchivo(TOKEN_VACIO, { periodo: PERIODO, nomArchivoImportacion: "x.zip" }))).toBeInstanceOf(ErrorCredencial);
  });

  it("descargarReporte devuelve un ZIP (PK) de un ticket conocido; uno desconocido → ErrorDatos", async () => {
    const m = new MockSireEscritura();
    const { numTicket } = await m.reemplazarPropuesta(TOKEN, solicitudReemplazo());
    const bytes = await m.descargarReporte(TOKEN, { periodo: PERIODO, numTicket, reporte: { nombre: "errores.zip", codTipo: "01" } });
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBeGreaterThan(0);
    expect([bytes[0], bytes[1]]).toEqual([0x50, 0x4b]);
    expect(await capturar(m.descargarReporte(TOKEN, { periodo: PERIODO, numTicket: "no-existe", reporte: { nombre: "e.zip", codTipo: null } }))).toBeInstanceOf(ErrorDatos);
  });

  it("descargarReporte con un nombre hostil → ErrorDatos", async () => {
    const m = new MockSireEscritura();
    const { numTicket } = await m.reemplazarPropuesta(TOKEN, solicitudReemplazo());
    expect(await capturar(m.descargarReporte(TOKEN, { periodo: PERIODO, numTicket, reporte: { nombre: "../x.zip", codTipo: null } }))).toBeInstanceOf(ErrorDatos);
  });
});

describe("MockSireEscritura · aceptarPropuesta y registrarPreliminar (CA-9)", () => {
  it.each(["compras", "ventas"] as const)("devuelven un ticket nuevo para %s y quedan en el registro", async (libro) => {
    const m = new MockSireEscritura();
    const s = { ruc: RUC, periodo: PERIODO, libro };
    const t1 = numTicketDe(await m.aceptarPropuesta(TOKEN, s));
    const t2 = numTicketDe(await m.registrarPreliminar(TOKEN, s));
    expect(t1).not.toBe(t2);
    expect(m.registro().map((r) => r.operacion)).toEqual(["aceptar", "preliminar"]);
    expect(m.registro()[0]).toMatchObject({ ruc: RUC, periodo: PERIODO, libro });
  });

  it("marcarNoDomiciliados(ruc): el preliminar de ese RUC pide completar no domiciliados; aceptar y otros RUC no", async () => {
    const m = new MockSireEscritura();
    m.marcarNoDomiciliados(RUC);
    expect(await m.registrarPreliminar(TOKEN, COMPRAS)).toEqual({ requiereNoDomiciliados: true });
    numTicketDe(await m.aceptarPropuesta(TOKEN, COMPRAS));
    numTicketDe(await m.registrarPreliminar(TOKEN, { ...COMPRAS, ruc: RUC_OTRO }));
  });

  it.each([
    ["RUC corto", { ruc: "123", periodo: PERIODO, libro: "compras" }],
    ["periodo con mes 13", { ruc: RUC, periodo: "202613", libro: "compras" }],
    ["libro desconocido", { ruc: RUC, periodo: PERIODO, libro: "otro" }],
  ])("entrada inválida (%s) → ErrorDatos", async (_caso, s) => {
    const m = new MockSireEscritura();
    const solicitud = s as { ruc: string; periodo: string; libro: "compras" | "ventas" };
    expect(await capturar(m.aceptarPropuesta(TOKEN, solicitud))).toBeInstanceOf(ErrorDatos);
    expect(await capturar(m.registrarPreliminar(TOKEN, solicitud))).toBeInstanceOf(ErrorDatos);
  });

  it.each([
    ["7", RUC_TERMINA_7, ErrorTransitorio],
    ["8", RUC_TERMINA_8, ErrorDatos],
    ["9", RUC_TERMINA_9, ErrorCredencial],
  ] as const)("centinela por RUC terminado en %s", async (_d, ruc, clase) => {
    const m = new MockSireEscritura();
    expect(await capturar(m.aceptarPropuesta(TOKEN, { ...VENTAS, ruc }))).toBeInstanceOf(clase);
    expect(await capturar(m.registrarPreliminar(TOKEN, { ...VENTAS, ruc }))).toBeInstanceOf(clase);
  });

  it("token vacío → ErrorCredencial", async () => {
    const m = new MockSireEscritura();
    expect(await capturar(m.aceptarPropuesta(TOKEN_VACIO, COMPRAS))).toBeInstanceOf(ErrorCredencial);
    expect(await capturar(m.registrarPreliminar(TOKEN_VACIO, COMPRAS))).toBeInstanceOf(ErrorCredencial);
  });
});
