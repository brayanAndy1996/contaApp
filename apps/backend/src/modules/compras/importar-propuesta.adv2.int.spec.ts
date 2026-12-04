/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 044 · T6 (ronda adversarial 2): ataques a las correcciones de T7 (6f466ae9) en «Importar propuesta» de COMPRAS: el tope de filas
// sobre los bytes (`superaFilasTxt`, H-044-1-1) y la migración 0099 (`compras_importacion_auditar` una vez por trabajo, H-044-1-6).
// Cada prueba que falla es un hallazgo H-044-2-n (`docs/specs/044-importar-archivo-sire/resultados.md`). Solo pruebas.
import { randomBytes } from "node:crypto";
import { crc32, deflateRawSync } from "node:zlib";
import { auditarImportacionCompras, createDb, type ContappDb } from "@contapp/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCompras, base, PERIODO, type Actor, type BancoCompras } from "../../../test/soporte-compras.js";
import { COMPRAS_REAL, enZip, fixtureSire, RUC_FIXTURE } from "../../../test/soporte-sire-archivo.js";
import { prepararStorage, type StoragePrueba } from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

const MIB = 1024 * 1024;
const TXT = fixtureSire(COMPRAS_REAL);

let st: StoragePrueba;
let v: BancoCompras;
let db: ContappDb;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
  const url = process.env.MIGRATIONS_DATABASE_URL;
  if (!url) throw new Error("falta MIGRATIONS_DATABASE_URL");
  db = createDb({ rolApp: "contapp_backend", url, poolMax: 4 });
});
afterAll(async () => {
  await db?.close();
  await v?.cerrar();
  st?.restaurar();
});

const ruta = (clienteId: string, paso: "vista-previa" | "confirmar") => `${base(clienteId, PERIODO)}/importar/${paso}`;
const previa = (a: Actor, clienteId: string, bytes: Uint8Array) => v.bin(a, "POST", ruta(clienteId, "vista-previa"), bytes);
const confirmar = (a: Actor, clienteId: string, bytes: Uint8Array) => v.bin(a, "POST", ruta(clienteId, "confirmar"), bytes);
const picoRssMiB = (): number => process.resourceUsage().maxRSS / 1024;

async function fresco() {
  const F = await v.estudio();
  const c = await v.cliente(F, { ruc: RUC_FIXTURE });
  return { F, c, a: F.titular };
}

const texto = Buffer.from(TXT).toString("utf8").replace("﻿", "");
const LINEAS = texto
  .split("\n")
  .map((l) => l.replace(/\r$/, ""))
  .filter((l) => l !== "");
const ENCABEZADO = LINEAS[0]!.split("|");
const DATOS = LINEAS.slice(1).map((l) => l.split("|"));
const I_CLU = ENCABEZADO.indexOf("CLU39");

/** Fila `i` (cicla las del fixture) con 6 hex aleatorios en una columna que el mapeo ignora (el ZIP no pasa la razón 200:1). */
function fila(i: number): string {
  const celdas = [...DATOS[i % DATOS.length]!];
  celdas[I_CLU] = randomBytes(3).toString("hex");
  return celdas.join("|");
}

/** ZIP de una entrada deflate armado a mano. */
function zipCrudo(nombre: string, datos: Uint8Array): Uint8Array {
  const deflate = deflateRawSync(datos, { level: 9 });
  const n = Buffer.from(nombre, "utf8");
  const crc = crc32(datos) >>> 0;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(deflate.length, 18);
  local.writeUInt32LE(datos.length, 22);
  local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(deflate.length, 20);
  central.writeUInt32LE(datos.length, 24);
  central.writeUInt16LE(n.length, 28);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(1, 8);
  fin.writeUInt16LE(1, 10);
  fin.writeUInt32LE(central.length + n.length, 12);
  fin.writeUInt32LE(local.length + n.length + deflate.length, 16);
  return new Uint8Array(Buffer.concat([local, n, deflate, central, n, fin]));
}

describe("T6 r2 · el tope de filas sobre los bytes (H-044-1-1) no acota una línea gigante", () => {
  // Va primero: el pico de memoria residente del proceso es monótono.
  it("ZIP < 8 MB con ~60 MiB de filas separadas solo por `\\r`: 4xx sin cientos de MiB de memoria", async () => {
    const { c, a } = await fresco();
    const tope = 60 * MIB;
    const buf = Buffer.alloc(tope);
    let pos = buf.write(LINEAS[0]! + "\n", 0, "utf8");
    let n = 0;
    for (;;) {
      const l = fila(n) + "\r";
      if (pos + Buffer.byteLength(l) > tope) break;
      pos += buf.write(l, pos, "utf8");
      n++;
    }
    const txt = buf.subarray(0, pos);
    const zip = zipCrudo("LE20700000002202610.txt", txt);
    expect(n).toBeGreaterThan(20_000);
    expect(zip.length).toBeLessThan(8 * MIB);
    expect(txt.length / zip.length, "razón bajo el tope de 200:1").toBeLessThan(200);
    expect((await previa(a, c.id, TXT)).status).toBe(200); // calentamiento
    const antes = picoRssMiB();
    const r = await previa(a, c.id, zip);
    const crecio = picoRssMiB() - antes;
    expect(r.status, r.texto).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
    // Mismo umbral que la prueba de H-044-1-1: 64 MiB descomprimidos + su texto son inevitables; las ~10 M celdas de una sola «línea» no.
    expect(crecio, `MiB de memoria residente de más (${n} filas en una sola línea, ${r.status} ${r.texto})`).toBeLessThan(256);
  });

  it("20.000 filas con CRLF, líneas vacías y la última sin salto: 200; 20.001: 422 propuesta_demasiado_grande", async () => {
    const { c, a } = await fresco();
    const armar = (k: number): Uint8Array => {
      const filas = Array.from({ length: k }, (_, i) => fila(i));
      return new Uint8Array(Buffer.from("﻿\r\n" + LINEAS[0]! + "\r\n\r\n" + filas.join("\r\n\n"), "utf8"));
    };
    const ok = await previa(a, c.id, enZip(armar(20_000), "LE20700000002202610.txt"));
    expect(ok.status, ok.texto.slice(0, 200)).toBe(200);
    expect(ok.json.filas).toHaveLength(20_000);
    const grande = await previa(a, c.id, enZip(armar(20_001), "LE20700000002202610.txt"));
    expect(grande.status, grande.texto.slice(0, 200)).toBe(422);
    expect(grande.json).toEqual({ codigo: "propuesta_demasiado_grande" });
  });
});

describe("T6 r2 · 0099: compras_importacion_auditar con dos transacciones (H-044-1-6)", () => {
  const auditorias = async (tenantId: string, trabajoId: string): Promise<number> =>
    (
      await v.b.sql(
        "select count(*)::int as n from auditoria where tenant_id = $1 and accion = 'compras.propuesta_importada' and entidad_id = $2",
        [tenantId, trabajoId],
      )
    )[0].n;

  /** Un trabajo `sire.propuesta.importar` real del cliente SIN su auditoría (copia del que encola el backend, ya terminado). */
  async function trabajoSinAuditar(F: { tenantId: string }, clienteId: string, a: Actor): Promise<string> {
    const r = await confirmar(a, clienteId, TXT);
    expect(r.status, r.texto).toBe(202);
    const [x] = await v.b.sql(
      `insert into job_registro (tenant_id, cliente_id, ruc, tipo, cola, canal, prioridad, estado, parametros, clave_dedupe, creado_por, max_intentos)
       select tenant_id, cliente_id, ruc, tipo, cola, canal, prioridad, 'cancelado', parametros,
              decode(md5(random()::text) || md5(random()::text), 'hex'), creado_por, max_intentos
         from job_registro where id = $1 returning id`,
      [r.json.trabajoId],
    );
    expect(await auditorias(F.tenantId, x.id)).toBe(0);
    return x.id as string;
  }

  /** Abre una transacción que audita `trabajoId` y queda abierta hasta `soltar`; `listo` resuelve tras auditar. */
  function abierta(ctx: { tenantId: string; userId: string }, e: { clienteId: string; periodo: string; trabajoId: string }, fallar = false) {
    let soltar!: () => void;
    const gate = new Promise<void>((r) => (soltar = r));
    let listo!: () => void;
    const auditado = new Promise<void>((r) => (listo = r));
    const tx = db.withTenant(ctx, async (t) => {
      await auditarImportacionCompras(t, e);
      listo();
      await gate;
      if (fallar) throw new Error("rollback a propósito");
    });
    return { tx, auditado, soltar };
  }

  const estado = (p: Promise<unknown>): Promise<string> =>
    Promise.race([p.then(() => "ok", () => "error"), new Promise<string>((r) => setTimeout(() => r("esperando"), 400))]);

  it("dos transacciones con el mismo trabajo a la vez: la segunda espera y responde 23505; una sola fila", async () => {
    const { F, c, a } = await fresco();
    const id = await trabajoSinAuditar(F, c.id, a);
    const ctx = { tenantId: F.tenantId, userId: a.id };
    const e = { clienteId: c.id, periodo: PERIODO, trabajoId: id };
    const t1 = abierta(ctx, e);
    await t1.auditado;
    const t2 = db.withTenant(ctx, (t) => auditarImportacionCompras(t, e));
    expect(await estado(t2)).toBe("esperando");
    t1.soltar();
    await t1.tx;
    await expect(t2).rejects.toMatchObject({ codigo: "23505" });
    expect(await auditorias(F.tenantId, id)).toBe(1);
  });

  it("si la primera transacción hace ROLLBACK, la que esperaba sí audita (no se pierde la auditoría)", async () => {
    const { F, c, a } = await fresco();
    const id = await trabajoSinAuditar(F, c.id, a);
    const ctx = { tenantId: F.tenantId, userId: a.id };
    const e = { clienteId: c.id, periodo: PERIODO, trabajoId: id };
    const t1 = abierta(ctx, e, true);
    await t1.auditado;
    const t2 = db.withTenant(ctx, (t) => auditarImportacionCompras(t, e));
    expect(await estado(t2)).toBe("esperando");
    t1.soltar();
    await expect(t1.tx).rejects.toThrow();
    await t2;
    expect(await auditorias(F.tenantId, id)).toBe(1);
  });

  it("dos trabajos distintos del mismo cliente: el candado de uno no bloquea la auditoría legítima del otro", async () => {
    const { F, c, a } = await fresco();
    const id1 = await trabajoSinAuditar(F, c.id, a);
    const id2 = await trabajoSinAuditar(F, c.id, a);
    const ctx = { tenantId: F.tenantId, userId: a.id };
    const t1 = abierta(ctx, { clienteId: c.id, periodo: PERIODO, trabajoId: id1 });
    await t1.auditado;
    const t2 = db.withTenant(ctx, (t) => auditarImportacionCompras(t, { clienteId: c.id, periodo: PERIODO, trabajoId: id2 }));
    expect(await estado(t2)).toBe("ok");
    t1.soltar();
    await t1.tx;
    expect([await auditorias(F.tenantId, id1), await auditorias(F.tenantId, id2)]).toEqual([1, 1]);
  });
});
