import { ORDENES_COMPRAS } from "@contapp/shared";
import { describe, expect, it, vi } from "vitest";
import { leerExtrasGrilla, listarCompras, type CursorListado, type FiltrosListado } from "./lectura";
import { ORDENES_LISTADO } from "./orden";

// Spec 058a · T3. Lo que no necesita BD: la lista de órdenes es cerrada y un cursor que no es de la petición se rechaza sin consultar.
const ID = "01920000-0000-7000-8000-0000000003a1";
const POSICION = { fecha: "2026-10-05", serie: "F001", numero: "1", id: ID };

const listar = async (f: Omit<FiltrosListado, "limite">) => {
  const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
  const codigo = await listarCompras({ query }, ID, "202610", { limite: 2, ...f }).then(
    () => "ok",
    (e: { codigo?: string }) => e.codigo,
  );
  return { codigo, query };
};

describe("orden del listado de compras", () => {
  it("ordena por las mismas columnas que el contrato", () => {
    expect([...ORDENES_LISTADO].sort()).toEqual([...ORDENES_COMPRAS].sort());
  });

  it.each(["total; drop table compra", "constructor", "__proto__", "total asc"])("rechaza el orden «%s» sin consultar", async (orden) => {
    const { codigo, query } = await listar({ orden: orden as "total" });
    expect(codigo).toBe("orden_invalido");
    expect(query).not.toHaveBeenCalled();
  });

  it("rechaza un sentido desconocido sin consultar", async () => {
    const { codigo, query } = await listar({ orden: "total", sentido: "desc nulls first" as "desc" });
    expect(codigo).toBe("orden_invalido");
    expect(query).not.toHaveBeenCalled();
  });

  const con = (orden: CursorListado["orden"], clave?: string | null): CursorListado => ({ ...POSICION, orden, sentido: "asc", clave });
  it.each<[string, Omit<FiltrosListado, "limite">]>([
    ["el de hoy, en otro orden", { orden: "total", cursor: POSICION }],
    ["de otra columna", { orden: "total", cursor: con("biDg", "1.00") }],
    ["de otro sentido", { orden: "total", sentido: "desc", cursor: con("total", "1.00") }],
    ["con clave, en el orden por defecto", { cursor: con("total", "1.00") }],
    ["sin clave", { orden: "total", cursor: con("total") }],
    ["vacío en una columna que nunca lo está", { orden: "total", cursor: con("total", null) }],
    ["un monto que no es número", { orden: "total", cursor: con("total", "1e5") }],
    ["una fecha que no existe", { orden: "vencimiento", cursor: con("vencimiento", "2026-02-31") }],
    ["una posición fuera de rango", { orden: "estado", cursor: con("estado", "10") }],
    ["un texto de 61", { orden: "glosa", cursor: con("glosa", "x".repeat(61)) }],
    ["un texto con NUL", { orden: "proveedor", cursor: con("proveedor", "a\0") }],
  ])("rechaza un cursor %s", async (_n, f) => {
    const { codigo, query } = await listar(f);
    expect(codigo).toBe("cursor_invalido");
    expect(query).not.toHaveBeenCalled();
  });

  it("la clave viaja como parámetro, nunca en el texto", async () => {
    const { codigo, query } = await listar({ orden: "glosa", cursor: con("glosa", "'; drop table compra; --") });
    expect(codigo).toBe("ok");
    const [texto, valores] = query.mock.calls.find(([t]) => t.includes("from compra ")) as [string, unknown[]];
    expect(texto).not.toContain("drop table");
    expect(valores.at(-1)).toBe("'; drop table compra; --");
  });
});

describe("leerExtrasGrilla", () => {
  it("corta la glosa a 200 como los cuenta el contrato, sin partir un emoji", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: ID, corregida: false, glosa: `${"x".repeat(199)}😀fin`, mas: 1 }], rowCount: 1 });
    expect((await leerExtrasGrilla({ query }, [ID])).get(ID)?.glosa).toEqual({ texto: "x".repeat(199), mas: 1 });
  });

  it("sin ids válidos no consulta", async () => {
    const query = vi.fn();
    expect((await leerExtrasGrilla({ query }, ["no-es-uuid"])).size).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });
});
