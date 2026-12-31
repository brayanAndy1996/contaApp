/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 059b · C5 (rojo): `POST …/ventas/:ventaId/corregir` y su vista (R-7, R-8, R-11, R-12; CA-6, CA-7, CA-10, CA-12; plan «HTTP» y
// «Bloqueo y lectura»). Contrato en `test/soporte-correccion.ts`. Con el formato oficial (registro de producción). Datos inventados.
import { randomUUID } from "node:crypto";
import { vistaCorregirVentaRespuestaSchema } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirArchivos, rutaArchivos, type SoporteArchivos } from "../../../test/soporte-archivos.js";
import {
  auditoriaCorreccion,
  componentes,
  F001_12,
  F001_12_CORREGIDA,
  montos8,
  rutaCero,
  rutaCorregir,
  rutaOriginal,
  rutaVersiones,
  rutaVistaCorregir,
  sembrarConNombre,
  soloComponentes,
  versionesVentaBd,
  type Componentes,
  type Montos8,
} from "../../../test/soporte-correccion.js";
import { abrirBancoVentas, base, fila, type Actor, type BancoVentas, type Estudio, type FilaV } from "../../../test/soporte-ventas.js";
import { capturarLogs } from "../../../test/soporte.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let v: BancoVentas;
let A: SoporteArchivos;
let E: Estudio;
let F: Estudio;
let contador: Actor; // responsable
let asistente: Actor; // colaborador: sire.clasificar, sin sire.aprobar_generar
let lectura: Actor; // colaborador: solo clientes.ver
let ajeno: Actor; // contador del estudio sin el cliente asignado

beforeAll(async () => {
  v = await abrirBancoVentas();
  A = await abrirArchivos(v);
  E = await v.estudio();
  F = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(E.tenantId, "contador");
  asistente = await p.miembro(E.tenantId, "asistente");
  lectura = await p.miembro(E.tenantId, "lectura");
  ajeno = await p.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await A?.cerrar();
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };
const factura = (numero: number, m: Montos8 = F001_12, extra: Partial<FilaV> = {}): FilaV =>
  fila("F001", numero, { tipo: "01", tipoDocContraparte: "6", docContraparte: "20700000011", ...m, ...extra });
const usd = (numero: number): FilaV => factura(numero, montos8("118.00", { baseGravada: "100.00", igv: "18.00" }), { serie: "U001", moneda: "USD", tipoCambio: "3.750" });

const nuevoCliente = (): Promise<Cliente> => v.cliente(E, { responsable: contador.id, colaboradores: [asistente.id, lectura.id] });
async function con(filas: FilaV[], o: { periodo?: string; origen?: "sire" | "manual" } = {}): Promise<{ c: Cliente; ids: string[] }> {
  const c = await nuevoCliente();
  const ids = await sembrarConNombre(v, E.tenantId, c.id, filas, { usuarioId: E.titular.id, ...o });
  return { c, ids };
}
/** Cliente con F001-12 (500.00 + 90.00). */
async function conF12(): Promise<{ c: Cliente; id: string }> {
  const { c, ids } = await con([factura(12)]);
  return { c, id: ids[0]! };
}

const corregir = (a: Actor, c: { id: string }, id: string, montos: Componentes, versionBase = 1, periodo?: string) =>
  v.llamar(a, "POST", rutaCorregir(c.id, id, periodo), { versionBase, montos });
const vista = (a: Actor, c: { id: string }, id: string, montos: Componentes, periodo?: string) =>
  v.llamar(a, "POST", rutaVistaCorregir(c.id, id, periodo), { montos });
const ok = async <T extends { status: number; text: string }>(r: Promise<T>): Promise<T> => {
  const x = await r;
  expect(x.status, x.text).toBe(200);
  return x;
};
const CA6 = soloComponentes(F001_12_CORREGIDA);

/** Nada escrito: ni versiones, ni auditoría de corrección. */
async function sinEfectos(c: { id: string }): Promise<void> {
  expect(await versionesVentaBd(v.b.sql, c.id)).toEqual([]);
  expect(await auditoriaCorreccion(v.b.sql, c.id)).toEqual([]);
}
const previoVentas = async (c: { id: string }, periodo = "202610"): Promise<any> => {
  const r = await v.llamar(contador, "GET", `${rutaArchivos(c.id, periodo, "ventas")}/previo`);
  expect(r.status, r.text).toBe(200);
  return r.body;
};

// ---------------------------------------------------------------------------------------------------------------------
describe("059 CA-6 · corregir F001-12 a 550.00 + 99.00", () => {
  it("200 con el VentaDto nuevo (total 649.00, versión 2, corregida) y `venta` no cambia", async () => {
    const { c, id } = await conF12();
    const antes = await v.ventas(c.id);
    const r = await corregir(contador, c, id, CA6);
    expect(r.status, r.text).toBe(200);
    expect(r.body).toMatchObject({ id, ...F001_12_CORREGIDA, version: 2, corregida: true, cuadra: true, exclusion: null, origen: "sire" });
    expect(r.body).not.toHaveProperty("igvNoCuadra");
    expect(await v.ventas(c.id)).toEqual(antes);
    expect(await versionesVentaBd(v.b.sql, c.id)).toEqual([
      { venta_id: id, n: 2, accion: "corregir", usuario_id: contador.id, ...F001_12_CORREGIDA },
    ]);
  });

  it("corregir otra vez desde la versión 2 crea la 3; devolver a los montos originales deja corregida = false", async () => {
    const { c, id } = await conF12();
    await ok(corregir(contador, c, id, CA6));
    const r = await ok(corregir(contador, c, id, soloComponentes(F001_12), 2));
    expect(r.body).toMatchObject({ ...F001_12, version: 3, corregida: false });
    expect(r.body).not.toHaveProperty("igvNoCuadra");
  });

  it("una agregada a mano también se corrige (mixta 21.48 / 1.61 repartida de otra forma)", async () => {
    const mixta = montos8("23.09", { baseGravada: "21.48", igv: "1.61" });
    const { c, ids } = await con([fila("B001", 291, mixta)], { origen: "manual" });
    const r = await ok(corregir(contador, c, ids[0]!, componentes({ baseGravada: "8.97", igv: "1.61", exonerada: "12.51" })));
    expect(r.body).toMatchObject({ origen: "manual", total: "23.09", exonerada: "12.51", version: 2, corregida: true });
  });

  it("reenviar los mismos 7 cuando el total del SIRE no cuadraba sí es un cambio: el total queda en la suma", async () => {
    const { c, ids } = await con([fila("D001", 1, { total: "119.00" })]);
    const r = await ok(corregir(contador, c, ids[0]!, componentes({ baseGravada: "100.00", igv: "18.00" })));
    expect(r.body).toMatchObject({ total: "118.00", cuadra: true, version: 2, corregida: true });
  });
});

describe("059 CA-7 · el IGV con ±0.01 y la tasa de la fecha", () => {
  it.each([
    ["99.01 cuadra", "99.01", "649.01", false],
    ["99.02 no cuadra", "99.02", "649.02", true],
    ["57.75 (10.5 %) cuadra el 2026-10-15", "57.75", "607.75", false],
  ])("base 550.00, IGV %s", async (_n, igv, total, noCuadra) => {
    const { c, ids } = await con([factura(12, F001_12, { fechaEmision: "2026-10-15" })]);
    const id = ids[0]!;
    const m = componentes({ baseGravada: "550.00", igv });
    const p = await ok(vista(contador, c, id, m));
    const bloqueos = (p.body.bloqueos as any[]).filter((b) => b.codigo === "IGV");
    expect(bloqueos).toHaveLength(noCuadra ? 1 : 0);
    if (noCuadra) expect(bloqueos[0]).toMatchObject({ campo: "igv", explicacion: expect.any(String) });

    const r = await ok(corregir(contador, c, id, m)); // se guarda señalado aunque no cuadre (R-8)
    expect(r.body).toMatchObject({ igv, total });
    if (noCuadra) expect(r.body.igvNoCuadra).toBe(true);
    else expect(r.body).not.toHaveProperty("igvNoCuadra");

    const previo = await previoVentas(c);
    expect((previo.errores as any[]).filter((e) => e.codigo === "IGV")).toHaveLength(noCuadra ? 1 : 0);
    expect(previo.generable).toBe(!noCuadra);
  });

  it("57.75 no cuadra el 2027-01-05: la vista lo bloquea y la corregida queda señalada", async () => {
    const { c, ids } = await con([factura(12, F001_12, { fechaEmision: "2027-01-05" })], { periodo: "202701" });
    const m = componentes({ baseGravada: "550.00", igv: "57.75" });
    const p = await ok(vista(contador, c, ids[0]!, m, "202701"));
    expect((p.body.bloqueos as any[]).map((b) => b.codigo)).toContain("IGV");
    const r = await ok(corregir(contador, c, ids[0]!, m, 1, "202701"));
    expect(r.body.igvNoCuadra).toBe(true);
  });

  it("`igvNoCuadra` es solo de las corregidas: una del SIRE con el IGV mal no lo trae", async () => {
    const { c, ids } = await con([factura(12, montos8("599.00", { baseGravada: "500.00", igv: "99.00" }))]);
    const r = await ok(v.llamar(contador, "GET", base(c.id)));
    expect(r.body.filas[0]).toMatchObject({ id: ids[0], version: 1, corregida: false });
    expect(r.body.filas[0]).not.toHaveProperty("igvNoCuadra");
  });
});

describe("059 CA-12 · boleta sin cliente de 590.00 a 708.00: pide el cliente (043)", () => {
  const boleta = () => con([fila("B001", 30, { baseGravada: "500.00", igv: "90.00", total: "590.00" })]);

  it("con 601.80 no hay bloqueos; con 708.00 la vista pide documento y nombre, y aun así deja guardar", async () => {
    const { c, ids } = await boleta();
    const id = ids[0]!;
    const menor = await ok(vista(contador, c, id, componentes({ baseGravada: "510.00", igv: "91.80" })));
    expect(menor.body.bloqueos).toEqual([]);

    const mayor = await ok(vista(contador, c, id, componentes({ baseGravada: "600.00", igv: "108.00" })));
    expect(mayor.body.despues.total).toBe("708.00");
    expect(mayor.body.bloqueos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ codigo: "CAMPO_OBLIGATORIO", campo: "docContraparte" }),
        expect.objectContaining({ codigo: "FALTA_NOMBRE_CLIENTE", campo: "nombreContraparte" }),
      ]),
    );

    await ok(corregir(contador, c, id, componentes({ baseGravada: "600.00", igv: "108.00" })));
    const previo = await previoVentas(c);
    expect(previo).toMatchObject({ apto: false, generable: false });
    expect((previo.errores as any[]).map((e) => e.codigo)).toContain("FALTA_NOMBRE_CLIENTE");
  });
});

describe("059 · la vista previa", () => {
  it("{ antes, despues, bloqueos, avisos } con lo vigente como «antes», y no escribe nada", async () => {
    const { c, id } = await conF12();
    const r = await ok(vista(contador, c, id, CA6));
    expect(vistaCorregirVentaRespuestaSchema.safeParse(r.body).success, r.text).toBe(true);
    expect(Object.keys(r.body).sort()).toEqual(["antes", "avisos", "bloqueos", "despues"]);
    expect(r.body).toEqual({ antes: F001_12, despues: F001_12_CORREGIDA, bloqueos: [], avisos: [] });
    await sinEfectos(c);
    expect(await A.periodoVentas(c.id), "la vista no bloquea ni crea el estado del periodo").toBeNull();

    await ok(corregir(contador, c, id, CA6));
    const otra = await ok(vista(contador, c, id, componentes({ baseGravada: "600.00", igv: "108.00" })));
    expect(otra.body.antes).toEqual(F001_12_CORREGIDA);
    expect(await versionesVentaBd(v.b.sql, c.id)).toHaveLength(1);
  });

  it("nota de crédito en positivo: avisa `nota_en_positivo` sin impedir guardar; en negativo no avisa", async () => {
    const nc = factura(1, montos8("-236.00", { baseGravada: "-200.00", igv: "-36.00" }), { tipo: "07", serie: "FC01" });
    const { c, ids } = await con([nc]);
    const id = ids[0]!;
    const negativa = await ok(vista(contador, c, id, componentes({ baseGravada: "-100.00", igv: "-18.00" })));
    expect(negativa.body.avisos).toEqual([]);
    const positiva = await ok(vista(contador, c, id, componentes({ baseGravada: "200.00", igv: "36.00" })));
    expect(positiva.body.avisos).toEqual(["nota_en_positivo"]);
    const r = await ok(corregir(contador, c, id, componentes({ baseGravada: "200.00", igv: "36.00" })));
    expect(r.body).toMatchObject({ total: "236.00", version: 2 });
  });

  it("P-10 · factura en negativo: guarda igual y la vista avisa `venta_en_negativo`", async () => {
    const { c, id } = await conF12();
    const r = await ok(corregir(contador, c, id, componentes({ baseGravada: "-500.00", igv: "-90.00" })));
    expect(r.body).toMatchObject({ total: "-590.00", version: 2 });
    const negativa = await ok(vista(contador, c, id, componentes({ baseGravada: "-100.00", igv: "-18.00" })));
    expect(negativa.body.avisos).toEqual(["venta_en_negativo"]);
  });
});

describe("059 · cuerpos inválidos y sin cambios", () => {
  const m = CA6;
  const sinOtros = Object.fromEntries(Object.entries(m).filter(([c]) => c !== "otros"));

  it.each([
    ["vacío", {}],
    ["sin versionBase", { montos: m }],
    ["versionBase 0", { versionBase: 0, montos: m }],
    ["versionBase decimal", { versionBase: 1.5, montos: m }],
    ["versionBase texto", { versionBase: "1", montos: m }],
    ["sin montos", { versionBase: 1 }],
    ["falta un monto", { versionBase: 1, montos: sinOtros }],
    ["con total (es la suma)", { versionBase: 1, montos: { ...m, total: "649.00" } }],
    ["monto como número", { versionBase: 1, montos: { ...m, igv: 99 } }],
    ["tres decimales", { versionBase: 1, montos: { ...m, igv: "99.000" } }],
    ["monto que no es un número", { versionBase: 1, montos: { ...m, igv: "abc" } }],
    ["campo de más", { versionBase: 1, montos: m, usuarioId: randomUUID() }],
  ])("corregir %s: 400 solicitud_invalida y nada escrito", async (_n, cuerpo) => {
    const { c, id } = await conF12();
    const r = await v.llamar(contador, "POST", rutaCorregir(c.id, id), cuerpo);
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    await sinEfectos(c);
  });

  it("vista, 0.00 y original también son estrictos: 400", async () => {
    const { c, id } = await conF12();
    for (const [ruta, cuerpo] of [
      [rutaVistaCorregir(c.id, id), { versionBase: 1, montos: m }],
      [rutaVistaCorregir(c.id, id), {}],
      [rutaCero(c.id, id), {}],
      [rutaCero(c.id, id), { versionBase: 1, montos: m }],
      [rutaCero(c.id, id), { versionBase: 0 }],
      [rutaOriginal(c.id, id), {}],
      [rutaOriginal(c.id, id), { versionBase: 1, extra: 1 }],
    ] as const) {
      const r = await v.llamar(contador, "POST", ruta, cuerpo);
      expect(r.status, `${ruta} ${JSON.stringify(cuerpo)} -> ${r.text}`).toBe(400);
      expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    }
    await sinEfectos(c);
  });

  it("los mismos montos: 400 sin_cambios en corregir y en la vista, sin escribir", async () => {
    const { c, id } = await conF12();
    for (const r of [await corregir(contador, c, id, soloComponentes(F001_12)), await vista(contador, c, id, soloComponentes(F001_12))]) {
      expect(r.status, r.text).toBe(400);
      expect(r.body).toEqual({ codigo: "sin_cambios" });
    }
    await sinEfectos(c);
  });

  it("una suma que no cabe en NUMERIC(14,2): error controlado (400 o 422), nunca 500, sin escribir", async () => {
    const { c, id } = await conF12();
    const enorme = componentes({ baseGravada: "999999999999.99", igv: "999999999999.99" });
    for (const r of [await corregir(contador, c, id, enorme), await vista(contador, c, id, enorme)]) {
      expect([400, 422], r.text).toContain(r.status);
      expect(Object.keys(r.body)).toEqual(["codigo"]);
      expect(r.text).not.toContain("999999999999");
    }
    await sinEfectos(c);
  });
});

describe("059 CA-10 · USD, excluida y versión obsoleta", () => {
  // 072 (corte 2, R-9): antes 409 venta_en_dolares. La USD con tipo de cambio se corrige en soles; moneda y TC no cambian.
  it("redondeo USD: una del SIRE con tipo de cambio se corrige en soles (la versión mala sigue siendo 409)", async () => {
    const { c, ids } = await con([usd(1)]);
    const m = componentes({ baseGravada: "101.00", igv: "18.18" });
    const mala = await corregir(contador, c, ids[0]!, m, 7);
    expect([mala.status, mala.body]).toEqual([409, { codigo: "version_obsoleta" }]);
    await sinEfectos(c);
    expect((await vista(contador, c, ids[0]!, m)).status).toBe(200);
    const r = await corregir(contador, c, ids[0]!, m);
    expect(r.status, r.text).toBe(200);
    expect(r.body).toMatchObject({ total: "119.18", moneda: "USD", tipoCambio: "3.750", estadoMontos: "en_soles", version: 2 });
  });

  it("excluida: 409 venta_excluida en corregir, vista, 0.00 y original (va antes que USD y versión); el historial se sigue leyendo", async () => {
    const { c, ids } = await con([factura(12), usd(1)]);
    for (const id of ids) await A.sembrarExclusion(E.tenantId, c.id, id, { usuarioId: contador.id });
    for (const id of ids) {
      for (const r of [
        await corregir(contador, c, id, CA6, 9),
        await vista(contador, c, id, CA6),
        await v.llamar(contador, "POST", rutaCero(c.id, id), { versionBase: 1 }),
        await v.llamar(contador, "POST", rutaOriginal(c.id, id), { versionBase: 1 }),
      ]) {
        expect(r.status, r.text).toBe(409);
        expect(r.body).toEqual({ codigo: "venta_excluida" });
      }
      await ok(v.llamar(contador, "GET", rutaVersiones(c.id, id)));
    }
    await sinEfectos(c);
  });

  it("versionBase vieja o adelantada: 409 version_obsoleta en corregir, 0.00 y original, antes que «sin cambios»", async () => {
    const { c, id } = await conF12();
    await ok(corregir(contador, c, id, CA6));
    for (const r of [
      await corregir(contador, c, id, componentes({ baseGravada: "600.00", igv: "108.00" })),
      await corregir(contador, c, id, CA6, 1), // los montos vigentes: sigue siendo obsoleta
      await corregir(contador, c, id, CA6, 9),
      await v.llamar(contador, "POST", rutaCero(c.id, id), { versionBase: 1 }),
      await v.llamar(contador, "POST", rutaOriginal(c.id, id), { versionBase: 3 }),
    ]) {
      expect(r.status, r.text).toBe(409);
      expect(r.body).toEqual({ codigo: "version_obsoleta" });
    }
    expect(await versionesVentaBd(v.b.sql, c.id)).toHaveLength(1);
    expect(await auditoriaCorreccion(v.b.sql, c.id)).toHaveLength(1);
  });

  it("dos correcciones a la vez desde la misma versión (5 rondas): una entra y la otra 409 version_obsoleta, nunca 500", async () => {
    for (let ronda = 0; ronda < 5; ronda++) {
      const { c, id } = await conF12();
      const rs = await Promise.all([
        corregir(contador, c, id, CA6),
        corregir(asistente, c, id, componentes({ baseGravada: "600.00", igv: "108.00" })),
      ]);
      expect(rs.map((r) => r.status).sort(), rs.map((r) => r.text).join(" | ")).toEqual([200, 409]);
      expect(rs.find((r) => r.status === 409)!.body).toEqual({ codigo: "version_obsoleta" });
      expect((await versionesVentaBd(v.b.sql, c.id)).map((x) => x.n)).toEqual([2]);
    }
  });

  it("corregir y 0.00 a la vez, igual: una sola versión 2", async () => {
    for (let ronda = 0; ronda < 3; ronda++) {
      const { c, id } = await conF12();
      const rs = await Promise.all([corregir(contador, c, id, CA6), v.llamar(asistente, "POST", rutaCero(c.id, id), { versionBase: 1 })]);
      expect(rs.map((r) => r.status).sort(), rs.map((r) => r.text).join(" | ")).toEqual([200, 409]);
      expect(rs.find((r) => r.status === 409)!.body).toEqual({ codigo: "version_obsoleta" });
      expect((await versionesVentaBd(v.b.sql, c.id)).map((x) => x.n)).toEqual([2]);
    }
  });

  it("corregir y excluir a la vez: o entran las dos (corregir primero) o corregir da 409 venta_excluida; nunca 500", async () => {
    for (let ronda = 0; ronda < 5; ronda++) {
      const { c, id } = await conF12();
      const [r, x] = await Promise.all([
        corregir(contador, c, id, CA6),
        v.llamar(asistente, "POST", `${base(c.id)}/${id}/excluir`, { motivo: "Emitida por error" }),
      ]);
      expect(x.status, x.text).toBe(200);
      expect([200, 409], r.text).toContain(r.status);
      if (r.status === 409) expect(r.body).toEqual({ codigo: "venta_excluida" });
      expect(await versionesVentaBd(v.b.sql, c.id)).toHaveLength(r.status === 200 ? 1 : 0);
    }
  });
});

describe("059 R-12 · permisos, estado del periodo y orden de los rechazos", () => {
  const escrituras = (c: { id: string }, id: string) =>
    [
      [rutaCorregir(c.id, id), { versionBase: 1, montos: CA6 }],
      [rutaVistaCorregir(c.id, id), { montos: CA6 }],
      [rutaCero(c.id, id), { versionBase: 1 }],
      [rutaOriginal(c.id, id), { versionBase: 1 }],
    ] as const;

  async function todas(a: Actor, c: { id: string }, id: string, status: number, codigo: string): Promise<void> {
    for (const [ruta, cuerpo] of escrituras(c, id)) {
      const r = await v.llamar(a, "POST", ruta, cuerpo);
      expect(r.status, `${ruta} -> ${r.text}`).toBe(status);
      expect(r.body, ruta).toEqual({ codigo });
    }
    await sinEfectos(c);
  }

  it("lectura: 403 permiso_denegado al escribir, 200 en el historial", async () => {
    const { c, id } = await conF12();
    await todas(lectura, c, id, 403, "permiso_denegado");
    await ok(v.llamar(lectura, "GET", rutaVersiones(c.id, id)));
  });

  it("sin el cliente asignado, el mismo 404 en las 5 rutas", async () => {
    const { c, id } = await conF12();
    await ok(v.llamar(contador, "GET", rutaVersiones(c.id, id))); // control: la ruta existe
    await todas(ajeno, c, id, 404, "no_encontrado");
    const r = await v.llamar(ajeno, "GET", rutaVersiones(c.id, id));
    expect(r.status, r.text).toBe(404);
    expect(r.body).toEqual({ codigo: "no_encontrado" });
  });

  it("cliente archivado: 409 cliente_archivado al escribir; el historial se lee", async () => {
    const { c, id } = await conF12();
    await v.b.sql("update cliente set archivado_at = now() where id = $1", [c.id]);
    await todas(contador, c, id, 409, "cliente_archivado");
    await ok(v.llamar(contador, "GET", rutaVersiones(c.id, id)));
  });

  // La vista no escribe: el plan no dice si mira el estado del periodo, así que aquí solo van las tres escrituras.
  const escriben = (c: { id: string }, id: string) => escrituras(c, id).filter(([r]) => !r.endsWith("/vista"));

  it.each(["generado", "enviado"] as const)("periodo %s: 409 periodo_generado, también con una venta que no existe o excluida", async (estado) => {
    const { c, id } = await conF12();
    await A.estadoVentas(E.tenantId, c.id, "202610", estado, contador.id);
    for (const ventaId of [id, randomUUID()]) {
      for (const [ruta, cuerpo] of escriben(c, ventaId)) {
        const r = await v.llamar(contador, "POST", ruta, cuerpo);
        expect(r.status, `${ruta} -> ${r.text}`).toBe(409);
        expect(r.body).toEqual({ codigo: "periodo_generado" });
      }
    }
    await sinEfectos(c);
    await ok(v.llamar(contador, "GET", rutaVersiones(c.id, id)));
  });

  it("periodo revisado: el asistente recibe 403 periodo_revisado; quien aprueba, corrige", async () => {
    const { c, id } = await conF12();
    await A.estadoVentas(E.tenantId, c.id, "202610", "revisado", contador.id);
    for (const [ruta, cuerpo] of escriben(c, id)) {
      const r = await v.llamar(asistente, "POST", ruta, cuerpo);
      expect(r.status, `${ruta} -> ${r.text}`).toBe(403);
      expect(r.body).toEqual({ codigo: "periodo_revisado" });
    }
    await sinEfectos(c);
    await ok(corregir(contador, c, id, CA6));
  });

  it("periodo mal formado: 400", async () => {
    const { c, id } = await conF12();
    const r = await v.llamar(contador, "POST", rutaCorregir(c.id, id, "202613"), { versionBase: 1, montos: CA6 });
    expect(r.status, r.text).toBe(400);
    await sinEfectos(c);
  });

  it("venta inexistente, mal formada, de otro cliente, periodo o estudio: 404 en las 5 rutas, sin escribir nada", async () => {
    const { c, id } = await conF12();
    const otro = await conF12();
    const [otroPeriodo] = await sembrarConNombre(v, E.tenantId, c.id, [factura(13)], { usuarioId: E.titular.id, periodo: "202609" });
    const cf = await v.cliente(F);
    const [deF] = await v.sembrarVentas(F.tenantId, cf.id, [factura(12)], { usuarioId: F.titular.id });

    await ok(v.llamar(contador, "GET", rutaVersiones(c.id, id))); // control: la ruta existe
    const llamadas = (clienteId: string, ventaId: string) =>
      [...escrituras({ id: clienteId }, ventaId).map(([ruta, cuerpo]) => ["POST", ruta, cuerpo] as const), ["GET", rutaVersiones(clienteId, ventaId), undefined] as const];
    for (const [clienteId, ventaId] of [
      [c.id, randomUUID()],
      [c.id, "abc"],
      [c.id, otro.id],
      [c.id, otroPeriodo!],
      [c.id, deF!],
      [cf.id, deF!],
      [randomUUID(), id],
    ] as const) {
      for (const [metodo, ruta, cuerpo] of llamadas(clienteId, ventaId)) {
        const r = await v.llamar(contador, metodo, ruta, cuerpo);
        expect(r.status, `${metodo} ${ruta} -> ${r.text}`).toBe(404);
        expect(r.body, ruta).toEqual({ codigo: "no_encontrado" });
      }
    }
    for (const x of [c, otro.c, cf]) await sinEfectos(x);
  });
});

describe("059 R-12 · auditoría, errores y logs sin montos", () => {
  it("cada acción deja `venta.corregida` con { periodo, accion } y la venta; lo rechazado no deja nada", async () => {
    const { c, id } = await conF12();
    await ok(corregir(contador, c, id, CA6));
    await ok(v.llamar(asistente, "POST", rutaCero(c.id, id), { versionBase: 2 }));
    await ok(v.llamar(contador, "POST", rutaOriginal(c.id, id), { versionBase: 3 }));
    expect((await corregir(contador, c, id, CA6, 1)).status).toBe(409);
    expect(await auditoriaCorreccion(v.b.sql, c.id)).toEqual(
      (
        [
          ["corregir", contador],
          ["cero", asistente],
          ["original", contador],
        ] as const
      ).map(([accion, a]) => ({ accion: "venta.corregida", usuario_id: a.id, entidad_id: id, datos: { periodo: "202610", accion } })),
    );
  });

  it("ni los logs ni los errores ni la auditoría llevan montos", async () => {
    const canario = componentes({ baseGravada: "837000.00", igv: "150660.00" });
    const { c, id } = await conF12();
    const { resultado, logs } = await capturarLogs(async () => {
      const bien = await corregir(contador, c, id, canario);
      const mal = [
        await corregir(contador, c, id, canario, 1),
        await corregir(contador, c, id, canario, 2),
        await v.llamar(contador, "POST", rutaCorregir(c.id, id), { versionBase: 2, montos: { ...canario, total: "987660.00" } }),
        await corregir(contador, c, randomUUID(), canario),
      ];
      return { bien, mal };
    });
    expect(resultado.bien.status, resultado.bien.text).toBe(200);
    expect(resultado.mal.map((r) => r.status)).toEqual([409, 400, 400, 404]);
    const todo = [logs, ...resultado.mal.map((r) => r.text), JSON.stringify(await auditoriaCorreccion(v.b.sql, c.id))].join("\n");
    for (const secreto of ["837000", "150660", "987660"]) expect(todo).not.toContain(secreto);
  });
});
