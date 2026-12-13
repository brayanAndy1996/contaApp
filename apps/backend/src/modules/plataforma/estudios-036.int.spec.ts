/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 036 (T4) · GET /plataforma/estudios con uso, límites y último uso: CA-1 (conteos), CA-3 (sin suscripción), CA-4 (último
// uso P-1), CA-5 (403 a quien no es admin), CA-6 (claves exactas, sin precios ni datos de clientes o personas).
import { createHash, randomBytes } from "node:crypto";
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

const listar = async (a: { cookie: string; csrf: string } = admin) => p.como(a, "GET", "/plataforma/estudios");
const mio = (r: any, id: string) => r.body.find((x: any) => x.id === id);
const CLAVES = ["escrituraSire", "estado", "id", "nombre", "plan", "pruebaVenceEn", "rucs", "ultimoUso", "usuarios"];

describe("036 · GET /plataforma/estudios", () => {
  it("CA-1, CA-2, CA-6: cuenta clientes y miembros activos, calcula el límite y devuelve solo las claves del DTO", async () => {
    const plan = await p.plan({ maxRucs: 10, maxRucsExtra: 2, maxUsuarios: 4 });
    const E = await p.estudio(plan, { estado: "prueba", rucsExtra: 5 }); // contratados sobre el tope: el límite es 12
    const t = E.tenantId;
    await p.b.clientes(t, 4);
    await p.sql("update cliente set archivado_at = now() where id = (select id from cliente where tenant_id = $1 order by ruc limit 1)", [t]);
    await p.b.miembro(t, "contador", { sesion: false });
    const baja = await p.b.miembro(t, "contador", { sesion: false });
    await p.sql("update membresia set desactivada_en = now() where tenant_id = $1 and usuario_id = $2", [t, baja.id]);
    await p.sql(
      `insert into invitacion (tenant_id, correo, rol, invitado_por, token_hash, vence_en)
       values ($1, $2, 'lectura', $3, $4, now() + interval '72 hours')`,
      [t, `inv${randomBytes(4).toString("hex")}@t036.contapp.test`, E.titular.id, createHash("sha256").update(randomBytes(8)).digest()],
    );
    const r = await listar();
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const e = mio(r, t);
    expect(e).toMatchObject({
      plan: { codigo: plan.codigo }, estado: "prueba",
      rucs: { usados: 3, limite: 12, extraContratados: 5 },
      usuarios: { activos: 2, maximo: 4 }, escrituraSire: false,
    });
    expect(typeof e.pruebaVenceEn).toBe("string");
    for (const x of r.body) expect(Object.keys(x).sort()).toEqual(CLAVES);
    expect(r.text).not.toMatch(/precio|email|correo|razon|token/i);
  });

  it("CA-3: un estudio sin suscripción trae plan, estado, límites y extra nulos, con los conteos reales", async () => {
    const E = await p.estudio(null);
    await p.b.clientes(E.tenantId, 2);
    const e = mio(await listar(), E.tenantId);
    expect(e).toMatchObject({
      plan: null, estado: null, rucs: { usados: 2, limite: null, extraContratados: null },
      usuarios: { activos: 1, maximo: null }, pruebaVenceEn: null,
    });
  });

  it("CA-4: el último uso ignora las filas de plataforma.* y toma la última actividad de una persona", async () => {
    // El alta del estudio ya deja actividad de su titular: el valor `null` («Nunca») lo cubren los unitarios y la prueba de la función.
    const E = await p.estudio(null);
    const t = E.tenantId;
    await p.sql("update auth.sesion set tenant_activo = null where tenant_activo = $1", [t]);
    const antes = mio(await listar(), t).ultimoUso;
    const insertar = (accion: string, ocurrida: string) =>
      p.sql(
        `insert into auditoria (tenant_id, ocurrida_en, actor_tipo, usuario_id, accion, entidad, entidad_id, datos)
         values ($1, $2::timestamptz, 'usuario', $3, $4, 'cliente', $5, '{}'::jsonb)`,
        [t, ocurrida, E.titular.id, accion, E.titular.id],
      );
    await insertar("plataforma.suscripcion_asignada", "2099-01-01T00:00:00Z");
    expect(mio(await listar(), t).ultimoUso).toBe(antes);
    await insertar("cliente.editado", "2098-06-01T10:00:00Z");
    expect(mio(await listar(), t).ultimoUso).toBe("2098-06-01T10:00:00.000Z");
  });

  it("CA-5: quien no es admin de plataforma recibe 403 y sin cuerpo de estudios", async () => {
    const E = await p.estudio(null);
    const r = await listar(E.titular);
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).not.toContain(E.tenantId);
  });
});
