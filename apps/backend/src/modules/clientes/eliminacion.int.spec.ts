/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 037 (T5, rojo): rutas HTTP de la eliminación de un cliente archivado (CA-1, CA-2, CA-9, CA-10). PG y Redis reales.
// Contrato (plan 037, «API»; el detalle de cada respuesta está en `test/soporte-eliminacion.ts`):
//  - POST   /clientes/:clienteId/eliminacion {ruc} -> 200 `{solicitadaEn, purgaEn}` · 400 · 403 · 404 · 409 `cliente_no_archivado` · 422 `ruc_no_coincide`.
//  - DELETE /clientes/:clienteId/eliminacion       -> 200 `ClienteDto` · 403 · 404 · 409 `eliminacion_vencida` | `eliminacion_inexistente`.
//  - El estado es `ClienteDto.eliminacion?` en `GET /clientes/:id` y `GET /clientes` (clave ausente si no hay una pendiente); no hay GET propio.
//  - En plazo, reactivar, editar, asignar, guardar credencial, verificar y encolar dan 409 `cliente_en_eliminacion` (interceptor); la asignación
//    masiva sigue en 409 `cliente_archivado`. Solo el Dueño solicita y cancela (403 al resto, 404 uniforme para ajenos).
// Rojo: las dos rutas aún no existen (T11) y la tabla `cliente_eliminacion`, las funciones y el trigger de reactivar son de T8/T9. Los casos HU-40
// de las dos rutas son de T13.
import { randomUUID } from "node:crypto";
import { paginaNotificacionesSchema } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  abrirBancoEliminacion,
  ARCHIVADO,
  canario,
  EN_ELIMINACION,
  ES_ISO,
  NO_ENCONTRADO,
  PERIODO,
  rucValido,
  roles,
  SIETE_DIAS_MS,
  SOBRE,
  type Actor,
  type BancoEliminacion,
  type Estudio,
} from "../../../test/soporte-eliminacion.js";
import { capturarLogs, forma } from "../../../test/soporte.js";

let e: BancoEliminacion;
let E: Estudio; // Dueño titular
let F: Estudio; // otro estudio
let admin: Actor;
let contador: Actor;
let asistente: Actor;
let lectura: Actor;
let otroDueno: Actor;

beforeAll(async () => {
  e = await abrirBancoEliminacion();
  E = await e.estudio();
  F = await e.estudio();
  const p = e.b.c.p.b;
  admin = await p.miembro(E.tenantId, "admin");
  contador = await p.miembro(E.tenantId, "contador");
  asistente = await p.miembro(E.tenantId, "asistente");
  lectura = await p.miembro(E.tenantId, "lectura");
  otroDueno = await e.dueno(E);
}, 120_000);
afterAll(async () => {
  await e?.cerrar();
});

const D = (): Actor => E.titular;
const sin500 = (rs: { status: number; text: string }[]) => expect(rs.filter((r) => r.status >= 500).map((r) => `${r.status} ${r.text}`)).toEqual([]);
const ms = (iso: string): number => new Date(iso).getTime();
const mensaje = (r: { status: number; text: string }, etiqueta = ""): string => `${etiqueta} HTTP ${r.status}: ${r.text}`;
/** Cliente archivado del estudio E con una eliminación ya pendiente (la pide el Dueño con su RUC). */
async function pendiente(o: Parameters<BancoEliminacion["archivado"]>[1] = {}) {
  const cl = await e.archivado(E.tenantId, o);
  const dto = await e.solicitarOk(D(), cl);
  return { ...cl, dto };
}

describe("CA-1 · solicitar: el Dueño escribe el RUC y queda una eliminación a 7 días", () => {
  it("200 con {solicitadaEn, purgaEn} ISO a 7 días, no-store, una fila pendiente y el cliente sigue archivado", async () => {
    const cl = await e.archivado(E.tenantId);
    const antes = await e.b.c.fila(cl.id);
    const r = await e.solicitar(D(), cl.id, cl.ruc);
    expect(r.status, mensaje(r)).toBe(200);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    expect(Object.keys(r.body).sort()).toEqual(["purgaEn", "solicitadaEn"]);
    expect(r.body.solicitadaEn).toMatch(ES_ISO);
    expect(r.body.purgaEn).toMatch(ES_ISO);
    expect(Math.abs(ms(r.body.purgaEn) - ms(r.body.solicitadaEn) - SIETE_DIAS_MS)).toBeLessThan(3600_000);
    expect(Math.abs(Date.now() - ms(r.body.solicitadaEn))).toBeLessThan(5 * 60_000);
    const filas = await e.filas(cl.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ tenant_id: E.tenantId, cliente_id: cl.id, solicitada_por: D().id, cancelada_en: null, purgada_en: null });
    expect(filas[0]!.purga_en.getTime()).toBe(ms(r.body.purgaEn));
    expect(await e.b.c.fila(cl.id)).toEqual(antes); // el cliente no se toca: la purga la hace el worker
  });

  it("repetir la solicitud (el mismo u otro Dueño, también a la vez) da las mismas fechas y una sola fila", async () => {
    const cl = await e.archivado(E.tenantId);
    const primera = await e.solicitarOk(D(), cl);
    const otra = await e.solicitar(otroDueno, cl.id, cl.ruc);
    expect(otra.status, mensaje(otra)).toBe(200);
    expect(otra.body).toEqual(primera);
    const rs = await Promise.all(Array.from({ length: 5 }, (_, i) => e.solicitar(i % 2 === 0 ? D() : otroDueno, cl.id, cl.ruc)));
    sin500(rs);
    for (const r of rs) {
      expect(r.status, mensaje(r)).toBe(200);
      expect(r.body).toEqual(primera);
    }
    expect(await e.filas(cl.id)).toHaveLength(1);
  });

  it("403 a Administrador, contador, asistente, lectura, rol propio con todos los permisos y super-admin, sin cambios", async () => {
    const total = (await roles.rolConMiembro(e.b.c.p.b, D(), roles.ASIGNABLES, "global")).miembro;
    const superAdmin = await e.b.c.p.superAdmin();
    const sa = { cookie: superAdmin.cookie, csrf: superAdmin.csrf, tenantId: E.tenantId };
    const cl = await e.archivado(E.tenantId, { colaboradores: [asistente.id, contador.id] });
    const ya = await pendiente();
    const casos: [string, { cookie: string; csrf: string; tenantId: string }][] = [
      ["admin", admin],
      ["contador", contador],
      ["asistente", asistente],
      ["lectura", lectura],
      ["rol propio total", total],
      ["super-admin", sa],
    ];
    for (const [nombre, a] of casos) {
      const post = await e.llamar(a, "POST", `/clientes/${cl.id}/eliminacion`, { ruc: cl.ruc });
      expect(post.status, mensaje(post, `POST ${nombre}`)).toBe(403);
      const del = await e.llamar(a, "DELETE", `/clientes/${ya.id}/eliminacion`);
      expect(del.status, mensaje(del, `DELETE ${nombre}`)).toBe(403);
      expect(post.text, nombre).not.toContain(cl.ruc);
    }
    expect(await e.filas(cl.id)).toEqual([]);
    const filas = await e.filas(ya.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]!.cancelada_en).toBeNull(); // el DELETE de quien no es Dueño no cancela nada
    expect(await e.auditoria(E.tenantId, "cliente.eliminacion_cancelada", ya.id)).toEqual([]);
  }, 60_000);

  it("el Dueño de otro estudio, un id inexistente o mal formado dan el mismo 404 en POST y DELETE, y el ajeno no se toca", async () => {
    const ajeno = await e.archivado(F.tenantId);
    const ajenoPendiente = await e.archivado(F.tenantId);
    await e.solicitarOk(F.titular, ajenoPendiente);
    const antes = [await e.filas(ajeno.id), await e.filas(ajenoPendiente.id)];
    const propio = await e.archivado(E.tenantId);
    // Control: las dos rutas existen y el Dueño las usa sobre un cliente propio (si no, todo daría 404 por ruta ausente).
    expect((await e.solicitar(D(), propio.id, propio.ruc)).status).toBe(200);
    expect((await e.cancelar(D(), propio.id)).status).toBe(200);
    for (const [metodo, cuerpo] of [["POST", true], ["DELETE", false]] as const) {
      const formas = [];
      for (const id of [ajeno.id, ajenoPendiente.id, randomUUID(), "no-es-un-uuid", "0"]) {
        formas.push(forma(await e.llamar(D(), metodo, `/clientes/${id}/eliminacion`, cuerpo ? { ruc: ajeno.ruc } : undefined)));
      }
      for (const f of formas) expect(f, metodo).toEqual(formas[0]);
      expect(formas[0]!.status, metodo).toBe(404);
      expect(formas[0]!.body).toEqual(NO_ENCONTRADO);
    }
    expect([await e.filas(ajeno.id), await e.filas(ajenoPendiente.id)]).toEqual(antes);
    expect((await e.b.c.fila(ajeno.id)).archivado_at).not.toBeNull();
  });

  it("422 ruc_no_coincide con un RUC de 11 dígitos distinto (aun siendo el de otro cliente del estudio), sin cambios y sin revelar el real", async () => {
    const cl = await e.archivado(E.tenantId);
    const otro = await e.archivado(E.tenantId);
    const antes = await e.b.c.fila(cl.id);
    for (const ruc of [rucValido(), otro.ruc, "00000000000"]) {
      const r = await e.solicitar(D(), cl.id, ruc);
      expect(r.status, mensaje(r, ruc)).toBe(422);
      expect(r.body).toEqual({ codigo: "ruc_no_coincide" });
      expect(r.text).not.toContain(cl.ruc);
      expect(r.text).not.toContain(cl.razonSocial);
    }
    expect(await e.filas(cl.id)).toEqual([]);
    expect(await e.b.c.fila(cl.id)).toEqual(antes);
    expect(await e.auditoria(E.tenantId, "cliente.eliminacion_solicitada", cl.id)).toEqual([]);
    expect(await e.campanas(E.tenantId, cl.id)).toEqual([]);
  });

  it("400 solicitud_invalida con un cuerpo que no es {ruc} de 11 dígitos exactos (estricto); nunca cambia el alcance", async () => {
    const cl = await e.archivado(E.tenantId);
    const ajeno = await e.archivado(F.tenantId);
    // Control: con el cuerpo correcto la ruta existe.
    expect((await e.solicitar(D(), cl.id, cl.ruc)).status).toBe(200);
    expect((await e.cancelar(D(), cl.id)).status).toBe(200);
    const cuerpos: unknown[] = [
      {},
      { ruc: "" },
      { ruc: cl.ruc.slice(0, 10) },
      { ruc: `${cl.ruc}0` },
      { ruc: ` ${cl.ruc}` },
      { ruc: `${cl.ruc}\n` },
      { ruc: Number(cl.ruc) },
      { ruc: cl.ruc, tenantId: F.tenantId },
      { ruc: cl.ruc, clienteId: ajeno.id },
      { ruc: cl.ruc, confirmar: true },
      [cl.ruc],
      "texto",
    ];
    for (const cuerpo of cuerpos) {
      const r = await e.llamar(D(), "POST", `/clientes/${cl.id}/eliminacion`, cuerpo);
      expect(r.status, mensaje(r, JSON.stringify(cuerpo))).toBe(400);
      expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    }
    expect((await e.filas(cl.id)).filter((f) => f.cancelada_en === null)).toEqual([]);
    expect(await e.filas(ajeno.id)).toEqual([]);
  });

  it("409 cliente_no_archivado con un cliente activo, sin escribir nada; tras reactivar, también", async () => {
    const act = await e.activo(E.tenantId);
    const antes = await e.b.c.fila(act.id);
    const r = await e.solicitar(D(), act.id, act.ruc);
    expect(r.status, mensaje(r)).toBe(409);
    expect(r.body).toEqual({ codigo: "cliente_no_archivado" });
    expect(await e.filas(act.id)).toEqual([]);
    expect(await e.b.c.fila(act.id)).toEqual(antes);
    expect(await e.auditoria(E.tenantId, "cliente.eliminacion_solicitada", act.id)).toEqual([]);
    // Archivar, pedir, cancelar y reactivar lo devuelve a «no archivado».
    const cl = await pendiente();
    expect((await e.cancelar(D(), cl.id)).status).toBe(200);
    expect((await e.llamar(D(), "POST", `/clientes/${cl.id}/reactivar`)).status).toBe(200);
    const otra = await e.solicitar(D(), cl.id, cl.ruc);
    expect(otra.status).toBe(409);
    expect(otra.body).toEqual({ codigo: "cliente_no_archivado" });
  });
});

describe("CA-2 · estado: ClienteDto.eliminacion en el detalle y el listado (sin ruta GET propia)", () => {
  it("detalle y listado traen {solicitadaEn, purgaEn} mientras hay una pendiente, para cualquiera que vea el cliente; ausente si no", async () => {
    const cl = await pendiente();
    const libre = await e.archivado(E.tenantId);
    const d = await e.detalle(D(), cl.id);
    expect(d.status).toBe(200);
    expect(d.body).toMatchObject({ id: cl.id, archivado: true, eliminacion: cl.dto });
    expect(Object.keys(d.body.eliminacion).sort()).toEqual(["purgaEn", "solicitadaEn"]);
    expect(SOBRE.test(d.text)).toBe(false);
    // Quien solo lee (Administrador) también la ve: el banner informa a todos; solo cancelar es del Dueño.
    const comoAdmin = await e.detalle(admin, cl.id);
    expect(comoAdmin.status).toBe(200);
    expect(comoAdmin.body.eliminacion).toEqual(cl.dto);
    const lista = await e.llamar(D(), "GET", "/clientes?archivados=1");
    expect(lista.status).toBe(200);
    expect(lista.body.find((x: any) => x.id === cl.id).eliminacion).toEqual(cl.dto);
    const sinPedir = lista.body.find((x: any) => x.id === libre.id);
    expect(sinPedir).toBeDefined();
    expect("eliminacion" in sinPedir).toBe(false); // ausente, no null
    expect("eliminacion" in (await e.detalle(D(), libre.id)).body).toBe(false);
    // El de otro estudio no se ve ni en el listado ni por su URL.
    expect((await e.detalle(F.titular, cl.id)).status).toBe(404);
    expect(lista.body.every((x: any) => x.id !== undefined)).toBe(true);
    const listaF = await e.llamar(F.titular, "GET", "/clientes?archivados=1");
    expect(listaF.body.map((x: any) => x.id)).not.toContain(cl.id);
  });
});

describe("CA-2 · cancelar: en plazo deja el archivado intacto; fuera de plazo, 409", () => {
  it("200 con el ClienteDto archivado y sin eliminacion; la fila queda cancelada y el cliente conserva su archivado_at", async () => {
    const cl = await pendiente();
    const antes = await e.b.c.fila(cl.id);
    const r = await e.cancelar(otroDueno, cl.id); // cancela un Dueño distinto del que solicitó
    expect(r.status, mensaje(r)).toBe(200);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    expect(r.body).toMatchObject({ id: cl.id, archivado: true, razonSocial: cl.razonSocial });
    expect("eliminacion" in r.body).toBe(false);
    expect(SOBRE.test(r.text)).toBe(false);
    const filas = await e.filas(cl.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ cancelada_por: otroDueno.id, purgada_en: null });
    expect(filas[0]!.cancelada_en).not.toBeNull();
    expect(await e.b.c.fila(cl.id)).toEqual(antes);
    expect("eliminacion" in (await e.detalle(D(), cl.id)).body).toBe(false);
  });

  it("sin eliminación pendiente (nunca pedida, ya cancelada o cliente activo): 409 eliminacion_inexistente", async () => {
    const nunca = await e.archivado(E.tenantId);
    const act = await e.activo(E.tenantId);
    const cancelada = await pendiente();
    expect((await e.cancelar(D(), cancelada.id)).status).toBe(200);
    for (const [nombre, id] of [["nunca pedida", nunca.id], ["activo", act.id], ["ya cancelada", cancelada.id]] as const) {
      const r = await e.cancelar(D(), id);
      expect(r.status, mensaje(r, nombre)).toBe(409);
      expect(r.body, nombre).toEqual({ codigo: "eliminacion_inexistente" });
    }
    expect(await e.auditoria(E.tenantId, "cliente.eliminacion_cancelada", nunca.id)).toEqual([]);
  });

  it("fuera de plazo: 409 eliminacion_vencida, la solicitud sigue vigente y nada se audita ni se notifica", async () => {
    const cl = await pendiente();
    await e.vencer(cl.id);
    const antes = await e.filas(cl.id);
    const r = await e.cancelar(D(), cl.id);
    expect(r.status, mensaje(r)).toBe(409);
    expect(r.body).toEqual({ codigo: "eliminacion_vencida" });
    expect(await e.filas(cl.id)).toEqual(antes);
    expect(antes[0]!.cancelada_en).toBeNull();
    expect(await e.auditoria(E.tenantId, "cliente.eliminacion_cancelada", cl.id)).toEqual([]);
    expect((await e.campanas(E.tenantId, cl.id)).filter((n) => n.params?.fase === "cancelada")).toEqual([]);
    // Vencida y sin purgar, reactivar sigue bloqueado: el cliente ya no se puede salvar.
    const rr = await e.llamar(D(), "POST", `/clientes/${cl.id}/reactivar`);
    expect(rr.status, mensaje(rr)).toBe(409);
    expect(rr.body).toEqual(EN_ELIMINACION);
  });

  it("tras cancelar se puede reactivar, y volver a solicitar da una solicitud nueva con otras fechas", async () => {
    const cl = await pendiente();
    expect((await e.cancelar(D(), cl.id)).status).toBe(200);
    const otra = await e.solicitar(D(), cl.id, cl.ruc);
    expect(otra.status, mensaje(otra)).toBe(200);
    expect(ms(otra.body.purgaEn)).toBeGreaterThanOrEqual(ms(cl.dto.purgaEn));
    const filas = await e.filas(cl.id);
    expect(filas).toHaveLength(2);
    expect(filas.filter((f) => f.cancelada_en === null)).toHaveLength(1);
    expect((await e.cancelar(D(), cl.id)).status).toBe(200);
    const rr = await e.llamar(D(), "POST", `/clientes/${cl.id}/reactivar`);
    expect(rr.status, mensaje(rr)).toBe(200);
    expect(rr.body.archivado).toBe(false);
    expect("eliminacion" in rr.body).toBe(false);
    expect((await e.llamar(D(), "PATCH", `/clientes/${cl.id}`, { razonSocial: "Reactivado SAC" })).status).toBe(200);
  });
});

describe("CA-2 · en plazo: 409 cliente_en_eliminacion y nada se escribe (interceptor)", () => {
  it("reactivar, PATCH, asignar, guardar credencial, verificar y encolar dan 409 cliente_en_eliminacion con el mismo cuerpo", async () => {
    const cl = await pendiente();
    const antesCliente = await e.b.c.fila(cl.id);
    const antesCred = await e.b.c.huellaCredenciales(cl.id);
    const antesTrabajos = await e.sql("select count(*)::int n from job_registro where cliente_id = $1", [cl.id]);
    const intentos: [string, "POST" | "PATCH" | "PUT", string, unknown][] = [
      ["reactivar", "POST", `/clientes/${cl.id}/reactivar`, undefined],
      ["PATCH", "PATCH", `/clientes/${cl.id}`, { razonSocial: "Nuevo nombre" }],
      ["asignar", "PUT", `/clientes/${cl.id}/asignaciones/${contador.id}`, { tipo: "colaborador" }],
      ["credencial sol", "PUT", `/clientes/${cl.id}/credenciales/sol`, { usuario: "u", clave: canario("k") }],
      ["credencial sire", "PUT", `/clientes/${cl.id}/credenciales/sire_api`, { clientId: "c", clientSecret: canario("s") }],
      ["verificar sol", "POST", `/clientes/${cl.id}/credenciales/sol/verificar`, undefined],
      ["verificar sire", "POST", `/clientes/${cl.id}/credenciales/sire_api/verificar`, undefined],
      ["cruce con SOL (encola)", "POST", `/clientes/${cl.id}/periodos/${PERIODO}/ventas/cruce-sol`, undefined],
    ];
    for (const [nombre, metodo, ruta, cuerpo] of intentos) {
      const r = await e.llamar(D(), metodo, ruta, cuerpo);
      expect(r.status, mensaje(r, nombre)).toBe(409);
      expect(r.body, nombre).toEqual(EN_ELIMINACION);
    }
    expect(await e.b.c.fila(cl.id)).toEqual(antesCliente);
    expect(await e.b.c.huellaCredenciales(cl.id)).toEqual(antesCred);
    expect(await e.b.c.asignaciones(cl.id)).toEqual([]);
    expect(await e.sql("select count(*)::int n from job_registro where cliente_id = $1", [cl.id])).toEqual(antesTrabajos);
    expect((await e.filas(cl.id)).filter((f) => f.cancelada_en === null)).toHaveLength(1);
  });

  it("las lecturas siguen abiertas en plazo (detalle, estado de credenciales) y la asignación masiva sigue dando cliente_archivado", async () => {
    const cl = await pendiente();
    const vivo = await e.activo(E.tenantId);
    expect((await e.detalle(D(), cl.id)).status).toBe(200);
    expect((await e.llamar(D(), "GET", `/clientes/${cl.id}/credenciales`)).status).toBe(200);
    const porUsuario = await e.llamar(D(), "POST", "/asignaciones/por-usuario", { usuarioId: contador.id, clienteIds: [vivo.id, cl.id], tipo: "colaborador" });
    expect(porUsuario.status, mensaje(porUsuario)).toBe(409);
    expect(porUsuario.body).toEqual(ARCHIVADO);
    const porCliente = await e.llamar(D(), "POST", "/asignaciones/por-cliente", { clienteId: cl.id, usuarioIds: [contador.id] });
    expect(porCliente.status, mensaje(porCliente)).toBe(409);
    expect(porCliente.body).toEqual(ARCHIVADO);
    expect(await e.b.c.asignaciones(vivo.id)).toEqual([]); // el lote no aplicó ni al cliente vivo
  });

  it("el interceptor solo traduce con una eliminación pendiente: un archivado sin ella, o con la solicitud cancelada, sigue en cliente_archivado", async () => {
    const libre = await e.archivado(E.tenantId);
    const cancelada = await pendiente();
    expect((await e.cancelar(D(), cancelada.id)).status).toBe(200);
    for (const cl of [libre, cancelada]) {
      const p = await e.llamar(D(), "PATCH", `/clientes/${cl.id}`, { razonSocial: "x" });
      expect(p.status, mensaje(p)).toBe(409);
      expect(p.body).toEqual(ARCHIVADO);
      const a = await e.llamar(D(), "PUT", `/clientes/${cl.id}/asignaciones/${contador.id}`, { tipo: "colaborador" });
      expect(a.status, mensaje(a)).toBe(409);
      expect(a.body).toEqual(ARCHIVADO);
    }
    // El 409 de otra causa (cupo) no se confunde con la eliminación: reactivar con el cupo lleno sigue en cupo_rucs.
    const G = await e.estudioCon(1);
    const pend = await e.archivado(G.tenantId);
    await e.activo(G.tenantId);
    const rr = await e.llamar(G.titular, "POST", `/clientes/${pend.id}/reactivar`);
    expect(rr.status).toBe(409);
    expect(rr.body).toEqual({ codigo: "cupo_rucs" });
  });

  it("un cliente de otro estudio con eliminación pendiente da 404 uniforme (no 409 cliente_en_eliminacion) a quien no es de su estudio", async () => {
    const ajeno = await e.archivado(F.tenantId);
    await e.solicitarOk(F.titular, ajeno);
    const formas = [];
    for (const id of [ajeno.id, randomUUID()]) formas.push(forma(await e.llamar(D(), "PATCH", `/clientes/${id}`, { razonSocial: "x" })));
    expect(formas[0]).toEqual(formas[1]);
    expect(formas[0]!.status).toBe(404);
    expect(formas[0]!.body).toEqual(NO_ENCONTRADO);
  });
});

describe("CA-2 · carreras: solicitar, cancelar y reactivar a la vez (sin 500 ni estados a medias)", () => {
  it("solicitar y reactivar a la vez: nunca queda un cliente activo con una eliminación pendiente", async () => {
    for (let ronda = 0; ronda < 6; ronda++) {
      const cl = await e.archivado(E.tenantId);
      const rs = await Promise.all([
        e.solicitar(D(), cl.id, cl.ruc),
        e.llamar(D(), "POST", `/clientes/${cl.id}/reactivar`),
        e.solicitar(otroDueno, cl.id, cl.ruc),
        e.llamar(D(), "POST", `/clientes/${cl.id}/reactivar`),
      ]);
      sin500(rs);
      for (const r of rs) expect([200, 409], `ronda ${ronda}: ${r.status} ${r.text}`).toContain(r.status);
      for (const r of rs.filter((x) => x.status === 409)) expect(["cliente_no_archivado", "cliente_en_eliminacion"], r.text).toContain(r.body.codigo);
      const fila = await e.b.c.fila(cl.id);
      const vigentes = (await e.filas(cl.id)).filter((f) => f.cancelada_en === null);
      expect(vigentes.length, `ronda ${ronda}`).toBeLessThanOrEqual(1);
      if (fila.archivado_at === null) expect(vigentes, `ronda ${ronda}: activo con eliminación pendiente`).toEqual([]);
    }
  }, 60_000);

  it("solicitar y cancelar a la vez, repetido: sin 500, a lo sumo una pendiente y el detalle coincide con la BD", async () => {
    const cl = await pendiente();
    for (let ronda = 0; ronda < 8; ronda++) {
      const rs = await Promise.all([
        e.cancelar(D(), cl.id),
        e.solicitar(otroDueno, cl.id, cl.ruc),
        e.cancelar(otroDueno, cl.id),
        e.solicitar(D(), cl.id, cl.ruc),
      ]);
      sin500(rs);
      for (const r of rs) expect([200, 409], `ronda ${ronda}: ${r.status} ${r.text}`).toContain(r.status);
      for (const r of rs.filter((x) => x.status === 409)) expect(["eliminacion_inexistente", "eliminacion_vencida"], r.text).toContain(r.body.codigo);
      const vigentes = (await e.filas(cl.id)).filter((f) => f.cancelada_en === null);
      expect(vigentes.length, `ronda ${ronda}`).toBeLessThanOrEqual(1);
      const d = await e.detalle(D(), cl.id);
      expect("eliminacion" in d.body, `ronda ${ronda}`).toBe(vigentes.length === 1);
      expect(d.body.archivado).toBe(true);
    }
  }, 60_000);
});

describe("CA-1 y CA-2 · auditoría y campanas a los Dueños", () => {
  it("solicitar y cancelar auditan con el actor y {purgaEn}, y avisan a cada Dueño activo; nadie más", async () => {
    const G = await e.estudio();
    const duenoB = await e.dueno(G);
    const desactivado = await e.dueno(G, { desactivado: true });
    const adminG = await e.b.c.p.b.miembro(G.tenantId, "admin");
    const contadorG = await e.b.c.p.b.miembro(G.tenantId, "contador");
    const cl = await e.archivado(G.tenantId);
    const dto = await e.solicitarOk(G.titular, cl);
    const solicitadas = await e.auditoria(G.tenantId, "cliente.eliminacion_solicitada", cl.id);
    expect(solicitadas).toHaveLength(1);
    expect(solicitadas[0]).toMatchObject({ actor_tipo: "usuario", usuario_id: G.titular.id, entidad: "cliente", entidad_id: cl.id });
    expect(solicitadas[0].datos).toEqual({ purgaEn: expect.any(String) });
    expect(ms(solicitadas[0].datos.purgaEn)).toBe(ms(dto.purgaEn));
    const c1 = await e.campanas(G.tenantId, cl.id);
    expect(c1.map((n) => n.usuario_id).sort()).toEqual([G.titular.id, duenoB.id].sort());
    for (const n of c1) {
      expect(n.cliente_id).toBe(cl.id);
      expect(n.params.fase).toBe("solicitada");
      expect(ms(n.params.purgaEn)).toBe(ms(dto.purgaEn));
      expect(Object.keys(n.params).sort()).toEqual(["fase", "purgaEn"]);
    }
    expect(c1.map((n) => n.usuario_id)).not.toContain(adminG.id);
    expect(c1.map((n) => n.usuario_id)).not.toContain(contadorG.id);
    expect(c1.map((n) => n.usuario_id)).not.toContain(desactivado.id);

    expect((await e.cancelar(duenoB, cl.id)).status).toBe(200);
    const canceladas = await e.auditoria(G.tenantId, "cliente.eliminacion_cancelada", cl.id);
    expect(canceladas).toHaveLength(1);
    expect(canceladas[0]).toMatchObject({ actor_tipo: "usuario", usuario_id: duenoB.id, entidad: "cliente", entidad_id: cl.id });
    expect(ms(canceladas[0].datos.purgaEn)).toBe(ms(dto.purgaEn));
    const c2 = (await e.campanas(G.tenantId, cl.id)).filter((n) => n.params.fase === "cancelada");
    expect(c2.map((n) => n.usuario_id).sort()).toEqual([G.titular.id, duenoB.id].sort());
    for (const n of c2) expect(Object.keys(n.params).sort()).toEqual(["fase", "purgaEn"]);
  }, 60_000);

  it("el Dueño ve la campana por GET /notificaciones con la forma del contrato compartido (sin RUC ni razón social en params)", async () => {
    const cl = await pendiente();
    const r = await e.llamar(D(), "GET", "/notificaciones");
    expect(r.status, mensaje(r)).toBe(200);
    const pagina = paginaNotificacionesSchema.safeParse(r.body);
    expect(pagina.success, JSON.stringify(pagina.error?.issues)).toBe(true);
    const n = r.body.items.find((x: any) => x.tipo === "cliente_eliminacion" && x.cliente?.id === cl.id);
    expect(n).toBeDefined();
    expect(n.params).toEqual({ fase: "solicitada", purgaEn: cl.dto.purgaEn });
    expect(JSON.stringify(n.params)).not.toContain(cl.ruc);
    // Quien no es Dueño no recibe la campana.
    const ra = await e.llamar(admin, "GET", "/notificaciones");
    expect(ra.body.items.filter((x: any) => x.tipo === "cliente_eliminacion" && x.cliente?.id === cl.id)).toEqual([]);
  });

  it("la auditoría de las dos acciones no lleva el RUC ni la razón social, y el Historial (GET /auditoria) las lista", async () => {
    const cl = await pendiente();
    expect((await e.cancelar(D(), cl.id)).status).toBe(200);
    for (const accion of ["cliente.eliminacion_solicitada", "cliente.eliminacion_cancelada"]) {
      const filas = await e.auditoria(E.tenantId, accion, cl.id);
      expect(filas, accion).toHaveLength(1);
      const volcado = JSON.stringify(filas);
      expect(volcado).not.toContain(cl.ruc);
      expect(volcado).not.toContain(cl.razonSocial);
    }
    const h = await e.llamar(D(), "GET", `/auditoria?clienteId=${cl.id}&accion=cliente.eliminacion_solicitada&accion=cliente.eliminacion_cancelada`);
    expect(h.status, mensaje(h)).toBe(200);
    const acciones = h.body.items.map((x: any) => x.accion).sort();
    expect(acciones).toEqual(["cliente.eliminacion_cancelada", "cliente.eliminacion_solicitada"]);
  });
});

describe("CA-9 · credenciales y centinelas: ni respuestas, ni logs, ni auditoría los exponen", () => {
  it("solicitar, repetir, 422, 400, cancelar y los 409 en plazo no devuelven ni registran el RUC, la razón social ni las claves SOL", async () => {
    const cl = await e.conSecretos(E);
    const rucTipeado = rucValido();
    const secretos = [cl.ruc, cl.razonSocial, cl.usuarioSol, cl.claveSol];
    const antesCred = await e.b.c.huellaCredenciales(cl.id);
    const descifrados = (id: string) => e.sql("select count(*)::int n from auditoria_descifrado where tenant_id = $1 and cliente_id = $2", [E.tenantId, id]);
    const descifradosAntes = await descifrados(cl.id);
    const { resultado: rs, logs } = await capturarLogs(async () => {
      const salidas = [];
      salidas.push(await e.solicitar(D(), cl.id, rucTipeado)); // 422
      salidas.push(await e.llamar(D(), "POST", `/clientes/${cl.id}/eliminacion`, { ruc: cl.ruc, razonSocial: cl.razonSocial })); // 400
      salidas.push(await e.solicitar(D(), cl.id, cl.ruc)); // 200
      salidas.push(await e.solicitar(D(), cl.id, cl.ruc)); // 200 repetida
      salidas.push(await e.llamar(D(), "PUT", `/clientes/${cl.id}/credenciales/sol`, { usuario: canario("u2"), clave: canario("k2") })); // 409
      salidas.push(await e.llamar(D(), "POST", `/clientes/${cl.id}/credenciales/sol/verificar`)); // 409
      salidas.push(await e.llamar(D(), "PATCH", `/clientes/${cl.id}`, { razonSocial: canario("rs") })); // 409
      salidas.push(await e.llamar(admin, "POST", `/clientes/${cl.id}/eliminacion`, { ruc: cl.ruc })); // 403
      salidas.push(await e.cancelar(D(), cl.id)); // 200 (ClienteDto: nombra al cliente, es esperado)
      salidas.push(await e.cancelar(D(), cl.id)); // 409
      return salidas;
    });
    expect(rs.map((r) => r.status)).toEqual([422, 400, 200, 200, 409, 409, 409, 403, 200, 409]);
    // Las respuestas que no son el ClienteDto no nombran nada del cliente; ninguna lleva el sobre ni las claves.
    for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 9]) {
      for (const s of [...secretos, rucTipeado]) expect(rs[i]!.text, `respuesta ${i}`).not.toContain(s);
      expect(rs[i]!.text).not.toMatch(SOBRE);
    }
    for (const s of [cl.usuarioSol, cl.claveSol]) expect(rs[8]!.text).not.toContain(s);
    expect(rs[8]!.text).not.toMatch(SOBRE);
    for (const s of [...secretos, rucTipeado]) expect(logs, "logs").not.toContain(s);
    // Nada del cliente en lo que se escribió: auditoría y campanas.
    const filas = [
      ...(await e.auditoria(E.tenantId, "cliente.eliminacion_solicitada", cl.id)),
      ...(await e.auditoria(E.tenantId, "cliente.eliminacion_cancelada", cl.id)),
      ...(await e.campanas(E.tenantId, cl.id)),
    ];
    expect(filas.length).toBeGreaterThan(0);
    for (const s of [...secretos, rucTipeado]) expect(JSON.stringify(filas)).not.toContain(s);
    // Solicitar y cancelar no tocan las credenciales ni dejan descifrados: el backend nunca las lee.
    expect(await e.b.c.huellaCredenciales(cl.id)).toEqual(antesCred);
    expect(await descifrados(cl.id)).toEqual(descifradosAntes);
    expect(descifradosAntes).toEqual([{ n: 0 }]);
  });

  it("los 404 y 403 no reflejan el RUC escrito ni el id ajeno", async () => {
    const ajeno = await e.archivado(F.tenantId);
    const rucTipeado = ajeno.ruc;
    const { resultado: rs, logs } = await capturarLogs(async () => [
      await e.solicitar(D(), ajeno.id, rucTipeado),
      await e.cancelar(D(), ajeno.id),
      await e.solicitar(asistente, ajeno.id, rucTipeado),
    ]);
    expect(rs.map((r) => r.status)).toEqual([404, 404, 403]);
    for (const r of rs) {
      expect(r.text).not.toContain(rucTipeado);
      expect(r.text).not.toContain(ajeno.razonSocial);
      expect(r.text).not.toContain(ajeno.id);
    }
    expect(logs).not.toContain(rucTipeado);
    expect(logs).not.toContain(ajeno.razonSocial);
  });
});

describe("CA-10 · en plazo el RUC sigue ocupado y el cupo no cambia", () => {
  it("solicitar y cancelar no mueven el cupo; crear el mismo RUC en plazo da ruc_duplicado; reactivar tras cancelar sí lo ocupa", async () => {
    const G = await e.estudioCon(2);
    await e.activo(G.tenantId);
    const cl = await e.archivado(G.tenantId);
    const uso = async () => (await e.b.c.uso(G.titular)).body.rucs;
    expect(await uso()).toMatchObject({ usados: 1, limite: 2, libres: 1 });
    await e.solicitarOk(G.titular, cl);
    expect(await uso()).toMatchObject({ usados: 1, limite: 2, libres: 1 });
    const dup = await e.b.c.crear(G.titular, { ruc: cl.ruc });
    expect(dup.status, mensaje(dup)).toBe(409);
    expect(dup.body).toEqual({ codigo: "ruc_duplicado" });
    expect(await e.b.c.total(G.tenantId)).toBe(2);
    expect((await e.cancelar(G.titular, cl.id)).status).toBe(200);
    expect(await uso()).toMatchObject({ usados: 1, limite: 2, libres: 1 });
    expect((await e.llamar(G.titular, "POST", `/clientes/${cl.id}/reactivar`)).status).toBe(200);
    expect(await uso()).toMatchObject({ usados: 2, limite: 2, libres: 0 });
  });

  it("el mismo RUC puede existir en otro estudio y su eliminación pendiente no lo bloquea ni lo toca", async () => {
    const compartido = rucValido();
    const propio = await e.archivado(E.tenantId, { ruc: compartido });
    const delOtro = await e.archivado(F.tenantId, { ruc: compartido });
    await e.solicitarOk(D(), propio);
    expect(await e.filas(delOtro.id)).toEqual([]);
    const d = await e.detalle(F.titular, delOtro.id);
    expect(d.status).toBe(200);
    expect("eliminacion" in d.body).toBe(false);
    expect((await e.solicitar(D(), delOtro.id, compartido)).status).toBe(404); // el de F no es de E
  });
});
