import { describe, expect, it } from "vitest";
import { MENSAJES } from "./acceso";
import {
  FORMULARIO_PROVEEDOR_VACIO,
  MENSAJES_CATALOGO as M,
  cuerpoDeProveedor,
  formularioDe,
  formularioDeSenal,
  mensajeDeErrorCatalogo,
  textoDeCambio,
  validarAlta,
  validarEdicion,
} from "./catalogo";

// Spec 033 (T20, cobertura): ramas de `lib/catalogo.ts` que `/admin/catalogo/page.spec.tsx` no recorre. Funciones puras, sin red.
const PROVEEDOR = {
  ruc: "20100000011",
  razonSocial: null,
  emisorIsc: true,
  emisorIcbper: false,
  nota: null,
  activa: true,
  version: 4,
};

describe("mensajeDeErrorCatalogo · nunca muestra el código ni el cuerpo del servidor", () => {
  it.each([
    [409, { codigo: "ruc_existente" }, M.errores.ruc_existente],
    [409, { codigo: "version_cambiada" }, M.errores.version_cambiada],
    [409, { codigo: "otro" }, MENSAJES.errorGeneral],
    [409, null, MENSAJES.errorGeneral],
    [400, { codigo: "entrada_invalida", detalle: "20100000011" }, M.solicitudInvalida],
    [403, { codigo: "permiso_denegado" }, MENSAJES.sinPermiso],
    [404, { codigo: "no_encontrado" }, MENSAJES.noEncontrado],
    [401, {}, MENSAJES.errorGeneral],
    [500, "texto", MENSAJES.errorGeneral],
    [0, undefined, MENSAJES.errorGeneral],
  ])("HTTP %i con %j → %s", (status, datos, esperado) => {
    expect(mensajeDeErrorCatalogo(status, datos)).toBe(esperado);
  });
});

describe("formularios", () => {
  it("formularioDe pasa null a vacío y formularioDeSenal solo marca ISC o ICBPER según la regla", () => {
    expect(formularioDe(PROVEEDOR)).toEqual({ ruc: PROVEEDOR.ruc, razonSocial: "", emisorIsc: true, emisorIcbper: false, nota: "" });
    expect(formularioDeSenal({ ruc: "20300000033", senal: "R-ISC", n: 3 })).toEqual({ ...FORMULARIO_PROVEEDOR_VACIO, ruc: "20300000033", emisorIsc: true });
    expect(formularioDeSenal({ ruc: "20300000044", senal: "R-ICB", n: 4 })).toEqual({ ...FORMULARIO_PROVEEDOR_VACIO, ruc: "20300000044", emisorIcbper: true });
    expect(formularioDeSenal({ ruc: "20300000055", senal: "DNG", n: 5 })).toEqual({ ...FORMULARIO_PROVEEDOR_VACIO, ruc: "20300000055" });
  });

  it("validarAlta: vacío es null; recorta; RUC, razón social o nota inválidos dan su aviso y no arman cuerpo", () => {
    expect(validarAlta({ ruc: " 20100000011 ", razonSocial: "  ", emisorIsc: true, emisorIcbper: false, nota: " " })).toEqual({
      ok: true,
      cuerpo: { ruc: "20100000011", razonSocial: null, emisorIsc: true, emisorIcbper: false, nota: null },
    });
    expect(validarAlta({ ...FORMULARIO_PROVEEDOR_VACIO, ruc: "10100000011" })).toEqual({ ok: false, error: M.rucInvalido });
    expect(validarAlta({ ...FORMULARIO_PROVEEDOR_VACIO, ruc: "20100000011", razonSocial: "x".repeat(201) })).toEqual({ ok: false, error: M.razonInvalida });
    expect(validarAlta({ ...FORMULARIO_PROVEEDOR_VACIO, ruc: "20100000011", nota: "x".repeat(501) })).toEqual({ ok: false, error: M.notaInvalida });
  });

  it("validarEdicion: reemplazo completo con activa y versión; razón social o nota inválidas dan su aviso", () => {
    expect(validarEdicion({ ...formularioDe(PROVEEDOR), razonSocial: "Razón", nota: "n" }, false, 7)).toEqual({
      ok: true,
      cuerpo: { razonSocial: "Razón", emisorIsc: true, emisorIcbper: false, nota: "n", activa: false, version: 7 },
    });
    expect(validarEdicion({ ...formularioDe(PROVEEDOR), razonSocial: "x".repeat(201) }, true, 1)).toEqual({ ok: false, error: M.razonInvalida });
    expect(validarEdicion({ ...formularioDe(PROVEEDOR), nota: "x".repeat(501) }, true, 1)).toEqual({ ok: false, error: M.notaInvalida });
  });

  it("cuerpoDeProveedor invierte solo `activa` y conserva la versión de la fila", () => {
    expect(cuerpoDeProveedor(PROVEEDOR, false)).toEqual({ razonSocial: null, emisorIsc: true, emisorIcbper: false, nota: null, activa: false, version: 4 });
  });
});

describe("textoDeCambio · texto plano del historial", () => {
  it("null o sin campos: «—»", () => {
    expect(textoDeCambio(null)).toBe(M.sinValor);
    expect(textoDeCambio({})).toBe(M.sinValor);
  });

  it("etiqueta los campos conocidos y deja el nombre de los desconocidos; null → «—», booleanos → Sí/No, números y objetos como texto", () => {
    expect(
      textoDeCambio({ razonSocial: "<b>x</b>", emisorIsc: true, emisorIcbper: false, nota: null, version: 3, extra: { a: 1 }, vacio: undefined }),
    ).toBe(
      `${M.campos.razonSocial}: <b>x</b> · ${M.campos.emisorIsc}: ${M.si} · ${M.campos.emisorIcbper}: ${M.no} · ${M.campos.nota}: ${M.sinValor} · version: 3 · extra: {"a":1} · vacio: ${M.sinValor}`,
    );
  });
});
