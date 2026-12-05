import { describe, expect, it } from "vitest";
import { definicionDe, rolesPermitidos } from "./index.js";

// Spec 044 · T2 (rojo; plan «Archivos»): tipo nuevo `sire.propuesta.importar`, el trabajo que lee el archivo que el contador subió en
// «Importar propuesta» de compras y lo persiste con el persistidor de la descarga.
//  - cola `sire`, canal `ninguno` (no llama a SUNAT), credencial `null`, permiso `sire.descargar` (el de la descarga), idempotente.
//  - parámetros estrictos `{ periodo, libro: "compras", objeto }`: `periodo` AAAAMM con mes 01-12; `libro` solo `compras`; `objeto` la ruta
//    `importaciones/{tenant}/{cliente}/{uuid}` del almacenamiento (ni `..`, ni otra área, ni extensión); cualquier otra clave se rechaza.
//    El cliente va en el trabajo, no en el payload; el contenido del archivo nunca viaja por la cola.
const TIPO = "sire.propuesta.importar";
const T = "0b6f1c1e-5d0a-4b53-9d0e-3f1f6a1b2c3d";
const C = "7a9c2e44-1f3b-4c6d-8e5a-9b0c1d2e3f4a";
const ID = "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f";
const OBJETO = `importaciones/${T}/${C}/${ID}`;

describe("catálogo 044: sire.propuesta.importar", () => {
  it("tiene la forma exacta del plan", () => {
    expect(definicionDe(TIPO)).toMatchObject({
      tipo: TIPO,
      cola: "sire",
      canal: "ninguno",
      credencial: null,
      permiso: "sire.descargar",
      idempotente: true,
    });
  });

  it("el permiso existe y lo tienen roles (el mismo de la descarga)", () => {
    const roles = rolesPermitidos(definicionDe(TIPO).permiso);
    expect(roles).not.toBeNull();
    expect(roles).toEqual(rolesPermitidos(definicionDe("sire.propuesta.descargar").permiso));
  });
});

describe("catálogo 044: parámetros { periodo, libro, objeto }", () => {
  const ok = (v: unknown) => definicionDe(TIPO).parametros.safeParse(v).success;

  it("devuelve los valores tal cual", () => {
    const r = definicionDe(TIPO).parametros.safeParse({ periodo: "202610", libro: "compras", objeto: OBJETO });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ periodo: "202610", libro: "compras", objeto: OBJETO });
  });

  it.each([
    ["libro ventas", { periodo: "202610", libro: "ventas", objeto: OBJETO }],
    ["sin libro", { periodo: "202610", objeto: OBJETO }],
    ["sin objeto", { periodo: "202610", libro: "compras" }],
    ["sin periodo", { libro: "compras", objeto: OBJETO }],
    ["clave de más (clienteId)", { periodo: "202610", libro: "compras", objeto: OBJETO, clienteId: C }],
    ["clave de más (contenido)", { periodo: "202610", libro: "compras", objeto: OBJETO, contenido: "Ruc|Periodo" }],
    ["periodo con guion", { periodo: "2026-10", libro: "compras", objeto: OBJETO }],
    ["periodo mes 13", { periodo: "202613", libro: "compras", objeto: OBJETO }],
    ["periodo número", { periodo: 202610, libro: "compras", objeto: OBJETO }],
  ])("rechaza %s", (_n, v) => {
    expect(ok(v)).toBe(false);
  });

  it.each([
    ["con «..»", `importaciones/${T}/../${ID}`],
    ["ruta de XML", `xml/${T}/${C}/${ID}.xml`],
    ["ruta de otra área", `archivos/${T}/${C}/${ID}.zip`],
    ["con extensión", `${OBJETO}.txt`],
    ["absoluta", `/${OBJETO}`],
    ["nombre del usuario", "ventas-octubre.txt"],
    ["un nivel de menos", `importaciones/${T}/${ID}`],
    ["vacía", ""],
    ["número", 1],
    ["null", null],
  ])("rechaza el objeto %s", (_n, objeto) => {
    expect(ok({ periodo: "202610", libro: "compras", objeto })).toBe(false);
  });
});
