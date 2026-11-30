import { mkdirSync, mkdtempSync, rmSync, symlinkSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import { crearStorage, crearStoragePurga, rutaArchivo, rutaBuzon, rutaXml } from "@contapp/storage";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { limpiarFilas017 } from "../../../test/notificaciones.js";
import { cargarPurgarClientes, contar, filaEliminacion, limpiarEliminaciones, sembrarEliminacion } from "../../../test/purga.js";
import { crearDbAdmin, crearDbRol, Escenario } from "../../../test/trabajos.js";
import type { EventoLog } from "../registro.js";

// Spec 037 · T15 · ronda adversarial 1 (worker, integración con PostgreSQL real y LocalStorage REAL, no el doble de T4).
//   R1-W1  punta a punta con el puerto que usa producción (`crearStoragePurga` con `STORAGE=local`) sobre objetos guardados por
//          `crearStorage` con la misma configuración: A (vencido) queda sin objetos ni carpetas; B (mismo estudio) y C (otro estudio, en
//          plazo) intactos aunque A tenga un enlace a un objeto de B dentro de su prefijo; se marca una vez; la segunda corrida no toca
//          el storage; logs y resultado sin prefijos ni rutas.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let admin: ContappDb;
let worker: ContappDb;
let e: Escenario;
const raices: string[] = [];

beforeAll(async () => {
  admin = crearDbAdmin();
  worker = crearDbRol("contapp_worker", 4);
  e = new Escenario(admin);
});

afterAll(async () => {
  await limpiarEliminaciones(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarFilas017(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await Promise.all([worker?.close(), admin?.close()]);
  for (const r of raices) rmSync(r, { recursive: true, force: true });
});

describe("R1-W1 · purga diaria con el storage local real", () => {
  it("borra solo lo de A (también un enlace de A hacia B), marca una vez y la segunda corrida no toca el storage", async () => {
    const raiz = mkdtempSync(join(tmpdir(), "adv037-worker-"));
    raices.push(raiz);
    const env = { STORAGE: "local", STORAGE_DIR: raiz };
    const s = crearStorage(env);

    const T = await e.estudio();
    const F = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const duenoF = await e.usuario(F, "dueno");
    const A = await e.cliente(T);
    const B = await e.cliente(T);
    const C = await e.cliente(F);
    await sembrarEliminacion(admin, T, A.id, dueno, "vencida");
    await sembrarEliminacion(admin, F, C.id, duenoF, "en_plazo");

    const sembrar = async (t: string, c: string): Promise<string[]> => {
      const rs = [rutaXml(t, c, randomUUID()), rutaArchivo(t, c, randomUUID()), rutaBuzon(t, c, randomUUID(), "pdf")];
      for (const r of rs) await s.guardar(r, Uint8Array.from([1, 2, 3]));
      return rs;
    };
    await sembrar(T, A.id);
    const deB = await sembrar(T, B.id);
    const deC = await sembrar(F, C.id);
    // Un enlace dentro del prefijo de A hacia un objeto de B (y otro hacia la carpeta entera de B).
    mkdirSync(join(raiz, "xml", T, A.id), { recursive: true });
    symlinkSync(join(raiz, deB[0]!), join(raiz, "xml", T, A.id, `${randomUUID()}.xml`));
    symlinkSync(join(raiz, "xml", T, B.id), join(raiz, "xml", T, A.id, "dirB"));

    const eventos: EventoLog[] = [];
    const logger = { info: (x: EventoLog) => eventos.push(x), warn: (x: EventoLog) => eventos.push(x), error: (x: EventoLog) => eventos.push(x) };
    const purgarClientes = await cargarPurgarClientes();
    const storage = crearStoragePurga(env);

    const r1 = await purgarClientes({ db: worker, storage, logger });
    expect(await contar(admin, "cliente", A.id)).toBe(0);
    for (const area of ["archivos", "xml", "buzon"]) {
      const d = join(raiz, area, T, A.id);
      expect(existsSync(d) ? readdirSync(d) : [], `${area} de A`).toEqual([]);
    }
    for (const r of [...deB, ...deC]) expect(Array.from(await s.leer(r)), r).toEqual([1, 2, 3]);
    const f1 = await filaEliminacion(admin, A.id);
    expect(f1?.archivos_purgados_en).not.toBeNull();
    expect((await filaEliminacion(admin, C.id))?.purgada_en).toBeNull();
    expect(r1.fallos).toBe(0);

    const llamadas: string[] = [];
    const espia = {
      eliminarPrefijo: (p: string) => {
        llamadas.push(p);
        return storage.eliminarPrefijo(p);
      },
    };
    await purgarClientes({ db: worker, storage: espia, logger });
    expect(llamadas.filter((p) => p.includes(A.id)), "la segunda corrida no vuelve a A").toEqual([]);
    expect((await filaEliminacion(admin, A.id))?.archivos_purgados_en).toEqual(f1?.archivos_purgados_en);

    const volcado = JSON.stringify(eventos) + JSON.stringify(r1);
    expect(volcado).not.toContain(raiz);
    expect(volcado).not.toMatch(/(archivos|xml|buzon)\//);
    expect(eventos.filter((x) => x.evento === "cliente_archivos_purgados" && x.cliente_id === A.id)).toHaveLength(1);
  });
});
