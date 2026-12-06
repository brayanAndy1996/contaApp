/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 043 (T4, rojo): el previo de 012b (`GET …/archivos/previo`) con el formato OFICIAL (CA-1, CA-6; D-2, D-7).
//
// CONTRATO que fija (T5, `previo.ts` y, donde arme una cabecera, `ventas/exclusion.service.ts`):
//  - La cabecera del previo lleva `razonSocialDeclarante` = razón social del cliente (como el worker); sin ella el formato oficial no
//    prevalida y NINGÚN periodo sería apto. La huella del previo sale del mismo armado que el del worker (si no, `resumen_cambiado`).
//  - El previo usa el oficial (D-1), `oficial: true` desde que el PVSIRE lo validó (T11, R-1): `formato.oficial = true` y la versión
//    sin `-candidato` (`anexo11-rs040-2022`); con `NODE_ENV=production` también es `generable`. La garantía de D-2/R-9 para un formato
//    `oficial: false` (el provisional) la fijan `previo.int.spec.ts` y `generar.int.spec.ts` con `REGISTRO_PROVISIONAL`.
//  - Un periodo sin operaciones ya no es el error `SIN_FILAS`: es `apto` y `generable`, sin errores, con `SIN_FILAS` como AVISO (sin
//    `filaId`) para que 012b muestre «Sin operaciones: se enviará un archivo vacío» (R-3, D-7).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCompras, PERIODO, type Actor, type BancoCompras, type Estudio, type OpcionesCompra } from "../../../test/soporte-compras.js";
import { abrirArchivos, cumple, rutaArchivos, type Libro, type SoporteArchivos } from "../../../test/soporte-archivos.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let v: BancoCompras;
let A: SoporteArchivos;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoCompras();
  A = await abrirArchivos(v);
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await A?.cerrar();
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };
/** San Juan (R-ISC aceptada) y la mixta 21.48 / 1.61 corregida (8.97 + 12.51): el fixture de 009 apto (como `previo.int.spec.ts`). */
const CORRECCIONES: Record<string, NonNullable<OpcionesCompra["versiones"]>> = {
  "F001-1040": [{ montos: { biDg: "0.00", isc: "770.00" }, accion: "sugerencia" }],
  "F001-2056": [{ montos: { biDg: "8.97", noGravado: "12.51" }, accion: "sugerencia" }],
};
const nuevoCliente = (): Promise<Cliente> => v.cliente(E, { responsable: contador.id });
const previo = (c: Cliente, libro: Libro) => v.llamar(contador, "GET", `${rutaArchivos(c.id, PERIODO, libro)}/previo`);

describe("CA-1 · el previo con el formato oficial (D-1, R-1)", () => {
  it("compras corregidas: apto y generable; el formato es el oficial (`oficial: true`, versión sin `-candidato`)", async () => {
    const c = await nuevoCliente();
    await v.sembrarFixture(E.tenantId, c.id, { usuarioId: E.titular.id, versiones: CORRECCIONES });
    const r = await previo(c, "compras");
    expect(r.status, r.text).toBe(200);
    expect(cumple("previoArchivoSchema", r.body), r.text).toBe(true);
    expect(r.body).toMatchObject({ apto: true, generable: true, motivo: null, errores: [] });
    expect(r.body.formato).toEqual({ id: "RCE-ANEXO11", version: "anexo11-rs040-2022", oficial: true });
    expect(r.body.formato.id).not.toMatch(/PROVISIONAL/i);
  });

  it("con NODE_ENV=production el oficial se puede generar: generable = true y sin motivo (T11, R-1)", async () => {
    const c = await nuevoCliente();
    await v.sembrarFixture(E.tenantId, c.id, { usuarioId: E.titular.id, versiones: CORRECCIONES });
    vi.stubEnv("NODE_ENV", "production");
    try {
      const r = await previo(c, "compras");
      expect(r.status, r.text).toBe(200);
      expect(r.body).toMatchObject({ apto: true, generable: true, motivo: null });
      expect(r.body.formato).toEqual({ id: "RCE-ANEXO11", version: "anexo11-rs040-2022", oficial: true });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("CA-6 · periodo sin operaciones: archivo vacío permitido (R-3, D-7)", () => {
  it.each(["compras", "ventas"] as const)("%s: apto y generable, sin errores, y `SIN_FILAS` solo como aviso sin fila", async (libro) => {
    const c = await nuevoCliente();
    const r = await previo(c, libro);
    expect(r.status, r.text).toBe(200);
    expect(cumple("previoArchivoSchema", r.body), r.text).toBe(true);
    expect(r.body).toMatchObject({ apto: true, generable: true, motivo: null, errores: [] });
    expect(r.body.avisos).toEqual([expect.objectContaining({ codigo: "SIN_FILAS", filaId: null })]);
    expect(r.body.resumen).toMatchObject({ modificadas: 0, excluidas: 0, agregadas: 0 });
  });

  it("con datos el aviso SIN_FILAS no aparece", async () => {
    const c = await nuevoCliente();
    await v.sembrarFixture(E.tenantId, c.id, { usuarioId: E.titular.id, versiones: CORRECCIONES });
    const r = await previo(c, "compras");
    expect((r.body.avisos as any[]).map((a) => a.codigo)).not.toContain("SIN_FILAS");
  });
});
