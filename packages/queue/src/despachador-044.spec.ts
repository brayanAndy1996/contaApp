// Spec 044 (T4): `alDescartar` del despachador. Tras el commit, por cada trabajo que el despachador termina sin ejecutarlo, llama al
// gancho con su fila (el worker borra ahí el archivo temporal de `sire.propuesta.importar`). Un fallo del gancho no cambia nada.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { Despachador, crearClaves, registrarTipo } from "./index.js";
import { bd, dbFalsa, uuidDe, type FilaTrabajo } from "./soporte-pruebas/bd-falsa.js";
import { RedisFalso } from "./soporte-pruebas/redis-falso.js";
import { RelojFalso } from "./soporte-pruebas/reloj-falso.js";

vi.mock("@contapp/db", async () => (await import("./soporte-pruebas/bd-falsa.js")).moduloDbFalso);

registrarTipo({
  tipo: "test.descartable",
  cola: "sire",
  canal: "ninguno",
  credencial: null,
  permiso: null,
  idempotente: true,
  parametros: z.object({}),
});

const T = uuidDe(0xa1);
let reloj: RelojFalso;
let redis: RedisFalso;
const k = crearClaves("p1:");

async function sembrar(n: number): Promise<string> {
  const id = bd.siguienteId();
  const creadoEn = new Date(reloj.ms() - 3_600_000 + n);
  const fila: FilaTrabajo = {
    id,
    tenantId: T,
    clienteId: uuidDe(0x2000 + n),
    ruc: `2010${String(n).padStart(7, "0")}`,
    tipo: "test.descartable",
    cola: "sire",
    canal: "ninguno",
    prioridad: "interactivo",
    estado: "en_cola",
    intentos: 0,
    motivo: null,
    creadoPor: uuidDe(0xe1),
    creadoEn,
    disponibleDesde: creadoEn,
    iniciadoEn: null,
    terminadoEn: null,
    claveDedupe: id,
    parametros: { objeto: `importaciones/${T}/${uuidDe(0x2000 + n)}/${uuidDe(0x5000 + n)}` },
  };
  bd.trabajos.set(id, fila);
  await redis.sadd(k.tenants("sire"), T);
  await redis.zadd(k.pend("sire", T), 0, id);
  return id;
}

const despachador = (alDescartar?: (f: { id: string; parametros: unknown }) => Promise<void>) =>
  new Despachador({
    db: dbFalsa as never,
    redis: redis as never,
    reloj,
    prefijo: "p1:",
    agregarACola: async () => undefined,
    ...(alDescartar === undefined ? {} : { alDescartar: alDescartar as never }),
  });

beforeEach(() => {
  bd.reiniciar();
  reloj = new RelojFalso();
  redis = new RedisFalso(reloj);
});

describe("alDescartar (044)", () => {
  it("un trabajo cancelado por acceso retirado llega al gancho con sus parámetros, fuera de la transacción; el despachado no", async () => {
    const retirado = await sembrar(1);
    const sigue = await sembrar(2);
    bd.retirados.add(retirado);
    const vistos: Array<{ id: string; parametros: unknown; dentro: boolean }> = [];
    const d = despachador(async (f) => {
      vistos.push({ id: f.id, parametros: f.parametros, dentro: bd.dentro });
    });
    await d.ciclo();
    await d.ciclo();
    expect(bd.trabajos.get(retirado)!.estado).toBe("cancelado");
    expect(bd.trabajos.get(sigue)!.estado).toBe("ejecutando");
    expect(vistos).toEqual([{ id: retirado, parametros: bd.trabajos.get(retirado)!.parametros, dentro: false }]);
  });

  it("si el gancho falla, la cancelación queda y el despacho sigue", async () => {
    const retirado = await sembrar(1);
    const sigue = await sembrar(2);
    bd.retirados.add(retirado);
    const d = despachador(() => Promise.reject(new Error("storage caído")));
    await d.ciclo();
    await d.ciclo();
    expect(bd.trabajos.get(retirado)!.estado).toBe("cancelado");
    expect(bd.trabajos.get(sigue)!.estado).toBe("ejecutando");
  });
});
