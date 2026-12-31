// 075 · T13 · ronda adversarial del backend de la casilla (A-3, A-5; CA-2, CA-3, CA-5). Mismo armado que `lectura-completa.spec.ts`:
// `BuzonModule` real con sus guardas de permiso y alcance por HTTP; BD y `Encolador` son dobles.
// Ataques: revocar en un cliente archivado, cuerpos con `__proto__`, formularios, autorización no booleana en el 409.
import "reflect-metadata";
import type { AddressInfo } from "node:net";
import { Global, Module, type INestApplication } from "@nestjs/common";
import { NestFactory, Reflector } from "@nestjs/core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rol: "dueno",
  visible: true,
  archivado: false,
  activa: false,
  fijar: vi.fn(),
  leerLectura: vi.fn(),
}));

vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  miembroActual: vi.fn(async (_tx: unknown, usuarioId: string) => ({ usuarioId, rol: h.rol, rolId: null, propio: null })),
  clienteVisible: vi.fn(async () => h.visible),
  leerClienteDto: vi.fn(async (_tx: unknown, id: string) => ({ id, archivado: h.archivado })),
  leerMensajeBuzon: vi.fn(async () => ({ leidoEnSunat: false, contenidoRuta: null, adjuntos: [] })),
  leerEstadoCredenciales: vi.fn(async () => [{ tipo: "sol", estado: "verificada" }]),
  auditarBuzon: vi.fn(async () => undefined),
  leerLecturaCompleta: h.leerLectura,
  fijarLecturaCompleta: h.fijar,
}));

import { fijarSesion, type PeticionAuth } from "../auth/guards/decoradores.js";
import { DB } from "../auth/inyeccion.js";
import { ClienteScopeGuard } from "../acceso/guards/cliente-scope.guard.js";
import { PermisoGuard } from "../acceso/guards/permiso.guard.js";
import { ClientesController } from "../clientes/clientes.controller.js";
import { ClientesService } from "../clientes/clientes.service.js";
import { CUPO_RUCS } from "../planes/cupo/cupo-rucs.js";
import { STORAGE } from "../storage/storage.module.js";
import { Encolador } from "../trabajos/encolador.js";
import { FiltroErrores } from "../../comun/filtro-errores.js";
import { BuzonModule } from "./buzon.module.js";

const T = "0190a000-0000-7000-8000-0000000000a1";
const U = "0190a000-0000-7000-8000-0000000000b1";
const C = "0190a000-0000-7000-8000-0000000000c1";
const M = "0190a000-0000-7000-8000-00000000aaa1";
const ACTIVADA_EN = "2026-12-30T15:00:00.000Z";
const APAGADA = { activa: false, activadaPor: null, activadaEn: null };
const ENCENDIDA = { activa: true, activadaPor: "Ana Pérez", activadaEn: ACTIVADA_EN };

const contextos: unknown[] = [];
const db = {
  withTenant: vi.fn(async (ctx: unknown, fn: (tx: unknown) => unknown) => {
    contextos.push(ctx);
    return fn({});
  }),
};
const encolados: unknown[] = [];
const encolador = {
  encolarCon: vi.fn(
    async (
      _ctx: unknown,
      spec: unknown,
      previo: (tx: unknown) => Promise<void>,
      posterior?: (tx: unknown, r: unknown) => Promise<unknown>,
    ) => {
      await previo({});
      const r = { trabajo: { id: "j-1" }, nuevo: true };
      await posterior?.({}, r);
      encolados.push(spec);
      return r;
    },
  ),
  encolarLote: vi.fn(),
};

const DOBLES = [
  { provide: DB, useValue: db },
  { provide: Encolador, useValue: encolador },
  { provide: STORAGE, useValue: {} },
  { provide: CUPO_RUCS, useValue: {} },
];
@Global()
@Module({ providers: DOBLES, exports: DOBLES.map((d) => d.provide) })
class DoblesModule {}

@Module({
  imports: [DoblesModule, BuzonModule],
  controllers: [ClientesController],
  providers: [ClientesService],
})
class PruebaModule {}

let app: INestApplication;
let base: string;

beforeAll(async () => {
  app = await NestFactory.create(PruebaModule, { logger: false });
  const reflector = app.get(Reflector);
  app.useGlobalGuards(
    {
      canActivate(ctx) {
        fijarSesion(ctx.switchToHttp().getRequest<PeticionAuth>(), {
          usuarioId: U,
          tenantActivo: T,
          sesionId: "s-1",
          factor: "verificado",
          estudioRevocado: false,
        } as never);
        return true;
      },
    },
    new PermisoGuard(reflector, db as never),
    new ClienteScopeGuard(reflector, db as never),
  );
  app.useGlobalFilters(new FiltroErrores(() => undefined));
  await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});
afterAll(async () => {
  await app?.close();
});

beforeEach(() => {
  h.rol = "dueno";
  h.visible = true;
  h.archivado = false;
  h.activa = false;
  contextos.length = 0;
  encolados.length = 0;
  h.leerLectura.mockReset().mockImplementation(async () =>
    h.activa ? { ...ENCENDIDA, activadaEn: new Date(ACTIVADA_EN) } : { ...APAGADA },
  );
  h.fijar.mockReset().mockImplementation(async (_tx: unknown, _cliente: unknown, activa: boolean | { activa: boolean }) => {
    h.activa = typeof activa === "boolean" ? activa : activa.activa;
  });
});
afterEach(() => vi.unstubAllEnvs());

async function llamar(metodo: string, ruta: string, cuerpo?: unknown) {
  const r = await fetch(`${base}${ruta}`, {
    method: metodo,
    ...(cuerpo === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) }),
  });
  return { status: r.status, headers: r.headers, body: (await r.json()) as Record<string, unknown> };
}
const RUTA = `/clientes/${C}/buzon/lectura-completa`;
const fijar = (cuerpo: unknown) => llamar("PUT", RUTA, cuerpo);


describe("075 ADV · revocar la autorización siempre es posible", () => {
  // DEFECTO (media): `exigirCliente(..., escritura=true)` da 409 `cliente_archivado` también al DESACTIVAR (y la casilla se ve
  // deshabilitada en la ficha de un archivado). Si el titular retira su autorización mientras el cliente está archivado, el estudio
  // no puede registrarlo; al reactivar el cliente, la revisión vuelve a abrir y marcar como leídos sus no leídos (no se deshace).
  it("cliente archivado con la casilla activa: desactivar responde 200 y escribe false", async () => {
    h.archivado = true;
    h.activa = true;
    const r = await fijar({ activa: false });
    expect(r.status).toBe(200);
    expect(h.fijar).toHaveBeenCalledTimes(1);
    expect(h.fijar.mock.calls[0]![2]).toBe(false);
    expect(h.activa).toBe(false);
  });

  it("cliente archivado: ACTIVAR sigue en 409 cliente_archivado (control)", async () => {
    h.archivado = true;
    const r = await fijar({ activa: true, confirmo: true });
    expect(r.status).toBe(409);
    expect(h.fijar).not.toHaveBeenCalled();
  });
});

describe("075 ADV · el cuerpo de la casilla no se cuela", () => {
  const crudo = async (body: string, tipo = "application/json") => {
    const r = await fetch(`${base}${RUTA}`, { method: "PUT", headers: { "content-type": tipo }, body });
    return { status: r.status };
  };

  it.each([
    ['{"activa":true,"__proto__":{"confirmo":true}}'],
    ['{"activa":true,"constructor":{"prototype":{"confirmo":true}}}'],
    ['{"activa":true,"confirmo":true,"__proto__":{"activa":false}}'],
    ['{"activa":true,"confirmo":true,"activa":true,"buzon_lectura_por":"x"}'],
  ])("JSON %s: 400 y no escribe", async (body) => {
    const r = await crudo(body);
    expect(r.status).toBe(400);
    expect(h.fijar).not.toHaveBeenCalled();
  });

  it.each([
    ["activa=true&confirmo=true", "application/x-www-form-urlencoded"],
    ["activa=true&confirmo=true", "text/plain"],
  ])("%s como %s: no activa", async (body, tipo) => {
    const r = await crudo(body, tipo);
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(h.fijar).not.toHaveBeenCalled();
  });
});

describe("075 ADV · el 409 no_leido no se abre con una autorización que no es el booleano true", () => {
  const abrir = () => llamar("POST", `/clientes/${C}/buzon/mensajes/${M}/abrir`);
  beforeEach(() => vi.stubEnv("SOL_PORTAL", "playwright"));

  it.each([["texto", "true"], ["número", 1], ["objeto", {}]])("activa %s: 409 no_leido y no encola", async (_n, valor) => {
    h.leerLectura.mockImplementation(async () => ({ activa: valor, activadaPor: null, activadaEn: null }));
    const r = await abrir();
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ codigo: "no_leido" });
    expect(encolados).toHaveLength(0);
  });

  it("cliente inexistente para la lectura (null): 409 no_leido y no encola", async () => {
    h.leerLectura.mockImplementation(async () => null);
    const r = await abrir();
    expect(r.status).toBe(409);
    expect(encolados).toHaveLength(0);
  });
});
