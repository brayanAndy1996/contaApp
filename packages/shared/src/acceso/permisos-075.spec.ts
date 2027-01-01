import { describe, expect, it } from "vitest";
import {
  PERMISOS,
  PERMISOS_ROL_PROPIO,
  REQUISITOS_PERMISO,
  ROLES,
  permisosEfectivos,
  tienePermiso,
  validarCombinacion,
  type Rol,
} from "./index.js";

// Spec 075 · T1 (rojo). Permiso `buzon.autorizar_lectura` (spec 075 A-2, CA-2; plan 075, Contratos).
//  - PERMISOS lo suma justo después de `buzon.atender` (26 en total).
//  - Requiere `buzon.ver` y `clientes.ver`. Lo tienen Dueño y Administrador; Contador, Asistente y Lectura no.
//  - Es asignable a un rol propio.
// El permiso se usa como texto para que la prueba falle por valor y no por tipo.
const AUTORIZAR = "buzon.autorizar_lectura";
const catalogo = PERMISOS as readonly string[];
const tiene = (rol: Rol) => tienePermiso(rol, AUTORIZAR as never);

describe("permiso buzon.autorizar_lectura: catálogo", () => {
  it("está en el catálogo, sin repetir, y el catálogo pasa a 26", () => {
    expect(catalogo).toContain(AUTORIZAR);
    expect(new Set(catalogo).size).toBe(catalogo.length);
    expect(catalogo).toHaveLength(26);
  });
  it("va justo después de buzon.atender", () => {
    expect(catalogo.indexOf(AUTORIZAR)).toBe(catalogo.indexOf("buzon.atender") + 1);
  });
});

describe("permiso buzon.autorizar_lectura: roles de sistema", () => {
  it.each<Rol>(["dueno", "admin"])("%s lo tiene", (rol) => {
    expect(tiene(rol)).toBe(true);
  });
  it.each<Rol>(["contador", "asistente", "lectura"])("%s no lo tiene", (rol) => {
    expect(catalogo).toContain(AUTORIZAR);
    expect(tiene(rol)).toBe(false);
  });
  it("solo dueno y admin", () => {
    expect(ROLES.filter(tiene).sort()).toEqual(["admin", "dueno"]);
  });
});

describe("permiso buzon.autorizar_lectura: requisitos y roles propios", () => {
  it("es asignable a un rol propio", () => {
    expect(PERMISOS_ROL_PROPIO as readonly string[]).toContain(AUTORIZAR);
  });
  it("requiere buzon.ver y clientes.ver", () => {
    const req = (REQUISITOS_PERMISO as Record<string, readonly string[] | undefined>)[AUTORIZAR] ?? [];
    expect([...req].sort()).toEqual(["buzon.ver", "clientes.ver"]);
  });
  it("sin buzon.ver es combinacion_invalida y lo nombra", () => {
    expect(validarCombinacion(["clientes.ver", AUTORIZAR], "asignado")).toEqual({
      ok: false,
      error: "combinacion_invalida",
      permiso: "buzon.ver",
    });
  });
  it("sin clientes.ver es combinacion_invalida y lo nombra", () => {
    expect(validarCombinacion(["buzon.ver", AUTORIZAR], "global")).toEqual({
      ok: false,
      error: "combinacion_invalida",
      permiso: "clientes.ver",
    });
  });
  it("con los dos requisitos es válido y queda efectivo en el rol propio", () => {
    const permisos = ["clientes.ver", "buzon.ver", AUTORIZAR];
    expect(validarCombinacion(permisos, "asignado")).toEqual({ ok: true });
    const e = permisosEfectivos("propio", { permisos: permisos as never, alcance: "asignado" });
    expect((e.permisos as ReadonlySet<string>).has(AUTORIZAR)).toBe(true);
  });
});
