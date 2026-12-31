/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 059b · C9, ronda adversarial (adversario). Corregir ventas, «Poner en 0.00», volver al original y versiones, por HTTP y contra la BD
// real: las mismas ventas y las mismas cifras en grilla, resumen, previo, prorrata, IGV estimado, Excel y lupa; carreras forzadas con el
// bloqueo del libro retenido (no por azar); montos raros y desborde; notas (P-8). Cifras calculadas a mano. Datos inventados. El TXT, la
// descarga repetida y «Aceptar propuesta» los prueba el worker (`corregir-ventas-059b.adv.int.spec.ts`).
import { bloquearPeriodoLibro, createDb, type ContappDb } from "@contapp/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirArchivos, rutaArchivos, type SoporteArchivos } from "../../../test/soporte-archivos.js";
import { centimosDeCelda, leerLibroXlsx, type HojaXlsx } from "../../../test/soporte-compras.js";
import {
  auditoriaCorreccion,
  componentes,
  F001_10,
  F001_11,
  F001_12,
  montos8,
  rutaCero,
  rutaCorregir,
  rutaOriginal,
  rutaVersiones,
  rutaVistaCorregir,
  sembrarConNombre,
  versionesVentaBd,
  type Componentes,
  type Montos8,
} from "../../../test/soporte-correccion.js";
import { abrirBancoProrrata, M, rutaVista, VENTANA_M, type Actor, type BancoProrrata, type Estudio } from "../../../test/soporte-prorrata.js";
import { base, centavos, fila, type FilaV } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let v: BancoProrrata;
let A: SoporteArchivos;
let E: Estudio;
let contador: Actor;
let asistente: Actor;
let admin: ContappDb;

beforeAll(async () => {
  v = await abrirBancoProrrata();
  A = await abrirArchivos(v);
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
  asistente = await v.b.c.p.b.miembro(E.tenantId, "asistente");
  admin = createDb({ rolApp: "contapp_backend", url: process.env.MIGRATIONS_DATABASE_URL!, poolMax: 3 });
});
afterAll(async () => {
  await admin?.close();
  await A?.cerrar();
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };
const factura = (serie: string, numero: number, m: Montos8, extra: Partial<FilaV> = {}): FilaV =>
  fila(serie, numero, { tipo: "01", tipoDocContraparte: "6", docContraparte: "20700000011", ...m, ...extra });
const nuevoCliente = (): Promise<Cliente> => v.cliente(E, { responsable: contador.id, colaboradores: [asistente.id] });
const sembrar = (c: Cliente, filas: FilaV[], origen: "sire" | "manual" = "sire") =>
  sembrarConNombre(v, E.tenantId, c.id, filas, { usuarioId: E.titular.id, origen });
async function otrosMeses(c: Cliente): Promise<void> {
  for (const periodo of VENTANA_M.filter((p) => p !== M)) {
    await v.sembrarManual(E.tenantId, c.id, { periodo, gravadas: "0.00", exportaciones: "0.00", noGravadas: "0.00", autor: E.titular.id });
  }
  await v.sembrarPropuesta(E.tenantId, c.id, { libro: "compras", usuarioId: E.titular.id }); // el IGV estimado pide compras cargadas
}
const modifica = (notaId: string, serie: string, numero: string) =>
  v.b.sql("update venta set mod_fecha = '2026-10-01', mod_tipo = '01', mod_serie = $2, mod_numero = $3 where id = $1", [notaId, serie, numero]);

const post = (a: Actor, ruta: string, cuerpo: unknown) => v.llamar(a, "POST", ruta, cuerpo);
async function bien(ruta: string, cuerpo: unknown): Promise<any> {
  const r = await post(contador, ruta, cuerpo);
  expect(r.status, r.text).toBe(200);
  return r.body;
}
async function leer(ruta: string): Promise<any> {
  const r = await v.llamar(contador, "GET", ruta);
  expect(r.status, r.text).toBe(200);
  return r.body;
}
const corregir = (c: Cliente, id: string, versionBase: number, m: Partial<Componentes>) =>
  bien(rutaCorregir(c.id, id), { versionBase, montos: componentes(m) });
const cero = (c: Cliente, id: string, versionBase: number) => bien(rutaCero(c.id, id), { versionBase });
const original = (c: Cliente, id: string, versionBase: number) => bien(rutaOriginal(c.id, id), { versionBase });
const previo = (c: Cliente) => leer(`${rutaArchivos(c.id, M, "ventas")}/previo`);
const resumen = (c: Cliente) => leer(`${base(c.id)}/resumen`);

async function excel(c: Cliente): Promise<{ ventas: HojaXlsx; excluidas: HojaXlsx }> {
  const r = await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`);
  expect(r.status, r.texto.slice(0, 200)).toBe(200);
  const [ventas, excluidas] = leerLibroXlsx(new Uint8Array(r.bytes));
  return { ventas: ventas!, excluidas: excluidas! };
}
function suma(h: HojaXlsx, titulo: string): bigint {
  const i = h.filas[0]!.findIndex((x) => x?.valor === titulo);
  expect(i, titulo).toBeGreaterThanOrEqual(0);
  return h.filas.slice(1).reduce((s, f) => s + centimosDeCelda(f[i]!.valor), 0n);
}

describe("ADV-059b-1 · un solo conjunto y una sola cifra en todas partes", () => {
  it("corregidas, 0.00, nota, manual, dólares, descuadrada y corregida-excluida: grilla = resumen = previo = prorrata = IGV = Excel; volver lo deshace todo", async () => {
    const c = await nuevoCliente();
    const [f10, f11, f12, b20, nc, usd, mal] = (await sembrar(c, [
      factura("F001", 10, F001_10),
      factura("F001", 11, F001_11),
      factura("F001", 12, F001_12),
      fila("B001", 20, montos8("300.00", { exonerada: "300.00" })),
      factura("FC01", 1, montos8("-118.00", { baseGravada: "-100.00", igv: "-18.00" }), { tipo: "07" }),
      // 072 (R-6): la USD del SIRE ya viene en soles (US$ 100.00 + 18.00 a 3.750).
      factura("U001", 1, montos8("442.50", { baseGravada: "375.00", igv: "67.50" }), { moneda: "USD", tipoCambio: "3.750" }),
      factura("F001", 13, montos8("119.00", { baseGravada: "100.00", igv: "18.00" })),
    ])) as [string, string, string, string, string, string, string];
    await modifica(nc, "F001", "10");
    const [manual] = (await sembrar(c, [fila("B009", 1)], "manual")) as [string];
    await otrosMeses(c);
    const antes = await previo(c);

    await corregir(c, f10, 1, { baseGravada: "1100", igv: "198.0" });
    await corregir(c, f11, 1, { baseGravada: "300.00", igv: "54.00" });
    await bien(`${base(c.id)}/${f11}/excluir`, { motivo: "Emitida por error" });
    await cero(c, f12, 1);
    await corregir(c, b20, 1, { exonerada: "100.00", inafecta: "150.00", otros: "5.00" });
    await corregir(c, nc, 1, { baseGravada: "-50.00", igv: "-9.00" });
    await corregir(c, manual, 1, { baseGravada: "40.00", igv: "7.20" });
    await cero(c, usd, 1);
    await corregir(c, mal, 1, { baseGravada: "100.00", igv: "18.00" });

    // Base 1100 + 0 - 50 + 40 + 0 + 100; IGV 198 - 9 + 7.20 + 18; la excluida no suma.
    const total = { baseGravada: "1190.00", igv: "214.20", exonerada: "100.00", inafecta: "150.00", otros: "5.00", total: "1659.20" };
    expect((await resumen(c)).total).toMatchObject({ cantidad: 7, ...total });
    const filas = ((await leer(`${base(c.id)}?tamano=todas`)).filas as any[]).filter((f) => f.exclusion === null);
    for (const k of Object.keys(total) as (keyof typeof total)[]) {
      expect(filas.reduce((s, f) => s + centavos(f[k]), 0n), `grilla ${k}`).toBe(centavos(total[k]));
    }
    const p = await previo(c);
    // Original del SIRE: 180 + 36 + 90 - 18 + 67.50 (USD en soles) + 18 = 373.50.
    expect(p).toMatchObject({ apto: true, resumen: { modificadas: 6, excluidas: 1, agregadas: 1, impactoIgv: { total: "-159.30" } } });
    const vista = await leer(rutaVista(c.id, M));
    expect(vista.ventana.find((x: any) => x.periodo === M)).toMatchObject({ gravadas: "1190.00", noGravadas: "250.00" });
    expect(vista.coeficiente).toMatchObject({ estado: "calculado", porcentaje: "82.64" });
    expect(vista.igvEstimado).toMatchObject({ estado: "calculado", igvVentas: "214.20" });
    const x = await excel(c);
    expect([suma(x.ventas, "Base gravada"), suma(x.ventas, "IGV"), suma(x.ventas, "Total")]).toEqual([119000n, 21420n, 165920n]);
    expect(suma(x.excluidas, "Total")).toBe(35400n);
    const lupa = await leer(`${base(c.id)}/${f10}/detalle`);
    expect((lupa.comparacion as any[]).map((f) => f.sire)).toEqual(expect.arrayContaining(["1100.00", "198.00", "1298.00"]));

    await bien(`${base(c.id)}/${f11}/restaurar`, {});
    for (const id of [f10, f11, f12, b20, nc, usd, mal, manual]) await original(c, id, 2);
    const despues = await previo(c);
    expect(despues.resumen).toMatchObject({ modificadas: 0, excluidas: 0 });
    expect(despues.resumen).toEqual(antes.resumen);
    expect(despues.errores).toEqual(antes.errores);
    expect(despues.huella).toBe(antes.huella);
  });

  it("cadena larga y revuelta sobre dos ventas: tras cada paso, grilla, historial, previo y resumen dicen lo mismo", async () => {
    const c = await nuevoCliente();
    const [a, b] = (await sembrar(c, [factura("F001", 10, F001_10), factura("F001", 12, F001_12)])) as [string, string];
    const inicio = (await previo(c)).huella;
    const est = { [a]: { n: 1, igv: "180.00", mod: false }, [b]: { n: 1, igv: "90.00", mod: false } } as Record<string, { n: number; igv: string; mod: boolean }>;
    const inicial = { [a]: "180.00", [b]: "90.00" } as Record<string, string>;
    const pasos: [string, "cero" | "original" | [string, string]][] = [
      [a, ["1100.00", "198.00"]],
      [b, "cero"],
      [a, "cero"],
      [b, ["500.00", "90.00"]], // a mano hasta el original: deja de estar corregida
      [a, ["0.01", "0.00"]],
      [b, ["500.00", "90.01"]],
      [a, "original"],
      [b, "original"],
      [b, "cero"],
      [a, ["1000.00", "0.00"]],
      [a, "original"],
      [b, "original"],
    ];
    for (const [id, paso] of pasos) {
      const e = est[id]!;
      if (paso === "cero") Object.assign(e, { igv: "0.00", mod: true, r: await cero(c, id, e.n) });
      else if (paso === "original") Object.assign(e, { igv: inicial[id], mod: false, r: await original(c, id, e.n) });
      else {
        await corregir(c, id, e.n, { baseGravada: paso[0], igv: paso[1] });
        Object.assign(e, { igv: paso[1], mod: paso[1] !== inicial[id] });
      }
      e.n++;
      const filas = (await leer(`${base(c.id)}?tamano=todas`)).filas as any[];
      for (const x of [a, b]) {
        expect(filas.find((f) => f.id === x)).toMatchObject({ version: est[x]!.n, corregida: est[x]!.mod, igv: est[x]!.igv });
        const h = await leer(rutaVersiones(c.id, x));
        expect([h.version, h.versiones.length, h.versiones.at(-1).montos.igv]).toEqual([est[x]!.n, est[x]!.n, est[x]!.igv]);
      }
      const p = await previo(c);
      expect(p.resumen.modificadas).toBe([a, b].filter((x) => est[x]!.mod).length);
      expect(centavos(p.resumen.impactoIgv.total)).toBe(centavos(est[a]!.igv) + centavos(est[b]!.igv) - 27000n);
      expect(p.huella === inicio).toBe(!est[a]!.mod && !est[b]!.mod);
    }
  });
});

describe("ADV-059b-2 · carreras con el bloqueo del libro retenido", () => {
  /** Espera a que otra conexión esté detenida en el advisory del libro. */
  async function hayQuienEspera(): Promise<void> {
    await vi.waitFor(
      async () => {
        const r = await admin.pool.query("select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted");
        expect(r.rows[0].n).toBeGreaterThan(0);
      },
      { timeout: 20_000, interval: 20 },
    );
  }
  type Cambio = (cx: { query(t: string, x?: unknown[]): Promise<unknown> }, c: Cliente, id: string) => Promise<unknown>;
  const estado =
    (valor: string): Cambio =>
    (cx, c) =>
      cx.query(
        `insert into venta_periodo (tenant_id, cliente_id, periodo, estado, marcado_por, marcado_en) values ($1, $2, $3, $4, $5, now())
         on conflict (tenant_id, cliente_id, periodo) do update set estado = excluded.estado, marcado_por = excluded.marcado_por, marcado_en = now()`,
        [E.tenantId, c.id, M, valor, contador.id],
      );
  const excluida: Cambio = (cx, c, id) =>
    cx.query("insert into venta_exclusion (tenant_id, cliente_id, periodo, venta_id, motivo, excluida_por) values ($1, $2, $3, $4, 'Emitida por error', $5)", [
      E.tenantId,
      c.id,
      M,
      id,
      contador.id,
    ]);
  const enCero: Cambio = (cx, c, id) =>
    cx.query(
      `insert into venta_version (tenant_id, cliente_id, periodo, venta_id, n, base_gravada, igv, exonerada, inafecta, isc, icbper, otros, total, accion, usuario_id)
       values ($1, $2, $3, $4, 2, 0, 0, 0, 0, 0, 0, 0, 0, 'cero', $5)`,
      [E.tenantId, c.id, M, id, contador.id],
    );
  const quitada: Cambio = (cx, _c, id) => cx.query("delete from venta where id = $1", [id]);

  it.each<[string, "sire" | "manual", Cambio, number, string, number]>([
    ["el periodo pasa a generado", "sire", estado("generado"), 409, "periodo_generado", 0],
    ["el periodo pasa a enviado", "sire", estado("enviado"), 409, "periodo_generado", 0],
    ["el periodo pasa a revisado", "sire", estado("revisado"), 403, "periodo_revisado", 0],
    ["otra persona la excluye", "sire", excluida, 409, "venta_excluida", 0],
    ["otra persona la pone en 0.00", "sire", enCero, 409, "version_obsoleta", 1],
    ["otra persona la quita", "manual", quitada, 404, "no_encontrado", 0],
  ])("mientras corregir y 0.00 esperan, %s: deciden con lo de después", async (_n, origen, cambio, status, codigo, versiones) => {
    for (const que of ["corregir", "cero"] as const) {
      const c = await nuevoCliente();
      const [id] = (await sembrar(c, [factura("F001", 12, F001_12)], origen)) as [string];
      const cx = await admin.pool.connect();
      try {
        await cx.query("begin");
        await bloquearPeriodoLibro(cx as any, c.id, M, "ventas");
        const pedida =
          que === "cero"
            ? post(asistente, rutaCero(c.id, id), { versionBase: 1 })
            : post(asistente, rutaCorregir(c.id, id), { versionBase: 1, montos: componentes({ baseGravada: "550.00", igv: "99.00" }) });
        await hayQuienEspera();
        await cambio(cx, c, id);
        await cx.query("commit");
        const r = await pedida;
        expect([r.status, r.body], `${que}: ${r.text}`).toEqual([status, { codigo }]);
        expect(await versionesVentaBd(v.b.sql, c.id)).toHaveLength(versiones);
        expect(await auditoriaCorreccion(v.b.sql, c.id)).toHaveLength(versiones);
      } finally {
        await cx.query("rollback").catch(() => undefined);
        cx.release();
      }
    }
  });

  it("corregir y quitar una agregada a mano a la vez (6 rondas): nunca 500, y no quedan versiones huérfanas", async () => {
    for (let i = 0; i < 6; i++) {
      const c = await nuevoCliente();
      const [id] = (await sembrar(c, [fila("B001", 291)], "manual")) as [string];
      const [r, q] = await Promise.all([
        post(contador, rutaCorregir(c.id, id), { versionBase: 1, montos: componentes({ baseGravada: "50.00", igv: "9.00" }) }),
        v.llamar(asistente, "DELETE", `${base(c.id)}/${id}`),
      ]);
      expect([200, 404], r.text).toContain(r.status);
      expect(q.status, q.text).toBeLessThan(300);
      expect(await v.ventas(c.id)).toEqual([]);
      expect(await versionesVentaBd(v.b.sql, c.id)).toEqual([]);
    }
  });
});

describe("ADV-059b-3 · montos raros y desborde", () => {
  it("cuerpos que no son montos exactos: 400 en corregir y en la vista, sin escribir; -0.00 se guarda como 0.00", async () => {
    const c = await nuevoCliente();
    const [id] = (await sembrar(c, [factura("F001", 12, F001_12)])) as [string];
    const raros: unknown[] = ["1e3", " 10", "10 ", "+1", "١", "1.234", "1,000.00", "0100", "", ".5", "5.", "NaN", "Infinity", "--1", "1000000000000", null, 550, true, ["1"], { a: 1 }];
    for (const x of raros) {
      const montos = { ...componentes({ igv: "90.00" }), baseGravada: x };
      for (const [ruta, cuerpo] of [
        [rutaCorregir(c.id, id), { versionBase: 1, montos }],
        [rutaVistaCorregir(c.id, id), { montos }],
      ] as const) {
        const r = await post(contador, ruta, cuerpo);
        expect([r.status, r.body], JSON.stringify(x)).toEqual([400, { codigo: "solicitud_invalida" }]);
      }
    }
    for (const versionBase of [0, -1, 1.5, "1", null, true]) {
      expect((await post(contador, rutaCero(c.id, id), { versionBase })).status, String(versionBase)).toBe(400);
    }
    for (const versionBase of [2147483647, 2147483648, Number.MAX_SAFE_INTEGER]) {
      const r = await post(contador, rutaCero(c.id, id), { versionBase });
      expect([r.status, r.body]).toEqual([409, { codigo: "version_obsoleta" }]);
    }
    expect(await versionesVentaBd(v.b.sql, c.id)).toEqual([]);
    const dto = await corregir(c, id, 1, { baseGravada: "-0.00", igv: "-0", exonerada: "-0.0", otros: "7" });
    expect(dto).toMatchObject({ baseGravada: "0.00", igv: "0.00", exonerada: "0.00", otros: "7.00", total: "7.00" });
  });

  it("dos ventas corregidas al máximo: resumen, previo y prorrata dan un error controlado, nunca 500; en 0.00 todo vuelve a salir", async () => {
    const c = await nuevoCliente();
    const [a, b] = (await sembrar(c, [factura("F001", 10, F001_10), factura("F001", 12, F001_12)])) as [string, string];
    await otrosMeses(c);
    for (const id of [a, b]) await corregir(c, id, 1, { baseGravada: "0.00", igv: "999999999999.99" });
    const rutas = [`${base(c.id)}/resumen`, `${rutaArchivos(c.id, M, "ventas")}/previo`, rutaVista(c.id, M), `${base(c.id)}?tamano=todas`, `${base(c.id)}/correlatividad`];
    for (const ruta of rutas) expect((await v.llamar(contador, "GET", ruta)).status, ruta).toBeLessThan(500);
    expect((await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`)).status).toBe(200);
    for (const id of [a, b]) await cero(c, id, 2);
    expect((await resumen(c)).total).toMatchObject({ cantidad: 2, igv: "0.00", total: "0.00" });
    expect((await previo(c)).resumen.impactoIgv.total).toBe("-270.00");
  });
});

describe("ADV-059b-4 · notas de una venta (P-8)", () => {
  it("dólares sin tipo de cambio, manuales, excluidas, en 0.00 y más de 10: el aviso cuenta justo las que suman", async () => {
    const c = await nuevoCliente();
    const menos = montos8("-118.00", { baseGravada: "-100.00", igv: "-18.00" });
    const [f12] = (await sembrar(c, [factura("F001", 12, F001_12)], "manual")) as [string];
    const delSire = await sembrar(c, [
      factura("FC01", 1, menos, { tipo: "07", moneda: "USD" }), // sin tipo de cambio: sigue siendo una nota vigente
      ...Array.from({ length: 10 }, (_, i) => factura("FC01", i + 2, menos, { tipo: "07" })),
      factura("FC01", 12, montos8("0.00"), { tipo: "07" }), // el SIRE ya la trae en 0.00
      factura("FC01", 13, menos, { tipo: "07" }), // se excluye
      factura("FC01", 14, menos, { tipo: "07" }), // se pone en 0.00
    ]);
    const [nd] = (await sembrar(c, [factura("FD01", 1, F001_11, { tipo: "08" })], "manual")) as [string];
    for (const id of [...delSire, nd]) await modifica(id, "f001", "00012");
    await bien(`${base(c.id)}/${delSire[12]}/excluir`, { motivo: "Emitida por error" });
    await cero(c, delSire[13]!, 1);

    const de = async () => ((await leer(`${base(c.id)}/correlatividad`)).notas as any[] | undefined)?.find((n) => n.ventaId === f12);
    const antes = await de();
    expect(antes.total).toBe(12); // USD, las 10 y la de débito a mano
    expect(antes.notas).toHaveLength(10);
    await cero(c, f12, 1);
    expect(await de()).toEqual(antes);
    // La manual en 0.00 suma 0.00, y sus notas siguen restando: el resumen no las pierde.
    const r = await resumen(c);
    expect(r.sinConvertir).toHaveLength(1);
    expect(r.total).toMatchObject({ cantidad: 14, baseGravada: "-800.00", igv: "-144.00" }); // -100 × 10 + 200; -18 × 10 + 36
  });
});
