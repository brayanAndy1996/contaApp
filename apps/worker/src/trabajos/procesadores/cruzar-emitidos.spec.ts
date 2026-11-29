// Spec 035, T4 (rojo): `sol.ventas.cruzar` sin BD ni Redis. BD y puerto son dobles. Fija el contrato fino del procesador
// (test/cruce-ventas.ts, cabecera): parámetros, una sola lectura de SOL fuera de transacción, validación todo o nada, tope de 20 000,
// errores del puerto que salen tal cual y sin escribir, una sola llamada a `registrarCruce`, `22023`, `resultado` de solo conteos y
// secreto descifrado una vez (D-3, D-9; CA-4, CA-8). El procesador se carga en cada prueba: mientras no exista falla con «no implementado».
import {
  ErrorCredencial,
  ErrorDatos,
  ErrorPortal,
  ErrorTransitorio,
  type ComprobanteEmitidoSol,
} from "@contapp/sunat";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CANARIOS_EMITIDO,
  ESPERADO_BASE,
  emitido,
  emitidosBase,
  emitidosMuchos,
} from "../../../test/cruce-ventas.js";
import { volcado } from "../../../test/soporte.js";

const h = vi.hoisted(() => {
  class VentasRepoError extends Error {
    readonly codigo: string;
    constructor(codigo: string) {
      super(`Error de base de datos en ventas (SQLSTATE ${codigo})`);
      this.name = "VentasRepoError";
      this.codigo = codigo;
    }
  }
  return {
    VentasRepoError,
    registrar: vi.fn<(tx: unknown, e: unknown) => Promise<string>>(
      async () => "cruce-1",
    ),
    credenciales: vi.fn(async (): Promise<{ id: string; tipo: string }[]> => [
      { id: "cred-1", tipo: "sol" },
    ]),
    abiertas: 0,
  };
});
vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  estadoCredenciales: h.credenciales,
  registrarCruce: h.registrar,
  VentasRepoError: h.VentasRepoError,
}));

const RUC = "20700000002";
const PERIODO = "202610";

const trabajo = (parametros: unknown, extra: Record<string, unknown> = {}) => ({
  id: "0190a000-0000-7000-8000-0000000000a1",
  tenantId: "0190a000-0000-7000-8000-0000000000e1",
  clienteId: "0190a000-0000-7000-8000-0000000000c1",
  ruc: RUC,
  tipo: "sol.ventas.cruzar",
  parametros,
  intentos: 0,
  creadoPor: null,
  ...extra,
});
const ctx = (parametros: unknown) => ({
  trabajo: trabajo(parametros),
  conToken: async <T>(f: (t: string) => Promise<T>) => f("tok"),
});

type Respuesta = unknown;

async function cargar(): Promise<
  (d: unknown) => (c: unknown) => Promise<Record<string, unknown>>
> {
  const ruta = "./cruzar-emitidos.js";
  let m: Record<string, unknown>;
  try {
    m = (await import(/* @vite-ignore */ ruta)) as Record<string, unknown>;
  } catch {
    throw new Error(
      "no implementado: procesadores/cruzar-emitidos.ts (spec 035, T10)",
    );
  }
  if (typeof m.cruzarEmitidosSol !== "function")
    throw new Error(
      "no implementado: cruzarEmitidosSol en cruzar-emitidos.ts (spec 035, T10)",
    );
  return m.cruzarEmitidosSol as never;
}

/**
 * `respuesta`: lo que devuelve el puerto (lista, o un `Error` que lanza).
 * Sin argumento = lista base; un `undefined` explícito llega tal cual al puerto.
 */
async function armar(...args: [respuesta?: Respuesta]) {
  const respuesta: Respuesta = args.length === 0 ? emitidosBase() : args[0];
  const secreto = {
    usar: <T>(f: (v: unknown) => T): T => f({ usuario: "usu", clave: "cla" }),
    destruir: vi.fn(),
  };
  const descifrar = vi.fn(async () => secreto);
  const llamadas: { cred: unknown; periodo: string; abiertas: number }[] = [];
  const solEmitidos = {
    listarComprobantesEmitidos: vi.fn(
      async (cred: unknown, o: { periodo: string }) => {
        llamadas.push({ cred, periodo: o.periodo, abiertas: h.abiertas });
        if (respuesta instanceof Error) throw respuesta;
        return respuesta;
      },
    ),
  };
  const escrituras = { n: 0, abiertas: [] as number[] };
  const db = {
    withTenant: async (_c: unknown, f: (tx: unknown) => Promise<unknown>) => {
      h.abiertas += 1;
      try {
        return await f({});
      } finally {
        h.abiertas -= 1;
      }
    },
  };
  h.registrar.mockImplementation(async () => {
    escrituras.n += 1;
    escrituras.abiertas.push(h.abiertas);
    return "cruce-1";
  });
  const cruzarEmitidosSol = await cargar();
  const proc = cruzarEmitidosSol({
    db: db as never,
    servicio: { descifrarCredencial: descifrar } as never,
    solEmitidos: solEmitidos as never,
  });
  return { proc, solEmitidos, descifrar, secreto, llamadas, escrituras };
}

beforeEach(() => {
  h.registrar.mockReset();
  h.registrar.mockResolvedValue("cruce-1");
  h.credenciales.mockReset();
  h.credenciales.mockResolvedValue([{ id: "cred-1", tipo: "sol" }]);
  h.abiertas = 0;
});

describe("parámetros", () => {
  it.each([
    undefined,
    null,
    {},
    "202610",
    { periodo: "202613" },
    { periodo: "202600" },
    { periodo: "2026-10" },
    { periodo: 202610 },
    { periodo: "202610", extra: 1 },
  ])(
    "parámetros inválidos (%j): ErrorDatos sin descifrar ni llamar a SOL ni escribir",
    async (parametros) => {
      const { proc, solEmitidos, descifrar } = await armar();
      await expect(proc(ctx(parametros) as never)).rejects.toBeInstanceOf(
        ErrorDatos,
      );
      expect(solEmitidos.listarComprobantesEmitidos).not.toHaveBeenCalled();
      expect(descifrar).not.toHaveBeenCalled();
      expect(h.registrar).not.toHaveBeenCalled();
    },
  );
});

describe("credencial", () => {
  it("el cliente sin credencial SOL: ErrorCredencial sin descifrar, sin SOL y sin escribir", async () => {
    h.credenciales.mockResolvedValue([{ id: "x", tipo: "sire_api" }]);
    const { proc, solEmitidos, descifrar } = await armar();
    await expect(
      proc(ctx({ periodo: PERIODO }) as never),
    ).rejects.toBeInstanceOf(ErrorCredencial);
    expect(descifrar).not.toHaveBeenCalled();
    expect(solEmitidos.listarComprobantesEmitidos).not.toHaveBeenCalled();
    expect(h.registrar).not.toHaveBeenCalled();
  });

  it("descifra UNA vez (motivo = tipo del trabajo), destruye el secreto y pasa {ruc, usuarioSol, claveSol} a SOL", async () => {
    const { proc, descifrar, secreto, llamadas } = await armar();
    await proc(ctx({ periodo: PERIODO }) as never);
    expect(descifrar).toHaveBeenCalledTimes(1);
    expect(descifrar.mock.calls[0]).toEqual([
      { tenantId: trabajo({}).tenantId },
      "cred-1",
      "sol.ventas.cruzar",
    ]);
    expect(secreto.destruir).toHaveBeenCalled();
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.cred).toEqual({
      ruc: RUC,
      usuarioSol: "usu",
      claveSol: "cla",
    });
  });
});

describe("lectura de SOL (D-3)", () => {
  it("UNA llamada al puerto con el periodo pedido (solo esa clave) y sin transacción abierta", async () => {
    const { proc, solEmitidos, llamadas } = await armar();
    await proc(ctx({ periodo: PERIODO }) as never);
    expect(solEmitidos.listarComprobantesEmitidos).toHaveBeenCalledTimes(1);
    expect(llamadas[0]!.periodo).toBe(PERIODO);
    expect(llamadas[0]!.abiertas, "SOL se lee fuera de transacción").toBe(0);
    expect(
      Object.keys(
        solEmitidos.listarComprobantesEmitidos.mock.calls[0]![1] as object,
      ),
    ).toEqual(["periodo"]);
  });

  it.each([
    ["ErrorCredencial", new ErrorCredencial()],
    ["ErrorTransitorio", new ErrorTransitorio()],
    ["ErrorPortal", new ErrorPortal()],
    ["ErrorDatos", new ErrorDatos()],
  ])(
    "%s del puerto sale tal cual y no escribe (lo clasifica el ejecutor de 008)",
    async (_nombre, error) => {
      const { proc } = await armar(error);
      await expect(proc(ctx({ periodo: PERIODO }) as never)).rejects.toBe(
        error,
      );
      expect(h.registrar).not.toHaveBeenCalled();
    },
  );

  it("una lista vacía es un cruce válido: se registra un encabezado sin filas y el resultado es 0/0/0", async () => {
    const { proc, escrituras } = await armar([]);
    const r = await proc(ctx({ periodo: PERIODO }) as never);
    expect(escrituras.n).toBe(1);
    expect(
      (h.registrar.mock.calls[0]![1] as { emitidos: unknown[] }).emitidos,
    ).toEqual([]);
    expect(r).toEqual({ emitidos: 0, vigentes: 0, anulados: 0 });
  });

  it("una respuesta que no es lista es ErrorDatos sin escribir", async () => {
    for (const mala of [null, undefined, {}, "x", 5]) {
      h.registrar.mockClear();
      const { proc } = await armar(mala);
      await expect(
        proc(ctx({ periodo: PERIODO }) as never),
      ).rejects.toBeInstanceOf(ErrorDatos);
      expect(h.registrar).not.toHaveBeenCalled();
    }
  });
});

describe("escritura única y resultado (D-3, D-9)", () => {
  it("UNA llamada a registrarCruce, dentro de un withTenant, con cliente, periodo, trabajo y todas las filas con su clave normalizada", async () => {
    const { proc, escrituras } = await armar();
    const r = await proc(ctx({ periodo: PERIODO }) as never);

    expect(h.registrar).toHaveBeenCalledTimes(1);
    expect(escrituras.n).toBe(1);
    expect(escrituras.abiertas, "escribe dentro de una transacción").toEqual([
      1,
    ]);
    const e = h.registrar.mock.calls[0]![1] as {
      clienteId: string;
      periodo: string;
      trabajoId: string;
      emitidos: { clave: string; total: string; estado: string }[];
    };
    expect(e.clienteId).toBe(trabajo({}).clienteId);
    expect(e.periodo).toBe(PERIODO);
    expect(e.trabajoId).toBe(trabajo({}).id);
    expect(e.emitidos.map((x) => x.clave).sort()).toEqual([
      "01|F001|55",
      "03|B001|291",
      "03|B001|292", // `b001` y `00292` del anulado: misma normalización que 013 D17
      "07|BC01|7",
    ]);
    expect(r).toEqual(ESPERADO_BASE);
  });

  it("los montos y el tipo de cambio llegan como cadenas, sin pasar por number (3.752, negativo de la 07 y null)", async () => {
    const { proc } = await armar();
    await proc(ctx({ periodo: PERIODO }) as never);
    const e = h.registrar.mock.calls[0]![1] as {
      emitidos: Record<string, unknown>[];
    };
    const usd = e.emitidos.find((x) => x.clave === "01|F001|55")!;
    expect(usd).toMatchObject({
      moneda: "USD",
      tipoCambio: "3.752",
      total: "1180.00",
      baseGravada: "1000.00",
    });
    const nota = e.emitidos.find((x) => x.clave === "07|BC01|7")!;
    expect(nota).toMatchObject({ total: "-118.00", igv: "-18.00" });
    const anulado = e.emitidos.find((x) => x.clave === "03|B001|292")!;
    expect(anulado).toMatchObject({
      estado: "anulado",
      igv: null,
      baseGravada: null,
    });
    for (const f of e.emitidos)
      for (const campo of [
        "total",
        "baseGravada",
        "igv",
        "exonerada",
        "inafecta",
        "isc",
        "icbper",
        "otros",
        "tipoCambio",
      ])
        expect(["string", "object"], campo).toContain(typeof f[campo]);
    // `object` solo puede ser null.
    for (const f of e.emitidos)
      for (const v of Object.values(f))
        if (typeof v === "object") expect(v).toBeNull();
  });

  it("`<script>` en el nombre del receptor pasa tal cual a la función (se escapa al mostrar, no al guardar)", async () => {
    const { proc } = await armar();
    await proc(ctx({ periodo: PERIODO }) as never);
    const e = h.registrar.mock.calls[0]![1] as {
      emitidos: { nombreReceptor: string | null }[];
    };
    expect(e.emitidos.map((x) => x.nombreReceptor)).toContain(
      "<script>alert(1)</script>",
    );
  });

  it("`resultado` = {emitidos, vigentes, anulados}: solo conteos enteros, sin el RUC ni datos de los comprobantes", async () => {
    const { proc } = await armar(
      emitidosBase().map((x) => ({
        ...x,
        docReceptor: CANARIOS_EMITIDO.docReceptor,
        total: CANARIOS_EMITIDO.totalGrande,
      })),
    );
    const r = await proc(ctx({ periodo: PERIODO }) as never);
    expect(Object.keys(r).sort()).toEqual(["anulados", "emitidos", "vigentes"]);
    expect(Object.values(r).every((v) => Number.isInteger(v))).toBe(true);
    const texto = JSON.stringify(r);
    for (const secreto of [
      RUC,
      CANARIOS_EMITIDO.docReceptor,
      CANARIOS_EMITIDO.totalGrande,
    ])
      expect(texto).not.toContain(secreto);
  });
});

describe("todo o nada: fila ilegible (CA-4)", () => {
  const ilegibles: [string, Partial<Record<keyof ComprobanteEmitidoSol, unknown>>][] =
    [
      ["total no decimal", { total: "abc" }],
      ["total con coma", { total: "1,5" }],
      ["total number", { total: 118 }],
      ["total ausente", { total: null }],
      ["componente con coma", { baseGravada: "12,50" }],
      ["componente number", { igv: 18 }],
      ["tipo de cambio number", { moneda: "USD", tipoCambio: 3.752 }],
      ["tipo de cambio no decimal", { moneda: "USD", tipoCambio: "x" }],
      ["fecha con otro formato", { fechaEmision: "15/10/2026" }],
      ["fecha imposible", { fechaEmision: "2026-13-45" }],
      ["moneda desconocida", { moneda: "EUR" }],
      ["estado desconocido", { estado: "pendiente" }],
      ["fuente desconocida", { fuente: "otra" }],
      ["serie vacía", { serie: "" }],
      ["número vacío", { numero: "" }],
      ["tipo vacío", { tipo: "" }],
    ];

  it.each(ilegibles)(
    "%s: ErrorDatos y no se registra nada (ni siquiera las filas buenas)",
    async (_caso, malo) => {
      const filas = [...emitidosBase(), emitido({ ...(malo as object) })];
      const { proc } = await armar(filas);
      await expect(
        proc(ctx({ periodo: PERIODO }) as never),
      ).rejects.toBeInstanceOf(ErrorDatos);
      expect(h.registrar).not.toHaveBeenCalled();
    },
  );

  it("una fila que no es objeto es ErrorDatos sin escribir", async () => {
    for (const mala of [null, 5, "x", []]) {
      h.registrar.mockClear();
      const { proc } = await armar([emitido(), mala]);
      await expect(
        proc(ctx({ periodo: PERIODO }) as never),
      ).rejects.toBeInstanceOf(ErrorDatos);
      expect(h.registrar).not.toHaveBeenCalled();
    }
  });

  it("el error de una fila ilegible no copia sus datos (CA-8): ni documento, ni nombre ni montos", async () => {
    const { proc } = await armar([
      emitido({
        docReceptor: CANARIOS_EMITIDO.docReceptor,
        nombreReceptor: CANARIOS_EMITIDO.nombreReceptor,
        total: `${CANARIOS_EMITIDO.totalGrande}x`,
      }),
    ]);
    const e = await proc(ctx({ periodo: PERIODO }) as never).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(ErrorDatos);
    const texto = volcado(e);
    for (const v of [
      CANARIOS_EMITIDO.docReceptor,
      CANARIOS_EMITIDO.nombreReceptor,
      CANARIOS_EMITIDO.totalGrande,
      RUC,
    ])
      expect(texto).not.toContain(v);
  });
});

describe("tope de 20 000 emitidos (CA-4)", () => {
  it("20 000 filas se registran en una sola llamada", async () => {
    const { proc } = await armar(emitidosMuchos(20_000));
    const r = await proc(ctx({ periodo: PERIODO }) as never);
    expect(h.registrar).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ emitidos: 20_000, vigentes: 20_000, anulados: 0 });
  });

  it("20 001 filas: ErrorDatos con detalle `cruce_demasiado_grande` y no se llama a registrarCruce", async () => {
    const { proc } = await armar(emitidosMuchos(20_001));
    const e = await proc(ctx({ periodo: PERIODO }) as never).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(ErrorDatos);
    expect(e).toMatchObject({ detalle: "cruce_demasiado_grande" });
    expect(h.registrar).not.toHaveBeenCalled();
  });
});

describe("errores de la función acotada (D-3)", () => {
  it("`22023` (filas rechazadas por la función) es ErrorDatos, determinista: sin reintentos", async () => {
    const { proc } = await armar();
    h.registrar.mockRejectedValue(new h.VentasRepoError("22023"));
    await expect(
      proc(ctx({ periodo: PERIODO }) as never),
    ).rejects.toBeInstanceOf(ErrorDatos);
    expect(h.registrar).toHaveBeenCalledTimes(1);
  });

  it("cualquier otro SQLSTATE sale tal cual para que 008 lo clasifique", async () => {
    for (const codigo of ["40001", "P0002", "08006", "desconocido"]) {
      const { proc } = await armar();
      const falla = new h.VentasRepoError(codigo);
      h.registrar.mockRejectedValue(falla);
      await expect(
        proc(ctx({ periodo: PERIODO }) as never),
      ).rejects.toBe(falla);
    }
  });
});

describe("CA-8: lo que no debe salir de la tabla", () => {
  it("ni el error del procesador ni el `resultado` llevan la clave SOL, el RUC, documentos, nombres ni montos", async () => {
    const filas = emitidosBase().map((x) => ({
      ...x,
      docReceptor: CANARIOS_EMITIDO.docReceptor,
      nombreReceptor: CANARIOS_EMITIDO.nombreReceptor,
      total: CANARIOS_EMITIDO.totalGrande,
      igv: CANARIOS_EMITIDO.igvGrande,
    }));
    const { proc } = await armar(filas);
    const r = await proc(ctx({ periodo: PERIODO }) as never);
    const mala = await (
      await armar([{ ...filas[0]!, total: "no-es-monto" }])
    )
      .proc(ctx({ periodo: PERIODO }) as never)
      .catch((x: unknown) => x);
    for (const salida of [r, mala]) {
      const texto = volcado(salida);
      for (const v of [
        "usu",
        "cla",
        RUC,
        CANARIOS_EMITIDO.docReceptor,
        CANARIOS_EMITIDO.nombreReceptor,
        CANARIOS_EMITIDO.totalGrande,
        CANARIOS_EMITIDO.igvGrande,
      ])
        if (v.length > 3) expect(texto).not.toContain(v);
    }
  });
});
