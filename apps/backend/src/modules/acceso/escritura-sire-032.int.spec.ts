/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 032 (T9b, rojo): GET /acceso/escritura-sire (plan D-11; spec P-6, R-4; CA-3). Contrato:
//  - 200 `{ habilitada: boolean }` (`escrituraSireVistaSchema`, estricto, de `shared`) con el valor de `tenant.escritura_sire` del ESTUDIO ACTIVO
//    de la sesión; `Cache-Control: no-store`. Cualquier miembro activo del estudio (los 5 roles de sistema y los roles propios, sin permiso
//    especial: ocultar el botón es comodidad, el backend vuelve a mirar la bandera en `preparar` y `confirmar`).
//  - No toca el esquema de `/acceso/yo`. Sin sesión 401; sin estudio activo 404. Nunca devuelve la bandera de otro estudio ni otras columnas.
// Rojo: el endpoint no existe (T11): responde 404 de ruta inexistente; `escrituraSireVistaSchema` aún no está en `shared` (T9).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBanco, ROLES, type Actor, type Banco, type Estudio } from "../../../test/soporte-acceso.js";
import { cumple } from "../../../test/soporte-archivos.js";
import { rolConMiembro } from "../../../test/soporte-roles.js";
import { entrarSinTotp } from "../../../test/soporte-totp.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const RUTA = "/acceso/escritura-sire";
let b: Banco;
let E: Estudio;
let F: Estudio;
const actores = {} as Record<(typeof ROLES)[number], Actor>;

beforeAll(async () => {
  b = await abrirBanco();
  E = await b.estudio();
  F = await b.estudio();
  actores.dueno = E.titular;
  for (const rol of ROLES) if (rol !== "dueno") actores[rol] = await b.miembro(E.tenantId, rol);
});
afterAll(async () => {
  await b?.cerrar();
});

const fijar = (tenantId: string, valor: boolean) => b.sql("update tenant set escritura_sire = $2 where id = $1", [tenantId, valor]);
const leer = (a: Actor) => b.llamar(a, "GET", RUTA);

describe("D-11 · GET /acceso/escritura-sire", () => {
  it("200 { habilitada } con la forma de escrituraSireVistaSchema, solo esa clave y sin caché", async () => {
    await fijar(E.tenantId, true);
    const r = await leer(E.titular);
    expect(r.status, r.text).toBe(200);
    expect(r.body).toEqual({ habilitada: true });
    expect(cumple("escrituraSireVistaSchema", r.body)).toBe(true);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
  });

  it("un estudio nuevo nace con la escritura apagada (P-6): { habilitada: false }", async () => {
    const nuevo = await b.estudio();
    const r = await leer(nuevo.titular);
    expect(r.status, r.text).toBe(200);
    expect(r.body).toEqual({ habilitada: false });
  });

  it("refleja la bandera en cada lectura: al apagarla y encenderla el valor cambia sin reiniciar nada", async () => {
    await fijar(E.tenantId, true);
    expect((await leer(E.titular)).body).toEqual({ habilitada: true });
    await fijar(E.tenantId, false);
    expect((await leer(E.titular)).body).toEqual({ habilitada: false });
    await fijar(E.tenantId, true);
    expect((await leer(E.titular)).body).toEqual({ habilitada: true });
  });

  it.each(ROLES)("%s (cualquier miembro activo del estudio) puede leerla: 200", async (rol) => {
    await fijar(E.tenantId, true);
    const r = await leer(actores[rol]);
    expect(r.status, `${rol}: ${r.text}`).toBe(200);
    expect(r.body).toEqual({ habilitada: true });
  });

  it("un rol propio sin ningún permiso de envío también la lee (no depende de sire.enviar)", async () => {
    await fijar(E.tenantId, true);
    const { miembro } = await rolConMiembro(b, E.titular, ["clientes.ver"], "asignado");
    const r = await leer(miembro);
    expect(r.status, r.text).toBe(200);
    expect(r.body).toEqual({ habilitada: true });
  });

  it("es por estudio: la bandera de F no se ve desde E ni al revés", async () => {
    await fijar(E.tenantId, true);
    await fijar(F.tenantId, false);
    expect((await leer(E.titular)).body).toEqual({ habilitada: true });
    expect((await leer(F.titular)).body).toEqual({ habilitada: false });
    await fijar(E.tenantId, false);
    await fijar(F.tenantId, true);
    expect((await leer(E.titular)).body).toEqual({ habilitada: false });
    expect((await leer(F.titular)).body).toEqual({ habilitada: true });
  });

  it("no filtra otras columnas ni ids del estudio (solo `habilitada`)", async () => {
    await fijar(E.tenantId, true);
    const r = await leer(E.titular);
    expect(Object.keys(r.body)).toEqual(["habilitada"]);
    expect(r.text).not.toContain(E.tenantId);
    expect(r.text).not.toContain(F.tenantId);
  });

  it("un miembro desactivado ya no la lee (la sesión no resuelve el estudio)", async () => {
    const baja = await b.miembro(E.tenantId, "lectura");
    await b.sql("update membresia set desactivada_en = now() where tenant_id = $1 and usuario_id = $2", [E.tenantId, baja.id]);
    const r = await leer(baja);
    expect([401, 403], r.text).toContain(r.status);
    expect(r.body?.habilitada).toBeUndefined();
  });

  it("sin sesión: 401", async () => {
    const r = await b.h.pedir({ ruta: RUTA });
    expect(r.status).toBe(401);
  });

  it("con sesión pero sin estudio activo (usuario con dos estudios que no eligió): 404 y sin la bandera", async () => {
    const m = await b.miembro(E.tenantId, "contador", { sesion: false });
    await b.sql("insert into membresia (tenant_id, usuario_id, rol) values ($1, $2, 'lectura')", [F.tenantId, m.id]);
    const s = await entrarSinTotp(b.h, m);
    const r = await b.llamar({ cookie: s.cookie, csrf: s.csrf, tenantId: "" }, "GET", RUTA);
    expect(r.status, r.text).toBe(404);
    expect(r.body?.habilitada).toBeUndefined();
  });

  it("no cambia `/acceso/yo`: sigue sin traer la bandera", async () => {
    await fijar(E.tenantId, true);
    const r = await b.llamar(E.titular, "GET", "/acceso/yo");
    expect(r.status, r.text).toBe(200);
    expect(r.body.habilitada).toBeUndefined();
    expect(r.body.escrituraSire).toBeUndefined();
  });

  it("es solo lectura: POST, PUT y PATCH sobre la ruta no cambian la bandera (la cambia solo el super-admin por /plataforma)", async () => {
    await fijar(E.tenantId, false);
    for (const metodo of ["POST", "PUT", "PATCH"] as const) {
      const r = await b.llamar(E.titular, metodo, RUTA, { habilitada: true });
      expect(r.status, `${metodo}: ${r.text}`).toBeGreaterThanOrEqual(400);
    }
    expect((await leer(E.titular)).body).toEqual({ habilitada: false });
  });
});
