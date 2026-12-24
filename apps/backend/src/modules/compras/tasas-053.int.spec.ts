/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 053 (T5, integración HTTP): las fechas reales del comprobante llegan a las tasas de IGV en la edición, el previo del
// archivo (formato oficial) y la aceptación de una sugerencia guardada. CA-1, CA-2, CA-5 y la parte de CA-8 del backend (la
// re-evaluación la prueba el worker: `reevaluar-periodo.int.spec.ts`). Datos sintéticos.
import { crearEvaluarCompras } from "@contapp/domain";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirBancoCompras,
  base,
  PERIODO,
  type Actor,
  type BancoCompras,
  type Estudio,
  type HallazgoSembrado,
} from "../../../test/soporte-compras.js";
import { rutaArchivos, type Libro } from "../../../test/soporte-archivos.js";
import { fila } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let v: BancoCompras;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoCompras();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };
const nuevoCliente = (): Promise<Cliente> => v.cliente(E, { responsable: contador.id });
const post = (ruta: string, cuerpo: unknown) => v.llamar(contador, "POST", ruta, cuerpo);
const previo = async (c: Cliente, libro: Libro, periodo = PERIODO) => {
  const r = await v.llamar(contador, "GET", `${rutaArchivos(c.id, periodo, libro)}/previo`);
  expect(r.status, r.text).toBe(200);
  return r.body;
};
const codigos = (lista: any[]): string[] => lista.map((x) => x.codigo);

const RUC_PROVEEDOR = "20700000011";
/** 100.00 + 10.50: la tasa especial de 2026. */
const AL_10_5 = { biDg: "100.00", igvDg: "10.50", total: "110.50" };

describe("CA-1 · compra a 10.5 % de 2026: edición y previo", () => {
  it("calcular y editar la marcan «cuadra», sin R-MIX, y el previo es apto sin error de IGV", async () => {
    const c = await nuevoCliente();
    const id = await v.sembrarCompra(E.tenantId, c.id, { serie: "F001", numero: "5301", fecha: "2026-10-15", usuarioId: E.titular.id });
    const ruta = `${base(c.id)}/${id}`;
    const cambios = { biDg: "100.00", igvDg: "10.50" };

    const calculo = await post(`${ruta}/calcular`, { cambios });
    expect(calculo.status, calculo.text).toBe(200);
    expect(calculo.body).toMatchObject({ total: "110.50", cuadre: { cuadra: true } });

    const editada = await post(`${ruta}/editar`, { versionBase: 1, cambios });
    expect(editada.status, editada.text).toBe(200);
    expect(editada.body.cuadre.cuadra).toBe(true);
    expect((editada.body.fila.hallazgos as any[]).map((h) => h.regla)).not.toContain("R-MIX");

    const r = await previo(c, "compras");
    expect(codigos(r.errores)).toEqual([]);
    expect(r.apto).toBe(true);
  });

  it("control: los mismos montos con fecha de 2025 no cuadran (la fecha guardada es la que decide)", async () => {
    const c = await nuevoCliente();
    const id = await v.sembrarCompra(E.tenantId, c.id, {
      serie: "F001", numero: "5302", fecha: "2025-10-15", montos: AL_10_5, usuarioId: E.titular.id,
    });
    const calculo = await post(`${base(c.id)}/${id}/calcular`, { cambios: { igvDg: "10.50" } });
    expect(calculo.status, calculo.text).toBe(200);
    expect(calculo.body.cuadre.cuadra).toBe(false);
    const r = await previo(c, "compras");
    expect(codigos(r.errores)).toEqual(["IGV"]);
    expect(r.apto).toBe(false);
  });
});

describe("CA-2 · venta a 10.5 % de 2026", () => {
  it("la fila cuadra y el previo de ventas es apto sin error de IGV", async () => {
    const c = await nuevoCliente();
    await v.sembrarVentas(E.tenantId, c.id, [
      fila("B001", 1, { fechaEmision: "2026-10-15", baseGravada: "100.00", igv: "10.50", total: "110.50" }),
    ], { usuarioId: E.titular.id });
    const r = await previo(c, "ventas");
    expect(codigos(r.errores)).toEqual([]);
    expect(r.apto).toBe(true);
    const lista = await v.llamar(contador, "GET", `/clientes/${c.id}/periodos/${PERIODO}/ventas`);
    expect(lista.status, lista.text).toBe(200);
    expect((lista.body.filas as any[]).map((f) => f.cuadra)).toEqual([true]);
  });
});

describe("CA-5 · nota de crédito de 2027 a 10.5 % en compras", () => {
  const P2027 = "202701";
  const agregar = (c: Cliente, tipo: string, numero: string, extra: Record<string, unknown> = {}) => {
    const signo = tipo === "07" ? "-" : "";
    return post(base(c.id, P2027), {
      tipo,
      serie: "F001",
      numero,
      proveedor: { tipo: "6", numero: RUC_PROVEEDOR, razonSocial: "PROVEEDOR SINTETICO SAC" },
      fecha: "2027-01-10",
      moneda: "PEN",
      montos: { biDg: `${signo}100.00`, igvDg: `${signo}10.50` },
      ...extra,
    });
  };
  // El previo del archivo no admite periodos futuros: se pide con el reloj en enero de 2027 (solo `Date`).
  const previoEn2027 = async (c: Cliente) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-20T12:00:00Z") });
    try {
      return await previo(c, "compras", P2027);
    } finally {
      vi.useRealTimers();
    }
  };
  const modificado = { fecha: "2026-12-15", tipo: "01", serie: "F001", numero: "77" };

  it.each([
    ["con el documento modificado de 2026", { datosOficiales: { modificado } }],
    ["sin documento modificado conocido", {}],
  ])("%s: cuadra y el previo no da error de IGV", async (_caso, extra) => {
    const c = await nuevoCliente();
    const alta = await agregar(c, "07", "5303", extra);
    expect(alta.status, alta.text).toBe(201);
    const id = alta.body.fila.id as string;
    const calculo = await post(`${base(c.id, P2027)}/${id}/calcular`, { cambios: { igvDg: "-10.50" } });
    expect(calculo.status, calculo.text).toBe(200);
    expect(calculo.body.cuadre.cuadra).toBe(true);
    const r = await previoEn2027(c);
    expect(codigos(r.errores)).not.toContain("IGV");
    // Sin documento modificado el formato oficial exige sus campos (043): es lo único que puede quedar.
    if ("datosOficiales" in extra) expect({ apto: r.apto, errores: codigos(r.errores) }).toEqual({ apto: true, errores: [] });
    else expect([...new Set(codigos(r.errores))]).toEqual(["FALTA_DOC_MODIFICADO"]);
  });

  it("control: una factura de 2027 con los mismos montos sí da error de IGV", async () => {
    const c = await nuevoCliente();
    const alta = await agregar(c, "01", "5304");
    expect(alta.status, alta.text).toBe(201);
    const r = await previoEn2027(c);
    expect(codigos(r.errores)).toContain("IGV");
  });
});

describe("CA-8 · aceptar un R-MIX falso guardado antes de la 053", () => {
  /** El hallazgo que dejaba la regla anterior: se calcula con una fecha de 2025, en la que 10.50 sobre 100.00 tampoco cuadra. */
  function rMixViejo(): HallazgoSembrado {
    const h = crearEvaluarCompras([{ tipo: "6", numero: RUC_PROVEEDOR }], { xmlSimuladoEnReglas: false })({
      docTipo: "6", docNumero: RUC_PROVEEDOR, tipoDoc: "01", serie: "F001", numero: "5305", fecha: "2025-10-05",
      moneda: "PEN", tipoCambio: null, origen: "sire", monedaMontos: null, clasificada: false,
      montos: { biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00", noGravado: "0.00", isc: "0.00",
        icbper: "0.00", otrosTributos: "0.00", ...AL_10_5 },
    }).find((x) => x.regla === "R-MIX");
    expect(h).toBeDefined();
    return h as HallazgoSembrado;
  }
  const sembrar = (c: Cliente, fecha: string) =>
    v.sembrarCompra(E.tenantId, c.id, {
      serie: "F001", numero: "5305", fecha, montos: AL_10_5, usuarioId: E.titular.id, hallazgos: [rMixViejo()],
    });
  // Sin XML la sugerencia pide el gravado: se confirma con el estimado, que es lo que propone la pantalla.
  const aceptar = (c: Cliente, id: string) =>
    post(`${base(c.id)}/${id}/sugerencias/aceptar`, {
      versionBase: 1, regla: "R-MIX", confirmar: true, dato: { gravado: (rMixViejo().sugerencia as { estimado: string }).estimado },
    });

  it("en una compra de 2026: 409 revisar_de_nuevo (individual) y 0 aplicadas (en bloque), sin tocar montos ni versiones", async () => {
    const c = await nuevoCliente();
    const id = await sembrar(c, "2026-10-05");
    const antes = await v.foto(c.id);

    const r = await aceptar(c, id);
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "revisar_de_nuevo" });

    const enBloque = await post(`${base(c.id)}/masivas/aceptar`, { items: [{ compraId: id, versionBase: 1 }], regla: "R-MIX" });
    expect(enBloque.status, enBloque.text).toBe(200);
    expect(enBloque.body.aplicadas).toBe(0);

    expect(await v.foto(c.id)).toEqual(antes);
  });

  it("control: el mismo hallazgo en una compra de 2025 (10.5 % no regía) sí se puede aceptar", async () => {
    const c = await nuevoCliente();
    const id = await sembrar(c, "2025-10-05");
    const r = await aceptar(c, id);
    expect(r.status, r.text).toBe(200);
    expect(r.body.fila.montos).toMatchObject({ biDg: "58.33", noGravado: "41.67", igvDg: "10.50" });
  });
});
