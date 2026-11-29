import { HttpException } from "@nestjs/common";
import { CatalogoRepoError } from "@contapp/db";
import { describe, expect, it } from "vitest";
import { aErrorCatalogo, CatalogoError, type CodigoCatalogo } from "./errores-catalogo.js";

// Spec 033 (T20, cobertura): traducción de los SQLSTATE de `auth.catalogo_*` a HTTP (plan 033, «API»). Sin BD. El cuerpo es solo
// `{ codigo }`: nunca el RUC, la razón social ni la nota (D-8). Los casos con BD están en `catalogo.int.spec.ts`.
const TABLA: [string, number, CodigoCatalogo][] = [
  ["42501", 403, "permiso_denegado"],
  ["22023", 400, "entrada_invalida"],
  ["P0002", 404, "no_encontrado"],
  ["CA409", 409, "version_cambiada"],
  ["CA420", 409, "ruc_existente"],
];

describe("CatalogoError", () => {
  it.each(TABLA)("%s → HTTP %i con cuerpo { codigo: %s } y nada más", (_sqlstate, estado, codigo) => {
    const e = new CatalogoError(codigo);
    expect(e).toBeInstanceOf(HttpException);
    expect(e.name).toBe("CatalogoError");
    expect(e.codigo).toBe(codigo);
    expect(e.getStatus()).toBe(estado);
    expect(e.getResponse()).toEqual({ codigo });
  });
});

describe("aErrorCatalogo", () => {
  it.each(TABLA)("el SQLSTATE %s del repositorio se traduce a HTTP %i (%s)", (sqlstate, estado, codigo) => {
    const traducido = aErrorCatalogo(new CatalogoRepoError(sqlstate));
    expect(traducido).toBeInstanceOf(CatalogoError);
    expect((traducido as CatalogoError).codigo).toBe(codigo);
    expect((traducido as CatalogoError).getStatus()).toBe(estado);
    expect(JSON.stringify((traducido as CatalogoError).getResponse())).toBe(JSON.stringify({ codigo }));
  });

  it("un SQLSTATE desconocido del repositorio pasa tal cual (el filtro global lo responde 500 sin detalle)", () => {
    const original = new CatalogoRepoError("XX000");
    expect(aErrorCatalogo(original)).toBe(original);
    const sinCodigo = new CatalogoRepoError("desconocido");
    expect(aErrorCatalogo(sinCodigo)).toBe(sinCodigo);
  });

  it.each([
    ["un Error cualquiera", new Error("boom con 20100070970")],
    ["un HttpException ya traducido", new CatalogoError("no_encontrado")],
    ["un texto", "42501"],
    ["null", null],
    ["undefined", undefined],
    ["un objeto con code de pg pero que no es CatalogoRepoError", { code: "42501" }],
  ])("%s pasa sin traducir", (_n, valor) => {
    expect(aErrorCatalogo(valor)).toBe(valor);
  });
});
