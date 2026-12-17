import { EnviosRepoError } from "@contapp/db";
import { ErrorDatos } from "@contapp/sunat";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { zipDe } from "../../../test/sire-http.js";
import type { ContextoProcesador, TrabajoEnCurso } from "../ejecutor.js";
import { registrarPreliminar } from "./registrar-preliminar.js";
import { enviarReemplazo } from "./enviar-reemplazo.js";
import { consultarTicket } from "./consultar-ticket.js";
import {
  avisar,
  encolarConsulta,
  erroresDeRechazo,
  esTransicionInvalida,
  esperaPorAntiguedad,
  estadoActual,
  leerReporteErrores,
  log,
  MIN,
  SEG,
  sanearMensaje,
  type DepsEnvio,
} from "./envios-comun.js";

// Spec 032 · T20c: unitarias (sin BD) del apoyo común de los procesadores de envío y de las dos defensas que la BD ya hace imposibles
// de provocar con datos reales (`envio_sire_operacion_reemplazar_completa` obliga archivo, SHA-256 y nombre en un `reemplazar`): aquí
// se simula la fila para fijar que, si llegara incompleta, el procesador no llama a SUNAT.

const bd = vi.hoisted(() => ({
  leerEnvio: vi.fn(),
  listarEnvios: vi.fn(),
  transicionarEnvio: vi.fn(),
  escrituraSireHabilitada: vi.fn(),
  destinatariosNuevos: vi.fn(),
}));
vi.mock("@contapp/db", async (original) => ({ ...(await original<typeof import("@contapp/db")>()), ...bd }));

const T: TrabajoEnCurso = {
  id: "trabajo-1",
  tenantId: "0190a000-0000-7000-8000-0000000000a1",
  clienteId: "0190a000-0000-7000-8000-0000000000c1",
  ruc: "20700000002",
  tipo: "sire.reemplazo.enviar",
  parametros: { envioId: "0190a000-0000-7000-8000-0000000000e1" },
  intentos: 0,
  creadoPor: null,
};

const dbFalsa = { withTenant: async (_c: unknown, fn: (tx: unknown) => unknown) => fn({}) } as unknown as DepsEnvio["db"];

function deps(o: Partial<DepsEnvio> = {}): DepsEnvio {
  return {
    db: dbFalsa,
    storage: { guardar: vi.fn(), leer: vi.fn(), eliminar: vi.fn() } as unknown as DepsEnvio["storage"],
    sireEscritura: {} as DepsEnvio["sireEscritura"],
    encolar: vi.fn(async () => undefined),
    ...o,
  };
}

const fila = (extra: Record<string, unknown> = {}) => ({
  id: T.parametros && (T.parametros as { envioId: string }).envioId,
  clienteId: T.clienteId,
  periodo: "202610",
  libro: "compras",
  operacion: "reemplazar",
  estado: "pendiente",
  archivoId: null,
  sha256Zip: null,
  nomArchivo: null,
  numTicket: null,
  creadoPor: "0190a000-0000-7000-8000-0000000000f1",
  creadoEn: new Date(),
  ...extra,
});

beforeEach(() => {
  for (const f of Object.values(bd)) f.mockReset();
  bd.escrituraSireHabilitada.mockResolvedValue(true);
  bd.listarEnvios.mockResolvedValue([]);
  bd.destinatariosNuevos.mockResolvedValue([]);
  bd.transicionarEnvio.mockImplementation(async (_tx: unknown, e: { hacia: string }) => e.hacia);
});

const ctxDe = (t: TrabajoEnCurso = T) => {
  const conToken = vi.fn(async (usar: (token: string) => Promise<unknown>) => usar("token-de-prueba"));
  return { trabajo: t, conToken: conToken as unknown as ContextoProcesador["conToken"] & typeof conToken };
};

describe("esperaPorAntiguedad (R-6, D-19): 5 s, 15 s, 30 s, 60 s y luego cada 5 min", () => {
  it.each([
    [0, 5 * SEG],
    [4_999, 5 * SEG],
    [5 * SEG, 15 * SEG],
    [19_999, 15 * SEG],
    [20 * SEG, 30 * SEG],
    [49_999, 30 * SEG],
    [50 * SEG, 60 * SEG],
    [109_999, 60 * SEG],
    [110 * SEG, 5 * MIN],
    [24 * 60 * MIN, 5 * MIN],
  ])("con %i ms de antigüedad espera %i ms", (edad, espera) => {
    expect(esperaPorAntiguedad(edad)).toBe(espera);
  });
});

describe("sanearMensaje (R-8, D-29)", () => {
  it("lo que no es texto, o queda vacío tras el saneado, es null", () => {
    expect(sanearMensaje(undefined)).toBeNull();
    expect(sanearMensaje(42)).toBeNull();
    expect(sanearMensaje("   \u0000‮ \n ")).toBeNull();
  });

  it("quita controles y marcas de dirección, colapsa espacios y recorta a 500 caracteres", () => {
    expect(sanearMensaje("  Factura‮   F001\u0000-1 \n inválida  ")).toBe("Factura F001 -1 inválida");
    expect(sanearMensaje("x".repeat(900))).toHaveLength(500);
  });
});

describe("erroresDeRechazo", () => {
  it("descarta los `cod` fuera de gramática y pone un texto fijo al mensaje vacío; `linea` siempre null", () => {
    const r = erroresDeRechazo([
      { cod: "1024", mensaje: "previamente enviado" },
      { cod: "con espacio", mensaje: "no vale" },
      { cod: "X".repeat(21), mensaje: "demasiado largo" },
      { cod: "1044", mensaje: " \u0000 " },
      null as unknown as { cod: string; mensaje: string },
      { cod: 7 as unknown as string, mensaje: "cod numérico" },
    ]);
    expect(r).toEqual([
      { cod: "1024", mensaje: "previamente enviado", linea: null },
      { cod: "1044", mensaje: "Sin mensaje de SUNAT", linea: null },
    ]);
  });

  it("conserva como mucho 200", () => {
    const muchos = Array.from({ length: 260 }, (_v, i) => ({ cod: String(i + 1), mensaje: `m${i}` }));
    expect(erroresDeRechazo(muchos)).toHaveLength(200);
  });
});

describe("leerReporteErrores (P-8)", () => {
  const reporte = (txt: string) => zipDe("reporte.txt", new TextEncoder().encode(txt));

  it("conserva como mucho 200 filas de un reporte más largo", () => {
    const lineas = Array.from({ length: 260 }, (_v, i) => `${i + 1}|1024|error ${i}`).join("\n");
    const r = leerReporteErrores(reporte(lineas));
    expect(r).toHaveLength(200);
    expect(r[199]).toEqual({ cod: "1024", mensaje: "error 199", linea: 200 });
  });

  it("la línea 0 queda sin línea y las filas mal formadas se omiten", () => {
    const r = leerReporteErrores(reporte("000|1024|sin línea\nlínea suelta\nx|1024|línea no numérica\n5|con espacio|cod mal\n7|2000|   \n8|2001|bien"));
    expect(r).toEqual([
      { cod: "1024", mensaje: "sin línea", linea: null },
      { cod: "2001", mensaje: "bien", linea: 8 },
    ]);
  });

  it("un ZIP ilegible da una lista vacía y nunca lanza", () => {
    expect(leerReporteErrores(Uint8Array.from([1, 2, 3]))).toEqual([]);
  });
});

describe("esTransicionInvalida", () => {
  it("solo el CA409 `transicion_invalida` de la BD", () => {
    expect(esTransicionInvalida(new EnviosRepoError("CA409", "transicion_invalida"))).toBe(true);
    expect(esTransicionInvalida(new EnviosRepoError("CA409", "envio_en_curso"))).toBe(false);
    expect(esTransicionInvalida(new EnviosRepoError("22023", null))).toBe(false);
    expect(esTransicionInvalida(new Error("transicion_invalida"))).toBe(false);
    expect(esTransicionInvalida(null)).toBe(false);
  });
});

describe("avisar y log: nunca cambian el resultado del trabajo", () => {
  it("sin notificador, o sin destinatarios, no avisa", async () => {
    await avisar(deps(), T, ["u1"]);
    const avisarFn = vi.fn(async () => undefined);
    await avisar(deps({ notificador: { avisar: avisarFn } }), T, []);
    expect(avisarFn).not.toHaveBeenCalled();
  });

  it("avisa a los destinatarios y, si el aviso falla, el fallo se ignora", async () => {
    const avisarFn = vi.fn(async () => {
      throw new Error("Redis caído (prueba)");
    });
    await expect(avisar(deps({ notificador: { avisar: avisarFn } }), T, ["u1", "u2"])).resolves.toBeUndefined();
    expect(avisarFn).toHaveBeenCalledWith(T.tenantId, ["u1", "u2"]);
  });

  it("sin logger no registra nada y con logger anota solo códigos con el trabajo", () => {
    expect(() => log(deps(), "warn", T, { evento: "x" })).not.toThrow();
    const warn = vi.fn();
    log(deps({ logger: { warn, info: vi.fn(), error: vi.fn() } as unknown as DepsEnvio["logger"] }), "warn", T, {
      evento: "envio_incierto",
      codigo: "corte_tras_subir",
    });
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ evento: "envio_incierto", codigo: "corte_tras_subir", tenant_id: T.tenantId, job_id: T.id, tipo: T.tipo }),
    );
  });
});

describe("estadoActual", () => {
  it("el estado del envío, o null si ya no existe", async () => {
    bd.leerEnvio.mockResolvedValueOnce(fila({ estado: "incierto" }));
    expect(await estadoActual(deps(), T, "e1")).toBe("incierto");
    bd.leerEnvio.mockResolvedValueOnce(null);
    expect(await estadoActual(deps(), T, "e1")).toBeNull();
  });
});

describe("encolarConsulta (D-26)", () => {
  it("si no se puede encolar, el trabajo termina en error interno y lo deja registrado con un código", async () => {
    const warn = vi.fn();
    const d = deps({
      encolar: vi.fn(async () => {
        throw new Error("BD caída con CANARIO-SECRETO");
      }),
      logger: { warn, info: vi.fn(), error: vi.fn() } as unknown as DepsEnvio["logger"],
    });
    const r = await encolarConsulta(d, T, { id: "e1", clienteId: T.clienteId, creadoPor: "u-1" }, new Date()).catch((e: unknown) => e);
    expect((r as Error).name).toBe("ErrorFinalInterno");
    expect(JSON.stringify(warn.mock.calls)).toContain("encolado_fallido");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("CANARIO-SECRETO");
  });
});

describe("una fila de `reemplazar` incompleta (imposible en la BD) no llega a SUNAT", () => {
  it("enviar-reemplazo: sin archivo, SHA-256 o nombre cancela con `datos_invalidos` sin token, lectura del ZIP ni llamada", async () => {
    bd.leerEnvio.mockResolvedValue(fila());
    const d = deps();
    const ctx = ctxDe();
    const r = await enviarReemplazo(d)(ctx);
    expect(r).toEqual({ envioId: (T.parametros as { envioId: string }).envioId, estado: "cancelado", motivo: "datos_invalidos" });
    expect(bd.transicionarEnvio).toHaveBeenCalledWith(expect.anything(), { envioId: (T.parametros as { envioId: string }).envioId, hacia: "cancelado" });
    expect(ctx.conToken).not.toHaveBeenCalled();
    expect(d.storage.leer).not.toHaveBeenCalled();
  });

  it("consultar-ticket: un `incierto` de reemplazo sin nombre no se puede emparejar: ErrorDatos sin llamar a SUNAT", async () => {
    bd.leerEnvio.mockResolvedValue(fila({ estado: "incierto" }));
    const ctx = ctxDe({ ...T, tipo: "sire.ticket.consultar" });
    await expect(consultarTicket(deps())(ctx)).rejects.toBeInstanceOf(ErrorDatos);
    expect(ctx.conToken).not.toHaveBeenCalled();
    expect(bd.transicionarEnvio).not.toHaveBeenCalled();
  });
});

describe("perder la carrera y que el envío ya no exista (p. ej. el cliente se purgó entre la lectura y la transición)", () => {
  const perdida = () => new EnviosRepoError("CA409", "transicion_invalida");
  const ENVIO = (T.parametros as { envioId: string }).envioId;

  it("registrar-preliminar, `subiendo` perdido: no llama a SUNAT y devuelve el estado que leyó, `en_curso`", async () => {
    bd.leerEnvio.mockResolvedValueOnce(fila({ operacion: "preliminar" })).mockResolvedValue(null);
    bd.listarEnvios.mockResolvedValue([{ operacion: "aceptar", estado: "sin_errores" }]);
    bd.transicionarEnvio.mockRejectedValue(perdida());
    const puerto = { registrarPreliminar: vi.fn() } as unknown as DepsEnvio["sireEscritura"];
    const r = await registrarPreliminar(deps({ sireEscritura: puerto }))(ctxDe({ ...T, tipo: "sire.preliminar.registrar" }));
    expect(r).toEqual({ envioId: ENVIO, estado: "pendiente", motivo: "en_curso" });
    expect(puerto!.registrarPreliminar).not.toHaveBeenCalled();
  });

  it("registrar-preliminar, cancelación perdida: el estado queda `desconocido` y no se lanza", async () => {
    bd.leerEnvio.mockResolvedValueOnce(fila({ operacion: "preliminar" })).mockResolvedValue(null);
    bd.listarEnvios.mockResolvedValue([]); // sin un reemplazo o aceptación `sin_errores` previos: se cancela
    bd.transicionarEnvio.mockRejectedValue(perdida());
    const r = await registrarPreliminar(deps())(ctxDe({ ...T, tipo: "sire.preliminar.registrar" }));
    expect(r).toEqual({ envioId: ENVIO, estado: "desconocido", motivo: "en_curso" });
  });

  it("consultar-ticket, transición perdida: informa el estado que leyó (`en_proceso`) como `en_curso`", async () => {
    bd.leerEnvio.mockResolvedValueOnce(fila({ estado: "en_proceso", numTicket: "TK-1" })).mockResolvedValue(null);
    bd.transicionarEnvio.mockRejectedValue(perdida());
    const puerto = { consultarTicket: vi.fn(async () => ({ estado: "sin_errores" })) } as unknown as DepsEnvio["sireEscritura"];
    const r = await consultarTicket(deps({ sireEscritura: puerto }))(ctxDe({ ...T, tipo: "sire.ticket.consultar" }));
    expect(r).toEqual({ envioId: ENVIO, estado: "en_proceso", motivo: "en_curso" });
  });
});
