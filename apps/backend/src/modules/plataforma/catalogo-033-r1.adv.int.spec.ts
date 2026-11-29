// Spec 033 · T16 (ronda adversarial 1): rutas `/plataforma/catalogo*` por HTTP. «Puntos para el adversario»: escalada del super-admin
// sin factor (sesión `pendiente` de 029) y caracteres invisibles en razón social y nota (D-3, D-8). Solo el contrato público.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoPlanes, type BancoPlanes, type SuperAdmin } from "../../../test/soporte-planes.js";
import {
  abrirLimpieza,
  RUTA_CATALOGO,
  RUTA_SENALES,
  rutaCatalogoHistorial,
  rutaCatalogoRuc,
  type LimpiezaCatalogo,
} from "../../../test/soporte-catalogo-033.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let p: BancoPlanes;
let admin: SuperAdmin;
let L: LimpiezaCatalogo;
beforeAll(async () => {
  p = await abrirBancoPlanes();
  L = abrirLimpieza();
  admin = await p.superAdmin();
});
afterAll(async () => {
  await L?.limpiar();
  await L?.cerrar();
  await p?.cerrar();
});

const totalBd = async (): Promise<number> => (await L.sql("select count(*)::int n from proveedor_global"))[0]?.n ?? 0;

describe("T16 · super-admin con sesión `pendiente` (sin segundo factor, 029)", () => {
  it("las cinco rutas rechazan (401/403) sin escribir nada; con el factor verificado vuelven a responder", async () => {
    const otro = await p.superAdmin();
    const ruc = L.ruc();
    expect((await p.como(otro, "GET", RUTA_CATALOGO)).status).toBe(200);
    await p.sql(
      `update auth.sesion set factor = 'pendiente', expira_absoluta = now() + interval '5 minutes'
        where usuario_id = $1 and revocada_en is null`,
      [otro.id],
    );
    const antes = await totalBd();
    const rutas: Array<[string, "GET" | "POST" | "PUT", string, unknown]> = [
      ["listar", "GET", RUTA_CATALOGO, undefined],
      ["crear", "POST", RUTA_CATALOGO, { ruc, razonSocial: null, emisorIsc: true, emisorIcbper: false, nota: null }],
      ["editar", "PUT", rutaCatalogoRuc(ruc), { razonSocial: null, emisorIsc: true, emisorIcbper: true, nota: null, activa: true, version: 1 }],
      ["historial", "GET", rutaCatalogoHistorial(ruc), undefined],
      ["señales", "GET", RUTA_SENALES, undefined],
    ];
    const pasan: string[] = [];
    for (const [k, metodo, ruta, cuerpo] of rutas) {
      const r = await p.como(otro, metodo, ruta, cuerpo);
      if (r.status !== 401 && r.status !== 403) pasan.push(`${k}: ${r.status}`);
    }
    expect(pasan).toEqual([]);
    expect(await totalBd()).toBe(antes);
  });
});

describe("T16 · razón social y nota con caracteres invisibles (D-3)", () => {
  it("POST rechaza (400) U+2028 en la razón social y marcas bidi (U+202E, U+2066) en la nota", async () => {
    const casos: Array<[string, Record<string, unknown>]> = [
      ["razón U+2028", { razonSocial: "Distribuidora Andina SAC", nota: null }],
      ["nota U+202E", { razonSocial: null, nota: "Verificado ‮exe.FDP" }],
      ["nota U+2066", { razonSocial: null, nota: "Verificado ⁦en SUNAT" }],
    ];
    const aceptados: string[] = [];
    for (const [k, o] of casos) {
      const r = await p.como(admin, "POST", RUTA_CATALOGO, { ruc: L.ruc(), emisorIsc: true, emisorIcbper: false, ...o });
      if (r.status !== 400) aceptados.push(`${k}: ${r.status}`);
    }
    expect(aceptados, "se guardan y el super-admin los ve en la lista y el historial").toEqual([]);
  });
});
