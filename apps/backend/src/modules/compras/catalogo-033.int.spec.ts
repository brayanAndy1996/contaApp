/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 033 (T5, rojo): el catálogo global de proveedores en las compras del estudio, por HTTP (D-2, D-6, D-7, D-8; CA-2, CA-3, CA-5 de punta a
// punta, CA-7, CA-8). Contrato (plan 033; rutas del catálogo en `test/soporte-catalogo-033.ts`):
//  - D-6 · la marca vigente (`activa`, `emisor_isc`/`emisor_icbper`) rige desde la siguiente evaluación: subir el XML (acciones, previo, aceptar) la
//    lee con `leerMarcasProveedores` dentro de `withTenant()`. Un proveedor marcado con IGV ≠ 0 que cuadra y XML con ISC da R-ISC (mover del único
//    destino con BI al ISC, respaldado: sin confirmación); marcado ICBPER con XML con ICBPER da R-ICB (mover de `otrosTributos` a ICBPER).
//    Aceptar lo guardado sin marca vigente = 409 `revisar_de_nuevo` sin escribir nada (021 H-T25-1). El estudio solo ve el hallazgo, nunca el
//    catálogo (razón social, nota, conteos).
//  - D-7 · aceptar un `mover` de R-ISC/R-ICB (individual o masivo) de un proveedor RUC 20 con el aporte del estudio encendido inserta UNA fila
//    en `correccion_confirmacion` (única por compra y señal; deshacer y re-aceptar no duplica); RUC 10 o aporte apagado: ninguna. La app no la
//    lee: aquí se lee con la conexión de migraciones.
//  - CA-5 (HTTP) · `GET /plataforma/catalogo/senales` solo devuelve celdas con n >= 3 estudios con plan pagado y aporte encendido.
//  - D-8 · ni los logs ni las respuestas del estudio llevan RUC del catálogo, razón social, nota, montos ni conteos.
// Rojo: las rutas `/plataforma/catalogo*` aún no existen (T12: 404) y la tabla `correccion_confirmacion` tampoco (T9).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirBancoReglas,
  base,
  hallazgoIscSinXml,
  hallazgoIscXml,
  montos,
  PERIODO,
  RUTA_MOTOR,
  type Actor,
  type BancoReglas,
  type Estudio,
} from "../../../test/soporte-reglas.js";
import { capturarLogs } from "../../../test/soporte.js";
import {
  abrirLimpieza,
  CANARIO_NOTA,
  CANARIO_RAZON,
  ISC_XML,
  RUTA_CATALOGO,
  RUTA_SENALES,
  rutaCatalogoHistorial,
  rutaCatalogoRuc,
  xmlIcbper,
  xmlIsc,
  type LimpiezaCatalogo,
} from "../../../test/soporte-catalogo-033.js";
import { bytes, cambiar, pedirXml, prepararStorage, type StoragePrueba } from "../../../test/soporte-xml.js";
import type { SuperAdmin } from "../../../test/soporte-planes.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let st: StoragePrueba;
let v: BancoReglas;
let L: LimpiezaCatalogo;
let admin: SuperAdmin;
let E: Estudio; // su propio estudio: encender y apagar reglas o el aporte no afecta a otras pruebas
let contador: Actor;
let adminEstudio: Actor;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoReglas();
  L = abrirLimpieza();
  admin = await v.b.c.p.superAdmin();
  E = await v.estudio();
  L.tenant(E.tenantId);
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
  adminEstudio = await v.b.c.p.b.miembro(E.tenantId, "admin");
});
afterAll(async () => {
  await L?.limpiar(); // antes de cerrar el banco: las confirmaciones y el catálogo son de solo inserción
  await L?.cerrar();
  await v?.cerrar();
  st?.restaurar();
});

type Cliente = { id: string; ruc: string };
type Escenario = { c: Cliente; id: string; ruc: string; numero: string; tipo: "isc" | "icbper"; actor: Actor; tenantId: string };

// --- Catálogo (como el super-admin) ----------------------------------------------------------------------------------------------------
const plat = (metodo: "GET" | "POST" | "PUT", ruta: string, cuerpo?: unknown) => v.b.c.p.como(admin, metodo, ruta, cuerpo);
async function marcar(ruc: string, o: { isc?: boolean; icbper?: boolean; razonSocial?: string | null; nota?: string | null } = {}) {
  const r = await plat("POST", RUTA_CATALOGO, {
    ruc,
    razonSocial: o.razonSocial === undefined ? "Proveedor Sintético SAC" : o.razonSocial,
    emisorIsc: o.isc ?? false,
    emisorIcbper: o.icbper ?? false,
    nota: o.nota === undefined ? null : o.nota,
  });
  expect(r.status, r.text).toBe(201);
  return r.body as { ruc: string; version: number };
}
async function cambiarMarca(ruc: string, version: number, o: { isc: boolean; icbper: boolean; activa: boolean }) {
  const r = await plat("PUT", rutaCatalogoRuc(ruc), { razonSocial: "Proveedor Sintético SAC", emisorIsc: o.isc, emisorIcbper: o.icbper, nota: null, activa: o.activa, version });
  expect(r.status, r.text).toBe(200);
  return r.body as { version: number };
}

// --- Compras del estudio ---------------------------------------------------------------------------------------------------------------
const aceptar = (a: Actor, c: Cliente, id: string, cuerpo: unknown) => v.llamar(a, "POST", `${base(c.id)}/${id}/sugerencias/aceptar`, cuerpo);
const masiva = (a: Actor, c: Cliente, cuerpo: unknown) => v.llamar(a, "POST", `${base(c.id)}/masivas/aceptar`, cuerpo);
const detalle = (a: Actor, c: Cliente, id: string) => v.llamar(a, "GET", `${base(c.id)}/${id}/detalle`);
const previo = (a: Actor, c: Cliente) => v.llamar(a, "GET", `/clientes/${c.id}/periodos/${PERIODO}/compras/archivos/previo`);
const subir = (a: Actor, c: Cliente, id: string, xml: string) => pedirXml(v, a, "POST", `${base(c.id)}/${id}/xml`, bytes(xml));
const hallazgo = async (a: Actor, c: Cliente, id: string, regla: string) => {
  const g = await detalle(a, c, id);
  expect(g.status, g.text).toBe(200);
  return (g.body.hallazgos as any[]).find((h) => h.regla === regla);
};
const confirmaciones = (clienteId: string) =>
  L.sqlONada("select tenant_id, cliente_id, compra_id, ruc_proveedor, senal from correccion_confirmacion where cliente_id = $1 order by creada_en, id", [clienteId]);

/**
 * Compra del fixture F001-3064 (fecha 2026-10-08) de un proveedor RUC 20 nuevo y su XML sintético, sin subirlo todavía.
 * `isc`: BI DG 100.00 + IGV 18.00 = 118.00 y el XML trae ISC 23.47; `icbper`: además 1.50 en otros tributos (o ya en ICBPER con
 * `icbperEnColumna`) y el XML trae ICBPER 1.50.
 */
async function escenario(tipo: "isc" | "icbper", o: { estudio?: Estudio; actor?: Actor; ruc?: string; cliente?: Cliente; numero?: string; icbperEnColumna?: boolean } = {}): Promise<Escenario> {
  const estudio = o.estudio ?? E;
  const actor = o.actor ?? contador;
  const c = o.cliente ?? ((await v.cliente(estudio, { responsable: actor.id })) as Cliente);
  const ruc = o.ruc ?? L.ruc();
  const numero = o.numero ?? "3064";
  const m =
    tipo === "isc"
      ? { biDg: "100.00", igvDg: "18.00", total: "118.00" }
      : o.icbperEnColumna === true
        ? { biDg: "100.00", igvDg: "18.00", icbper: "1.50", total: "119.50" }
        : { biDg: "100.00", igvDg: "18.00", otrosTributos: "1.50", total: "119.50" };
  const id = await v.sembrarCompra(estudio.tenantId, c.id, { serie: "F001", numero, doc: ruc, fecha: "2026-10-08", montos: m, usuarioId: estudio.titular.id });
  return { c, id, ruc, numero, tipo, actor, tenantId: estudio.tenantId };
}
const xmlDe = (e: Escenario): string => {
  const x = e.tipo === "isc" ? xmlIsc(e.c.ruc, e.ruc) : xmlIcbper(e.c.ruc, e.ruc);
  return e.numero === "3064" ? x : cambiar(x, "F001-3064", `F001-${e.numero}`);
};
async function subirXml(e: Escenario): Promise<void> {
  const r = await subir(e.actor, e.c, e.id, xmlDe(e));
  expect(r.status, r.texto).toBe(200);
}
const aceptarR = (e: Escenario, regla: "R-ISC" | "R-ICB", versionBase = 1) => aceptar(e.actor, e.c, e.id, { versionBase, regla, confirmar: true });

/** San Juan sin XML y con IGV 0.00 (BI 770.00): R-ISC no depende de la marca (control de 011) y trae su hallazgo guardado. */
async function sanJuanSinXml(c: Cliente, ruc: string, numero: string, estudio: Estudio = E): Promise<string> {
  return v.sembrarCompra(estudio.tenantId, c.id, {
    serie: "F033",
    numero,
    doc: ruc,
    montos: { biDg: "770.00", total: "770.00" },
    usuarioId: estudio.titular.id,
    hallazgos: [hallazgoIscSinXml(montos({ biDg: "770.00" }))],
  });
}

describe("CA-3 (D-6) · San Juan ISC marcado: el hallazgo en aceptar y previo, con la marca vigente", () => {
  it("sin marca, el XML con ISC no da R-ISC; con la marca puesta antes de subir, sí: mover 23.47 de BI DG al ISC, sin confirmación (y aceptar lo aplica)", async () => {
    const sin = await escenario("isc");
    await subirXml(sin);
    expect(await hallazgo(sin.actor, sin.c, sin.id, "R-ISC"), "control: sin marca no hay R-ISC").toBeUndefined();

    const e = await escenario("isc");
    await marcar(e.ruc, { isc: true });
    await subirXml(e);
    const h = await hallazgo(e.actor, e.c, e.id, "R-ISC");
    expect(h, "con la marca vigente la evaluación da R-ISC").toBeDefined();
    expect(h).toMatchObject({ requiereConfirmacion: false, sugerencia: { tipo: "mover", origen: "biDg", destino: "isc", monto: ISC_XML } });

    const r = await aceptarR(e, "R-ISC");
    expect(r.status, r.text).toBe(200);
    expect(r.body.fila.montos).toMatchObject({ biDg: "76.53", igvDg: "18.00", isc: ISC_XML, total: "118.00" });
    expect(r.body.fila.hallazgos.map((x: any) => x.regla)).not.toContain("R-ISC");
    expect((await v.versiones(e.id)).at(-1)!).toMatchObject({ n: 2, accion: "sugerencia", biDg: "76.53", isc: ISC_XML });
  });

  it("la marca rige desde la siguiente evaluación y no cambia lo guardado: un XML evaluado antes de marcar sigue sin R-ISC", async () => {
    const e = await escenario("isc");
    await subirXml(e); // evaluado sin marca
    await marcar(e.ruc, { isc: true });
    expect(await hallazgo(e.actor, e.c, e.id, "R-ISC")).toBeUndefined();
  });

  it("previo: con la marca vigente el aviso R-ISC del comprobante aparece; con la marca desactivada, la siguiente lectura ya no lo da", async () => {
    const e = await escenario("isc");
    const fila = await marcar(e.ruc, { isc: true });
    await subirXml(e);
    const con = await previo(e.actor, e.c);
    expect(con.status, con.text).toBe(200);
    expect((con.body.avisos as any[]).filter((a) => a.codigo === "R-ISC"), "previo con marca").toHaveLength(1);
    await cambiarMarca(e.ruc, fila.version, { isc: true, icbper: false, activa: false });
    const sin = await previo(e.actor, e.c);
    expect(sin.status, sin.text).toBe(200);
    expect((sin.body.avisos as any[]).filter((a) => a.codigo === "R-ISC"), "previo sin marca vigente").toHaveLength(0);
  });

  it.each([
    ["la marca se desactiva (activa = false)", (ruc: string, version: number) => cambiarMarca(ruc, version, { isc: true, icbper: false, activa: false })],
    ["se le quita la marca ISC (queda solo ICBPER)", (ruc: string, version: number) => cambiarMarca(ruc, version, { isc: false, icbper: true, activa: true })],
  ])("lo guardado con la marca es «revisar de nuevo» al aceptar cuando %s: 409 sin escribir nada ni confirmar", async (_n, quitar) => {
    const e = await escenario("isc");
    const fila = await marcar(e.ruc, { isc: true });
    await subirXml(e);
    expect(await hallazgo(e.actor, e.c, e.id, "R-ISC"), "guardado con la marca").toBeDefined();
    await quitar(e.ruc, fila.version);
    const antes = await v.foto(e.c.id);
    const r = await aceptarR(e, "R-ISC");
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "revisar_de_nuevo" });
    expect(await v.foto(e.c.id)).toEqual(antes);
    expect(await confirmaciones(e.c.id)).toEqual([]);
    expect((await hallazgo(e.actor, e.c, e.id, "R-ISC")), "lo guardado no se borra").toBeDefined();
  });

  it("la marca de otro RUC, una marca solo ICBPER o una marca inactiva no hacen R-ISC en este proveedor", async () => {
    const e = await escenario("isc");
    await marcar(L.ruc(), { isc: true }); // otro proveedor
    await marcar(e.ruc, { icbper: true }); // este, pero no de ISC
    await subirXml(e);
    expect(await hallazgo(e.actor, e.c, e.id, "R-ISC")).toBeUndefined();

    const f = await escenario("isc");
    const fila = await marcar(f.ruc, { isc: true });
    await cambiarMarca(f.ruc, fila.version, { isc: true, icbper: false, activa: false });
    await subirXml(f);
    expect(await hallazgo(f.actor, f.c, f.id, "R-ISC"), "marca inactiva: nada").toBeUndefined();
  });
});

describe("CA-2 (D-2, D-6) · R-ICB con la marca ICBPER, por HTTP", () => {
  it("marca ICBPER y XML con ICBPER 1.50 en otros tributos: R-ICB mover 1.50 de otrosTributos a ICBPER sin confirmación; aceptarla deja ICBPER 1.50 y no reaparece", async () => {
    const e = await escenario("icbper");
    await marcar(e.ruc, { icbper: true });
    await subirXml(e);
    const h = await hallazgo(e.actor, e.c, e.id, "R-ICB");
    expect(h, "R-ICB con la marca vigente").toBeDefined();
    expect(h).toMatchObject({ requiereConfirmacion: false, sugerencia: { tipo: "mover", origen: "otrosTributos", destino: "icbper", monto: "1.50" } });
    const r = await aceptarR(e, "R-ICB");
    expect(r.status, r.text).toBe(200);
    expect(r.body.fila.montos).toMatchObject({ icbper: "1.50", otrosTributos: "0.00", biDg: "100.00", igvDg: "18.00", total: "119.50" });
    expect(await hallazgo(e.actor, e.c, e.id, "R-ICB"), "aceptada no reaparece").toBeUndefined();
    expect((await confirmaciones(e.c.id)).map((f) => f.senal)).toEqual(["R-ICB"]);
  });

  it("con XML que respalda, R-ICB no depende de la marca: sin marca ICBPER dispara si hay diferencia y no dispara si el ICBPER ya está en su columna (D-2)", async () => {
    // Control: el ICBPER del XML (1.50) ya está en la columna ICBPER de la fila, dif = 0 ⇒ sin hallazgo, con o sin marca.
    const ok = await escenario("icbper", { icbperEnColumna: true });
    await subirXml(ok);
    expect(await hallazgo(ok.actor, ok.c, ok.id, "R-ICB"), "sin diferencia: nada").toBeUndefined();
    // Con diferencia (1.50 en otros tributos) y sin marca ICBPER (la marca es de otro tributo: ISC): dispara igual por el XML.
    const e = await escenario("icbper");
    await marcar(e.ruc, { isc: true });
    await subirXml(e);
    const h = await hallazgo(e.actor, e.c, e.id, "R-ICB");
    expect(h, "dif ≠ 0 dispara sin depender de la marca").toBeDefined();
    expect(h).toMatchObject({ requiereConfirmacion: false, sugerencia: { tipo: "mover", origen: "otrosTributos", destino: "icbper", monto: "1.50" } });
  });

  it("R-ICB apagada por el estudio no se evalúa; encendida, sí (interruptor de 021, reglas.gestionar)", async () => {
    const apagar = (activa: boolean) => v.http(adminEstudio, "PUT", `${RUTA_MOTOR}/R-ICB`, { activa });
    const e = await escenario("icbper");
    await marcar(e.ruc, { icbper: true });
    expect((await apagar(false)).status).toBe(200);
    try {
      await subirXml(e);
      expect(await hallazgo(e.actor, e.c, e.id, "R-ICB"), "apagada").toBeUndefined();
    } finally {
      expect((await apagar(true)).status).toBe(200);
    }
    const f = await escenario("icbper", { ruc: e.ruc });
    await subirXml(f);
    expect(await hallazgo(f.actor, f.c, f.id, "R-ICB"), "encendida").toBeDefined();
  });
});

describe("CA-7 (D-7) · la corrección aceptada deja su confirmación", () => {
  it("aceptar R-ISC de un RUC 20 → 1 fila (compra, cliente y señal; sin montos); deshacer y re-aceptar: sigue 1", async () => {
    const c = (await v.cliente(E, { responsable: contador.id })) as Cliente;
    const ruc = L.ruc();
    const id = await sanJuanSinXml(c, ruc, "1");
    expect(await confirmaciones(c.id)).toEqual([]);
    const a = await aceptar(contador, c, id, { versionBase: 1, regla: "R-ISC", confirmar: true });
    expect(a.status, a.text).toBe(200);
    const filas = await confirmaciones(c.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toEqual({ tenant_id: E.tenantId, cliente_id: c.id, compra_id: id, ruc_proveedor: ruc, senal: "R-ISC" });

    const d = await v.llamar(contador, "POST", `${base(c.id)}/deshacer`);
    expect(d.status, d.text).toBe(200);
    const otra = await aceptar(contador, c, id, { versionBase: 3, regla: "R-ISC", confirmar: true });
    expect(otra.status, otra.text).toBe(200);
    expect(await confirmaciones(c.id), "única por compra y señal").toHaveLength(1);
  });

  it("un proveedor RUC 10 acepta (200) pero no deja confirmación; el RUC 20 del mismo cliente sí", async () => {
    const c = (await v.cliente(E, { responsable: contador.id })) as Cliente;
    const ruc20 = L.ruc();
    const id20 = await sanJuanSinXml(c, ruc20, "1");
    const id10 = await sanJuanSinXml(c, "10456789012", "2");
    expect((await aceptar(contador, c, id10, { versionBase: 1, regla: "R-ISC", confirmar: true })).status).toBe(200);
    expect((await aceptar(contador, c, id20, { versionBase: 1, regla: "R-ISC", confirmar: true })).status).toBe(200);
    const filas = await confirmaciones(c.id);
    expect(filas.map((f) => f.compra_id)).toEqual([id20]);
    expect(filas[0].ruc_proveedor).toBe(ruc20);
  });

  it("con el aporte del estudio apagado no se confirma nada nuevo (y lo previo no se borra); encendido otra vez, vuelve a confirmar", async () => {
    const c = (await v.cliente(E, { responsable: contador.id })) as Cliente;
    const [a, b, d] = [await sanJuanSinXml(c, L.ruc(), "1"), await sanJuanSinXml(c, L.ruc(), "2"), await sanJuanSinXml(c, L.ruc(), "3")];
    expect((await aceptar(contador, c, a, { versionBase: 1, regla: "R-ISC", confirmar: true })).status).toBe(200);
    expect((await confirmaciones(c.id)).map((f) => f.compra_id), "encendido").toEqual([a]);
    await v.fijarAporteBd(E.tenantId, false);
    try {
      const r = await aceptar(contador, c, b, { versionBase: 1, regla: "R-ISC", confirmar: true });
      expect(r.status, r.text).toBe(200);
      expect((await confirmaciones(c.id)).map((f) => f.compra_id), "apagado: nada nuevo, lo previo se queda (P-5)").toEqual([a]);
    } finally {
      await v.fijarAporteBd(E.tenantId, true);
    }
    expect((await aceptar(contador, c, d, { versionBase: 1, regla: "R-ISC", confirmar: true })).status).toBe(200);
    expect((await confirmaciones(c.id)).map((f) => f.compra_id).sort()).toEqual([a, d].sort());
  });

  it("masiva: una fila por compra de RUC 20 (la de RUC 10 no deja ninguna); repetir la masiva sobre lo ya aceptado no duplica", async () => {
    const c = (await v.cliente(E, { responsable: contador.id })) as Cliente;
    const sembrar = (ruc: string, numero: string) =>
      v.sembrarCompra(E.tenantId, c.id, {
        serie: "F034",
        numero,
        doc: ruc,
        montos: { biDg: "500.00", total: "500.00" },
        usuarioId: E.titular.id,
        hallazgos: [hallazgoIscXml(montos({ biDg: "500.00" }), "500.00")],
      });
    const ids20 = [await sembrar(L.ruc(), "1"), await sembrar(L.ruc(), "2")];
    const id10 = await sembrar("10456789013", "3");
    const items = [...ids20, id10].map((compraId) => ({ compraId, versionBase: 1 }));
    const r = await masiva(contador, c, { items, regla: "R-ISC" });
    expect(r.status, r.text).toBe(200);
    expect(r.body).toMatchObject({ aplicadas: 3, rechazadas: [] });
    const filas = await confirmaciones(c.id);
    expect(filas.map((f) => f.compra_id).sort()).toEqual([...ids20].sort());
    expect(filas.every((f) => f.senal === "R-ISC" && f.cliente_id === c.id)).toBe(true);
    const otra = await masiva(contador, c, { items, regla: "R-ISC" });
    expect(otra.status, otra.text).toBe(200);
    expect(await confirmaciones(c.id), "ya aceptadas: sin duplicados").toHaveLength(2);
  });

  it("una aceptación rechazada (versión vieja, 409) no confirma nada; la válida del mismo cliente sí", async () => {
    const c = (await v.cliente(E, { responsable: contador.id })) as Cliente;
    const buena = await sanJuanSinXml(c, L.ruc(), "1");
    const mala = await sanJuanSinXml(c, L.ruc(), "2");
    expect((await aceptar(contador, c, buena, { versionBase: 1, regla: "R-ISC", confirmar: true })).status).toBe(200);
    expect((await confirmaciones(c.id)).map((f) => f.compra_id), "control: la válida confirma").toEqual([buena]);
    const r = await aceptar(contador, c, mala, { versionBase: 7, regla: "R-ISC", confirmar: true });
    expect(r.status, r.text).toBe(409);
    expect((await confirmaciones(c.id)).map((f) => f.compra_id)).toEqual([buena]);
  });
});

describe("CA-5 (D-4) · las señales con n >= 3 estudios, de punta a punta", () => {
  it("2 estudios no bastan; el tercero hace n = 3 (R-ISC); apagar el aporte de uno lo retira; encenderlo lo devuelve; respuesta solo con RUC, señal y n", async () => {
    const plan = await v.b.c.p.plan({ precioMensual: "50.00" });
    const ruc = L.ruc();
    await marcar(ruc, { isc: true });
    const estudios: Estudio[] = [];
    const celdas = async (): Promise<any[]> => {
      const r = await plat("GET", RUTA_SENALES);
      expect(r.status, r.text).toBe(200);
      for (const t of [...estudios.map((x) => x.tenantId), E.tenantId]) expect(r.text).not.toContain(t);
      return (r.body.senales as any[]).filter((s) => s.ruc === ruc);
    };
    const aportar = async () => {
      const t = await v.estudio();
      L.tenant(t.tenantId);
      await v.b.c.p.fijarPlan(t.tenantId, plan, { estado: "activa" });
      const actor = await v.b.c.p.b.miembro(t.tenantId, "contador");
      const e = await escenario("isc", { estudio: t, actor, ruc });
      await subirXml(e);
      const r = await aceptarR(e, "R-ISC");
      expect(r.status, r.text).toBe(200);
      estudios.push(t);
    };
    await aportar();
    await aportar();
    expect(await celdas(), "2 estudios: celda oculta").toEqual([]);
    await aportar();
    expect(await celdas(), "3 estudios").toEqual([{ ruc, senal: "R-ISC", n: 3 }]);
    await v.fijarAporteBd(estudios[0]!.tenantId, false);
    expect(await celdas(), "aporte apagado (también lo previo)").toEqual([]);
    await v.fijarAporteBd(estudios[0]!.tenantId, true);
    expect(await celdas(), "aporte encendido otra vez").toEqual([{ ruc, senal: "R-ISC", n: 3 }]);
  });
});

describe("CA-8 (D-8) · logs y respuestas del estudio limpios", () => {
  it("crear la marca, descargar el XML, aceptar, previo, señales e historial no dejan RUC, razón social, nota ni montos del catálogo en los logs", async () => {
    const e = await escenario("isc");
    const { resultado, logs } = await capturarLogs(async () => {
      const m = await marcar(e.ruc, { isc: true, razonSocial: CANARIO_RAZON, nota: CANARIO_NOTA });
      const s = await subir(e.actor, e.c, e.id, xmlDe(e));
      const d = await detalle(e.actor, e.c, e.id);
      const p = await previo(e.actor, e.c);
      const a = await aceptarR(e, "R-ISC");
      const ed = await plat("PUT", rutaCatalogoRuc(e.ruc), { razonSocial: CANARIO_RAZON, emisorIsc: true, emisorIcbper: false, nota: CANARIO_NOTA, activa: true, version: m.version });
      const l = await plat("GET", `${RUTA_CATALOGO}?busqueda=${encodeURIComponent(e.ruc)}`);
      const h = await plat("GET", rutaCatalogoHistorial(e.ruc));
      const g = await plat("GET", RUTA_SENALES);
      return { s, d, p, a, ed, l, h, g };
    });
    expect(resultado.s.status, resultado.s.texto).toBe(200);
    expect(resultado.a.status, resultado.a.text).toBe(200);
    expect(resultado.ed.status, resultado.ed.text).toBe(200);
    expect(resultado.l.status, resultado.l.text).toBe(200);
    expect(resultado.h.status, resultado.h.text).toBe(200);
    expect(resultado.g.status, resultado.g.text).toBe(200);
    for (const secreto of [e.ruc, CANARIO_RAZON, CANARIO_NOTA, ISC_XML, "41.47"]) expect(logs, `logs con ${secreto}`).not.toContain(secreto);
    // El estudio solo ve el hallazgo: ni razón social ni nota del catálogo salen en sus respuestas (P-3).
    for (const r of [resultado.d, resultado.p, resultado.a]) {
      expect(r.text).not.toContain(CANARIO_RAZON);
      expect(r.text).not.toContain(CANARIO_NOTA);
    }
  });
});
