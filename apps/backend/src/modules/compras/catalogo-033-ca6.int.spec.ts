// Spec 033 (T20) · CA-6, parte HTTP del estudio: el catálogo y los conteos no aparecen en NINGUNA respuesta de estudio (P-3, D-8).
// Con una celda n = 3 vigente para un RUC marcado con razón social y nota canarios, las lecturas y escrituras del estudio (listado,
// resumen, detalle, previo, reglas del motor, interruptor del aporte, reglas del cliente y aceptar) no traen la razón social, la nota,
// las marcas del catálogo, la señal ni el conteo; y las rutas del catálogo son 403 para el estudio, con el mismo cuerpo sin datos.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoReglas, base, PERIODO, RUTA_MOTOR, rutaReglas, type Actor, type BancoReglas, type Estudio } from "../../../test/soporte-reglas.js";
import {
  abrirLimpieza,
  CANARIO_NOTA,
  CANARIO_RAZON,
  RUTA_CATALOGO,
  RUTA_SENALES,
  rutaCatalogoHistorial,
  rutaCatalogoRuc,
  xmlIsc,
  type LimpiezaCatalogo,
} from "../../../test/soporte-catalogo-033.js";
import { bytes, pedirXml, prepararStorage, type StoragePrueba } from "../../../test/soporte-xml.js";
import type { SuperAdmin } from "../../../test/soporte-planes.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let st: StoragePrueba;
let v: BancoReglas;
let L: LimpiezaCatalogo;
let admin: SuperAdmin;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoReglas();
  L = abrirLimpieza();
  admin = await v.b.c.p.superAdmin();
});
afterAll(async () => {
  await L?.limpiar();
  await L?.cerrar();
  await v?.cerrar();
  st?.restaurar();
});

type Cliente = { id: string; ruc: string };

/** Busca recursivamente claves o valores que solo el catálogo o las señales del super-admin pueden traer. */
function delatores(valor: unknown, ruta = "$"): string[] {
  if (valor === null || typeof valor !== "object") return [];
  const claves = ["senal", "senales", "emisorIsc", "emisorIcbper", "emisor_isc", "emisor_icbper", "proveedorGlobal", "proveedor_global"];
  const halladas: string[] = [];
  for (const [k, x] of Object.entries(valor as Record<string, unknown>)) {
    if (claves.includes(k)) halladas.push(`${ruta}.${k}`);
    halladas.push(...delatores(x, `${ruta}.${k}`));
  }
  return halladas;
}

describe("CA-6 · el estudio no ve el catálogo ni los conteos", () => {
  it("con una celda n = 3 vigente: ninguna respuesta de estudio trae razón social, nota, marcas, señal ni conteo, y el catálogo le da 403", async () => {
    const plan = await v.b.c.p.plan({ precioMensual: "50.00" });
    const ruc = L.ruc();
    const alta = await v.b.c.p.como(admin, "POST", RUTA_CATALOGO, { ruc, razonSocial: CANARIO_RAZON, emisorIsc: true, emisorIcbper: false, nota: CANARIO_NOTA });
    expect(alta.status, alta.text).toBe(201);

    const estudios: { t: Estudio; actor: Actor; admin: Actor; c: Cliente; id: string }[] = [];
    for (let i = 0; i < 3; i++) {
      const t = await v.estudio();
      L.tenant(t.tenantId);
      await v.b.c.p.fijarPlan(t.tenantId, plan, { estado: "activa" });
      const actor = await v.b.c.p.b.miembro(t.tenantId, "contador");
      const adminEstudio = await v.b.c.p.b.miembro(t.tenantId, "admin");
      const c = (await v.cliente(t, { responsable: actor.id })) as Cliente;
      const id = await v.sembrarCompra(t.tenantId, c.id, {
        serie: "F001",
        numero: "3064",
        doc: ruc,
        fecha: "2026-10-08",
        montos: { biDg: "100.00", igvDg: "18.00", total: "118.00" },
        usuarioId: t.titular.id,
      });
      const subida = await pedirXml(v, actor, "POST", `${base(c.id)}/${id}/xml`, bytes(xmlIsc(c.ruc, ruc)));
      expect(subida.status, subida.texto).toBe(200);
      const aceptada = await v.llamar(actor, "POST", `${base(c.id)}/${id}/sugerencias/aceptar`, { versionBase: 1, regla: "R-ISC", confirmar: true });
      expect(aceptada.status, aceptada.text).toBe(200);
      estudios.push({ t, actor, admin: adminEstudio, c, id });
    }

    // Premisa (la prueba no es vacua): el super-admin ve la celda con n = 3 y el catálogo con sus canarios.
    const celdas = await v.b.c.p.como(admin, "GET", RUTA_SENALES);
    expect(celdas.status, celdas.text).toBe(200);
    expect((celdas.body.senales as { ruc: string; senal: string; n: number }[]).filter((s) => s.ruc === ruc)).toEqual([{ ruc, senal: "R-ISC", n: 3 }]);
    const lista = await v.b.c.p.como(admin, "GET", `${RUTA_CATALOGO}?busqueda=${ruc}`);
    expect(lista.text).toContain(CANARIO_RAZON);

    // Lo que el estudio puede leer o escribir alrededor de lo aportado.
    const { actor, admin: dueno, c, id } = estudios[0]!;
    const respuestas = [
      ["listado de compras", await v.llamar(actor, "GET", base(c.id))],
      ["resumen", await v.llamar(actor, "GET", `${base(c.id)}/resumen`)],
      ["una compra", await v.llamar(actor, "GET", `${base(c.id)}/${id}`)],
      ["detalle", await v.llamar(actor, "GET", `${base(c.id)}/${id}/detalle`)],
      ["previo del archivo", await v.llamar(actor, "GET", `/clientes/${c.id}/periodos/${PERIODO}/compras/archivos/previo`)],
      ["reglas del motor", await v.http(dueno, "GET", RUTA_MOTOR)],
      ["interruptor del aporte", await v.http(dueno, "PUT", `${RUTA_MOTOR}/aporte`, { aportar: true })],
      ["reglas del cliente", await v.http(actor, "GET", rutaReglas(c.id))],
    ] as const;
    for (const [nombre, r] of respuestas) {
      expect(r.status, `${nombre}: ${r.text}`).toBe(200);
      for (const secreto of [CANARIO_RAZON, CANARIO_NOTA]) expect(r.text, `${nombre} trae ${secreto}`).not.toContain(secreto);
      expect(delatores(r.body), `${nombre}: claves del catálogo o de las señales`).toEqual([]);
    }

    // Las rutas del catálogo no son del estudio: 403 con el mismo cuerpo, sin RUC, razón social, nota ni conteo.
    const rutas = [
      ["GET", RUTA_CATALOGO],
      ["GET", RUTA_SENALES],
      ["GET", rutaCatalogoHistorial(ruc)],
      ["PUT", rutaCatalogoRuc(ruc)],
      ["POST", RUTA_CATALOGO],
    ] as const;
    for (const quien of [actor, dueno]) {
      for (const [metodo, ruta] of rutas) {
        const r = await v.http(quien, metodo, ruta, metodo === "GET" ? undefined : { ruc, razonSocial: "x", emisorIsc: true, emisorIcbper: false, nota: null, activa: true, version: 1 });
        expect(r.status, `${metodo} ${ruta}: ${r.text}`).toBe(403);
        for (const secreto of [ruc, CANARIO_RAZON, CANARIO_NOTA, '"n":3']) expect(r.text, `${metodo} ${ruta} trae ${secreto}`).not.toContain(secreto);
      }
    }
  });
});
