/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 043 · T8 (CA-13, R-8): `POST /clientes/:cid/periodos/:p/ventas/:ventaId/datos-sunat` edita SOLO los «Datos para SUNAT» de una
// venta (nombre del cliente, vencimiento, documento modificado) con una mezcla por dato (`null` borra, `{}` 400). Mismo permiso
// (`sire.clasificar`) y alcance que el alta de ventas; 409 en un estado no editable; responde `VentaDto`; auditoría con los nombres de
// los datos cambiados, nunca sus valores; los montos no cambian. Una factura de un periodo descargado antes de 0100 (sin nombre del
// cliente) deja de bloquear el archivo (FALTA_NOMBRE_CLIENTE) al editarla. Datos sintéticos (R-7).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirArchivos, rutaArchivos, type SoporteArchivos } from "../../../test/soporte-archivos.js";
import { abrirBancoVentas, base, fila, PERIODO, type Actor, type BancoVentas, type Estudio } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let v: BancoVentas;
let A: SoporteArchivos;
let E: Estudio;
let F: Estudio;
let contador: Actor;
let asistente: Actor;
let lectura: Actor;
let ajeno: Actor;

beforeAll(async () => {
  v = await abrirBancoVentas();
  A = await abrirArchivos(v);
  E = await v.estudio();
  F = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(E.tenantId, "contador");
  asistente = await p.miembro(E.tenantId, "asistente");
  lectura = await p.miembro(E.tenantId, "lectura");
  ajeno = await p.miembro(E.tenantId, "asistente");
});
afterAll(async () => {
  await A?.cerrar();
  await v?.cerrar();
});

/** RUC sintético con dígito verificador válido (plan, A.3). */
const RUC_CLIENTE = "20700000045";
const NOMBRE = "PRUEBA CLIENTE SINTETICO S.A.C.";
const factura = (numero: number) =>
  fila("F001", numero, { tipo: "01", tipoDocContraparte: "6", docContraparte: RUC_CLIENTE, baseGravada: "500.00", igv: "90.00", total: "590.00" });

/** Cliente con una factura del SIRE sin datos nuevos (como la dejó una descarga de antes de 0100). */
async function conFactura(): Promise<{ c: { id: string; ruc: string }; id: string }> {
  const c = await v.cliente(E, { responsable: contador.id, colaboradores: [asistente.id, lectura.id] });
  const [id] = await v.sembrarVentas(E.tenantId, c.id, [factura(10)], { usuarioId: E.titular.id });
  return { c, id: id! };
}
const editar = (a: Actor, clienteId: string, ventaId: string, cuerpo: unknown) =>
  v.llamar(a, "POST", `${base(clienteId)}/${ventaId}/datos-sunat`, cuerpo);
const columnas = async (ventaId: string): Promise<Record<string, unknown>> => {
  const r = await v.b.sql(
    `select fecha_vencimiento::text as fecha_vencimiento, mod_fecha::text as mod_fecha, rtrim(mod_tipo) as mod_tipo, mod_serie, mod_numero,
            nombre_contraparte, base_gravada::text as base_gravada, igv::text as igv, total::text as total
       from venta where id = $1`,
    [ventaId],
  );
  return r[0];
};
const auditorias = async (clienteId: string): Promise<any[]> =>
  v.b.sql("select accion, entidad_id, datos from auditoria where cliente_id = $1 and accion = 'venta.datos_sunat_editados' order by ocurrida_en", [clienteId]);
const previo = (clienteId: string) => v.llamar(contador, "GET", `${rutaArchivos(clienteId, PERIODO, "ventas")}/previo`);
const codigosPrevio = async (clienteId: string): Promise<string[]> => {
  const r = await previo(clienteId);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return ((r.body as any).resultado?.errores ?? (r.body as any).errores ?? []).map((e: any) => e.codigo);
};

describe("CA-13 · editar los datos para SUNAT de una venta", () => {
  it("completa el nombre del cliente: 200 VentaDto, montos intactos, auditoría sin valores y el archivo se desbloquea", async () => {
    const { c, id } = await conFactura();
    expect(await codigosPrevio(c.id)).toContain("FALTA_NOMBRE_CLIENTE");

    const r = await editar(asistente, c.id, id, { datosOficiales: { nombreContraparte: `  ${NOMBRE}  `, fechaVencimiento: "2026-11-05" } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ id, total: "590.00", datosOficiales: { nombreContraparte: NOMBRE, fechaVencimiento: "2026-11-05" } });
    expect(await columnas(id)).toMatchObject({ nombre_contraparte: NOMBRE, fecha_vencimiento: "2026-11-05", base_gravada: "500.00", igv: "90.00", total: "590.00" });

    const aud = await auditorias(c.id);
    expect(aud).toHaveLength(1);
    expect(aud[0].entidad_id).toBe(id);
    expect(aud[0].datos).toEqual({ periodo: PERIODO, campos: ["fechaVencimiento", "nombreContraparte"] });
    expect(JSON.stringify(aud[0].datos)).not.toContain("PRUEBA");

    expect(await codigosPrevio(c.id)).not.toContain("FALTA_NOMBRE_CLIENTE");
  });

  it("mezcla por dato: lo que no viene queda, `null` borra y `modificado` se reemplaza entero", async () => {
    const { c, id } = await conFactura();
    const m1 = { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9" };
    expect((await editar(contador, c.id, id, { datosOficiales: { nombreContraparte: NOMBRE, modificado: m1 } })).status).toBe(200);
    const r = await editar(contador, c.id, id, { datosOficiales: { nombreContraparte: null, modificado: { ...m1, numero: "10" } } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.datosOficiales).toEqual({ modificado: { ...m1, numero: "10" } });
    expect(await columnas(id)).toMatchObject({ nombre_contraparte: null, mod_numero: "10", mod_fecha: "2026-10-01" });
    const r2 = await editar(contador, c.id, id, { datosOficiales: { modificado: null } });
    expect(r2.status).toBe(200);
    expect("datosOficiales" in r2.body).toBe(false);
    expect((await auditorias(c.id)).map((x) => x.datos.campos)).toEqual([["modificado", "nombreContraparte"], ["modificado", "nombreContraparte"], ["modificado"]]);
  });

  it("400 solicitud_invalida: `{}`, cuerpo sin datosOficiales, montos, `car`, nombre con «/» o solo espacios; nada cambia ni se audita", async () => {
    const { c, id } = await conFactura();
    for (const cuerpo of [
      { datosOficiales: {} },
      {},
      { datosOficiales: { nombreContraparte: NOMBRE }, total: "1.00" },
      { datosOficiales: { total: "1.00" } },
      { datosOficiales: { car: "ABC" } },
      { datosOficiales: { nombreContraparte: "COMERCIAL A/B SAC" } },
      { datosOficiales: { nombreContraparte: "   " } },
      { datosOficiales: { fechaVencimiento: "31/02/2026" } },
    ]) {
      const r = await editar(contador, c.id, id, cuerpo);
      expect(r.status, JSON.stringify(cuerpo)).toBe(400);
      expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    }
    expect(await columnas(id)).toMatchObject({ nombre_contraparte: null, total: "590.00" });
    expect(await auditorias(c.id)).toEqual([]);
  });

  it("permiso y alcance como el alta: lectura 403; asistente no asignado, otro estudio y venta inexistente 404", async () => {
    const { c, id } = await conFactura();
    const cuerpo = { datosOficiales: { nombreContraparte: NOMBRE } };
    expect((await editar(lectura, c.id, id, cuerpo)).status).toBe(403);
    expect((await editar(ajeno, c.id, id, cuerpo)).status).toBe(404);
    expect((await editar(F.titular, c.id, id, cuerpo)).status).toBe(404);
    expect((await editar(contador, c.id, randomUUID(), cuerpo)).status).toBe(404);
    expect((await editar(contador, c.id, "no-es-uuid", cuerpo)).status).toBe(404);
    // Otro cliente del mismo estudio: la venta no es suya.
    const otro = await v.cliente(E, { responsable: contador.id });
    expect((await editar(contador, otro.id, id, cuerpo)).status).toBe(404);
    // Otro periodo del mismo cliente.
    expect((await v.llamar(contador, "POST", `${base(c.id, "202609")}/${id}/datos-sunat`, cuerpo)).status).toBe(404);
    expect(await columnas(id)).toMatchObject({ nombre_contraparte: null });
  });

  it("409 periodo_generado y, con `revisado`, 403 periodo_revisado sin sire.aprobar_generar; nada cambia", async () => {
    const { c, id } = await conFactura();
    const cuerpo = { datosOficiales: { nombreContraparte: NOMBRE } };
    await A.estadoVentas(E.tenantId, c.id, PERIODO, "generado", contador.id);
    const r = await editar(contador, c.id, id, cuerpo);
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ codigo: "periodo_generado" });
    await A.estadoVentas(E.tenantId, c.id, PERIODO, "revisado", contador.id);
    const r2 = await editar(asistente, c.id, id, cuerpo);
    expect(r2.status).toBe(403);
    expect(r2.body).toEqual({ codigo: "periodo_revisado" });
    expect(await columnas(id)).toMatchObject({ nombre_contraparte: null });
  });

  it("una venta agregada a mano también se edita (mismo flujo)", async () => {
    const c = await v.cliente(E, { responsable: contador.id });
    const [id] = await v.sembrarVentas(E.tenantId, c.id, [factura(20)], { usuarioId: E.titular.id, origen: "manual" });
    const r = await editar(contador, c.id, id!, { datosOficiales: { nombreContraparte: NOMBRE } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await columnas(id!)).toMatchObject({ nombre_contraparte: NOMBRE });
  });
});
