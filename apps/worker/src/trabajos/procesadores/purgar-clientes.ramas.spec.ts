// Spec 037 · T10: ramas de error de `purgarClientes` que las pruebas de T4 no recorren (estudios, descubrimiento, marcado, respuesta ajena).
import { describe, expect, it } from "vitest";
import { StoragePurgaDoble } from "../../../test/purga.js";
import type { EventoLog } from "../registro.js";
import { purgarClientes } from "./purgar-clientes.js";

const E1 = "0190a000-0000-7000-8000-0000000000e1";
const C1 = "0190a000-0000-7000-8000-0000000000c1";

type Falla = (sql: string) => unknown;

function doble(opts: { estudios?: string[]; responde?: Falla } = {}) {
  const sqls: string[] = [];
  const tx = {
    query: async (sql: string) => {
      const s = sql.replace(/\s+/g, " ").toLowerCase();
      sqls.push(s);
      const r = opts.responde?.(s);
      if (r instanceof Error) throw r;
      if (r !== undefined) return { rows: r as unknown[], rowCount: 0 };
      if (s.includes("estudios_ids")) return { rows: (opts.estudios ?? [E1]).map((e) => ({ estudios_ids: e })), rowCount: 1 };
      if (s.includes("cliente_eliminacion_archivos_purgados")) return { rows: [{ x: null }], rowCount: 1 };
      if (s.includes("cliente_eliminacion_purgar")) return { rows: [{ f: { estado: "purgada", conteos: { a: 1 } } }], rowCount: 1 };
      if (s.includes("auditoria_retencion_purgar")) return { rows: [{ f: { auditoria: "2", descifrado: "x" } }], rowCount: 1 };
      return { rows: [{ cliente_id: C1 }], rowCount: 1 };
    },
  };
  const db = { withSistema: async (fn: (t: unknown) => unknown) => fn(tx), withTenant: async (_c: unknown, fn: (t: unknown) => unknown) => fn(tx) };
  const eventos: EventoLog[] = [];
  const logger = { info: (e: EventoLog) => eventos.push(e), warn: (e: EventoLog) => eventos.push(e), error: (e: EventoLog) => eventos.push(e) };
  return { db: db as never, eventos, logger, sqls };
}

describe("purgarClientes · ramas de error", () => {
  it("si no puede listar los estudios lanza con el código `estudios_no_disponibles` y sin el mensaje original", async () => {
    const d = doble({ responde: (s) => (s.includes("estudios_ids") ? new Error("CANARIO") : undefined) });
    const e = await purgarClientes({ db: d.db, storage: new StoragePurgaDoble(), logger: d.logger }).catch((x: unknown) => x);
    expect((e as { codigo?: string }).codigo).toBe("estudios_no_disponibles");
    expect((e as Error).message).not.toContain("CANARIO");
  });

  it("si falla el descubrimiento cuenta un fallo, registra el código y corre la retención (con conteo no numérico a 0)", async () => {
    const d = doble({
      responde: (s) =>
        s.includes("from cliente_eliminacion e") ? Object.assign(new Error("x"), { code: "42501" }) : undefined,
    });
    const r = await purgarClientes({ db: d.db, storage: new StoragePurgaDoble(), logger: d.logger });
    expect(r).toMatchObject({ fallos: 1, purgados: 0, auditoria: 2, descifrado: 0 });
    expect(d.eventos.find((e) => e.evento === "cliente_purga_descubrir_fallo")).toMatchObject({ tenant_id: E1, codigo: "42501" });
  });

  it("una respuesta fuera del contrato de la BD es un fallo `respuesta_invalida` y no toca el storage", async () => {
    for (const rows of [[], [{ f: null }], [{ f: { estado: "otro" } }]]) {
      const d = doble({ responde: (s) => (s.includes("cliente_eliminacion_purgar") ? rows : undefined) });
      const s = new StoragePurgaDoble();
      const r = await purgarClientes({ db: d.db, storage: s, logger: d.logger });
      expect(r).toMatchObject({ fallos: 1, purgados: 0 });
      expect(s.llamadas).toEqual([]);
      expect(d.eventos.find((e) => e.evento === "cliente_purga_fallo")).toMatchObject({ codigo: "respuesta_invalida" });
    }
  });

  it("si falla el marcado cuenta un fallo y deja el storage borrado para la siguiente corrida", async () => {
    const d = doble({
      responde: (s) => (s.includes("cliente_eliminacion_archivos_purgados") ? Object.assign(new Error("x"), { code: "40001" }) : undefined),
    });
    const s = new StoragePurgaDoble();
    s.sembrar(E1, C1);
    const r = await purgarClientes({ db: d.db, storage: s, logger: d.logger });
    expect(r).toMatchObject({ purgados: 1, archivos: 0, fallos: 1, objetos: 10 }); // 032 (D-10): 5 prefijos por cliente
    expect(d.eventos.find((e) => e.evento === "cliente_purga_fallo")).toMatchObject({ codigo: "40001" });
  });

  it("un id que no es uuid deja el storage pendiente sin llamar al puerto", async () => {
    const d = doble({ responde: (s) => (s.includes("from cliente_eliminacion e") ? [{ cliente_id: "no-uuid" }] : undefined) });
    const s = new StoragePurgaDoble();
    const r = await purgarClientes({ db: d.db, storage: s, logger: d.logger });
    expect(r).toMatchObject({ pendientes: 1, archivos: 0 });
    expect(s.llamadas).toEqual([]);
  });

  it("un notificador que lanza en seco no rompe la purga", async () => {
    const d = doble();
    const r = await purgarClientes({
      db: d.db,
      storage: new StoragePurgaDoble(),
      logger: d.logger,
      notificador: {
        avisar: () => {
          throw new Error("seco");
        },
      },
    });
    expect(r).toMatchObject({ purgados: 1 });
  });
});
