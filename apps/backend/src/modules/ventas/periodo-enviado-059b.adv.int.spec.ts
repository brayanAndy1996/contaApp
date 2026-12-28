// Spec 059b · segunda ronda adversarial (adversario), por HTTP: ventas `enviado` con compras abiertas, reabrir → corregir → generar, y el aviso
// `venta_en_negativo` (P-10) en la vista de cada tipo de comprobante. Datos inventados.
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { abrirArchivos, prepararStorage, rutaArchivos, type SoporteArchivos, type StoragePrueba } from "../../../test/soporte-archivos.js";
import { abrirBancoCompras, PERIODO, type Actor, type BancoCompras, type Estudio } from "../../../test/soporte-compras.js";
import { componentes, rutaCorregir, rutaVistaCorregir, sembrarConNombre } from "../../../test/soporte-correccion.js";
import { base, fila } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let st: StoragePrueba;
let v: BancoCompras;
let A: SoporteArchivos;
let E: Estudio;
let contador: Actor;
beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
  A = await abrirArchivos(v);
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await A?.cerrar();
  await v?.cerrar();
  st?.restaurar();
});

const post = (ruta: string, cuerpo: unknown) => v.llamar(contador, "POST", ruta, cuerpo);

it("ventas `enviado` y compras abiertas: solo se cierra ventas; reabrir pide confirmación y entonces se corrige y se genera otra vez", async () => {
  const c = await v.cliente(E, { responsable: contador.id });
  const [id] = (await sembrarConNombre(v, E.tenantId, c.id, [fila("B001", 1), fila("B001", 2)], { usuarioId: E.titular.id })) as [string, string];
  await A.sembrarVersion({ tenantId: E.tenantId, clienteId: c.id, usuarioId: contador.id, libro: "ventas", periodo: PERIODO }, st);
  await A.estadoVentas(E.tenantId, c.id, PERIODO, "enviado", contador.id);
  const previo = async (libro: "compras" | "ventas") => (await v.llamar(contador, "GET", `${rutaArchivos(c.id, PERIODO, libro)}/previo`)).body;
  const corregir = () => post(rutaCorregir(c.id, id), { versionBase: 1, montos: componentes({ baseGravada: "200.00", igv: "36.00" }) });
  const reabrir = (cuerpo: object) => post(`${base(c.id)}/estado/reabrir`, cuerpo);

  expect(await previo("ventas")).toMatchObject({ generable: false, motivo: "periodo_generado", reabiertoTrasUltima: false });
  expect(await previo("compras")).toMatchObject({ generable: true, motivo: null, estado: { estado: "abierto" } });
  expect((await corregir()).body).toEqual({ codigo: "periodo_generado" });
  const sinConfirmar = await reabrir({ estadoVisto: "enviado" });
  expect(sinConfirmar.status, sinConfirmar.text).toBeGreaterThanOrEqual(400);
  expect((await corregir()).status).toBe(409);

  const abierto = await reabrir({ estadoVisto: "enviado", confirmarEnviado: true });
  expect(abierto.status, abierto.text).toBe(200);
  expect(await previo("ventas")).toMatchObject({ generable: true, reabiertoTrasUltima: true, resumen: { modificadas: 0 } });
  const r = await corregir();
  expect(r.status, r.text).toBe(200);
  const listo = await previo("ventas");
  expect(listo).toMatchObject({ generable: true, reabiertoTrasUltima: true, resumen: { modificadas: 1, impactoIgv: { total: "18.00" } } });
  // `revisado` después de reabrir no cierra.
  expect((await post(`${base(c.id)}/estado/revisar`, {})).status).toBe(200);
  const revisado = await previo("ventas");
  expect(revisado).toMatchObject({ generable: true, motivo: null, reabiertoTrasUltima: true });
  const g = await post(rutaArchivos(c.id, PERIODO, "ventas"), { estadoVisto: "revisado", huella: revisado.huella });
  expect(g.status, g.text).toBe(202);
});

it("P-10 en la vista: avisa por comprobante, no por venta anterior; la nota de crédito no; el aviso no impide guardar ni generar", async () => {
  const c = await v.cliente(E, { responsable: contador.id });
  const conRuc = { tipoDocContraparte: "6", docContraparte: "20700000011" };
  const menos = { baseGravada: "-100.00", igv: "-18.00", total: "-118.00" };
  const [f, nd, nc, negativa] = (await sembrarConNombre(
    v,
    E.tenantId,
    c.id,
    [
      fila("F001", 1, { tipo: "01", ...conRuc }),
      fila("FD01", 1, { tipo: "08", ...conRuc }),
      fila("FC01", 1, { tipo: "07", ...conRuc, ...menos }),
      fila("F001", 2, { tipo: "01", ...conRuc, ...menos }), // el SIRE ya la trae en negativo
    ],
    { usuarioId: E.titular.id },
  )) as [string, string, string, string];
  await v.b.sql("update venta set mod_fecha = '2026-10-01', mod_tipo = '01', mod_serie = 'F001', mod_numero = '1' where cliente_id = $1 and tipo in ('07', '08')", [c.id]);
  const avisos = async (id: string, m: Parameters<typeof componentes>[0]) => {
    const r = await post(rutaVistaCorregir(c.id, id), { montos: componentes(m) });
    expect(r.status, r.text).toBe(200);
    return r.body.avisos;
  };
  const negativo = { baseGravada: "-500.00", igv: "-90.00" };
  const positivo = { baseGravada: "500.00", igv: "90.00" };
  expect([await avisos(f, negativo), await avisos(nd, negativo), await avisos(nc, negativo)]).toEqual([["venta_en_negativo"], ["venta_en_negativo"], []]);
  expect([await avisos(f, positivo), await avisos(nd, positivo), await avisos(nc, positivo)]).toEqual([[], [], ["nota_en_positivo"]]);
  expect(await avisos(negativa, positivo)).toEqual([]);
  // Suma positiva con un descuento escondido: avisa; y −0.00 no.
  expect([await avisos(f, { ...positivo, otros: "-0.01" }), await avisos(f, { ...positivo, otros: "-0.00" })]).toEqual([["venta_en_negativo"], []]);
  const r = await post(rutaCorregir(c.id, f), { versionBase: 1, montos: componentes(negativo) });
  expect([r.status, r.body.total]).toEqual([200, "-590.00"]);
  expect((await v.llamar(contador, "GET", `${rutaArchivos(c.id, PERIODO, "ventas")}/previo`)).body).toMatchObject({ generable: true, errores: [] });
});
