// Spec 044 · corrección de la ronda adversarial 2 en «Importar propuesta» de VENTAS: el tope de celdas antes de `leerTxt` (H-044-2-1,
// el equivalente de la prueba de compras) y el TXT real en UTF-16 con o sin BOM (H-044-2-2).
import { randomBytes } from "node:crypto";
import { crc32, deflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoVentas, base, type Actor, type BancoVentas } from "../../../test/soporte-ventas.js";
import { enZip, fixtureSire, PERIODO_FIXTURE, RUC_FIXTURE, VENTAS_REAL } from "../../../test/soporte-sire-archivo.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

const MIB = 1024 * 1024;
const TXT = fixtureSire(VENTAS_REAL);
const SIN_BOM = Buffer.from(TXT).toString("utf8").replace("﻿", "");
const LINEAS = SIN_BOM.split("\n")
  .map((l) => l.replace(/\r$/, ""))
  .filter((l) => l !== "");
const ENCABEZADO = LINEAS[0]!.split("|");
const DATOS = LINEAS.slice(1).map((l) => l.split("|"));
const I_CLU = ENCABEZADO.indexOf("CLU");

let v: BancoVentas;
beforeAll(async () => {
  v = await abrirBancoVentas();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await v?.cerrar();
});

const ruta = (clienteId: string, paso: "vista-previa" | "confirmar") => `${base(clienteId, PERIODO_FIXTURE)}/importar/${paso}`;
const previa = (a: Actor, clienteId: string, bytes: Uint8Array) => v.bin(a, "POST", ruta(clienteId, "vista-previa"), bytes);
const confirmar = (a: Actor, clienteId: string, bytes: Uint8Array) => v.bin(a, "POST", ruta(clienteId, "confirmar"), bytes);
const picoRssMiB = (): number => process.resourceUsage().maxRSS / 1024;

/** Fila `i` (cicla las del fixture) con 6 hex aleatorios en `CLU`, que el mapeo ignora (así el ZIP no pasa la razón 200:1). */
function fila(i: number): string {
  const celdas = [...DATOS[i % DATOS.length]!];
  celdas[I_CLU] = randomBytes(3).toString("hex");
  return celdas.join("|");
}

/** ZIP de una entrada deflate armado a mano (sin la razón de compresión de `enZip`). */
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

async function fresco() {
  const F = await v.estudio();
  const c = await v.cliente(F, { ruc: RUC_FIXTURE });
  return { F, c, a: F.titular };
}

describe("H-044-2-1 · ventas: el tope acota las celdas de una línea gigante", () => {
  // Va primero: el pico de memoria residente del proceso es monótono.
  it("ZIP < 8 MB con ~15 MiB de filas separadas solo por `\\r` (bajo el tope de 16 MiB de R-1): 422 propuesta_demasiado_grande sin cientos de MiB", async () => {
    const { c, a } = await fresco();
    // R-1 (decisión del usuario): el tope descomprimido de importar es 16 MiB.
    const tope = 15 * MIB;
    const buf = Buffer.alloc(tope);
    let pos = buf.write(LINEAS[0]! + "\n", 0, "utf8");
    let n = 0;
    for (;;) {
      const l = fila(n) + "\r";
      if (pos + Buffer.byteLength(l) > tope) break;
      pos += buf.write(l, pos, "utf8");
      n++;
    }
    const zip = zipCrudo("LE20700000002202610.txt", buf.subarray(0, pos));
    expect(n).toBeGreaterThan(20_000);
    expect(zip.length).toBeLessThan(8 * MIB);
    expect(pos / zip.length).toBeLessThan(200);
    expect((await previa(a, c.id, TXT)).status).toBe(200); // calentamiento
    const antes = picoRssMiB();
    const r = await previa(a, c.id, zip);
    const crecio = picoRssMiB() - antes;
    expect(r.json, r.texto).toEqual({ codigo: "propuesta_demasiado_grande" });
    expect(r.status).toBe(422);
    expect(crecio, `MiB de memoria residente de más (${n} filas en una sola línea)`).toBeLessThan(256);
  });

  it("pocas filas separadas solo por `\\r` (bajo el tope de celdas): 422 filas_con_errores, como antes", async () => {
    const { c, a } = await fresco();
    const bytes = new Uint8Array(Buffer.from(LINEAS[0]! + "\n" + [fila(0), fila(1), fila(2)].join("\r") + "\r", "utf8"));
    const r = await previa(a, c.id, bytes);
    expect(r.json, r.texto).toEqual({ codigo: "filas_con_errores" });
    expect(r.status).toBe(422);
  });
});

describe("H-044-2-2 · ventas: el TXT real en UTF-16, NODE_ENV=production", () => {
  const le = Buffer.from(SIN_BOM, "utf16le");
  it.each([
    ["UTF-16LE sin BOM", new Uint8Array(le)],
    ["UTF-16BE con BOM", new Uint8Array(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(le).swap16()]))],
    ["UTF-16BE sin BOM", new Uint8Array(Buffer.from(le).swap16())],
    ["UTF-16LE sin BOM dentro de un ZIP", enZip(new Uint8Array(le), "LE20700000002202610.txt")],
  ] as const)("%s: 400 archivo_invalido en la vista previa y al confirmar; nada se guarda", async (_n, bytes) => {
    const { c, a } = await fresco();
    vi.stubEnv("NODE_ENV", "production");
    try {
      for (const paso of [previa, confirmar]) {
        const r = await paso(a, c.id, bytes);
        expect(r.json, r.texto).toEqual({ codigo: "archivo_invalido" });
        expect(r.status).toBe(400);
      }
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await v.conteo(c.id)).toEqual({ propuestas: 0, ventas: 0, diferencias: 0, saltos: 0 });
  });
});
