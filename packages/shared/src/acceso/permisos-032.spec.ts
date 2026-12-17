import { describe, expect, it } from "vitest";
import {
  PERMISOS,
  PERMISOS_POR_ROL,
  PERMISOS_ROL_PROPIO,
  ROLES,
  permisosEfectivos,
  tienePermiso,
  validarCombinacion,
  type Rol,
} from "./index.js";

// Spec 032 · T3 (rojo). Permiso `sire.enviar` (spec 032 P-5, R-1; plan 032, Contratos: HTTP; CA-2).
// Contrato fijado por estas pruebas (packages/shared/src/acceso/{permisos,roles,combinacion}.ts):
//  - PERMISOS suma `sire.enviar` (25 en total, con forma modulo.accion). Es distinto de `sire.aprobar_generar` (generar el archivo no
//    autoriza enviarlo a SUNAT).
//  - Lo tienen Dueño y Administrador (el Administrador es «todo menos plan.gestionar», 01 §4). Contador, Asistente y Lectura NO.
//    «Asignable a otros roles» (P-5): entra en PERMISOS_ROL_PROPIO y un rol propio puede llevarlo.
//  - U3 (030): como todo permiso de cliente, `sire.enviar` exige `clientes.ver`; sin él, `combinacion_invalida` que nombra `clientes.ver`.
//  - El resto de la matriz de roles no cambia (contador 14, asistente 8, lectura 4).
// El tipo `Permiso` se estrecha con el catálogo; aquí se usa texto para que la prueba falle por valor y no por tipo.
const ENVIAR = "sire.enviar";
const tiene = (rol: Rol, p: string) => tienePermiso(rol, p as never);

describe("permiso sire.enviar", () => {
  it("está en el catálogo, sin repetir, y el catálogo pasa a 25", () => {
    expect(PERMISOS as readonly string[]).toContain(ENVIAR);
    expect(new Set(PERMISOS).size).toBe(PERMISOS.length);
    expect(PERMISOS).toHaveLength(25);
  });
  it("tiene la forma modulo.accion del resto del catálogo", () => {
    expect(PERMISOS as readonly string[]).toContain(ENVIAR);
    expect(ENVIAR).toMatch(/^[a-z]+\.[a-z_]+$/);
  });
  it.each<Rol>(["dueno", "admin"])("%s puede enviar a SUNAT", (rol) => {
    expect(tiene(rol, ENVIAR)).toBe(true);
    expect((PERMISOS_POR_ROL[rol] as ReadonlySet<string>).has(ENVIAR)).toBe(true);
  });
  it.each<Rol>(["contador", "asistente", "lectura"])("%s no puede enviar a SUNAT por defecto", (rol) => {
    expect(tiene(rol, ENVIAR)).toBe(false);
    expect((PERMISOS_POR_ROL[rol] as ReadonlySet<string>).has(ENVIAR)).toBe(false);
  });
  it("exactamente dos roles lo tienen: dueno y admin", () => {
    expect(ROLES.filter((r) => tiene(r, ENVIAR)).sort()).toEqual(["admin", "dueno"]);
  });
  it("es un permiso distinto de sire.aprobar_generar: el Contador genera pero no envía", () => {
    expect(PERMISOS as readonly string[]).toContain(ENVIAR);
    expect(ENVIAR).not.toBe("sire.aprobar_generar");
    expect(tiene("contador", "sire.aprobar_generar")).toBe(true);
    expect(tiene("contador", ENVIAR)).toBe(false);
  });
  it("quien envía puede ver los clientes y generar el archivo", () => {
    expect(ROLES.filter((r) => tiene(r, ENVIAR)).length).toBeGreaterThan(0);
    for (const rol of ROLES) {
      if (tiene(rol, ENVIAR)) {
        expect(tiene(rol, "clientes.ver")).toBe(true);
        expect(tiene(rol, "sire.aprobar_generar")).toBe(true);
      }
    }
  });
});

describe("sire.enviar frente a los roles propios (P-5: asignable; U3 de 030)", () => {
  it("es asignable a un rol propio", () => {
    expect(PERMISOS_ROL_PROPIO as readonly string[]).toContain(ENVIAR);
  });
  it("sin clientes.ver es combinacion_invalida y nombra clientes.ver", () => {
    expect(validarCombinacion([ENVIAR], "asignado")).toEqual({ ok: false, error: "combinacion_invalida", permiso: "clientes.ver" });
    expect(validarCombinacion([ENVIAR], "global")).toEqual({ ok: false, error: "combinacion_invalida", permiso: "clientes.ver" });
  });
  it("con clientes.ver es válido", () => {
    expect(validarCombinacion(["clientes.ver", ENVIAR], "asignado")).toEqual({ ok: true });
  });
  it("un rol propio con clientes.ver + sire.enviar tiene el permiso efectivo; sin él, no", () => {
    expect(validarCombinacion(["clientes.ver", ENVIAR], "asignado")).toEqual({ ok: true });
    const con = permisosEfectivos("propio", { permisos: ["clientes.ver", ENVIAR] as never, alcance: "asignado" });
    expect((con.permisos as ReadonlySet<string>).has(ENVIAR)).toBe(true);
    const sin = permisosEfectivos("propio", { permisos: ["clientes.ver", "sire.aprobar_generar"], alcance: "asignado" });
    expect((sin.permisos as ReadonlySet<string>).has(ENVIAR)).toBe(false);
  });
});

describe("el resto de la matriz de roles no cambia", () => {
  it("contador 14, asistente 8 y lectura 4 permisos; dueno 25 y admin 24", () => {
    expect(PERMISOS_POR_ROL.contador.size).toBe(14);
    expect(PERMISOS_POR_ROL.asistente.size).toBe(8);
    expect(PERMISOS_POR_ROL.lectura.size).toBe(4);
    expect(PERMISOS_POR_ROL.dueno.size).toBe(25);
    expect(PERMISOS_POR_ROL.admin.size).toBe(24);
  });
  it("admin tiene todo menos plan.gestionar", () => {
    expect([...PERMISOS_POR_ROL.admin].sort()).toEqual(PERMISOS.filter((p) => p !== "plan.gestionar").sort());
  });
});
