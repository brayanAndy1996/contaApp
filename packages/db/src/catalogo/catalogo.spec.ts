// Spec 033 (T3, rojo): los repositorios del catalogo global sin BD (tx falsa): SQL estatico con parametros posicionales (nunca el RUC, la
// razon social ni la nota en el texto), mapeo a camelCase y errores reducidos a su SQLSTATE (sin el mensaje original: D-8). El
// comportamiento de las funciones SQL esta en tests/aislamiento/catalogo-global-*.spec.ts. Hasta T10 falla porque los modulos no existen.
//
// CONTRATO (T10 lo implementa en packages/db/src/catalogo/{marcas,plataforma,confirmar}.ts y lo exporta desde el indice):
//   leerMarcasProveedores(tx, rucs: readonly string[]): Promise<{ proveedoresIsc: DocProveedor[]; proveedoresIcbper: DocProveedor[] }>
//     DocProveedor = { tipo: "6", numero: ruc }. Solo envia los RUC 20 validos (^20[0-9]{9}$) y sin repetir, en un unico parametro
//     `text[]`; sin ninguno, no consulta. Lee solo ruc, emisor_isc, emisor_icbper y activa de proveedor_global (D-1); solo las activas.
//   confirmarCorreccion(tx, { compraId, senal: "R-ISC" | "R-ICB" }): Promise<boolean>
//     `select public.correccion_confirmar($1::uuid, $2::text) as confirmada`.
//   crearCatalogoRepo(tx): { listar(token, busqueda, limite), crear(token, datos), editar(token, ruc, edicion), historial(token, ruc,
//     limite), senales(token) } sobre auth.catalogo_* y public.catalogo_senales (firmas en catalogo-global-soporte.ts).
//   Errores: un error con `codigo` = SQLSTATE (p. ej. CA409, CA420, 22023, 42501, P0002) y nada mas del error de pg.
import { describe, expect, it } from "vitest";
import { leerMarcasProveedores } from "./marcas";
import { confirmarCorreccion } from "./confirmar";
import { crearCatalogoRepo } from "./plataforma";

const SESION = Buffer.alloc(32, 4);
const RUC_A = "20701000260";
const RUC_B = "20555000111";
const CANARIO_RAZON = "CANARIO RAZON 033 SAC";
const AHORA = new Date("2026-11-29T10:00:00Z");
const COMPRA = "01920000-0000-7000-8000-0000000033c1";
const U = "01920000-0000-7000-8000-0000000033d1";

function txFalso(rows: unknown[] | ((texto: string) => unknown[])) {
  const llamadas: Array<{ texto: string; valores: unknown[] }> = [];
  const tx = {
    query: async (texto: string, valores: unknown[] = []) => {
      llamadas.push({ texto, valores });
      const r = typeof rows === "function" ? rows(texto) : rows;
      return { rows: r, rowCount: r.length };
    },
  };
  return { tx, llamadas };
}
function txQueFalla(error: Record<string, unknown>) {
  return {
    query: async () => {
      throw Object.assign(new Error(String(error.message ?? "")), error);
    },
  };
}
const ERROR_PG = {
  code: "CA409",
  message: `version de ${RUC_A} ${CANARIO_RAZON}`,
  detail: `Key (ruc)=(${RUC_A})`,
};
async function errorDe(p: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await p;
  } catch (e) {
    return e as Record<string, unknown>;
  }
  throw new Error("se esperaba un error");
}
function sinDatos(e: Record<string, unknown>) {
  const todo = `${String(e.message)} ${JSON.stringify(e)} ${String((e as { stack?: string }).stack ?? "")}`;
  expect(todo).not.toContain(RUC_A);
  expect(todo).not.toContain(CANARIO_RAZON);
  expect(e.cause).toBeUndefined();
  expect(e.detail).toBeUndefined();
}

const FILA = {
  ruc: RUC_A,
  razon_social: CANARIO_RAZON,
  emisor_isc: true,
  emisor_icbper: false,
  nota: "nota",
  activa: true,
  version: 2,
  actualizada_en: AHORA,
};

// =================================================================================================
describe("leerMarcasProveedores (D-1, D-6)", () => {
  it("una sola consulta a proveedor_global con los RUC 20 validos sin repetir como parametro; devuelve las marcas como DocProveedor", async () => {
    const { tx, llamadas } = txFalso([
      { ruc: RUC_A, emisor_isc: true, emisor_icbper: false, activa: true },
      { ruc: RUC_B, emisor_isc: true, emisor_icbper: true, activa: true },
    ]);
    const r = await leerMarcasProveedores(tx, [RUC_A, RUC_B, RUC_A, "10456789012", "2012345678", ""]);
    expect(r).toEqual({
      proveedoresIsc: [
        { tipo: "6", numero: RUC_A },
        { tipo: "6", numero: RUC_B },
      ],
      proveedoresIcbper: [{ tipo: "6", numero: RUC_B }],
    });
    expect(llamadas).toHaveLength(1);
    const { texto, valores } = llamadas[0]!;
    expect(texto).toMatch(/\bproveedor_global\b/);
    expect(texto).toMatch(/\bactiva\b/);
    expect(texto).not.toMatch(/razon_social|\bnota\b|\bversion\b|select \*/);
    expect(texto).not.toContain(RUC_A);
    expect(valores).toHaveLength(1);
    expect([...(valores[0] as string[])].sort()).toEqual([RUC_A, RUC_B].sort());
  });

  it("sin RUC 20 validos no consulta y devuelve listas vacias", async () => {
    const { tx, llamadas } = txFalso([]);
    expect(await leerMarcasProveedores(tx, ["10456789012", "DNI12345"])).toEqual({ proveedoresIsc: [], proveedoresIcbper: [] });
    expect(await leerMarcasProveedores(tx, [])).toEqual({ proveedoresIsc: [], proveedoresIcbper: [] });
    expect(llamadas).toHaveLength(0);
  });

  it("un error de la BD sale solo con su SQLSTATE (sin RUC ni razon social)", async () => {
    const e = await errorDe(leerMarcasProveedores(txQueFalla({ ...ERROR_PG, code: "42501" }), [RUC_A]));
    expect(e.codigo).toBe("42501");
    sinDatos(e);
  });
});

// =================================================================================================
describe("confirmarCorreccion (D-7)", () => {
  it("llama a correccion_confirmar con la compra y la senal y devuelve el booleano", async () => {
    for (const v of [true, false]) {
      const { tx, llamadas } = txFalso([{ confirmada: v }]);
      expect(await confirmarCorreccion(tx, { compraId: COMPRA, senal: "R-ICB" })).toBe(v);
      expect(llamadas).toEqual([
        { texto: expect.stringMatching(/public\.correccion_confirmar\(\$1::uuid, \$2::text\) as confirmada/), valores: [COMPRA, "R-ICB"] },
      ]);
    }
  });

  it("un error sale solo con su SQLSTATE", async () => {
    const e = await errorDe(confirmarCorreccion(txQueFalla({ ...ERROR_PG, code: "P0002" }), { compraId: COMPRA, senal: "R-ISC" }));
    expect(e.codigo).toBe("P0002");
    sinDatos(e);
  });
});

// =================================================================================================
describe("crearCatalogoRepo (D-3, D-4, D-8)", () => {
  const camel = {
    ruc: RUC_A,
    razonSocial: CANARIO_RAZON,
    emisorIsc: true,
    emisorIcbper: false,
    nota: "nota",
    activa: true,
    version: 2,
    actualizadaEn: AHORA,
  };

  it("listar, crear y editar: parametros posicionales en el orden de la firma y la fila en camelCase", async () => {
    const l = txFalso([FILA]);
    expect(await crearCatalogoRepo(l.tx).listar(SESION, "canario", 50)).toEqual([camel]);
    expect(l.llamadas[0]!.texto).toMatch(/auth\.catalogo_listar\(\$1::bytea, \$2::text, \$3::int\)/);
    expect(l.llamadas[0]!.valores).toEqual([SESION, "canario", 50]);

    const c = txFalso([FILA]);
    expect(
      await crearCatalogoRepo(c.tx).crear(SESION, {
        ruc: RUC_A,
        razonSocial: CANARIO_RAZON,
        emisorIsc: true,
        emisorIcbper: false,
        nota: null,
      }),
    ).toEqual(camel);
    expect(c.llamadas[0]!.texto).toMatch(
      /auth\.catalogo_crear\(\$1::bytea, \$2::text, \$3::text, \$4::boolean, \$5::boolean, \$6::text\)/,
    );
    expect(c.llamadas[0]!.valores).toEqual([SESION, RUC_A, CANARIO_RAZON, true, false, null]);

    const e = txFalso([FILA]);
    await crearCatalogoRepo(e.tx).editar(SESION, RUC_A, {
      razonSocial: null,
      emisorIsc: true,
      emisorIcbper: true,
      nota: "n",
      activa: false,
      version: 1,
    });
    expect(e.llamadas[0]!.texto).toMatch(
      /auth\.catalogo_editar\(\$1::bytea, \$2::text, \$3::text, \$4::boolean, \$5::boolean, \$6::text, \$7::boolean, \$8::int\)/,
    );
    expect(e.llamadas[0]!.valores).toEqual([SESION, RUC_A, null, true, true, "n", false, 1]);
    for (const x of [...l.llamadas, ...c.llamadas, ...e.llamadas]) {
      expect(x.texto).not.toContain(RUC_A);
      expect(x.texto).not.toContain(CANARIO_RAZON);
    }
  });

  it("historial y senales mapean sus filas; las senales traen solo ruc, senal y n", async () => {
    const h = txFalso([
      { id: U, ruc: RUC_A, accion: "editado", antes: { version: 1 }, despues: { version: 2 }, usuario_id: U, ocurrida_en: AHORA },
    ]);
    expect(await crearCatalogoRepo(h.tx).historial(SESION, RUC_A, 20)).toEqual([
      { id: U, ruc: RUC_A, accion: "editado", antes: { version: 1 }, despues: { version: 2 }, usuarioId: U, ocurridaEn: AHORA },
    ]);
    expect(h.llamadas[0]!.texto).toMatch(/auth\.catalogo_historial\(\$1::bytea, \$2::text, \$3::int\)/);
    expect(h.llamadas[0]!.valores).toEqual([SESION, RUC_A, 20]);

    const s = txFalso([{ ruc: RUC_A, senal: "R-ISC", n: 3 }]);
    expect(await crearCatalogoRepo(s.tx).senales(SESION)).toEqual([{ ruc: RUC_A, senal: "R-ISC", n: 3 }]);
    expect(s.llamadas[0]!.texto).toMatch(/public\.catalogo_senales\(\$1::bytea\)/);
    expect(s.llamadas[0]!.valores).toEqual([SESION]);
  });

  it("los rechazos salen solo con su SQLSTATE (CA409 version_cambiada, CA420 ruc_existente, 22023, 42501, P0002), sin datos", async () => {
    for (const code of ["CA409", "CA420", "22023", "42501", "P0002"]) {
      const repo = crearCatalogoRepo(txQueFalla({ ...ERROR_PG, code }));
      const e = await errorDe(repo.editar(SESION, RUC_A, { razonSocial: CANARIO_RAZON, emisorIsc: true, emisorIcbper: false, nota: null, activa: true, version: 1 }));
      expect(e.codigo, code).toBe(code);
      sinDatos(e);
    }
    const e = await errorDe(crearCatalogoRepo(txQueFalla({ message: "sin code" })).senales(SESION));
    expect(e.codigo).toBe("desconocido");
  });
});
