// Spec 075 · T5 (rojo): casilla «activar buzón» (PUT), `lecturaBuzon` en GET /clientes/:id y el 409 `no_leido` condicionado (B-5).
// Sin BD: el `BuzonModule` real y las guardas reales de permiso y alcance por HTTP; BD, `Encolador` y repositorios son dobles.
// La auditoría `buzon.lectura_*` la escribe el trigger de 0117 (la cubre T2): aquí solo se exige que la escritura vaya en un
// `withTenant` con el estudio y el usuario de la sesión, que es de donde el trigger toma el actor.
// Contrato supuesto del repositorio (`@contapp/db`, T7):
//   leerLecturaCompleta(tx, clienteId) -> { activa, activadaPor: string | null (nombre), activadaEn: Date | null }
//   fijarLecturaCompleta(tx, clienteId, activa, ...)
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

describe("075 · PUT lectura-completa: permiso buzon.autorizar_lectura (CA-2)", () => {
  it.each(["contador", "asistente", "lectura"])("rol %s: 403 permiso_denegado y no escribe", async (rol) => {
    h.rol = rol;
    const r = await fijar({ activa: true, confirmo: true });
    expect(r.status).toBe(403);
    expect(r.body).toEqual({ codigo: "permiso_denegado" });
    expect(h.fijar).not.toHaveBeenCalled();
  });

  it.each(["dueno", "administrador"])("rol %s: 200", async (rol) => {
    h.rol = rol;
    const r = await fijar({ activa: true, confirmo: true });
    expect(r.status).toBe(200);
  });
});

describe("075 · PUT lectura-completa: confirmación y cuerpo estricto (CA-3)", () => {
  it("activar sin `confirmo`: 400 confirmacion_requerida y no escribe", async () => {
    const r = await fijar({ activa: true });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ codigo: "confirmacion_requerida" });
    expect(h.fijar).not.toHaveBeenCalled();
  });

  it.each([
    { activa: true, confirmo: false },
    { activa: true, confirmo: "true" },
    { activa: "true", confirmo: true },
    { confirmo: true },
    {},
    { activa: true, confirmo: true, clienteId: M },
    { activa: false, buzonLecturaPor: M },
  ])("cuerpo inválido %j: 400 y no escribe", async (cuerpo) => {
    const r = await fijar(cuerpo);
    expect(r.status).toBe(400);
    expect(h.fijar).not.toHaveBeenCalled();
  });
});

describe("075 · PUT lectura-completa: activar y desactivar", () => {
  it("activar: 200 con quién y cuándo; escribe el cliente de la ruta con el estudio y el usuario de la sesión", async () => {
    const r = await fijar({ activa: true, confirmo: true });
    expect(r.status).toBe(200);
    expect(r.body).toEqual(ENCENDIDA);
    expect(r.headers.get("cache-control")).toMatch(/no-store/);
    expect(h.fijar).toHaveBeenCalledTimes(1);
    expect(h.fijar.mock.calls[0]![1]).toBe(C);
    expect(h.activa).toBe(true);
    expect(contextos).toContainEqual({ tenantId: T, userId: U });
    expect(contextos.every((c) => JSON.stringify(c) === JSON.stringify({ tenantId: T, userId: U }))).toBe(true);
  });

  it("desactivar no exige `confirmo`: 200 con la casilla apagada", async () => {
    h.activa = true;
    const r = await fijar({ activa: false });
    expect(r.status).toBe(200);
    expect(r.body).toEqual(APAGADA);
    expect(h.fijar).toHaveBeenCalledTimes(1);
    expect(h.fijar.mock.calls[0]![1]).toBe(C);
    expect(h.activa).toBe(false);
  });

  it("cliente de otro estudio o no visible: 404 no_encontrado y no escribe", async () => {
    expect((await fijar({ activa: true, confirmo: true })).status).toBe(200); // control: la ruta existe
    h.fijar.mockClear();
    h.visible = false;
    const r = await fijar({ activa: true, confirmo: true });
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ codigo: "no_encontrado" });
    expect(h.fijar).not.toHaveBeenCalled();
  });

  it("cliente archivado: 409 cliente_archivado y no escribe", async () => {
    h.archivado = true;
    const r = await fijar({ activa: true, confirmo: true });
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ codigo: "cliente_archivado" });
    expect(h.fijar).not.toHaveBeenCalled();
  });
});

describe("075 · GET /clientes/:clienteId trae lecturaBuzon", () => {
  it("casilla apagada", async () => {
    const r = await llamar("GET", `/clientes/${C}`);
    expect(r.status).toBe(200);
    expect(r.body.lecturaBuzon).toEqual(APAGADA);
  });

  it("casilla encendida: nombre y fecha ISO", async () => {
    h.activa = true;
    const r = await llamar("GET", `/clientes/${C}`);
    expect(r.status).toBe(200);
    expect(r.body.lecturaBuzon).toEqual(ENCENDIDA);
    expect(h.leerLectura).toHaveBeenCalledWith(expect.anything(), C);
  });
});

describe("075 · abrir un no leído con el portal real (B-5)", () => {
  const abrir = () => llamar("POST", `/clientes/${C}/buzon/mensajes/${M}/abrir`);
  beforeEach(() => vi.stubEnv("SOL_PORTAL", "playwright"));

  it("sin autorización: 409 no_leido y no encola", async () => {
    const r = await abrir();
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ codigo: "no_leido" });
    expect(encolados).toHaveLength(0);
  });

  it("con la casilla encendida: 202 y encola solo { mensajeId } (sin la autorización en los parámetros)", async () => {
    h.activa = true;
    const r = await abrir();
    expect(r.status).toBe(202);
    expect(encolados).toHaveLength(1);
    expect(encolados[0]).toMatchObject({ tipo: "sol.buzon.abrir", clienteId: C });
    expect((encolados[0] as { parametros: unknown }).parametros).toEqual({ mensajeId: M });
    expect(h.leerLectura).toHaveBeenCalledWith(expect.anything(), C);
  });
});
