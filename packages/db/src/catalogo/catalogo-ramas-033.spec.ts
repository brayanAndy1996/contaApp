// Spec 033 (T20, cobertura): ramas de los repositorios del catálogo global que `catalogo.spec.ts` no recorre, sin BD (tx falsa):
// columnas nulas o ausentes (razón social, nota, antes, después), lectura sin fila, errores que no son de pg, SQLSTATE mal formado y
// marcas con entradas que no son texto. D-8: del error solo sale el SQLSTATE.
import { describe, expect, it } from "vitest";
import { confirmarCorreccion } from "./confirmar";
import { CatalogoRepoError, consultarCatalogo } from "./errores";
import { leerMarcasProveedores } from "./marcas";
import { crearCatalogoRepo } from "./plataforma";

const SESION = Buffer.alloc(32, 7);
const RUC_A = "20100070970";
const RUC_B = "20555000111";
const AHORA = new Date("2026-11-29T10:00:00Z");

function txCon(rows: unknown[]) {
  const llamadas: Array<{ texto: string; valores: unknown[] }> = [];
  return {
    llamadas,
    tx: {
      query: async (texto: string, valores: unknown[] = []) => {
        llamadas.push({ texto, valores });
        return { rows };
      },
    },
  };
}
const txQueLanza = (e: unknown) => ({
  query: async () => {
    throw e;
  },
});

describe("crearCatalogoRepo · columnas nulas o ausentes", () => {
  it("listar: razón social y nota ausentes o nulas salen como null; los RUC salen como texto", async () => {
    const { tx } = txCon([
      { ruc: RUC_A, emisor_isc: true, emisor_icbper: false, activa: true, version: "3", actualizada_en: AHORA },
      { ruc: RUC_B, razon_social: null, emisor_isc: false, emisor_icbper: true, nota: null, activa: false, version: 1, actualizada_en: AHORA },
    ]);
    const r = await crearCatalogoRepo(tx).listar(SESION, null, 50);
    expect(r).toEqual([
      { ruc: RUC_A, razonSocial: null, emisorIsc: true, emisorIcbper: false, nota: null, activa: true, version: 3, actualizadaEn: AHORA },
      { ruc: RUC_B, razonSocial: null, emisorIsc: false, emisorIcbper: true, nota: null, activa: false, version: 1, actualizadaEn: AHORA },
    ]);
  });

  it("crear sin razón social ni nota manda null en sus dos parámetros; con ellas, las manda", async () => {
    const fila = { ruc: RUC_A, razon_social: null, emisor_isc: false, emisor_icbper: false, nota: null, activa: true, version: 1, actualizada_en: AHORA };
    const sin = txCon([fila]);
    await crearCatalogoRepo(sin.tx).crear(SESION, { ruc: RUC_A, emisorIsc: false, emisorIcbper: false });
    expect(sin.llamadas[0]!.valores).toEqual([SESION, RUC_A, null, false, false, null]);
    const con = txCon([fila]);
    await crearCatalogoRepo(con.tx).crear(SESION, { ruc: RUC_A, razonSocial: "Razón", emisorIsc: true, emisorIcbper: true, nota: "n" });
    expect(con.llamadas[0]!.valores).toEqual([SESION, RUC_A, "Razón", true, true, "n"]);
  });

  it("crear y editar sin fila de respuesta: error `desconocido` (nunca un proveedor vacío)", async () => {
    const repo = crearCatalogoRepo(txCon([]).tx);
    await expect(repo.crear(SESION, { ruc: RUC_A, emisorIsc: true, emisorIcbper: false })).rejects.toMatchObject({ name: "CatalogoRepoError", codigo: "desconocido" });
    await expect(
      repo.editar(SESION, RUC_A, { razonSocial: null, emisorIsc: true, emisorIcbper: false, nota: null, activa: true, version: 1 }),
    ).rejects.toMatchObject({ codigo: "desconocido" });
  });

  it("historial con antes o después ausentes o nulos los entrega como null", async () => {
    const { tx } = txCon([
      { id: "h1", ruc: RUC_A, accion: "creado", antes: null, despues: { activa: true }, usuario_id: "u1", ocurrida_en: AHORA },
      { id: "h2", ruc: RUC_A, accion: "editado", usuario_id: "u1", ocurrida_en: AHORA },
    ]);
    const r = await crearCatalogoRepo(tx).historial(SESION, RUC_A, 10);
    expect(r[0]).toMatchObject({ antes: null, despues: { activa: true } });
    expect(r[1]).toMatchObject({ antes: null, despues: null, accion: "editado" });
  });

  it("señales: n llega como número aunque la BD lo mande como texto", async () => {
    const { tx } = txCon([{ ruc: RUC_A, senal: "R-ISC", n: "3" }]);
    expect(await crearCatalogoRepo(tx).senales(SESION)).toEqual([{ ruc: RUC_A, senal: "R-ISC", n: 3 }]);
  });
});

describe("CatalogoRepoError · solo el SQLSTATE (D-8)", () => {
  it.each([
    ["un texto", "boom con 20100070970"],
    ["null", null],
    ["undefined", undefined],
    ["un número", 42],
    ["un objeto sin code", { message: "x 20100070970" }],
    ["un code que no es texto", { code: 42501 }],
    ["un code mal formado (minúsculas)", { code: "ca409" }],
    ["un code de 6 caracteres", { code: "CA4099" }],
  ])("%s → codigo `desconocido`", async (_n, lanzado) => {
    const e = CatalogoRepoError.desde(lanzado);
    expect(e).toBeInstanceOf(CatalogoRepoError);
    expect(e.codigo).toBe("desconocido");
    expect(JSON.stringify(e) + e.message).not.toContain("20100070970");
    await expect(consultarCatalogo(txQueLanza(lanzado), "select 1", [])).rejects.toMatchObject({ codigo: "desconocido" });
  });

  it.each(["42501", "22023", "P0002", "CA409", "CA420"])("el SQLSTATE %s se conserva y nada más", async (code) => {
    const e = await consultarCatalogo(txQueLanza({ code, message: "RUC 20100070970", detail: "razón" }), "select 1", []).catch((x: unknown) => x);
    expect(e).toMatchObject({ codigo: code });
    expect((e as Error).message).toBe(`Error de base de datos en el catalogo (SQLSTATE ${code})`);
    expect((e as { detail?: unknown }).detail).toBeUndefined();
  });
});

describe("leerMarcasProveedores · entradas que no son RUC 20", () => {
  it("descarta lo que no es texto o no cumple ^20[0-9]{9}$; sin nada válido no consulta", async () => {
    const { tx, llamadas } = txCon([]);
    const r = await leerMarcasProveedores(tx, [123 as unknown as string, null as unknown as string, undefined as unknown as string, "10123456789", "2010007097", "2010007097X"]);
    expect(r).toEqual({ proveedoresIsc: [], proveedoresIcbper: [] });
    expect(llamadas).toHaveLength(0);
  });

  it("manda un solo parámetro con los válidos sin repetir y separa las marcas (una fila con ambas marcas va a las dos listas)", async () => {
    const { tx, llamadas } = txCon([
      { ruc: RUC_A, emisor_isc: true, emisor_icbper: true },
      { ruc: RUC_B, emisor_isc: false, emisor_icbper: true },
      { ruc: "20999999991", emisor_isc: false, emisor_icbper: false },
    ]);
    const r = await leerMarcasProveedores(tx, [RUC_A, RUC_B, RUC_A, 5 as unknown as string, "x"]);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.valores).toEqual([[RUC_A, RUC_B]]);
    expect(r.proveedoresIsc).toEqual([{ tipo: "6", numero: RUC_A }]);
    expect(r.proveedoresIcbper).toEqual([
      { tipo: "6", numero: RUC_A },
      { tipo: "6", numero: RUC_B },
    ]);
    expect(r.proveedoresIcbper[0]).not.toBe(r.proveedoresIsc[0]);
  });

  it("un error de la consulta sale como CatalogoRepoError con su SQLSTATE", async () => {
    await expect(leerMarcasProveedores(txQueLanza({ code: "42501", message: RUC_A }), [RUC_A])).rejects.toMatchObject({ codigo: "42501" });
  });
});

describe("confirmarCorreccion · lo que devuelve la función", () => {
  it("un booleano `false` (RUC 10 o aporte apagado) sale como false y `true` como true", async () => {
    expect(await confirmarCorreccion(txCon([{ confirmada: false }]).tx, { compraId: "01920000-0000-7000-8000-0000000033c1", senal: "R-ISC" })).toBe(false);
    expect(await confirmarCorreccion(txCon([{ confirmada: true }]).tx, { compraId: "01920000-0000-7000-8000-0000000033c1", senal: "R-ICB" })).toBe(true);
  });
});
