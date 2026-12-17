/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 032 (T5, rojo): bandera de escritura SIRE por estudio (P-6, CA-3, CA-10; plan 032 «Archivos»: plataforma y D-1). Contrato propuesto
// (el plan solo dice «bandera de escritura por estudio, super-admin»: la ruta y el cuerpo los fija esta prueba, como `PUT …/suscripcion`):
//  - `PUT /plataforma/estudios/:tenantId/escritura-sire` con cuerpo estricto `{ habilitada: boolean }` (solo el super-admin: `@SoloPlataforma`,
//    sin estudio activo) → 200 `{ habilitada }` con `Cache-Control: no-store`. Llama a `auth.estudio_escritura_sire_fijar` (T2); el valor
//    queda en `tenant.escritura_sire` (por omisión `false`: apagada).
//  - Audita `plataforma.escritura_cambiada` { habilitada } en el estudio afectado, a nombre del super-admin (D-1, como 0093).
//  - Quien no es super-admin (Dueño con o sin `X-Estudio`, usuario sin estudio) recibe 403 `permiso_denegado`; sin sesión 401; estudio
//    inexistente o id mal formado 404 `no_encontrado`; cuerpo mal formado 400 `solicitud_invalida` sin cambiar nada.
// Rojo: la ruta no existe (T11) y la columna `tenant.escritura_sire` ni la función llegan hasta T8.
import { randomUUID } from "node:crypto";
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

const fijar = (tenantId: string, cuerpo: unknown, a: { cookie: string; csrf: string } = admin) =>
  p.como(a, "PUT", `/plataforma/estudios/${tenantId}/escritura-sire`, cuerpo);
const bandera = async (tenantId: string): Promise<boolean> =>
  (await p.sql("select escritura_sire from tenant where id = $1", [tenantId]))[0].escritura_sire as boolean;

describe("P-6 · bandera de escritura SIRE por estudio", () => {
  it("un estudio nuevo nace con la escritura apagada", async () => {
    const E = await p.estudio(await p.plan());
    expect(await bandera(E.tenantId)).toBe(false);
  });

  it("el super-admin la enciende y la apaga: 200 { habilitada } y el valor queda en tenant.escritura_sire", async () => {
    const E = await p.estudio(await p.plan());
    const on = await fijar(E.tenantId, { habilitada: true });
    expect(on.status, on.text).toBe(200);
    expect(on.body).toEqual({ habilitada: true });
    expect(on.headers["cache-control"]).toMatch(/no-store/);
    expect(await bandera(E.tenantId)).toBe(true);
    const off = await fijar(E.tenantId, { habilitada: false });
    expect(off.status, off.text).toBe(200);
    expect(off.body).toEqual({ habilitada: false });
    expect(await bandera(E.tenantId)).toBe(false);
  });

  it("es por estudio: encender uno no enciende otro", async () => {
    const [a, b] = [await p.estudio(await p.plan()), await p.estudio(await p.plan())];
    expect((await fijar(a.tenantId, { habilitada: true })).status).toBe(200);
    expect(await bandera(a.tenantId)).toBe(true);
    expect(await bandera(b.tenantId)).toBe(false);
  });

  it("repetir el mismo valor es 200 (idempotente)", async () => {
    const E = await p.estudio(await p.plan());
    expect((await fijar(E.tenantId, { habilitada: true })).status).toBe(200);
    expect((await fijar(E.tenantId, { habilitada: true })).status).toBe(200);
    expect(await bandera(E.tenantId)).toBe(true);
  });

  it("D-1 / CA-10: cada cambio queda auditado como plataforma.escritura_cambiada { habilitada } a nombre del super-admin", async () => {
    const E = await p.estudio(await p.plan());
    await fijar(E.tenantId, { habilitada: true });
    await fijar(E.tenantId, { habilitada: false });
    const filas = await p.sql(
      "select usuario_id, datos from auditoria where tenant_id = $1 and accion = 'plataforma.escritura_cambiada' order by ocurrida_en, id",
      [E.tenantId],
    );
    expect(filas).toHaveLength(2);
    expect(filas.map((f: any) => f.datos.habilitada)).toEqual([true, false]);
    for (const f of filas) expect(f.usuario_id).toBe(admin.id);
  });

  it.each([
    ["sin cuerpo", undefined],
    ["cuerpo vacío", {}],
    ["habilitada como texto", { habilitada: "true" }],
    ["habilitada como número", { habilitada: 1 }],
    ["habilitada nula", { habilitada: null }],
    ["clave extra", { habilitada: true, tenantId: randomUUID() }],
    ["arreglo", [true]],
  ])("400 solicitud_invalida y no cambia nada: %s", async (_n, cuerpo) => {
    const E = await p.estudio(await p.plan());
    const r = await fijar(E.tenantId, cuerpo);
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    expect(await bandera(E.tenantId)).toBe(false);
  });

  it("estudio inexistente o id mal formado: 404 no_encontrado (y la ruta existe: con uno real responde 200)", async () => {
    const E = await p.estudio(await p.plan());
    expect((await fijar(E.tenantId, { habilitada: false })).status).toBe(200);
    for (const id of [randomUUID(), "no-es-uuid"]) {
      const r = await fijar(id, { habilitada: true });
      expect(r.status, r.text).toBe(404);
      expect(r.body).toEqual({ codigo: "no_encontrado" });
    }
  });

  it("CA-3 / P-5 · un Dueño de estudio (con y sin X-Estudio) o un usuario sin estudio recibe 403 permiso_denegado y la bandera no cambia", async () => {
    const E = await p.estudio(await p.plan());
    const sinEstudio = await p.b.h.entrar(await p.b.h.crearUsuario({ estudios: [] }));
    const rs = [
      await p.b.llamar(E.titular, "PUT", `/plataforma/estudios/${E.tenantId}/escritura-sire`, { habilitada: true }),
      await fijar(E.tenantId, { habilitada: true }, E.titular),
      await fijar(E.tenantId, { habilitada: true }, sinEstudio),
    ];
    for (const r of rs) {
      expect(r.status, r.text).toBe(403);
      expect(r.body).toEqual({ codigo: "permiso_denegado" });
    }
    expect(await bandera(E.tenantId)).toBe(false);
  });

  it("sin sesión: 401", async () => {
    const E = await p.estudio(await p.plan());
    const r = await p.b.h.pedir({ metodo: "PUT", ruta: `/plataforma/estudios/${E.tenantId}/escritura-sire`, cuerpo: { habilitada: true } });
    expect(r.status).toBe(401);
    expect(await bandera(E.tenantId)).toBe(false);
  });
});

describe("D-35 · GET /plataforma/estudios expone el estado de la bandera", () => {
  const listar = async () => p.como(admin, "GET", "/plataforma/estudios");
  const mio = (r: { body: any }, id: string) => r.body.find((x: any) => x.id === id);

  it("escrituraSire sigue al PUT: false al nacer, true al encender, false al apagar; solo ese booleano más", async () => {
    const E = await p.estudio(await p.plan());
    const antes = await listar();
    expect(antes.status, antes.text).toBe(200);
    expect(mio(antes, E.tenantId).escrituraSire).toBe(false);
    await fijar(E.tenantId, { habilitada: true });
    expect(mio(await listar(), E.tenantId).escrituraSire).toBe(true);
    await fijar(E.tenantId, { habilitada: false });
    expect(mio(await listar(), E.tenantId).escrituraSire).toBe(false);
  });

  it("es por estudio: encender uno no cambia la fila de otro", async () => {
    const [a, b] = [await p.estudio(await p.plan()), await p.estudio(await p.plan())];
    await fijar(a.tenantId, { habilitada: true });
    const r = await listar();
    expect(mio(r, a.tenantId).escrituraSire).toBe(true);
    expect(mio(r, b.tenantId).escrituraSire).toBe(false);
  });
});
