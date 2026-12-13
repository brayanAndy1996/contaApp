/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 036 (T6) · Refuerzos de verificación de GET /plataforma/estudios:
//  (a) restituye lo esencial que `registro-t13.int.spec.ts:218` verificaba con `toEqual` antes de pasar a `toMatchObject`
//      (T4): el estudio sin plan responde con TODAS las claves y valores esperados, `usuarios.activos` fijo y `ultimoUso`
//      acotado a la ventana de la prueba;
//  (b) CA-6: forma exacta también en los objetos anidados y ningún valor de la respuesta identifica clientes ni personas
//      (RUC, razón social, correo, ni la clave `precio`).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirBancoPlanes, type BancoPlanes, type SuperAdmin } from "../../../test/soporte-planes.js";

let p: BancoPlanes;
let admin: SuperAdmin;
beforeAll(async () => {
  p = await abrirBancoPlanes();
  admin = await p.superAdmin();
});
afterAll(async () => {
  await p?.cerrar();
});

const listar = () => p.como(admin, "GET", "/plataforma/estudios");
const mio = (r: any, id: string) => r.body.find((x: any) => x.id === id);

/** Todas las rutas de claves del JSON (`rucs.usados`, `plan.codigo`…), ordenadas. */
function rutasDeClaves(valor: unknown, prefijo = ""): string[] {
  if (valor === null || typeof valor !== "object" || Array.isArray(valor)) return [];
  return Object.entries(valor as Record<string, unknown>).flatMap(([k, v]) => {
    const ruta = prefijo ? `${prefijo}.${k}` : k;
    return [ruta, ...rutasDeClaves(v, ruta)];
  });
}

describe("036 · refuerzos de GET /plataforma/estudios (T6)", () => {
  it("restituye registro-t13:218: un estudio sin plan trae exactamente la forma esperada, usuarios fijo y ultimoUso acotado", async () => {
    const inicio = Date.now();
    const E = await p.estudio(null); // un solo miembro (el Dueño), con sesión viva en este estudio
    const e = mio(await listar(), E.tenantId);
    expect(e).toEqual({
      id: E.tenantId,
      nombre: expect.any(String),
      plan: null,
      estado: null,
      rucs: { usados: 0, limite: null, extraContratados: null },
      usuarios: { activos: 1, maximo: null },
      ultimoUso: expect.any(String),
      pruebaVenceEn: null,
      escrituraSire: false,
    });
    const uso = Date.parse(e.ultimoUso);
    expect(Number.isNaN(uso)).toBe(false);
    expect(new Date(e.ultimoUso).toISOString()).toBe(e.ultimoUso); // ISO 8601 en UTC
    expect(uso).toBeGreaterThanOrEqual(inicio - 60_000);
    expect(uso).toBeLessThanOrEqual(Date.now() + 5_000);
  });

  it("CA-6: claves anidadas exactas y ningún valor con RUC, razón social ni correos; sin precios", async () => {
    const plan = await p.plan({ maxRucs: 10, maxRucsExtra: 2, maxUsuarios: 4 });
    const E = await p.estudio(plan, { estado: "prueba", rucsExtra: 1 });
    await p.b.clientes(E.tenantId, 3); // RUC 20000000001…, razón social «Cliente 000N»
    const otro = await p.b.miembro(E.tenantId, "contador", { sesion: false });
    const r = await listar();
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const e = mio(r, E.tenantId);
    expect(e.rucs.usados).toBe(3);
    expect(rutasDeClaves(e).sort()).toEqual(
      [
        "id", "nombre", "plan", "plan.codigo", "plan.nombre", "estado", "rucs", "rucs.usados", "rucs.limite",
        "rucs.extraContratados", "usuarios", "usuarios.activos", "usuarios.maximo", "ultimoUso", "pruebaVenceEn", "escrituraSire",
      ].sort(),
    );
    for (const x of r.body) {
      const rutas = rutasDeClaves(x);
      expect(rutas).not.toContain("precio");
      expect(rutas.filter((k) => /precio|correo|email|razon|ruc$|documento|usuario(?!s)/i.test(k))).toEqual([]);
      // Tipos: solo contadores como number, fechas como cadena o null.
      expect(typeof x.rucs.usados).toBe("number");
      expect(typeof x.usuarios.activos).toBe("number");
      expect(x.ultimoUso === null || typeof x.ultimoUso === "string").toBe(true);
      expect(x.pruebaVenceEn === null || typeof x.pruebaVenceEn === "string").toBe(true);
    }
    const texto = JSON.stringify(r.body);
    expect(texto).not.toMatch(/\b\d{11}\b/); // ningún RUC
    expect(texto).not.toContain("Cliente 000");
    for (const correo of [E.titular.correo, otro.correo, admin.correo]) expect(texto).not.toContain(correo);
  });
});
