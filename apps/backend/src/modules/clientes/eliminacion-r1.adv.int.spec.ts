/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 037 · T15 · ronda adversarial 1 (HTTP). PG y Redis reales, contrato público (HTTP + tablas). Cada rojo es un hallazgo.
//   R1-B1  después de la purga (worker real por SQL): el cliente es un 404 idéntico al de un id inexistente en todas las rutas; la
//          campana `completada` cumple el contrato compartido; el Historial lista `cliente.eliminado` anonimizado; ninguna respuesta lleva
//          el RUC, la razón social ni las claves SOL; sin 500.
//   R1-B2  404 uniforme con eliminación pendiente: un contador NO asignado recibe en cada ruta con `:clienteId` exactamente lo mismo que con
//          un id inexistente (el interceptor del 409 no debe revelar que el cliente existe ni que está en eliminación).
import { randomUUID } from "node:crypto";
import { createDb, type ContappDb } from "@contapp/db";
import { paginaNotificacionesSchema } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirBancoEliminacion, type Actor, type BancoEliminacion, type Estudio } from "../../../test/soporte-eliminacion.js";
import { capturarLogs } from "../../../test/soporte.js";

let e: BancoEliminacion;
let E: Estudio;
let worker: ContappDb;
let contador: Actor;

beforeAll(async () => {
  e = await abrirBancoEliminacion();
  E = await e.estudio();
  contador = await e.b.c.p.b.miembro(E.tenantId, "contador");
  worker = createDb({ rolApp: "contapp_worker", poolMax: 1 });
}, 120_000);
afterAll(async () => {
  await worker?.close();
  await e?.cerrar();
});

const D = (): Actor => E.titular;
const mensaje = (r: { status: number; text: string }): string => `HTTP ${r.status}: ${r.text}`;

async function purgar(tenantId: string, clienteId: string): Promise<any> {
  return worker.withTenant({ tenantId }, async (tx) => (await tx.query("select cliente_eliminacion_purgar($1::uuid) as r", [clienteId])).rows[0].r);
}

/** Rutas con `:clienteId` que un actor puede intentar sobre un cliente (lectura, escritura y las de la eliminación). */
const rutas = (id: string, ruc: string): Array<[m: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", ruta: string, cuerpo?: unknown]> => [
  ["GET", `/clientes/${id}`],
  ["PATCH", `/clientes/${id}`, { razonSocial: "OTRA RAZON SAC" }],
  ["POST", `/clientes/${id}/reactivar`],
  ["POST", `/clientes/${id}/eliminacion`, { ruc }],
  ["DELETE", `/clientes/${id}/eliminacion`],
  ["PUT", `/clientes/${id}/credenciales/sol`, { usuario: "USUARIO1", clave: "clave-1" }],
  ["GET", `/clientes/${id}/credenciales`],
];

describe("R1-B1 · después de la purga", () => {
  it("el cliente es un 404 uniforme, la campana y el Historial no rompen ni exponen nada, y no hay 500", async () => {
    const cl = await e.conSecretos(E);
    await e.solicitarOk(D(), cl);
    await e.vencer(cl.id);
    expect((await purgar(E.tenantId, cl.id))?.estado).toBe("purgada");
    const secretos = [cl.ruc, cl.razonSocial, cl.usuarioSol, cl.claveSol];
    const inexistente = randomUUID();

    const { resultado, logs } = await capturarLogs(async () => {
      const salida: Array<{ etiqueta: string; r: any; ref?: any }> = [];
      for (const [m, ruta, cuerpo] of rutas(cl.id, cl.ruc)) {
        const r = await e.llamar(D(), m, ruta, cuerpo);
        const ref = await e.llamar(D(), m, ruta.replace(cl.id, inexistente), cuerpo);
        salida.push({ etiqueta: `${m} ${ruta.replace(cl.id, ":id")}`, r, ref });
      }
      salida.push({ etiqueta: "GET /notificaciones", r: await e.llamar(D(), "GET", "/notificaciones") });
      salida.push({ etiqueta: "GET /auditoria", r: await e.llamar(D(), "GET", "/auditoria?accion=cliente.eliminado") });
      salida.push({ etiqueta: "GET /clientes archivados", r: await e.llamar(D(), "GET", "/clientes?archivados=1") });
      return salida;
    });

    for (const { etiqueta, r, ref } of resultado) {
      expect(r.status, `${etiqueta}: ${mensaje(r)}`).toBeLessThan(500);
      for (const s of secretos) expect(r.text, `${etiqueta} expone un dato de A`).not.toContain(s);
      if (ref !== undefined) expect([r.status, r.body], `${etiqueta}: distinto de un id inexistente`).toEqual([ref.status, ref.body]);
    }
    for (const s of secretos) expect(logs, "logs con un dato de A").not.toContain(s);

    const notifs = resultado.find((x) => x.etiqueta === "GET /notificaciones")!.r;
    expect(notifs.status, mensaje(notifs)).toBe(200);
    const pagina = paginaNotificacionesSchema.safeParse(notifs.body);
    expect(pagina.success, JSON.stringify(pagina.error?.issues)).toBe(true);
    const completada = notifs.body.items.filter((x: any) => x.tipo === "cliente_eliminacion" && x.params?.fase === "completada");
    expect(completada.length, "campana completada").toBeGreaterThanOrEqual(1);
    expect(completada.every((x: any) => x.cliente === null)).toBe(true);
    expect(notifs.body.items.some((x: any) => x.cliente?.id === cl.id), "ninguna campana sigue apuntando al cliente purgado").toBe(false);

    const h = resultado.find((x) => x.etiqueta === "GET /auditoria")!.r;
    expect(h.status, mensaje(h)).toBe(200);
    const fila = h.body.items.find((x: any) => x.accion === "cliente.eliminado" && (x.clienteId === cl.id || x.cliente_id === cl.id || x.entidadId === cl.id));
    expect(fila, "el Historial lista cliente.eliminado del cliente purgado").toBeDefined();

    const lista = resultado.find((x) => x.etiqueta === "GET /clientes archivados")!.r;
    expect(lista.status, mensaje(lista)).toBe(200);
    expect(JSON.stringify(lista.body)).not.toContain(cl.id);
  }, 120_000);
});

describe("R1-B2 · 404 uniforme con eliminación pendiente", () => {
  it("un contador no asignado recibe en cada ruta lo mismo que con un id inexistente (nunca 409 cliente_en_eliminacion)", async () => {
    const cl = await e.archivado(E.tenantId);
    await e.solicitarOk(D(), cl);
    const inexistente = randomUUID();
    const distintos: string[] = [];
    for (const [m, ruta, cuerpo] of rutas(cl.id, cl.ruc)) {
      const r = await e.llamar(contador, m, ruta, cuerpo);
      const ref = await e.llamar(contador, m, ruta.replace(cl.id, inexistente), cuerpo);
      if (r.status !== ref.status || JSON.stringify(r.body) !== JSON.stringify(ref.body)) {
        distintos.push(`${m} ${ruta.replace(cl.id, ":id")}: ${r.status} ${r.text} vs ${ref.status} ${ref.text}`);
      }
      expect(r.text).not.toContain("cliente_en_eliminacion");
    }
    expect(distintos).toEqual([]);
    expect((await e.filas(cl.id)).filter((f) => f.cancelada_en === null)).toHaveLength(1);
  }, 60_000);
});
