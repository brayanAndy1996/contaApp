import { mkdirSync, mkdtempSync, rmSync, symlinkSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import { crearStorage, crearStoragePurga, rutaArchivo, rutaBuzon, rutaXml } from "@contapp/storage";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { limpiarFilas017 } from "../../../test/notificaciones.js";
import { cargarPurgarClientes, contar, filaEliminacion, limpiarEliminaciones, prefijosDe, sembrarEliminacion } from "../../../test/purga.js";
import { crearDbAdmin, crearDbRol, Escenario } from "../../../test/trabajos.js";
import type { EventoLog } from "../registro.js";

// Spec 037 · T15 · ronda adversarial 1 (worker, integración con PostgreSQL real y LocalStorage REAL, no el doble de T4).
//   R1-W1  punta a punta con el puerto que usa producción (`crearStoragePurga` con `STORAGE=local`) sobre objetos guardados por
//          `crearStorage` con la misma configuración: A (vencido) queda sin objetos ni carpetas; B (mismo estudio) y C (otro estudio, en
//          plazo) intactos aunque A tenga un enlace a un objeto de B dentro de su prefijo; se marca una vez; la segunda corrida (barrido
//          diario, CA-13) vuelve a barrer solo los 3 prefijos de A, sin purga ni marca de BD; logs y resultado sin prefijos ni rutas.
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

    // Segunda corrida (barrido diario, CA-13): A está purgada hace <30 días, así que SÍ se vuelven a barrer sus 3 prefijos; lo que no
    // debe pasar es repetir la purga de BD, ni marcar de nuevo, ni tocar ningún prefijo ajeno a A.
    const llamadas: string[] = [];
    const espia = {
      eliminarPrefijo: (p: string) => {
        llamadas.push(p);
        return storage.eliminarPrefijo(p);
      },
    };
    const sql: string[] = [];
    const espiar = <T extends { query: (...a: never[]) => unknown }>(tx: T): T =>
      new Proxy(tx, {
        get(t, k, rc) {
          const v = Reflect.get(t, k, rc);
          if (k !== "query" || typeof v !== "function") return v;
          return (texto: unknown, ...resto: unknown[]) => {
            sql.push(String(typeof texto === "string" ? texto : (texto as { text?: unknown })?.text));
            return (v as (...a: unknown[]) => unknown).call(t, texto, ...resto);
          };
        },
      });
    const dbEspia = new Proxy(worker, {
      get(t, k, rc) {
        const v = Reflect.get(t, k, rc);
        if ((k !== "withTenant" && k !== "withSistema") || typeof v !== "function") return typeof v === "function" ? v.bind(t) : v;
        return (...a: unknown[]) => {
          const fn = a[a.length - 1] as (tx: never) => unknown;
          return (v as (...x: unknown[]) => unknown).call(t, ...a.slice(0, -1), (tx: never) => fn(espiar(tx as never) as never));
        };
      },
    }) as ContappDb;
    const eventos1 = eventos.length;
    const r2 = await purgarClientes({ db: dbEspia, storage: espia, logger });

    // Las 3 llamadas de barrido sobre A son exactamente sus prefijos; ninguna otra llamada toca B (mismo estudio) ni C (otro estudio).
    expect([...llamadas.filter((p) => p.includes(A.id))].sort(), "barrido de A: sus 3 prefijos").toEqual(prefijosDe(T, A.id).sort());
    expect(llamadas.filter((p) => p.includes(B.id) || p.includes(C.id)), "nada de B ni de C").toEqual([]);
    expect(llamadas.filter((p) => p.includes(`/${T}/`) && !p.includes(A.id)), "nada más del estudio de A").toEqual([]);
    // Sin efectos de BD: no se vuelve a invocar la purga, no hay nada que purgar ni marcar, y las marcas no cambian.
    expect(sql.length, "el espía de SQL observa la corrida").toBeGreaterThan(0);
    expect(sql.filter((q) => q.includes("cliente_eliminacion_purgar")), "no re-ejecuta la purga de BD de A").toEqual([]);
    expect(r2.purgados, "r2.purgados").toBe(0);
    expect(r2.archivos, "r2.archivos").toBe(0);
    expect(r2.fallos, "r2.fallos").toBe(0);
    expect(r2.pendientes, "r2.pendientes").toBe(0);
    expect(r2.barridos, "A barrida una vez").toBeGreaterThanOrEqual(1);
    expect(r2.reaparecidos, "nada reapareció").toBe(0);
    const f2 = await filaEliminacion(admin, A.id);
    expect(f2?.archivos_purgados_en).toEqual(f1?.archivos_purgados_en);
    expect(f2?.purgada_en).toEqual(f1?.purgada_en);
    expect(await contar(admin, "cliente", A.id)).toBe(0);
    // B y C siguen intactos tras el barrido.
    for (const r of [...deB, ...deC]) expect(Array.from(await s.leer(r)), r).toEqual([1, 2, 3]);
    expect((await filaEliminacion(admin, C.id))?.purgada_en).toBeNull();
    // Se registra el barrido de A, pero no un segundo «archivos purgados».
    expect(eventos.slice(eventos1).filter((x) => x.evento === "cliente_barrido" && x.cliente_id === A.id)).toHaveLength(1);
    expect(eventos.filter((x) => x.evento === "cliente_archivos_purgados" && x.cliente_id === A.id)).toHaveLength(1);

    const volcado = JSON.stringify(eventos) + JSON.stringify(r1) + JSON.stringify(r2);
    expect(volcado).not.toContain(raiz);
    expect(volcado).not.toMatch(/(archivos|xml|buzon)\//);
    expect(eventos.filter((x) => x.evento === "cliente_archivos_purgados" && x.cliente_id === A.id)).toHaveLength(1);
  });
});
