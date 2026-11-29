// Spec 035 (T11, rojo): `venta_cruce_auditar_solicitud` de la migracion 0089 en BD real (D-9, CA-7, CA-8). Ningun rol del backend escribe en
// `auditoria` (contapp_backend solo SELECT; `auditoria_registrar` la ejecuta contapp_auth), asi que la solicitud del cruce
// (`POST .../cruce-sol`) la audita esta funcion acotada:
//   venta_cruce_auditar_solicitud(p_cliente uuid, p_periodo character) RETURNS void   -- firma regprocedure: (uuid,character)
//   SECURITY DEFINER de contapp_migrator, search_path fijo, sin PUBLIC; EXECUTE solo contapp_backend.
// Contrato que fijan estas pruebas (donde el plan no lo dice, la decision esta marcada con [T]):
//   - 42501: sesion sin estudio o sin usuario (`app.tenant_id`, `app.user_id`) y cualquier rol distinto de contapp_backend.
//   - P0002 (el mismo de venta_cruce_registrar): cliente nulo, inexistente o de otro estudio; el mensaje es identico para ajeno e
//     inexistente (no filtra existencia). 22023: periodo nulo o mal formado (AAAAMM con mes 01-12). En todo rechazo no se audita nada.
//   - Escribe UNA fila `ventas.cruce_solicitado` por llamada, actor `usuario` (= app.user_id), sin trabajo, cliente_id = p_cliente,
//     [T] entidad `cliente` y entidad_id = el cliente (como cliente.* y buzon.captura_solicitada), datos EXACTAMENTE `{periodo}`.
//   - Solo audita: no toca cruces, emitidos, ventas ni trabajos; la fila es atomica con la transaccion de quien llama.
// Hasta T9 fallan por funcion inexistente (42883).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { abrirAdmin } from "./auth-soporte";
import { type ContappDb } from "./soporte";
import { crearDb } from "./trabajos-soporte";
import {
  ACCION_SOLICITADA,
  CANARIO,
  codigoDe,
  comoRolSql,
  conExecute,
  EJECUTA_AUDITAR,
  EscenarioCruce,
  FIRMA_AUDITAR,
  infoFuncion,
  llamar,
  ROLES_FUNCION,
  SQL_AUDITAR,
  type ClientePrueba,
  type Llamada,
} from "./venta-cruce-soporte";

let admin: Pool;
let ec: EscenarioCruce;
let backend: ContappDb;
let X: string;
let Y: string;
let ux: string; // contador activo de X
let uy: string; // contador activo de Y
let cy: ClientePrueba; // cliente de Y

beforeAll(async () => {
  admin = abrirAdmin(8);
  ec = new EscenarioCruce(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  uy = await ec.usuarioDe(Y);
  cy = await ec.cliente(Y);
  backend = crearDb("contapp_backend", 4);
});
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all(
    [backend?.close(), ec?.cerrar()].map((p) => p?.catch(() => undefined)),
  );
  await admin?.end();
});

// ---- Ayudas --------------------------------------------------------------------------------------------------------------------
const auditar = (
  cliente: string | null,
  periodo: string | null,
  o: { tenantId?: string; userId?: string | undefined; revertir?: boolean } = {},
): Promise<Llamada> =>
  llamar(
    backend,
    {
      tenantId: o.tenantId ?? X,
      ...("userId" in o
        ? o.userId === undefined
          ? {}
          : { userId: o.userId }
        : { userId: ux }),
    },
    SQL_AUDITAR,
    [cliente, periodo],
    { revertir: o.revertir ?? false },
  );
const cod = (r: Llamada) => codigoDe(r);
const mensaje = (r: Llamada) => (r.ok ? "ok" : r.message);
/** Total de filas de auditoria del estudio, de cualquier accion (para comprobar que un rechazo no escribe nada). */
const totalAuditoria = (t: string) => ec.cuantas(t);

// =================================================================================================
describe("0089 · venta_cruce_auditar_solicitud en el catalogo (CA-7)", () => {
  it(`${FIRMA_AUDITAR}: SECURITY DEFINER de contapp_migrator, search_path fijo, sin PUBLIC; solo ${EJECUTA_AUDITAR} la ejecuta`, async () => {
    const i = await infoFuncion(admin, FIRMA_AUDITAR).catch(() => {
      throw new Error(`falta la funcion ${FIRMA_AUDITAR} (migracion 0089)`);
    });
    expect(i).toEqual({
      secdef: true,
      config: ["search_path=pg_catalog, pg_temp"],
      dueno: "contapp_migrator",
      duenoSuper: false,
      duenoBypass: false,
    });
    expect(await conExecute(admin, FIRMA_AUDITAR, ROLES_FUNCION)).toEqual([
      EJECUTA_AUDITAR,
    ]);
  });

  it("no devuelve datos (void): el backend no recibe nada de auditoria", async () => {
    const r = await admin.query(
      "select pg_get_function_result(to_regprocedure($1)) as r",
      [`public.${FIRMA_AUDITAR}`],
    );
    expect(r.rows[0]?.r, `falta la funcion ${FIRMA_AUDITAR}`).toBe("void");
  });
});

// =================================================================================================
describe("0089 · venta_cruce_auditar_solicitud: quien llama (42501)", () => {
  let c: ClientePrueba;
  beforeAll(async () => {
    c = await ec.cliente(X);
  });

  it("todo rol distinto de contapp_backend recibe 42501 y no audita", async () => {
    const antes = await totalAuditoria(X);
    for (const rol of ROLES_FUNCION.filter((r) => r !== EJECUTA_AUDITAR)) {
      const x = await comoRolSql(
        admin,
        rol,
        { tenantId: X, userId: ux },
        SQL_AUDITAR,
        [c.id, "202610"],
      );
      expect(x.ok ? "ok" : x.code, `rol ${rol}`).toBe("42501");
    }
    expect(await totalAuditoria(X)).toBe(antes);
  });

  it("sin estudio en la sesion da 42501", async () => {
    const x = await comoRolSql(
      admin,
      EJECUTA_AUDITAR,
      { tenantId: null, userId: ux },
      SQL_AUDITAR,
      [c.id, "202610"],
    );
    expect(x.ok ? "ok" : x.code).toBe("42501");
  });

  it("sin usuario en la sesion (solo estudio) da 42501 y no audita", async () => {
    const antes = await totalAuditoria(X);
    const r = await auditar(c.id, "202610", { userId: undefined });
    expect(cod(r)).toBe("42501");
    expect(await totalAuditoria(X)).toBe(antes);
  });
});

// =================================================================================================
describe("0089 · venta_cruce_auditar_solicitud: cliente ajeno o inexistente (P0002) sin filtrar existencia", () => {
  it("un cliente de otro estudio y uno inexistente dan P0002 con el MISMO mensaje, y no se audita en ningun estudio", async () => {
    const antesX = await totalAuditoria(X);
    const antesY = await totalAuditoria(Y);
    const ajeno = await auditar(cy.id, "202610");
    const inexistente = await auditar(
      "00000000-0000-4000-8000-0000000000cc",
      "202610",
    );
    expect(cod(ajeno)).toBe("P0002");
    expect(cod(inexistente)).toBe("P0002");
    expect(mensaje(ajeno)).toBe(mensaje(inexistente));
    expect(mensaje(ajeno)).not.toContain(cy.id);
    expect(mensaje(ajeno)).not.toContain(cy.ruc);
    expect(await totalAuditoria(X)).toBe(antesX);
    expect(await totalAuditoria(Y)).toBe(antesY);
  });

  it("la sesion de otro estudio sobre un cliente de X da P0002 (el tenant sale de la sesion, no de un parametro)", async () => {
    const c = await ec.cliente(X);
    const antes = await totalAuditoria(X);
    const r = await auditar(c.id, "202610", { tenantId: Y, userId: uy });
    expect(cod(r)).toBe("P0002");
    expect(await totalAuditoria(X)).toBe(antes);
    expect(await ec.filas(Y, ACCION_SOLICITADA)).toEqual([]);
  });

  it("un cliente nulo da P0002", async () => {
    const r = await auditar(null, "202610");
    expect(cod(r)).toBe("P0002");
  });
});

// =================================================================================================
describe("0089 · venta_cruce_auditar_solicitud: periodo invalido (22023)", () => {
  const malos: [string, string | null][] = [
    ["nulo", null],
    ["vacio", ""],
    ["mes 13", "202613"],
    ["mes 00", "202600"],
    ["con guion", "2026-1"],
    ["menos de seis cifras", "20261"],
    ["letras", "abcdef"],
    ["con espacio", "2026 1"],
  ];
  for (const [nombre, periodo] of malos)
    it(`${nombre}: 22023 y no audita`, async () => {
      const c = await ec.cliente(X);
      const antes = await totalAuditoria(X);
      const r = await auditar(c.id, periodo);
      expect(cod(r)).toBe("22023");
      expect(await totalAuditoria(X)).toBe(antes);
    });
});

// =================================================================================================
describe("0089 · venta_cruce_auditar_solicitud: la fila de auditoria (D-9, CA-8)", () => {
  it("escribe UNA fila ventas.cruce_solicitado con actor usuario, el cliente, entidad cliente y datos exactamente {periodo}", async () => {
    const c = await ec.cliente(X);
    const { filas, resultado } = await ec.capturar(X, ACCION_SOLICITADA, () =>
      auditar(c.id, "202610"),
    );
    expect(resultado.ok, mensaje(resultado)).toBe(true);
    expect(filas).toHaveLength(1);
    const f = filas[0];
    expect(f.tenant_id).toBe(X);
    expect(f.actor_tipo).toBe("usuario");
    expect(f.usuario_id).toBe(ux);
    expect(f.trabajo_id).toBeNull();
    expect(f.cliente_id).toBe(c.id);
    expect(f.entidad).toBe("cliente");
    expect(f.entidad_id).toBe(c.id);
    expect(f.datos).toEqual({ periodo: "202610" });
  });

  it("cada llamada audita una fila (no deduplica) y el periodo viaja tal cual", async () => {
    const c = await ec.cliente(X);
    const { filas } = await ec.capturar(X, ACCION_SOLICITADA, async () => {
      for (const p of ["202610", "202610", "202609"])
        expect((await auditar(c.id, p)).ok).toBe(true);
    });
    expect(filas.map((f) => f.datos)).toEqual([
      { periodo: "202610" },
      { periodo: "202610" },
      { periodo: "202609" },
    ]);
    for (const f of filas) expect(f.cliente_id).toBe(c.id);
  });

  it("el actor es quien esta en la sesion: otro usuario del mismo estudio queda como actor de su fila", async () => {
    const c = await ec.cliente(X);
    const otro = await ec.usuarioDe(X);
    const { filas } = await ec.capturar(X, ACCION_SOLICITADA, async () => {
      expect((await auditar(c.id, "202610", { userId: otro })).ok).toBe(true);
    });
    expect(filas).toHaveLength(1);
    expect(filas[0].usuario_id).toBe(otro);
    expect(filas[0].actor_tipo).toBe("usuario");
  });

  it("no filtra secretos ni datos del cliente: sin RUC, sin montos, sin nombre; solo la clave periodo", async () => {
    const c = await ec.cliente(X);
    const { filas } = await ec.capturar(X, ACCION_SOLICITADA, () =>
      auditar(c.id, "202610"),
    );
    expect(filas).toHaveLength(1);
    expect(Object.keys(filas[0].datos)).toEqual(["periodo"]);
    const t = JSON.stringify(filas[0].datos);
    for (const p of [c.ruc, CANARIO.docReceptor, CANARIO.nombre, "clave", "token", "secret"])
      expect(t, p).not.toContain(p);
    expect(t, "montos").not.toMatch(/\d+\.\d{2}/);
  });

  it("es atomica con quien llama: si la transaccion se revierte, no queda la fila", async () => {
    const c = await ec.cliente(X);
    const { filas, resultado } = await ec.capturar(X, ACCION_SOLICITADA, () =>
      auditar(c.id, "202610", { revertir: true }),
    );
    expect(resultado.ok, mensaje(resultado)).toBe(true);
    expect(filas).toEqual([]);
  });

  it("solo audita: no crea cruces ni emitidos, no toca ventas y no encola trabajos", async () => {
    const c = await ec.cliente(X);
    const antes = {
      cruce: await ec.totalesDelEstudio(X),
      ajenos: await ec.contadoresAjenos(X),
      trabajos: (
        await admin.query(
          "select count(*)::int as n from job_registro where tenant_id = $1",
          [X],
        )
      ).rows[0].n,
    };
    expect((await auditar(c.id, "202610")).ok).toBe(true);
    expect(await ec.totalesDelEstudio(X)).toEqual(antes.cruce);
    expect(await ec.contadoresAjenos(X)).toEqual(antes.ajenos);
    expect(
      (
        await admin.query(
          "select count(*)::int as n from job_registro where tenant_id = $1",
          [X],
        )
      ).rows[0].n,
    ).toBe(antes.trabajos);
  });

  it("no usa la accion de cruce ejecutado: esa la escribe el trabajo", async () => {
    const c = await ec.cliente(X);
    const antes = (await ec.filas(X, "ventas.cruce_ejecutado")).length;
    expect((await auditar(c.id, "202610")).ok).toBe(true);
    expect((await ec.filas(X, "ventas.cruce_ejecutado")).length).toBe(antes);
  });
});
