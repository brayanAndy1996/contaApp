// Spec 044 (CA-8) · cobertura de ramas de `TrabajosService.cancelar` con PG real y el servicio construido a mano (storage y Redis
// falsos): el borrado del archivo temporal de un `sire.propuesta.importar` cancelado, lo que no debe borrar, y un tipo de trabajo que el
// catálogo ya no conoce. Comportamiento público: la vista devuelta, lo que se borra del almacenamiento y el 403.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SesionResuelta } from "../auth/auth.service.js";
import { type Actor, type Estudio } from "../../../test/soporte-acceso.js";
import { abrirBancoTrabajos, type BancoTrabajos } from "../../../test/soporte-trabajos.js";
import type { RedisTrabajos } from "./redis.js";
import { TrabajosService } from "./trabajos.service.js";

let b: BancoTrabajos;
let E: Estudio;
let ajeno: Estudio;
let contador: Actor;
let c: string[];
let cAjeno: string;

const redisSinPublicador = { prefijo: "p:", publicador: () => null } as unknown as RedisTrabajos;

const sesionDe = (a: { id: string }, tenantId: string): SesionResuelta => ({
  sesionId: "s-1",
  usuarioId: a.id,
  tenantActivo: tenantId,
  estudioRevocado: false,
  factor: "verificado",
  expiraAbsoluta: new Date(),
  token: "t",
});

/** Servicio real sobre la BD de pruebas, con un almacenamiento que solo anota lo que se le manda borrar. */
function servicio(eliminar: (ruta: string) => Promise<void> = async () => undefined) {
  const storage = { eliminar: vi.fn(eliminar) };
  return { storage, s: new TrabajosService(b.h.dbBackend as never, redisSinPublicador, storage) };
}

const rutaDe = (tenantId: string, clienteId: string): string => `importaciones/${tenantId}/${clienteId}/${randomUUID()}`;

/** Trabajo en cola de `clienteId` con el tipo y los parámetros dados (se siembra uno de prueba y se reescribe por SQL). */
async function sembrar(clienteId: string, tipo: string, parametros: unknown, creadoPor: Actor | null = null): Promise<string> {
  const t = await b.sembrar(E.tenantId, clienteId, { creadoPor: creadoPor?.id ?? null });
  await b.sql("update job_registro set tipo = $2, parametros = $3::jsonb where id = $1", [t.id, tipo, JSON.stringify(parametros)]);
  return t.id;
}

beforeAll(async () => {
  b = await abrirBancoTrabajos();
  E = await b.estudio();
  ajeno = await b.estudio();
  c = await b.clientes(E.tenantId, 2);
  [cAjeno] = (await b.clientes(ajeno.tenantId, 1)) as [string];
  contador = await b.miembro(E.tenantId, "contador");
  await b.asignar(E.tenantId, c[0]!, contador.id, "responsable");
});
afterAll(async () => {
  await b?.cerrar();
});

describe("CA-8 · cancelar un sire.propuesta.importar borra su archivo temporal", () => {
  it("con la ruta del mismo estudio y cliente: queda cancelado y se borra ese objeto", async () => {
    const objeto = rutaDe(E.tenantId, c[0]!);
    const id = await sembrar(c[0]!, "sire.propuesta.importar", { periodo: "202610", libro: "compras", objeto });
    const { s, storage } = servicio();
    const vista = await s.cancelar(sesionDe(E.titular, E.tenantId), id);
    expect(vista).toMatchObject({ id, estado: "cancelado", motivo: "cancelado_usuario" });
    expect(storage.eliminar).toHaveBeenCalledExactlyOnceWith(objeto);
  });

  it("si el almacenamiento falla al borrar, la cancelación igual se completa", async () => {
    const objeto = rutaDe(E.tenantId, c[0]!);
    const id = await sembrar(c[0]!, "sire.propuesta.importar", { periodo: "202610", libro: "compras", objeto });
    const { s, storage } = servicio(() => Promise.reject(new Error("storage caído")));
    const vista = await s.cancelar(sesionDe(E.titular, E.tenantId), id);
    expect(vista.estado).toBe("cancelado");
    expect(storage.eliminar).toHaveBeenCalledWith(objeto);
    expect((await b.fila(id)).estado).toBe("cancelado");
  });

  it.each([
    ["de otro cliente del mismo estudio", () => rutaDe(E.tenantId, c[1]!)],
    ["de otro estudio", () => rutaDe(ajeno.tenantId, cAjeno)],
    ["que no es de importaciones", () => `xml/${E.tenantId}/${c[0]!}/${randomUUID()}.xml`],
  ] as const)("una ruta forjada %s: se cancela y no se borra nada", async (_n, ruta) => {
    const id = await sembrar(c[0]!, "sire.propuesta.importar", { periodo: "202610", libro: "compras", objeto: ruta() });
    const { s, storage } = servicio();
    const vista = await s.cancelar(sesionDe(E.titular, E.tenantId), id);
    expect(vista.estado).toBe("cancelado");
    expect(storage.eliminar).not.toHaveBeenCalled();
  });

  it("parámetros sin objeto: se cancela y no se borra nada", async () => {
    const id = await sembrar(c[0]!, "sire.propuesta.importar", {});
    const { s, storage } = servicio();
    expect((await s.cancelar(sesionDe(E.titular, E.tenantId), id)).estado).toBe("cancelado");
    expect(storage.eliminar).not.toHaveBeenCalled();
  });

  it("otro tipo de trabajo con una ruta de importación en sus parámetros: no se borra nada", async () => {
    const objeto = rutaDe(E.tenantId, c[0]!);
    const id = await sembrar(c[0]!, "prueba.eco", { n: 1, objeto });
    const { s, storage } = servicio();
    expect((await s.cancelar(sesionDe(E.titular, E.tenantId), id)).estado).toBe("cancelado");
    expect(storage.eliminar).not.toHaveBeenCalled();
  });

  it("sin almacenamiento configurado: el trabajo se cancela igual", async () => {
    const objeto = rutaDe(E.tenantId, c[0]!);
    const id = await sembrar(c[0]!, "sire.propuesta.importar", { periodo: "202610", libro: "compras", objeto });
    const s = new TrabajosService(b.h.dbBackend as never, redisSinPublicador);
    expect((await s.cancelar(sesionDe(E.titular, E.tenantId), id)).estado).toBe("cancelado");
  });
});

describe("D9 · un tipo que el catálogo ya no conoce", () => {
  it("quien lo encoló sin ser Dueño ni Administrador no lo cancela (403) y la fila no cambia", async () => {
    const id = await sembrar(c[0]!, "tipo.retirado", { n: 1 }, contador);
    const { s } = servicio();
    await expect(s.cancelar(sesionDe(contador, E.tenantId), id)).rejects.toMatchObject({ codigo: "permiso_denegado" });
    expect((await b.fila(id)).estado).toBe("en_cola");
  });
});
