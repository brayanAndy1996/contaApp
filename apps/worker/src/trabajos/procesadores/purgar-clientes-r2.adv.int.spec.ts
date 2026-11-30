import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import { crearStorage, crearStoragePurga, rutaArchivo, rutaBuzon, rutaXml, type StoragePurga } from "@contapp/storage";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { limpiarFilas017 } from "../../../test/notificaciones.js";
import { cargarPurgarClientes, contar, filaEliminacion, limpiarEliminaciones, sembrarEliminacion } from "../../../test/purga.js";
import { crearDbAdmin, crearDbRol, Escenario } from "../../../test/trabajos.js";
import type { EventoLog } from "../registro.js";

// Spec 037 · T17 · ronda adversarial 2 (worker, integración con PostgreSQL real y LocalStorage REAL).
//   R2-W1  dos workers corren la purga diaria A LA VEZ sobre el mismo cliente con el MISMO disco (T16 H-4: un solo storage); el
//          storage de uno falla en `buzon` (fallo parcial). Debe quedar: la BD purgada una vez, los 3 prefijos de A vacíos y sin restos
//          en `.purga/`, `archivos_purgados_en` marcado (lo marca el que terminó los 3), B intacto, ningún `cliente_purga_fallo`, y
//          ningún log ni resultado con el RUC, la razón social, la raíz ni un prefijo.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });

let admin: ContappDb;
let worker: ContappDb;
let e: Escenario;
const raices: string[] = [];

beforeAll(async () => {
  admin = crearDbAdmin();
  worker = crearDbRol("contapp_worker", 6);
  e = new Escenario(admin);
});

afterAll(async () => {
  await limpiarEliminaciones(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarFilas017(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await Promise.all([worker?.close(), admin?.close()]);
  for (const r of raices) rmSync(r, { recursive: true, force: true });
});

function capturar() {
  const eventos: EventoLog[] = [];
  const logger = {
    info: (x: EventoLog) => eventos.push(x),
    warn: (x: EventoLog) => eventos.push(x),
    error: (x: EventoLog) => eventos.push(x),
  };
  return { eventos, logger };
}

describe("R2-W1 · dos purgas diarias a la vez con el mismo disco y un fallo parcial", () => {
  it("una sola purga de BD, A vacío en los 3 prefijos y en .purga, marcado, B intacto y sin datos de A en logs", async () => {
    const raiz = mkdtempSync(join(tmpdir(), "adv037-r2-worker-"));
    raices.push(raiz);
    const env = { STORAGE: "local", STORAGE_DIR: raiz };
    const s = crearStorage(env);

    const T = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const A = await e.cliente(T);
    const B = await e.cliente(T);
    const rs = String((await admin.pool.query("select razon_social from cliente where id = $1", [A.id])).rows[0].razon_social);
    await sembrarEliminacion(admin, T, A.id, dueno, "vencida");

    for (const [t, c] of [
      [T, A.id],
      [T, B.id],
    ] as const) {
      for (let i = 0; i < 40; i += 1) {
        await s.guardar(rutaXml(t, c, randomUUID()), Uint8Array.from([1]));
        await s.guardar(rutaArchivo(t, c, randomUUID()), Uint8Array.from([2]));
        await s.guardar(rutaBuzon(t, c, randomUUID(), "pdf"), Uint8Array.from([3]));
      }
    }
    // Una subcarpeta honda en xml de A (la purga recorre carpetas reales).
    const hondo = join(raiz, "xml", T, A.id, "a", "b", "c");
    mkdirSync(hondo, { recursive: true });
    for (let i = 0; i < 50; i += 1) writeFileSync(join(hondo, `${i}.xml`), "x");

    const real = crearStoragePurga(env);
    let fallos = 0;
    const conFallo: StoragePurga = {
      eliminarPrefijo: async (p) => {
        if (p.startsWith("buzon/") && p.includes(A.id) && fallos === 0) {
          fallos += 1;
          throw Object.assign(new Error(`fallo de disco en ${raiz}/${p}`), { code: "EIO" });
        }
        return real.eliminarPrefijo(p);
      },
    };
    const c1 = capturar();
    const c2 = capturar();
    const purgarClientes = await cargarPurgarClientes();
    const [r1, r2] = await Promise.all([
      purgarClientes({ db: worker, storage: conFallo, logger: c1.logger }),
      purgarClientes({ db: worker, storage: crearStoragePurga(env), logger: c2.logger }),
    ]);

    const de = (ev: EventoLog[], evento: string) => ev.filter((x) => x.evento === evento && x.tenant_id === T && x.cliente_id === A.id);
    expect(de(c1.eventos, "cliente_purgado").length + de(c2.eventos, "cliente_purgado").length, "una sola purga de BD").toBe(1);
    expect([...de(c1.eventos, "cliente_purga_fallo"), ...de(c2.eventos, "cliente_purga_fallo")]).toEqual([]);
    expect(await contar(admin, "cliente", A.id)).toBe(0);

    for (const area of ["archivos", "xml", "buzon"]) {
      const d = join(raiz, area, T, A.id);
      expect(existsSync(d) ? readdirSync(d) : [], `${area} de A`).toEqual([]);
      expect(readdirSync(join(raiz, area, T, B.id)), `${area} de B`).toHaveLength(40);
    }
    const purga = join(raiz, ".purga");
    expect(existsSync(purga) ? readdirSync(purga) : [], "restos en .purga").toEqual([]);
    expect((await filaEliminacion(admin, A.id))?.archivos_purgados_en, "marcado por el worker que terminó los 3").not.toBeNull();

    const volcado = JSON.stringify([c1.eventos, c2.eventos, r1, r2]);
    for (const aguja of [A.ruc, rs, raiz, "buzon/", "xml/", "archivos/", "EIO"]) expect(volcado, aguja).not.toContain(aguja);
  });
});
