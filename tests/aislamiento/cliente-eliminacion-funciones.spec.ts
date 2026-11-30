// Spec 037 · T3 (rojo hasta T9) · CA-1, CA-2, CA-9 (parte BD), P-7: `cliente_eliminacion_solicitar` y `_cancelar` con contapp_backend
// por withTenant real; el trigger de reactivar en plazo; `leerClienteDto.eliminacion`; el despacho de un archivado. Contrato en
// `cliente-eliminacion-soporte.ts`. Hasta 0095 fallan por funcion o tabla inexistente (42883 / 42P01).
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin, exportado } from "./auth-soporte";
import {
  EscenarioEliminacion,
  SQL,
  cod,
  ejecutar,
  filas,
  motivo,
  sinCentinelas,
  texto,
  type ClientePrueba,
  type ContappDb,
  type Llamada,
} from "./cliente-eliminacion-soporte";
import type { Tx } from "./soporte";

let admin: Pool;
let ep: EscenarioEliminacion;
let backend: ContappDb;
let worker: ContappDb;
let E: string; // estudio
let F: string; // otro estudio
let d1: string; // Dueño de E
let d2: string; // otro Dueño de E
let dF: string; // Dueño de F
let cF: ClientePrueba & { razonSocial: string }; // cliente archivado de F

const INEXISTENTE = "00000000-0000-4000-8000-0000000037aa";

beforeAll(async () => {
  admin = abrirAdmin(6);
  ep = new EscenarioEliminacion(admin);
  backend = ep.db("contapp_backend", 6);
  worker = ep.db("contapp_worker", 2);
  E = await ep.estudioPurga();
  F = await ep.estudioPurga();
  d1 = await ep.dueno(E);
  d2 = await ep.dueno(E);
  dF = await ep.dueno(F);
  cF = await ep.clienteSimple(F);
}, 120_000);

afterAll(async () => {
  await ep?.limpiar();
  await ep?.cerrarTodo();
  await admin?.end();
});

/** `userId` null = sin app.user_id. */
const solicitar = (c: string, ruc: string, userId: string | null = d1, tenantId = E): Promise<Llamada> =>
  ejecutar(backend, userId === null ? { tenantId } : { tenantId, userId }, SQL.solicitar, [c, ruc]);
const cancelar = (c: string, userId: string | null = d1, tenantId = E): Promise<Llamada> =>
  ejecutar(backend, userId === null ? { tenantId } : { tenantId, userId }, SQL.cancelar, [c]);

/** Todo lo que puede cambiar una solicitud o cancelacion rechazada. */
async function foto(c: string, tenantId = E) {
  return {
    eliminaciones: await ep.eliminaciones(c),
    cliente: await ep.huellaCliente(c),
    auditoria: await ep.cuantasDelEstudio("auditoria", tenantId),
    notificaciones: await ep.cuantasDelEstudio("notificacion", tenantId),
  };
}

const segundos = (a: Date, b: Date): number => Math.abs(a.getTime() - b.getTime()) / 1000;

// =================================================================================================
describe("CA-1 · solicitar: solo el Dueño activo del estudio (42501 a los demas, sin cambios)", () => {
  let c: ClientePrueba & { razonSocial: string };
  beforeAll(async () => {
    c = await ep.clienteSimple(E);
  });

  it.each([
    ["Administrador", "admin"],
    ["contador", "contador"],
    ["asistente", "asistente"],
    ["lectura", "lectura"],
  ] as const)("%s: 42501 y nada cambia", async (_n, rol) => {
    const u = (await ep.miembro(E, rol)).id;
    const antes = await foto(c.id);
    const r = await solicitar(c.id, c.ruc, u);
    expect(cod(r)).toBe("42501");
    expect(await foto(c.id)).toEqual(antes);
  });

  it("rol propio con TODOS los permisos y alcance global: 42501", async () => {
    const u = await ep.propioTotal(E);
    const antes = await foto(c.id);
    expect(cod(await solicitar(c.id, c.ruc, u))).toBe("42501");
    expect(await foto(c.id)).toEqual(antes);
  });

  it("Dueño desactivado: 42501", async () => {
    const u = (await ep.miembro(E, "dueno", { desactivada: true })).id;
    expect(cod(await solicitar(c.id, c.ruc, u))).toBe("42501");
    expect(await ep.eliminaciones(c.id)).toEqual([]);
  });

  it("super-admin de la plataforma sin membresia, Dueño de otro estudio y sin app.user_id: 42501", async () => {
    const sa = (await ep.administrador("verificado")).id;
    const antes = await foto(c.id);
    expect(cod(await solicitar(c.id, c.ruc, sa))).toBe("42501");
    expect(cod(await solicitar(c.id, c.ruc, dF))).toBe("42501");
    expect(cod(await solicitar(c.id, c.ruc, null))).toBe("42501");
    expect(cod(await cancelar(c.id, null))).toBe("42501");
    expect(await foto(c.id)).toEqual(antes);
  });

  it("un no-Dueño recibe 42501 tambien con un cliente inexistente o ajeno (no distingue clientes)", async () => {
    const u = (await ep.miembro(E, "admin")).id;
    expect(cod(await solicitar(INEXISTENTE, "20100070970", u))).toBe("42501");
    expect(cod(await solicitar(cF.id, cF.ruc, u))).toBe("42501");
  });

  it("app.tenant_id falsificado: el Dueño de E con app.tenant_id = F no solicita sobre el cliente de F (42501, F intacto)", async () => {
    const antes = await foto(cF.id, F);
    expect(cod(await solicitar(cF.id, cF.ruc, d1, F))).toBe("42501");
    expect(await foto(cF.id, F)).toEqual(antes);
  });

  it("contapp_worker no puede solicitar ni cancelar (42501)", async () => {
    expect(cod(await ejecutar(worker, { tenantId: E, userId: d1 }, SQL.solicitar, [c.id, c.ruc]))).toBe("42501");
    expect(cod(await ejecutar(worker, { tenantId: E, userId: d1 }, SQL.cancelar, [c.id]))).toBe("42501");
  });
});

// =================================================================================================
describe("CA-1 · solicitar: cliente ajeno o inexistente (404 uniforme), activo (409), RUC distinto (422)", () => {
  it("cliente de otro estudio e inexistente: P0002 con el MISMO texto, sin ids ni RUC, y nada cambia en ningun estudio", async () => {
    const antesE = await foto(INEXISTENTE);
    const antesF = await foto(cF.id, F);
    const ajeno = await solicitar(cF.id, cF.ruc);
    const nada = await solicitar(INEXISTENTE, cF.ruc);
    expect([cod(ajeno), cod(nada)]).toEqual(["P0002", "P0002"]);
    expect(texto(ajeno)).toBe(texto(nada));
    for (const s of [cF.id, INEXISTENTE, cF.ruc, cF.razonSocial, E, F]) expect(texto(ajeno)).not.toContain(s);
    expect(await foto(cF.id, F)).toEqual(antesF);
    expect(await foto(INEXISTENTE)).toEqual(antesE);
  });

  it("cliente activo con el RUC correcto: P0001 cliente_no_archivado, sin fila ni auditoria", async () => {
    const c = await ep.clienteSimple(E, { archivado: false });
    const antes = await foto(c.id);
    expect(motivo(await solicitar(c.id, c.ruc))).toBe("P0001 cliente_no_archivado");
    expect(await foto(c.id)).toEqual(antes);
  });

  it.each([
    ["otro RUC del mismo estudio", (_c: ClientePrueba, otro: string) => otro],
    ["el RUC con un espacio", (c: ClientePrueba) => ` ${c.ruc}`],
    ["el RUC con un digito cambiado", (c: ClientePrueba) => c.ruc.slice(0, 10) + (c.ruc.endsWith("0") ? "1" : "0")],
    ["vacio", () => ""],
  ])("RUC distinto (%s): 22023 sin cambios y sin ninguno de los dos RUC en el error", async (_n, rucDe) => {
    const c = await ep.clienteSimple(E);
    const otro = (await ep.clienteSimple(E)).ruc;
    const escrito = rucDe(c, otro);
    const antes = await foto(c.id);
    const r = await solicitar(c.id, escrito);
    expect(cod(r)).toBe("22023");
    expect(sinCentinelas(texto(r), { ruc: c.ruc, razonSocial: c.razonSocial })).toEqual([]);
    if (escrito.trim() !== "") expect(texto(r)).not.toContain(escrito.trim());
    expect(await foto(c.id)).toEqual(antes);
  });
});

// =================================================================================================
describe("CA-2 · solicitar: plazo de 7 dias, una sola pendiente, auditoria y campanas", () => {
  let c: ClientePrueba & { razonSocial: string };
  let primera: { solicitada_en: Date; purga_en: Date };
  let contador: string;

  beforeAll(async () => {
    c = await ep.clienteSimple(E);
    contador = (await ep.miembro(E, "contador")).id;
  });

  it("el Dueño solicita: devuelve (solicitada_en, purga_en) con purga_en = solicitada_en + 7 dias exactos, y una fila pendiente", async () => {
    const r = await solicitar(c.id, c.ruc);
    expect(cod(r), texto(r)).toBe("ok");
    const f = filas(r);
    expect(f).toHaveLength(1);
    primera = { solicitada_en: new Date(f[0].solicitada_en), purga_en: new Date(f[0].purga_en) };
    const ahora = new Date((await admin.query("select now() as t")).rows[0].t);
    expect(segundos(primera.solicitada_en, ahora)).toBeLessThan(120);
    const intervalo = await admin.query("select ($2::timestamptz - $1::timestamptz) = interval '7 days' as ok", [
      primera.solicitada_en,
      primera.purga_en,
    ]);
    expect(intervalo.rows[0].ok).toBe(true);
    const el = await ep.eliminaciones(c.id);
    expect(el).toHaveLength(1);
    expect(el[0]).toMatchObject({
      tenant_id: E,
      cliente_id: c.id,
      solicitada_por: d1,
      cancelada_en: null,
      cancelada_por: null,
      purgada_en: null,
      archivos_purgados_en: null,
    });
    expect(el[0]!.solicitada_en.getTime()).toBe(primera.solicitada_en.getTime());
    expect(el[0]!.purga_en.getTime()).toBe(primera.purga_en.getTime());
  });

  it("la tabla no guarda RUC ni razon social del cliente", async () => {
    const t = JSON.stringify(await ep.eliminaciones(c.id));
    expect(sinCentinelas(t, c)).toEqual([]);
  });

  it("repetir (el mismo u otro Dueño) devuelve la MISMA fecha y no crea otra fila", async () => {
    const r1 = filas(await solicitar(c.id, c.ruc, d1))[0];
    const r2 = filas(await solicitar(c.id, c.ruc, d2))[0];
    for (const r of [r1, r2]) {
      expect(new Date(r.solicitada_en).getTime()).toBe(primera.solicitada_en.getTime());
      expect(new Date(r.purga_en).getTime()).toBe(primera.purga_en.getTime());
    }
    expect(await ep.eliminaciones(c.id)).toHaveLength(1);
  });

  it("audita cliente.eliminacion_solicitada con actor (el Dueño), cliente_id y datos = {purgaEn} sin RUC ni razon social", async () => {
    const aud = (await ep.auditoriaDe(c.id)).filter((x) => x.accion === "cliente.eliminacion_solicitada");
    expect(aud.length).toBeGreaterThanOrEqual(1);
    expect(aud[0]).toMatchObject({ tenant_id: E, actor_tipo: "usuario", usuario_id: d1, cliente_id: c.id });
    expect(Object.keys(aud[0].datos)).toEqual(["purgaEn"]);
    expect(new Date(aud[0].datos.purgaEn).getTime()).toBe(primera.purga_en.getTime());
    expect(sinCentinelas(JSON.stringify(aud), c)).toEqual([]);
  });

  it("P-7: campana `cliente_eliminacion` fase solicitada a los Dueños activos (no a un contador), sin RUC ni razon social", async () => {
    const n = (await ep.notifsDe(E)).filter((x) => x.cliente_id === c.id && x.params?.fase === "solicitada");
    const destinatarios = new Set(n.map((x) => x.usuario_id));
    expect(destinatarios.has(d2)).toBe(true);
    expect(destinatarios.has(contador)).toBe(false);
    for (const x of n) expect(new Date(x.params.purgaEn).getTime()).toBe(primera.purga_en.getTime());
    expect(sinCentinelas(JSON.stringify(n), c)).toEqual([]);
  });

  it("ClienteDto.eliminacion (leerClienteDto del backend) = {solicitadaEn, purgaEn} en ISO", async () => {
    const leer = exportado<(tx: Tx, id: string) => Promise<Record<string, unknown> | null>>("leerClienteDto");
    const dto = await backend.withTenant({ tenantId: E, userId: d1 }, (tx) => leer(tx, c.id));
    expect(dto?.eliminacion).toEqual({
      solicitadaEn: primera.solicitada_en.toISOString(),
      purgaEn: primera.purga_en.toISOString(),
    });
  });

  it("en plazo, reactivar (UPDATE de archivado_at por el backend) da P0001 cliente_en_eliminacion y el cliente sigue archivado", async () => {
    const antes = await ep.huellaCliente(c.id);
    const r = await ejecutar(backend, { tenantId: E, userId: d1 }, SQL.reactivar, [c.id]);
    expect(motivo(r)).toBe("P0001 cliente_en_eliminacion");
    expect(await ep.huellaCliente(c.id)).toEqual(antes);
  });

  it("el despacho de un trabajo de un archivado lo cancela: revalidarEncolado = acceso_retirado", async () => {
    const revalidar = exportado<(tx: Tx, t: object) => Promise<string>>("revalidarEncolado");
    const otro = await ep.clienteSimple(E);
    const r = await worker.withTenant({ tenantId: E }, (tx) =>
      revalidar(tx, { clienteId: otro.id, creadoPor: d1, permiso: null }),
    );
    expect(r).toBe("acceso_retirado");
  });
});

// =================================================================================================
describe("CA-2 · cancelar", () => {
  it("en plazo: marca cancelada_en/cancelada_por, el cliente queda archivado e intacto, audita y avisa; ClienteDto sin eliminacion", async () => {
    const c = await ep.clienteSimple(E);
    filas(await solicitar(c.id, c.ruc, d1));
    const cliente = await ep.huellaCliente(c.id);
    const r = await cancelar(c.id, d2);
    expect(cod(r), texto(r)).toBe("ok");
    const el = await ep.eliminaciones(c.id);
    expect(el).toHaveLength(1);
    expect(el[0]!.cancelada_en).not.toBeNull();
    expect(el[0]!.cancelada_por).toBe(d2);
    expect(el[0]!.purgada_en).toBeNull();
    expect(await ep.huellaCliente(c.id)).toEqual(cliente);
    const aud = (await ep.auditoriaDe(c.id)).filter((x) => x.accion === "cliente.eliminacion_cancelada");
    expect(aud).toHaveLength(1);
    expect(aud[0]).toMatchObject({ actor_tipo: "usuario", usuario_id: d2, cliente_id: c.id });
    expect(sinCentinelas(JSON.stringify(aud), c)).toEqual([]);
    const n = (await ep.notifsDe(E)).filter((x) => x.cliente_id === c.id && x.params?.fase === "cancelada");
    expect(n.map((x) => x.usuario_id)).toContain(d1);
    const leer = exportado<(tx: Tx, id: string) => Promise<Record<string, unknown> | null>>("leerClienteDto");
    const dto = await backend.withTenant({ tenantId: E, userId: d1 }, (tx) => leer(tx, c.id));
    expect(dto).not.toBeNull();
    expect("eliminacion" in dto!).toBe(false);
  });

  it("tras cancelar, reactivar funciona y una nueva solicitud crea otra pendiente con fecha nueva", async () => {
    const c = await ep.clienteSimple(E);
    const a = filas(await solicitar(c.id, c.ruc))[0];
    expect(cod(await cancelar(c.id))).toBe("ok");
    const b = filas(await solicitar(c.id, c.ruc))[0];
    expect(new Date(b.solicitada_en).getTime()).toBeGreaterThanOrEqual(new Date(a.solicitada_en).getTime());
    const el = await ep.eliminaciones(c.id);
    expect(el).toHaveLength(2);
    expect(el.filter((x) => x.cancelada_en === null)).toHaveLength(1);
    expect(cod(await cancelar(c.id))).toBe("ok");
    const r = await ejecutar(backend, { tenantId: E, userId: d1 }, SQL.reactivar, [c.id]);
    expect(cod(r), texto(r)).toBe("ok");
    expect((await admin.query("select archivado_at from cliente where id = $1", [c.id])).rows[0].archivado_at).toBeNull();
  });

  it("fuera de plazo: P0001 eliminacion_vencida y nada cambia", async () => {
    const c = await ep.clienteSimple(E);
    filas(await solicitar(c.id, c.ruc));
    await ep.vencer(c.id);
    const antes = await foto(c.id);
    expect(motivo(await cancelar(c.id))).toBe("P0001 eliminacion_vencida");
    expect(await foto(c.id)).toEqual(antes);
  });

  it("sin solicitud pendiente (nunca o ya cancelada): P0001 eliminacion_inexistente", async () => {
    const c = await ep.clienteSimple(E);
    expect(motivo(await cancelar(c.id))).toBe("P0001 eliminacion_inexistente");
    filas(await solicitar(c.id, c.ruc));
    expect(cod(await cancelar(c.id))).toBe("ok");
    const antes = await foto(c.id);
    expect(motivo(await cancelar(c.id))).toBe("P0001 eliminacion_inexistente");
    expect(await foto(c.id)).toEqual(antes);
  });

  it("cliente ajeno o inexistente: P0002 con el mismo texto; F intacto", async () => {
    const c = await ep.clienteSimple(F);
    filas(await solicitar(c.id, c.ruc, dF, F));
    const antes = await foto(c.id, F);
    const ajeno = await cancelar(c.id, d1, E);
    const nada = await cancelar(INEXISTENTE, d1, E);
    expect([cod(ajeno), cod(nada)]).toEqual(["P0002", "P0002"]);
    expect(texto(ajeno)).toBe(texto(nada));
    expect(texto(ajeno)).not.toContain(c.id);
    expect(await foto(c.id, F)).toEqual(antes);
  });

  it("solo el Dueño: Administrador, rol propio total, Dueño desactivado y super-admin reciben 42501 y la pendiente sigue", async () => {
    const c = await ep.clienteSimple(E);
    filas(await solicitar(c.id, c.ruc));
    const otros = [
      (await ep.miembro(E, "admin")).id,
      await ep.propioTotal(E),
      (await ep.miembro(E, "dueno", { desactivada: true })).id,
      (await ep.administrador("verificado")).id,
    ];
    const antes = await foto(c.id);
    for (const u of otros) expect(cod(await cancelar(c.id, u)), u).toBe("42501");
    expect(await foto(c.id)).toEqual(antes);
  });
});
