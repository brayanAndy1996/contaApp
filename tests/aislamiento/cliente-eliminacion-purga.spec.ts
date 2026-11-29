// Spec 037 · T3 (rojo hasta T9) · D-3, D-7, CA-3, CA-8 (esperar), CA-9, CA-10: `cliente_eliminacion_purgar` y
// `cliente_eliminacion_archivos_purgados` con contapp_worker por withTenant real. A (estudio E) con una fila en CADA tabla clasificada;
// B (E) y C (F) con lo mismo: tras purgar A, 0 filas de A en las tablas de purga y B y C iguales (conteo y huella por tabla).
// Estados, idempotencia, `app.*` restaurados y `eliminacionesPendientes` de @contapp/db. Contrato en `cliente-eliminacion-soporte.ts`.
// Hasta 0095 fallan por funcion o tabla inexistente.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin, exportado } from "./auth-soporte";
import { TABLAS_PLATAFORMA } from "./catalogo-global-soporte";
import {
  ESTADOS_PURGA,
  EscenarioEliminacion,
  SQL,
  TABLAS_PURGA,
  cod,
  ejecutar,
  hashDe,
  huellas,
  jsonDe,
  sinCentinelas,
  texto,
  type ClienteSembrado,
  type ContappDb,
  type Huella,
  type Llamada,
} from "./cliente-eliminacion-soporte";
import type { Tx } from "./soporte";

let admin: Pool;
let ep: EscenarioEliminacion;
let backend: ContappDb;
let worker: ContappDb;
let E: string;
let F: string;
let d1: string;
let B: ClienteSembrado; // E, no archivado
let C: ClienteSembrado; // F, archivado con solicitud vencida (no se purga desde E)
let D: { id: string; ruc: string }; // E, archivado con solicitud EN PLAZO

const INEXISTENTE = "00000000-0000-4000-8000-0000000037bb";
const CONSERVADAS_B = ["auditoria", "auditoria_descifrado"] as const;

beforeAll(async () => {
  admin = abrirAdmin(6);
  ep = new EscenarioEliminacion(admin);
  backend = ep.db("contapp_backend", 3);
  worker = ep.db("contapp_worker", 4);
  E = await ep.estudioPurga();
  F = await ep.estudioPurga();
  d1 = await ep.dueno(E);
  const dF = await ep.dueno(F);
  B = await ep.sembrar(E);
  C = await ep.clienteCompleto(F);
  expect(cod(await ejecutar(backend, { tenantId: F, userId: dF }, SQL.solicitar, [C.id, C.ruc]))).toBe("ok");
  await ep.vencer(C.id);
  D = await ep.clienteSimple(E);
  expect(cod(await ejecutar(backend, { tenantId: E, userId: d1 }, SQL.solicitar, [D.id, D.ruc]))).toBe("ok");
}, 240_000);

afterAll(async () => {
  await ep?.limpiar();
  await ep?.cerrarTodo();
  await admin?.end();
});

const purgar = (c: string, tenantId = E, gucs = false): Promise<Llamada> =>
  ejecutar(worker, { tenantId }, SQL.purgar, [c], { gucs });
const solicitar = (c: { id: string; ruc: string }): Promise<Llamada> =>
  ejecutar(backend, { tenantId: E, userId: d1 }, SQL.solicitar, [c.id, c.ruc]);

/** A completo, archivado y con solicitud vencida. */
async function vencido(): Promise<ClienteSembrado> {
  const a = await ep.clienteCompleto(E);
  const r = await solicitar(a);
  expect(cod(r), texto(r)).toBe("ok");
  await ep.vencer(a.id);
  return a;
}

/** Huellas de B (purga + conservadas) y de C, el catalogo global y lo demas que no debe cambiar. */
async function terceros() {
  const plataforma: Record<string, Huella> = {};
  for (const t of TABLAS_PLATAFORMA) plataforma[t] = await hashDe(admin, `select * from public.${t}`);
  return {
    b: await huellas(admin, B.id, [...TABLAS_PURGA, ...CONSERVADAS_B]),
    c: await huellas(admin, C.id, [...TABLAS_PURGA, ...CONSERVADAS_B]),
    estudioF: await ep.huellaEstudio(F),
    eliminacionD: await ep.eliminaciones(D.id),
    eliminacionC: await ep.eliminaciones(C.id),
    plataforma,
  };
}

const restantes = (h: Record<string, Huella>): string[] =>
  Object.entries(h)
    .filter(([, x]) => x.n > 0)
    .map(([t]) => t);

// =================================================================================================
describe("CA-3 · purgar un cliente vencido borra TODO lo suyo y nada de terceros", () => {
  let A: ClienteSembrado;
  let antesA: Record<string, Huella>;
  let antesT: Awaited<ReturnType<typeof terceros>>;
  let descifradoE: number;
  let descifradoA: Huella;
  let cupo: number;
  let r: Llamada;

  beforeAll(async () => {
    A = await vencido();
    antesA = await huellas(admin, A.id);
    antesT = await terceros();
    descifradoE = await ep.cuantasDelEstudio("auditoria_descifrado", E);
    descifradoA = (await huellas(admin, A.id, ["auditoria_descifrado"])).auditoria_descifrado!;
    const contar = exportado<(tx: Tx, t: string) => Promise<number>>("contarRucs");
    cupo = await backend.withTenant({ tenantId: E, userId: d1 }, (tx) => contar(tx, E));
    r = await purgar(A.id);
  }, 120_000);

  it("la siembra tenia filas de A en todas las tablas de purga (sanidad)", () => {
    expect(restantes(antesA).sort()).toEqual([...TABLAS_PURGA].sort());
  });

  it("devuelve {estado: 'purgada', conteos} con un conteo por tabla de purga (>= lo que habia) y sin centinelas", () => {
    expect(cod(r), texto(r)).toBe("ok");
    const j = jsonDe(r);
    expect(j.estado).toBe("purgada");
    for (const t of TABLAS_PURGA) {
      expect(typeof j.conteos?.[t], t).toBe("number");
      expect(j.conteos[t], t).toBeGreaterThanOrEqual(antesA[t]!.n);
    }
    expect(j.conteos.cliente).toBe(1);
    expect(sinCentinelas(JSON.stringify(j), A)).toEqual([]);
  });

  it("0 filas de A en cada tabla de purga (incluida la credencial: borrada, nunca descifrada)", async () => {
    expect(restantes(await huellas(admin, A.id))).toEqual([]);
  });

  it("B (mismo estudio), C (otro estudio), todo F, la solicitud en plazo de D y el catalogo global quedan iguales", async () => {
    expect(await terceros()).toEqual(antesT);
  });

  it("CA-9: ninguna fila nueva en auditoria_descifrado del estudio; las de A se conservan iguales", async () => {
    expect(await ep.cuantasDelEstudio("auditoria_descifrado", E)).toBe(descifradoE);
    expect((await huellas(admin, A.id, ["auditoria_descifrado"])).auditoria_descifrado).toEqual(descifradoA);
  });

  it("la solicitud queda con purgada_en y archivos_purgados_en pendiente", async () => {
    const el = await ep.eliminaciones(A.id);
    expect(el).toHaveLength(1);
    expect(el[0]!.purgada_en).not.toBeNull();
    expect(el[0]!.archivos_purgados_en).toBeNull();
    expect(el[0]!.cancelada_en).toBeNull();
  });

  it("campana `completada` a los Dueños sin cliente_id ni RUC ni razon social; las de A (solicitada) se borraron", async () => {
    const n = await ep.notifsDe(E);
    const completadas = n.filter((x) => x.params?.fase === "completada");
    expect(completadas.map((x) => x.usuario_id)).toContain(d1);
    for (const x of completadas) expect(x.cliente_id).toBeNull();
    expect(sinCentinelas(JSON.stringify(completadas), A)).toEqual([]);
    expect(n.filter((x) => x.cliente_id === A.id)).toEqual([]);
  });

  it("CA-10: el cupo no cambia y el RUC de A se puede crear de nuevo en el estudio (sin restos de la solicitud)", async () => {
    const contar = exportado<(tx: Tx, t: string) => Promise<number>>("contarRucs");
    const crear = exportado<(tx: Tx, t: string, d: object) => Promise<string>>("crearCliente");
    const leer = exportado<(tx: Tx, id: string) => Promise<Record<string, unknown> | null>>("leerClienteDto");
    expect(await backend.withTenant({ tenantId: E, userId: d1 }, (tx) => contar(tx, E))).toBe(cupo);
    const nuevo = await backend.withTenant({ tenantId: E, userId: d1 }, (tx) => crear(tx, E, { ruc: A.ruc }));
    expect(nuevo).not.toBe(A.id);
    const dto = await backend.withTenant({ tenantId: E, userId: d1 }, (tx) => leer(tx, nuevo));
    expect(dto?.ruc).toBe(A.ruc);
    expect("eliminacion" in (dto ?? {})).toBe(false);
  });

  it("dos purgas valen una: la segunda devuelve ya_purgada y no cambia nada", async () => {
    const antes = await terceros();
    const r2 = await purgar(A.id);
    expect(jsonDe(r2).estado).toBe("ya_purgada");
    expect(await terceros()).toEqual(antes);
    expect((await ep.auditoriaDe(A.id)).filter((x) => x.accion === "cliente.eliminado")).toHaveLength(1);
  });

  it("archivos_purgados: marca una sola vez (repetir no cambia la fecha)", async () => {
    expect(cod(await ejecutar(worker, { tenantId: E }, SQL.archivos, [A.id]))).toBe("ok");
    const t1 = (await ep.eliminaciones(A.id))[0]!.archivos_purgados_en;
    expect(t1).not.toBeNull();
    expect(cod(await ejecutar(worker, { tenantId: E }, SQL.archivos, [A.id]))).toBe("ok");
    expect((await ep.eliminaciones(A.id))[0]!.archivos_purgados_en?.getTime()).toBe(t1!.getTime());
  });
});

// =================================================================================================
describe("D-3 · estados sin cambios: no vencida, cancelada, esperando; ajeno o inexistente", () => {
  it("en plazo: no_vencida y nada cambia (ni A ni su solicitud)", async () => {
    const antes = await huellas(admin, D.id);
    const el = await ep.eliminaciones(D.id);
    const r = await purgar(D.id);
    expect(jsonDe(r).estado).toBe("no_vencida");
    expect(await huellas(admin, D.id)).toEqual(antes);
    expect(await ep.eliminaciones(D.id)).toEqual(el);
  });

  it("cancelada: estado cancelada y nada cambia", async () => {
    const c = await ep.clienteSimple(E);
    expect(cod(await solicitar(c))).toBe("ok");
    expect(cod(await ejecutar(backend, { tenantId: E, userId: d1 }, SQL.cancelar, [c.id]))).toBe("ok");
    const antes = await huellas(admin, c.id);
    expect(jsonDe(await purgar(c.id)).estado).toBe("cancelada");
    expect(await huellas(admin, c.id)).toEqual(antes);
  });

  it("CA-8: con un trabajo de A en 'ejecutando' devuelve esperando sin cambios (ni sus trabajos en cola); al terminar el trabajo, purga", async () => {
    const a = await vencido();
    const enCola = await ep.job(E, a, { estado: "en_cola" });
    const corriendo = await ep.job(E, a, { estado: "ejecutando" });
    const antes = await huellas(admin, a.id);
    const t = await terceros();
    const r = await purgar(a.id);
    expect(cod(r), texto(r)).toBe("ok");
    expect(jsonDe(r).estado).toBe("esperando");
    expect(await huellas(admin, a.id)).toEqual(antes);
    expect(await terceros()).toEqual(t);
    expect((await ep.fila(enCola))?.estado).toBe("en_cola");
    expect((await ep.eliminaciones(a.id))[0]!.purgada_en).toBeNull();
    await admin.query("update job_registro set estado = 'completado', terminado_en = now(), actualizado_en = now() where id = $1", [
      corriendo,
    ]);
    expect(jsonDe(await purgar(a.id)).estado).toBe("purgada");
    expect(restantes(await huellas(admin, a.id))).toEqual([]);
  });

  it("archivos_purgados antes de purgar no marca nada", async () => {
    const c = await ep.clienteSimple(E);
    expect(cod(await solicitar(c))).toBe("ok");
    await ep.vencer(c.id);
    await ejecutar(worker, { tenantId: E }, SQL.archivos, [c.id]);
    expect((await ep.pendiente(c.id))?.archivos_purgados_en).toBeNull();
  });

  it("cliente sin solicitud, de otro estudio (C, vencido en F) o inexistente: P0002 y nada cambia", async () => {
    const sin = await ep.clienteSimple(E);
    const antes = await terceros();
    const antesSin = await huellas(admin, sin.id);
    const rs = [await purgar(sin.id), await purgar(C.id), await purgar(INEXISTENTE)];
    expect(rs.map(cod)).toEqual(["P0002", "P0002", "P0002"]);
    expect(texto(rs[1]!)).toBe(texto(rs[2]!));
    expect(await terceros()).toEqual(antes);
    expect(await huellas(admin, sin.id)).toEqual(antesSin);
  });

  it("contapp_backend no puede purgar ni marcar archivos (42501)", async () => {
    expect(cod(await ejecutar(backend, { tenantId: E, userId: d1 }, SQL.purgar, [D.id]))).toBe("42501");
    expect(cod(await ejecutar(backend, { tenantId: E, userId: d1 }, SQL.archivos, [D.id]))).toBe("42501");
  });
});

// =================================================================================================
describe("D-1/D-2 · app.tenant_id, app.user_id, app.cliente_purga y app.purga_modo quedan como estaban", () => {
  const iguales = (r: Llamada) => {
    expect(r.despues, texto(r)).toEqual(r.antes);
    expect(r.despues?.rol).toBe("contapp_worker");
    expect(r.despues?.tenant).toBe(E);
    expect(r.despues?.clientePurga).toBe("");
    expect(r.despues?.purgaModo).toBe("");
  };

  it("tras purgada, esperando, no_vencida, cancelada y ya_purgada", async () => {
    const vistos: string[] = [];
    const a = await vencido();
    const corriendo = await ep.job(E, a, { estado: "ejecutando" });
    let r = await purgar(a.id, E, true);
    vistos.push(jsonDe(r).estado);
    iguales(r);
    await admin.query("update job_registro set estado = 'completado', terminado_en = now() where id = $1", [corriendo]);
    for (let i = 0; i < 2; i++) {
      r = await purgar(a.id, E, true);
      vistos.push(jsonDe(r).estado);
      iguales(r);
    }
    r = await purgar(D.id, E, true);
    vistos.push(jsonDe(r).estado);
    iguales(r);
    const c = await ep.clienteSimple(E);
    expect(cod(await solicitar(c))).toBe("ok");
    expect(cod(await ejecutar(backend, { tenantId: E, userId: d1 }, SQL.cancelar, [c.id]))).toBe("ok");
    r = await purgar(c.id, E, true);
    vistos.push(jsonDe(r).estado);
    iguales(r);
    expect(vistos.sort()).toEqual([...ESTADOS_PURGA].sort());
  });

  it("tras un error (P0002) en la misma transaccion", async () => {
    const r = await purgar(INEXISTENTE, E, true);
    expect(cod(r)).toBe("P0002");
    iguales(r);
  });

  it("con app.user_id ya fijado por el llamador, vuelve con el mismo valor", async () => {
    const a = await vencido();
    const r = await ejecutar(worker, { tenantId: E, userId: d1 }, SQL.purgar, [a.id], { gucs: true });
    expect(jsonDe(r).estado).toBe("purgada");
    expect(r.despues).toEqual(r.antes);
    expect(r.despues?.usuario).toBe(d1);
  });
});

// =================================================================================================
describe("eliminacionesPendientes (@contapp/db, rol worker): lo que el trabajo diario debe procesar en el estudio", () => {
  it("vencidas sin purgar -> purga; purgadas sin archivos -> archivos; no lista en plazo, canceladas, terminadas ni de otro estudio", async () => {
    const pendientes = exportado<(tx: Tx) => Promise<{ clienteId: string; pendiente: string }[]>>("eliminacionesPendientes");
    const v = await ep.clienteSimple(E);
    expect(cod(await solicitar(v))).toBe("ok");
    await ep.vencer(v.id);
    const p = await ep.clienteSimple(E);
    expect(cod(await solicitar(p))).toBe("ok");
    await ep.vencer(p.id);
    expect(jsonDe(await purgar(p.id)).estado).toBe("purgada");
    const t = await ep.clienteSimple(E);
    expect(cod(await solicitar(t))).toBe("ok");
    await ep.vencer(t.id);
    expect(jsonDe(await purgar(t.id)).estado).toBe("purgada");
    expect(cod(await ejecutar(worker, { tenantId: E }, SQL.archivos, [t.id]))).toBe("ok");
    const x = await ep.clienteSimple(E);
    expect(cod(await solicitar(x))).toBe("ok");
    expect(cod(await ejecutar(backend, { tenantId: E, userId: d1 }, SQL.cancelar, [x.id]))).toBe("ok");

    const lista = await worker.withTenant({ tenantId: E }, (tx) => pendientes(tx));
    const de = (id: string) => lista.filter((y) => y.clienteId === id).map((y) => y.pendiente);
    expect(de(v.id)).toEqual(["purga"]);
    expect(de(p.id)).toEqual(["archivos"]);
    expect(de(t.id)).toEqual([]);
    expect(de(x.id)).toEqual([]);
    expect(de(D.id)).toEqual([]);
    expect(de(C.id)).toEqual([]);
    for (const y of lista) expect(Object.keys(y).sort()).toEqual(["clienteId", "pendiente"]);
  });
});
