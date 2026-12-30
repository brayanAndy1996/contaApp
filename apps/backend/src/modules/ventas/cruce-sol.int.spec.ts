/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 035 (T5, rojo): cruce de ventas con los emitidos en SOL (D-6, D-7, D-9; CA-1 a CA-3, CA-5 a CA-8).
// Contrato (spec 035 D-6; plan 035, «Contratos: API» y «Cola»; `CruceVentasDto` de `@contapp/shared`):
//  - `POST /clientes/:clienteId/periodos/:periodo/ventas/cruce-sol` (`sire.descargar`, P-5) -> 202 `{trabajoId}` y nada más: fila
//    `sol.ventas.cruzar` (cola y canal `sol`, parámetros `{periodo}` y nada más, `creado_por` = quien pulsó, RUC del cliente, `en_cola`,
//    prioridad `interactivo`). Dedupe de 008 por cliente y periodo: pedidos repetidos comparten UN trabajo. Corre en cualquier estado del
//    periodo (abierto, revisado o generado). Audita `ventas.cruce_solicitado`. El backend NO llama a SOL ni descifra la clave: solo
//    encola. 409 `cliente_archivado` > `credencial_no_configurada` > `credencial_invalida` sin encolar (026 D-5). 403 `permiso_denegado`
//    sin `sire.descargar` (lectura). Cliente ajeno, de otro estudio o inexistente: 404 `no_encontrado` igual. Periodo mal formado: 400
//    `solicitud_invalida`.
//  - `GET …/cruce-sol` (`clientes.ver`) -> `{estado: "sin_cruce"}` o `{estado: "listo", ejecutadoEn, conteos: {emitidos, vigentes, anulados,
//    faltantes}, faltantes: EmitidoDto[], anulados: EmitidoDto[]}`. Se calcula al leer (D-5): el ÚLTIMO cruce del cliente y periodo contra
//    las ventas ACTUALES (`sire`, `manual` y excluidas cuentan como presentes), por clave normalizada (`03|b001|00291` = `03|B001|291`).
//    Lo agregado después desaparece sin recruzar. Anulados aparte, sin entrar a los faltantes. Orden: tipo, serie y número numérico.
//    Montos como cadenas decimales (nulo = SOL no lo da); `tipoCambio` con 3 decimales.
//  - Agregar (D-7) usa `POST …/ventas` de 013 (origen `manual`) con el cuerpo prellenado desde el faltante: su cuadre (400
//    `venta_descuadrada`), el 409 `duplicado` y el 409 `periodo_generado` de 012b.
// Rojo: las rutas `cruce-sol` aún no existen (T11): responden 404 de ruta inexistente. Las pruebas de 404 por alcance llevan un control
// (la ruta existe para quien sí puede) para no pasar en vacío.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { capturarLogs } from "../../../test/soporte.js";
import {
  abrirBancoCruce,
  ACCIONES_035,
  base,
  CANARIO,
  emitido,
  emitidosCaso291,
  fila,
  NO_ENCONTRADO,
  PERIODO,
  PERMISO_DENEGADO,
  rutaCruce,
  TIPO_TRABAJO,
  type Actor,
  type BancoCruce,
  type Estudio,
} from "../../../test/soporte-cruce.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let b: BancoCruce;
let E: Estudio;
let contador: Actor; // responsable: sire.descargar, sire.clasificar, clientes.ver
let asistente: Actor; // colaborador: sire.descargar y sire.clasificar
let lectura: Actor; // colaborador: solo clientes.ver
let contadorAjeno: Actor; // contador del estudio sin el cliente asignado: no lo ve

beforeAll(async () => {
  b = await abrirBancoCruce();
  E = await b.v.estudio();
  const p = b.v.b.c.p.b;
  contador = await p.miembro(E.tenantId, "contador");
  asistente = await p.miembro(E.tenantId, "asistente");
  lectura = await p.miembro(E.tenantId, "lectura");
  contadorAjeno = await p.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await b?.cerrar();
});

type Cliente = { id: string; ruc: string };
const nuevo = (
  o: Parameters<BancoCruce["v"]["cliente"]>[1] = {},
): Promise<Cliente> =>
  b.v.cliente(E, {
    responsable: contador.id,
    colaboradores: [asistente.id, lectura.id],
    ...o,
  });
/** Cliente con la propuesta SIRE de B001-290 y B001-292: falta la 291 (caso real). */
async function conPropuesta(): Promise<Cliente> {
  const c = await nuevo();
  await b.v.sembrarVentas(
    E.tenantId,
    c.id,
    [
      fila("B001", 290),
      fila("B001", 292, {
        fechaEmision: "2026-10-06",
        baseGravada: "50.00",
        igv: "9.00",
        total: "59.00",
      }),
    ],
    { usuarioId: E.titular.id },
  );
  return c;
}
const solicitar = (a: Actor, c: { id: string }, periodo = PERIODO) =>
  b.v.llamar(a, "POST", rutaCruce(c.id, periodo));
const leer = (a: Actor, c: { id: string }, periodo = PERIODO) =>
  b.v.llamar(a, "GET", rutaCruce(c.id, periodo));
const agregar = (
  a: Actor,
  c: { id: string },
  cuerpo: unknown,
  periodo = PERIODO,
) => b.v.llamar(a, "POST", base(c.id, periodo), cuerpo);
const correlatividad = async (c: { id: string }) => {
  const r = await b.v.llamar(contador, "GET", `${base(c.id)}/correlatividad`);
  expect(r.status, r.text).toBe(200);
  return (r.body.series as any[]).find((s) => s.serie === "B001");
};
const claves = (xs: any[]): string[] => xs.map((x) => x.clave);

const CLAVES_EMITIDO = [
  "baseGravada",
  "clave",
  "docReceptor",
  "estado",
  "exonerada",
  "fechaEmision",
  "fuente",
  "icbper",
  "igv",
  "inafecta",
  "isc",
  "moneda",
  "nombreReceptor",
  "numero",
  "otros",
  "serie",
  "tipo",
  "tipoCambio",
  "tipoDocReceptor",
  "total",
];
// 059a (R-4): la respuesta gana `excluidas` (campo nuevo; vacío si no hay ventas excluidas).
const CLAVES_LISTO = [
  "anulados",
  "conteos",
  "ejecutadoEn",
  "estado",
  "excluidas",
  "faltantes",
];

// --- POST: encolar --------------------------------------------------------------------------------------------------------------

describe("POST …/ventas/cruce-sol · encola sin llamar a SOL (D-6, D-9)", () => {
  it("202 { trabajoId }: un trabajo sol.ventas.cruzar en cola y canal sol con parámetros {periodo}, creado por quien pulsó", async () => {
    const c = await nuevo();
    const r = await solicitar(contador, c);
    expect(r.status, r.text).toBe(202);
    expect(Object.keys(r.body)).toEqual(["trabajoId"]);
    expect(r.body.trabajoId).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.ms).toBeLessThan(3000); // nada espera a SOL

    const trabajos = await b.trabajosCruce(E.tenantId, c.id);
    expect(trabajos).toHaveLength(1);
    expect(trabajos[0]).toMatchObject({
      id: r.body.trabajoId,
      tenant_id: E.tenantId,
      cliente_id: c.id,
      tipo: TIPO_TRABAJO,
      cola: "sol",
      canal: "sol",
      prioridad: "interactivo",
      estado: "en_cola",
      creado_por: contador.id,
      ruc: c.ruc,
    });
    expect(trabajos[0].parametros).toEqual({ periodo: PERIODO });
  });

  it("solo encola: no escribe ventas ni cruces, y audita ventas.cruce_solicitado con quien pulsó", async () => {
    const c = await conPropuesta();
    const antes = (await b.foto(E.tenantId, c.id)) as any;
    const r = await solicitar(contador, c);
    expect(r.status, r.text).toBe(202);
    const despues = (await b.foto(E.tenantId, c.id)) as any;
    expect({ ...despues, trabajos: 0 }).toEqual({ ...antes, trabajos: 0 });
    expect(despues.trabajos).toBe(1);

    const filas = (
      await b.auditoriaDe(E.tenantId, "ventas.cruce_solicitado")
    ).filter((f) => f.cliente_id === c.id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      actor_tipo: "usuario",
      usuario_id: contador.id,
      cliente_id: c.id,
    });
    expect(JSON.stringify(filas[0].datos ?? {})).not.toMatch(/\d+\.\d{2}/); // ni montos ni documentos
  });

  it("las dos acciones de 035 son las únicas que audita: ninguna sale con la acción de cruce ejecutado al solicitar", async () => {
    const c = await nuevo();
    expect((await solicitar(contador, c)).status).toBe(202);
    const ejecutadas = (
      await b.auditoriaDe(E.tenantId, "ventas.cruce_ejecutado")
    ).filter((f) => f.cliente_id === c.id);
    expect(ejecutadas).toHaveLength(0); // eso lo escribe el trabajo (la función de 0089), no el backend
    expect(ACCIONES_035).toContain("ventas.cruce_solicitado");
  });

  it("el periodo viaja tal cual en los parámetros; otro periodo del mismo cliente y el mismo de otro cliente son otros trabajos", async () => {
    const c = await nuevo();
    const d = await nuevo();
    const a1 = await solicitar(contador, c, "202610");
    const a2 = await solicitar(contador, c, "202609");
    const a3 = await solicitar(contador, d, "202610");
    for (const r of [a1, a2, a3]) expect(r.status, r.text).toBe(202);
    expect(
      new Set([a1.body.trabajoId, a2.body.trabajoId, a3.body.trabajoId]).size,
    ).toBe(3);
    expect(
      (await b.trabajosCruce(E.tenantId, c.id))
        .map((t) => t.parametros.periodo)
        .sort(),
    ).toEqual(["202609", "202610"]);
    expect(await b.trabajosCruce(E.tenantId, d.id)).toHaveLength(1);
  });

  it("dos pedidos del mismo cliente y periodo comparten UN trabajo (dedupe de 008) y devuelven el mismo trabajoId", async () => {
    const c = await nuevo();
    const x = await solicitar(contador, c);
    const y = await solicitar(contador, c);
    expect(x.status, x.text).toBe(202);
    expect([200, 202], y.text).toContain(y.status);
    expect(y.body.trabajoId).toBe(x.body.trabajoId);
    expect(await b.trabajosCruce(E.tenantId, c.id)).toHaveLength(1);
  });

  it("20 pedidos simultáneos del mismo cliente y periodo dejan UN trabajo y todos reciben su id", async () => {
    const c = await nuevo();
    const rs = await Promise.all(
      Array.from({ length: 20 }, () => solicitar(contador, c)),
    );
    for (const r of rs) expect([200, 202], r.text).toContain(r.status);
    expect(new Set(rs.map((r) => r.body.trabajoId)).size).toBe(1);
    expect(await b.trabajosCruce(E.tenantId, c.id)).toHaveLength(1);
  });

  it("repetir el cruce con uno ya ejecutado encola otro trabajo (un cruce nuevo, no el viejo): el cruce previo no lo bloquea", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, emitidosCaso291());
    const r = await solicitar(contador, c);
    expect(r.status, r.text).toBe(202);
    expect(await b.trabajosCruce(E.tenantId, c.id)).toHaveLength(1);
  });

  it.each(["abierto", "revisado", "generado"] as const)(
    "corre con el periodo en estado %s (D-6, CA-6)",
    async (estado) => {
      const c = await conPropuesta();
      await b.estadoVentas(E.tenantId, c.id, estado, contador.id);
      const r = await solicitar(contador, c);
      expect(r.status, r.text).toBe(202);
      expect(await b.trabajosCruce(E.tenantId, c.id)).toHaveLength(1);
    },
  );

  it("también sin ninguna propuesta cargada: el cruce no depende de ella", async () => {
    const c = await nuevo();
    const r = await solicitar(contador, c);
    expect(r.status, r.text).toBe(202);
  });
});

describe("POST …/ventas/cruce-sol · periodo inválido (sin trabajo)", () => {
  it.each([
    "2026-10",
    "20261",
    "2026100",
    "202613",
    "202600",
    "abcdef",
    "209912",
    "202610'",
  ])("«%s»: 400 solicitud_invalida y no se encola", async (periodo) => {
    const c = await nuevo();
    const r = await b.v.llamar(
      contador,
      "POST",
      `/clientes/${c.id}/periodos/${periodo}/ventas/cruce-sol`,
    );
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    expect(await b.trabajosCruce(E.tenantId, c.id)).toHaveLength(0);
  });
});

describe("POST …/ventas/cruce-sol · 409 sin encolar (D-6, CA-6)", () => {
  const sinDatos = (r: { text: string }, c: Cliente): void => {
    expect(r.text).not.toContain(c.ruc);
    expect(r.text).not.toMatch(/\d+\.\d{2}/);
  };

  it("cliente archivado: 409 cliente_archivado", async () => {
    const c = await nuevo({ archivado: true });
    const antes = await b.foto(E.tenantId, c.id);
    const r = await solicitar(contador, c);
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "cliente_archivado" });
    sinDatos(r, c);
    expect(await b.foto(E.tenantId, c.id)).toEqual(antes);
  });

  it("sin clave SOL configurada: 409 credencial_no_configurada", async () => {
    const c = await nuevo({ sol: "no_configurada" });
    const antes = await b.foto(E.tenantId, c.id);
    const r = await solicitar(contador, c);
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "credencial_no_configurada" });
    sinDatos(r, c);
    expect(await b.foto(E.tenantId, c.id)).toEqual(antes);
  });

  it("clave SOL marcada inválida: 409 credencial_invalida", async () => {
    const c = await nuevo({ sol: "invalida" });
    const antes = await b.foto(E.tenantId, c.id);
    const r = await solicitar(contador, c);
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "credencial_invalida" });
    sinDatos(r, c);
    expect(await b.foto(E.tenantId, c.id)).toEqual(antes);
  });

  it("la credencial de la API del SIRE no cuenta: solo importa la clave SOL (credencial `sol` del catálogo)", async () => {
    const c = await nuevo({ sol: "verificada", sireApi: "no_configurada" });
    const r = await solicitar(contador, c);
    expect(r.status, r.text).toBe(202);
  });

  it("precedencia: archivado gana a la credencial ausente o inválida", async () => {
    const c = await nuevo({ archivado: true, sol: "no_configurada" });
    expect((await solicitar(contador, c)).body).toEqual({
      codigo: "cliente_archivado",
    });
    const d = await nuevo({ archivado: true, sol: "invalida" });
    const r = await solicitar(contador, d);
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "cliente_archivado" });
  });
});

describe("POST …/ventas/cruce-sol · permisos y alcance (D-6, CA-6)", () => {
  it("lectura (solo clientes.ver): 403 permiso_denegado, sin botón y sin trabajo; el asistente (sire.descargar) sí encola", async () => {
    const c = await nuevo();
    const antes = await b.foto(E.tenantId, c.id);
    const r = await solicitar(lectura, c);
    expect(r.status, r.text).toBe(403);
    expect(r.body).toEqual(PERMISO_DENEGADO);
    expect(await b.foto(E.tenantId, c.id)).toEqual(antes);
    expect(
      (await b.auditoriaDe(E.tenantId, "ventas.cruce_solicitado")).filter(
        (f) => f.cliente_id === c.id,
      ),
    ).toHaveLength(0);

    const ok = await solicitar(asistente, c);
    expect(ok.status, ok.text).toBe(202);
    expect((await b.trabajosCruce(E.tenantId, c.id))[0]?.creado_por).toBe(
      asistente.id,
    );
  });

  it("el Dueño obtiene aunque no esté asignado (alcance global)", async () => {
    const c = await nuevo();
    const r = await solicitar(E.titular, c);
    expect(r.status, r.text).toBe(202);
  });

  it("un Contador sin el cliente asignado recibe 404, igual que ante un cliente inexistente, y no se encola", async () => {
    const c = await nuevo();
    const control = await solicitar(contador, await nuevo()); // la ruta existe: el 404 de abajo no es «ruta inexistente»
    expect(control.status, control.text).toBe(202);
    const noExiste = await solicitar(contador, {
      id: "00000000-0000-4000-8000-000000000000",
    });
    const r = await solicitar(contadorAjeno, c);
    expect(r.status, r.text).toBe(404);
    expect(r.body).toEqual(NO_ENCONTRADO);
    expect(r.text).toBe(noExiste.text);
    expect(await b.trabajosCruce(E.tenantId, c.id)).toHaveLength(0);
  });

  it("un cliente de OTRO estudio: 404 igual que uno inexistente, sin trabajo en ninguno de los dos", async () => {
    const F = await b.v.estudio();
    const ajeno = await b.v.cliente(F, {});
    const control = await solicitar(E.titular, await nuevo());
    expect(control.status, control.text).toBe(202);
    const r = await solicitar(E.titular, ajeno);
    expect(r.status, r.text).toBe(404);
    expect(r.body).toEqual(NO_ENCONTRADO);
    expect(await b.trabajosCruce(F.tenantId, ajeno.id)).toHaveLength(0);
    expect(await b.trabajosCruce(E.tenantId, ajeno.id)).toHaveLength(0);
  });

  it("sin sesión: 401 y no se encola", async () => {
    const c = await nuevo();
    const control = await solicitar(contador, await nuevo());
    expect(control.status, control.text).toBe(202);
    const r = await b.v.b.c.p.b.h.pedir({
      metodo: "POST",
      ruta: rutaCruce(c.id),
    });
    expect([401, 403]).toContain(r.status);
    expect(await b.trabajosCruce(E.tenantId, c.id)).toHaveLength(0);
  });
});

// --- GET: sin cruce y alcance ------------------------------------------------------------------------------------------------------

describe("GET …/ventas/cruce-sol · sin cruce y alcance", () => {
  it("sin ningún cruce del periodo: 200 { estado: sin_cruce } y nada más", async () => {
    const c = await conPropuesta();
    const r = await leer(contador, c);
    expect(r.status, r.text).toBe(200);
    expect(r.body).toEqual({ estado: "sin_cruce" });
  });

  it("lee quien tiene clientes.ver (lectura incluida); un cruce de otro periodo u otro cliente no cuenta", async () => {
    const c = await conPropuesta();
    const otro = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, emitidosCaso291(), {
      periodo: "202609",
    });
    await b.sembrarCruce(E.tenantId, otro.id, emitidosCaso291());
    for (const a of [contador, asistente, lectura, E.titular]) {
      const r = await leer(a, c);
      expect(r.status, r.text).toBe(200);
      expect(r.body).toEqual({ estado: "sin_cruce" });
    }
    const hay = await leer(lectura, otro);
    expect(hay.status, hay.text).toBe(200);
    expect(hay.body.estado).toBe("listo");
  });

  it("cliente ajeno (no asignado), inexistente y de otro estudio: 404 igual; sin sesión: 401", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, emitidosCaso291());
    const control = await leer(contador, c); // la ruta existe para quien sí puede
    expect(control.status, control.text).toBe(200);
    const noExiste = await leer(contador, {
      id: "00000000-0000-4000-8000-000000000000",
    });
    const r = await leer(contadorAjeno, c);
    expect(r.status, r.text).toBe(404);
    expect(r.body).toEqual(NO_ENCONTRADO);
    expect(r.text).toBe(noExiste.text);

    const F = await b.v.estudio();
    const ajeno = await b.v.cliente(F, {});
    const deOtro = await leer(E.titular, ajeno);
    expect(deOtro.status, deOtro.text).toBe(404);
    expect(deOtro.body).toEqual(NO_ENCONTRADO);

    const sin = await b.v.b.c.p.b.h.pedir({
      metodo: "GET",
      ruta: rutaCruce(c.id),
    });
    expect([401, 403]).toContain(sin.status);
  });
});

// --- GET: CA-1 (boleta 291) ------------------------------------------------------------------------------------------------------

describe("CA-1 · la boleta B001-291 (HU-13)", () => {
  it("el cruce lista B001-291; agregada desde el formulario prellenado sale de la lista y la serie queda completa sin volver a cruzar", async () => {
    const c = await conPropuesta();
    expect((await correlatividad(c)).faltantes).toEqual([
      { desde: 291, hasta: 291, estado: "pendiente" },
    ]);
    await b.sembrarCruce(E.tenantId, c.id, emitidosCaso291());

    const antes = await leer(contador, c);
    expect(antes.status, antes.text).toBe(200);
    expect(Object.keys(antes.body).sort()).toEqual(CLAVES_LISTO);
    expect(antes.body.estado).toBe("listo");
    expect(Date.now() - Date.parse(antes.body.ejecutadoEn)).toBeLessThan(
      5 * 60_000,
    );
    expect(antes.body.conteos).toEqual({
      emitidos: 3,
      vigentes: 3,
      anulados: 0,
      faltantes: 1,
    });
    expect(antes.body.anulados).toEqual([]);
    expect(antes.body.faltantes).toHaveLength(1);
    const falta = antes.body.faltantes[0];
    expect(Object.keys(falta).sort()).toEqual(CLAVES_EMITIDO);
    expect(falta).toEqual({
      tipo: "03",
      serie: "B001",
      numero: "291",
      clave: "03|B001|291",
      fechaEmision: "2026-10-04",
      tipoDocReceptor: "1",
      docReceptor: "12345678",
      nombreReceptor: "Cliente de prueba",
      moneda: "PEN",
      tipoCambio: null,
      baseGravada: "100.00",
      igv: "18.00",
      exonerada: "0.00",
      inafecta: "0.00",
      isc: "0.00",
      icbper: "0.00",
      otros: "0.00",
      total: "118.00",
      estado: "vigente",
      fuente: "portal",
    });

    // El formulario de 013 prellenado con lo de SOL y enviado a `POST …/ventas`.
    const sireAntes = (await b.v.ventas(c.id)).filter(
      (x) => x.origen === "sire",
    );
    const r = await agregar(contador, c, b.ventaDesde(falta));
    expect(r.status, r.text).toBe(201);
    expect(r.body).toMatchObject({
      origen: "manual",
      tipo: "03",
      serie: "B001",
      numero: "291",
      total: "118.00",
    });
    const guardada = (await b.v.ventas(c.id)).find((x) => x.id === r.body.id)!;
    expect(guardada).toMatchObject({
      origen: "manual",
      propuesta_id: null,
      clave: "03|B001|291",
      creada_por: contador.id,
    });
    expect((await b.v.ventas(c.id)).filter((x) => x.origen === "sire")).toEqual(
      sireAntes,
    ); // la propuesta original, intacta

    // Sin volver a cruzar: sale de la lista y la serie queda completa.
    const despues = await leer(contador, c);
    expect(despues.status, despues.text).toBe(200);
    expect(despues.body.conteos).toEqual({
      emitidos: 3,
      vigentes: 3,
      anulados: 0,
      faltantes: 0,
    });
    expect(despues.body.faltantes).toEqual([]);
    expect(despues.body.ejecutadoEn).toBe(antes.body.ejecutadoEn); // el mismo cruce: no se recruzó
    expect(await b.crucesBd(c.id)).toHaveLength(1);
    expect(await b.trabajosCruce(E.tenantId, c.id)).toHaveLength(0);
    const serie = await correlatividad(c);
    expect(serie).toMatchObject({ estado: "completa", faltantes: [] });
  });

  it("agregar de nuevo la misma faltante da 409 duplicado (013) y no cambia nada", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, emitidosCaso291());
    const falta = (await leer(contador, c)).body.faltantes[0];
    expect((await agregar(contador, c, b.ventaDesde(falta))).status).toBe(201);
    const r = await agregar(contador, c, b.ventaDesde(falta));
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "duplicado" });
    expect(await b.v.ventas(c.id)).toHaveLength(3);
  });

  it("quitar la venta agregada a mano (DELETE de 013) la devuelve a los faltantes del mismo cruce", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, emitidosCaso291());
    const falta = (await leer(contador, c)).body.faltantes[0];
    const creada = await agregar(contador, c, b.ventaDesde(falta));
    expect(creada.status, creada.text).toBe(201);
    expect((await leer(contador, c)).body.faltantes).toEqual([]);
    expect(
      (await b.v.llamar(contador, "DELETE", `${base(c.id)}/${creada.body.id}`))
        .status,
    ).toBe(204);
    const r = await leer(contador, c);
    expect(claves(r.body.faltantes)).toEqual(["03|B001|291"]);
    expect(r.body.conteos.faltantes).toBe(1);
  });
});

// --- GET: CA-2 (nota de crédito) -------------------------------------------------------------------------------------------------

describe("CA-2 · una nota de crédito 07 ausente de la propuesta", () => {
  it("sale como faltante con montos en negativo y, al agregarla, se guarda en negativo", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, [
      ...emitidosCaso291(),
      emitido({
        tipo: "07",
        serie: "BC01",
        numero: "7",
        fecha: "2026-10-09",
        baseGravada: "-50.00",
        igv: "-9.00",
        total: "-59.00",
      }),
    ]);
    const r = await leer(contador, c);
    expect(r.status, r.text).toBe(200);
    expect(claves(r.body.faltantes)).toEqual(["03|B001|291", "07|BC01|7"]);
    const nota = r.body.faltantes.find((f: any) => f.tipo === "07");
    expect(nota).toMatchObject({
      baseGravada: "-50.00",
      igv: "-9.00",
      total: "-59.00",
      serie: "BC01",
      numero: "7",
    });
    expect(typeof nota.total).toBe("string"); // nunca number (013)

    const creada = await agregar(contador, c, b.ventaDesde(nota));
    expect(creada.status, creada.text).toBe(201);
    expect(creada.body).toMatchObject({
      origen: "manual",
      tipo: "07",
      baseGravada: "-50.00",
      igv: "-9.00",
      total: "-59.00",
    });
    const guardada = (await b.v.ventas(c.id)).find(
      (x) => x.id === creada.body.id,
    )!;
    expect(guardada).toMatchObject({
      tipo: "07",
      base_gravada: "-50.00",
      igv: "-9.00",
      total: "-59.00",
      origen: "manual",
    });
    expect(claves((await leer(contador, c)).body.faltantes)).toEqual([
      "03|B001|291",
    ]);
  });
});

// --- GET: CA-3 (claves, excluida, manual, anulado) --------------------------------------------------------------------------------

describe("CA-3 · claves normalizadas, excluidas, manuales y anulados (D-5)", () => {
  it("03|b001|00291 es la misma clave que 03|B001|291: la 291 de la propuesta no es faltante aunque SOL la dé con ceros y en minúsculas", async () => {
    const c = await conPropuesta();
    await b.v.sembrarVentas(E.tenantId, c.id, [fila("B001", 291)], {
      usuarioId: E.titular.id,
    });
    await b.sembrarCruce(E.tenantId, c.id, [
      emitido({ serie: "b001", numero: "00291" }),
      emitido({ numero: "290" }),
    ]);
    const r = await leer(contador, c);
    expect(r.status, r.text).toBe(200);
    expect(r.body.faltantes).toEqual([]);
    expect(r.body.conteos).toEqual({
      emitidos: 2,
      vigentes: 2,
      anulados: 0,
      faltantes: 0,
    });
  });

  it("a la inversa: la propuesta tiene 00291 en minúsculas y SOL da B001-291: tampoco es faltante", async () => {
    const c = await nuevo();
    await b.v.sembrarVentas(E.tenantId, c.id, [fila("b001", "00291")], {
      usuarioId: E.titular.id,
    });
    await b.sembrarCruce(E.tenantId, c.id, [emitido({ numero: "291" })]);
    expect((await leer(contador, c)).body.faltantes).toEqual([]);
  });

  it("una venta excluida (012b) y una agregada a mano cuentan como presentes, no como faltantes", async () => {
    const c = await conPropuesta();
    const [excluida] = await b.v.sembrarVentas(
      E.tenantId,
      c.id,
      [fila("B001", 295)],
      { usuarioId: E.titular.id },
    );
    await b.excluir(E.tenantId, c.id, excluida!, contador.id);
    await b.v.sembrarVentas(E.tenantId, c.id, [fila("B001", 296)], {
      usuarioId: contador.id,
      origen: "manual",
    });
    await b.sembrarCruce(E.tenantId, c.id, [
      ...emitidosCaso291(),
      emitido({ numero: "295" }),
      emitido({ numero: "296" }),
      emitido({ numero: "297" }),
    ]);
    const r = await leer(contador, c);
    expect(r.status, r.text).toBe(200);
    expect(claves(r.body.faltantes)).toEqual(["03|B001|291", "03|B001|297"]);
    expect(r.body.conteos.faltantes).toBe(2);
  });

  it("un anulado sale en anulados[] y no en los faltantes, aunque no esté en la propuesta; no tiene conteo de faltante", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, [
      ...emitidosCaso291(),
      emitido({
        tipo: "01",
        serie: "F001",
        numero: "9",
        estado: "anulado",
        total: "236.00",
        baseGravada: "200.00",
        igv: "36.00",
      }),
    ]);
    const r = await leer(contador, c);
    expect(r.status, r.text).toBe(200);
    expect(claves(r.body.faltantes)).toEqual(["03|B001|291"]);
    expect(claves(r.body.anulados)).toEqual(["01|F001|9"]);
    expect(r.body.anulados[0]).toMatchObject({
      estado: "anulado",
      total: "236.00",
    });
    expect(r.body.conteos).toEqual({
      emitidos: 4,
      vigentes: 3,
      anulados: 1,
      faltantes: 1,
    });
  });

  it("un anulado que SÍ está en la propuesta tampoco es faltante", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, [
      emitido({ numero: "290", estado: "anulado" }),
    ]);
    const r = await leer(contador, c);
    expect(r.body.faltantes).toEqual([]);
    expect(claves(r.body.anulados)).toEqual(["03|B001|290"]);
  });

  it("el orden es tipo, serie y número NUMÉRICO (9 antes que 10), sin importar el orden de SOL", async () => {
    const c = await nuevo();
    await b.sembrarCruce(E.tenantId, c.id, [
      emitido({ tipo: "07", serie: "BC01", numero: "2" }),
      emitido({ numero: "10" }),
      emitido({ tipo: "01", serie: "F002", numero: "1" }),
      emitido({ numero: "9" }),
      emitido({ tipo: "01", serie: "F001", numero: "20" }),
      emitido({ serie: "B002", numero: "1" }),
    ]);
    const r = await leer(contador, c);
    expect(claves(r.body.faltantes)).toEqual([
      "01|F001|20",
      "01|F002|1",
      "03|B001|9",
      "03|B001|10",
      "03|B002|1",
      "07|BC01|2",
    ]);
  });

  it("lo que SOL no da (componentes nulos) viaja como null, no como 0.00; la fuente y la fecha viajan tal cual", async () => {
    const c = await nuevo();
    await b.sembrarCruce(E.tenantId, c.id, [
      emitido({
        numero: "300",
        baseGravada: null,
        igv: null,
        exonerada: null,
        inafecta: null,
        isc: null,
        icbper: null,
        otros: null,
        tipoDocReceptor: null,
        nombreReceptor: null,
        docReceptor: "-",
        fuente: "sistema_propio",
        fecha: "2026-10-31",
      }),
    ]);
    const f = (await leer(contador, c)).body.faltantes[0];
    expect(f).toMatchObject({
      baseGravada: null,
      igv: null,
      exonerada: null,
      inafecta: null,
      isc: null,
      icbper: null,
      otros: null,
      tipoDocReceptor: null,
      nombreReceptor: null,
      docReceptor: "-",
      total: "118.00",
      fuente: "sistema_propio",
      fechaEmision: "2026-10-31",
    });
    // La tarjeta lo prellena con "0.00" y el contador completa (plan, Frontend): el cuerpo de 013 sigue cuadrando 0 + 0 ≠ 118 -> 400.
    const r = await agregar(contador, c, b.ventaDesde(f));
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo: "venta_descuadrada" });
  });

  it("usa el ÚLTIMO cruce del periodo (repetir crea un encabezado nuevo): lo del anterior no se mezcla", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, [
      ...emitidosCaso291(),
      emitido({ numero: "293" }),
    ]);
    await b.sembrarCruce(E.tenantId, c.id, [
      ...emitidosCaso291(),
      emitido({ numero: "294" }),
    ]);
    expect(await b.crucesBd(c.id)).toHaveLength(2);
    const r = await leer(contador, c);
    expect(claves(r.body.faltantes)).toEqual(["03|B001|291", "03|B001|294"]);
    expect(r.body.conteos).toEqual({
      emitidos: 4,
      vigentes: 4,
      anulados: 0,
      faltantes: 2,
    });
  });

  it("calcula con las ventas ACTUALES: una venta SIRE que llega después de cruzar deja de ser faltante sin recruzar", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, emitidosCaso291());
    expect(claves((await leer(contador, c)).body.faltantes)).toEqual([
      "03|B001|291",
    ]);
    await b.v.sembrarVentas(E.tenantId, c.id, [fila("B001", 291)], {
      usuarioId: E.titular.id,
    });
    expect((await leer(contador, c)).body.faltantes).toEqual([]);
  });

  it("un periodo sin ventas cargadas (propuesta vacía) lista todo lo vigente como faltante", async () => {
    const c = await nuevo();
    await b.sembrarCruce(E.tenantId, c.id, emitidosCaso291());
    const r = await leer(contador, c);
    expect(claves(r.body.faltantes)).toEqual([
      "03|B001|290",
      "03|B001|291",
      "03|B001|292",
    ]);
    expect(r.body.conteos.faltantes).toBe(3);
  });

  it("el cruce es de lectura: GET no escribe ventas, cruces, trabajos ni auditoría", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, emitidosCaso291());
    const antes = (await b.foto(E.tenantId, c.id)) as any;
    const auditoriaAntes = (await b.textoAuditoria(E.tenantId)).length;
    for (let i = 0; i < 3; i++)
      expect((await leer(contador, c)).status).toBe(200);
    expect(await b.foto(E.tenantId, c.id)).toEqual(antes);
    expect((await b.textoAuditoria(E.tenantId)).length).toBe(auditoriaAntes);
  });
});

// --- CA-5 (USD) ---------------------------------------------------------------------------------------------------------------------

describe("CA-5 · factura en USD con tipo de cambio de 3 decimales", () => {
  const usd = () =>
    emitido({
      tipo: "01",
      serie: "F002",
      numero: "15",
      fecha: "2026-10-12",
      tipoDocReceptor: "6",
      docReceptor: "20700000011",
      nombreReceptor: "Empresa de prueba SAC",
      moneda: "USD",
      tipoCambio: "3.752",
      baseGravada: "1000.00",
      igv: "180.00",
      total: "1180.00",
    });

  it("el cruce entrega tipoCambio 3.752 y los montos sin perder decimales; se prellena y se guarda igual", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, [usd()]);
    const f = (await leer(contador, c)).body.faltantes[0];
    expect(f).toMatchObject({
      moneda: "USD",
      tipoCambio: "3.752",
      baseGravada: "1000.00",
      igv: "180.00",
      total: "1180.00",
      clave: "01|F002|15",
    });
    expect(typeof f.tipoCambio).toBe("string");

    // 072 (corte 2, R-7): se envían los dólares del emitido y se guardan los soles.
    const r = await agregar(contador, c, b.ventaDesde(f));
    expect(r.status, r.text).toBe(201);
    expect(r.body).toMatchObject({
      moneda: "USD",
      tipoCambio: "3.752",
      total: "4427.36",
      tipoDocContraparte: "6",
      docContraparte: "20700000011",
    });
    const guardada = (await b.v.ventas(c.id)).find((x) => x.id === r.body.id)!;
    expect(guardada).toMatchObject({
      moneda: "USD",
      tipo_cambio: "3.752",
      base_gravada: "3752.00",
      igv: "675.36",
      total: "4427.36",
    });
    expect((await leer(contador, c)).body.faltantes).toEqual([]);
  });

  it("descuadrada (el contador cambia el total): 400 venta_descuadrada y no se guarda nada", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, [usd()]);
    const f = (await leer(contador, c)).body.faltantes[0];
    const antes = await b.v.ventas(c.id);
    const r = await agregar(contador, c, {
      ...b.ventaDesde(f),
      total: "1180.01",
    });
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo: "venta_descuadrada" });
    expect(await b.v.ventas(c.id)).toEqual(antes);
    expect(claves((await leer(contador, c)).body.faltantes)).toEqual([
      "01|F002|15",
    ]); // sigue faltando
  });
});

// --- CA-6 (periodo generado, permisos de agregar) --------------------------------------------------------------------------------------

describe("CA-6 · con el periodo generado el cruce corre y «Agregar» da 409 periodo_generado", () => {
  it("POST cruce-sol 202 y GET 200; agregar la faltante: 409 periodo_generado y nada se guarda", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, emitidosCaso291());
    await b.estadoVentas(E.tenantId, c.id, "generado", contador.id);

    const pedido = await solicitar(contador, c);
    expect(pedido.status, pedido.text).toBe(202);
    const r = await leer(contador, c);
    expect(r.status, r.text).toBe(200);
    expect(claves(r.body.faltantes)).toEqual(["03|B001|291"]);

    const antes = await b.v.ventas(c.id);
    const agregada = await agregar(
      contador,
      c,
      b.ventaDesde(r.body.faltantes[0]),
    );
    expect(agregada.status, agregada.text).toBe(409);
    expect(agregada.body).toEqual({ codigo: "periodo_generado" });
    expect(await b.v.ventas(c.id)).toEqual(antes);
    expect(claves((await leer(contador, c)).body.faltantes)).toEqual([
      "03|B001|291",
    ]); // sigue faltando
  });

  it("agregar sigue pidiendo sire.clasificar: lectura recibe 403 aunque lea el cruce", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, emitidosCaso291());
    const f = (await leer(lectura, c)).body.faltantes[0];
    expect(f?.clave).toBe("03|B001|291"); // control: lectura ve el cruce
    const r = await agregar(lectura, c, b.ventaDesde(f));
    expect(r.status, r.text).toBe(403);
    expect(r.body).toEqual(PERMISO_DENEGADO);
    expect(await b.v.ventas(c.id)).toHaveLength(2);
  });
});

// --- CA-8 (secretos, trazas, texto) --------------------------------------------------------------------------------------------------

describe("CA-8 · ni claves, ni montos, ni documentos en logs, errores ni auditoría; el <script> viaja como texto", () => {
  const sucio = () =>
    emitido({
      numero: "777",
      nombreReceptor: CANARIO.nombre,
      docReceptor: CANARIO.docReceptor,
      baseGravada: CANARIO.base,
      igv: CANARIO.igv,
      total: CANARIO.total,
    });
  const CANARIOS = [
    CANARIO.nombre,
    CANARIO.docReceptor,
    CANARIO.total,
    CANARIO.base,
    CANARIO.igv,
    CANARIO.clave,
  ];

  it("un <script> del nombre sale tal cual como texto JSON, sin transformarse ni escaparse", async () => {
    const c = await conPropuesta();
    const nombre = "<script>alert(1)</script>";
    await b.sembrarCruce(E.tenantId, c.id, [
      emitido({ numero: "800", nombreReceptor: nombre }),
    ]);
    const r = await leer(contador, c);
    expect(r.status, r.text).toBe(200);
    expect(r.body.faltantes[0].nombreReceptor).toBe(nombre);
    expect(String(r.headers["content-type"])).toMatch(/application\/json/);
  });

  it("GET con montos y documento canarios: ni los logs ni la auditoría los llevan", async () => {
    const c = await conPropuesta();
    await b.sembrarCruce(E.tenantId, c.id, [sucio()]);
    const { resultado: r, logs } = await capturarLogs(() => leer(contador, c));
    expect(r.status, r.text).toBe(200);
    expect(r.body.faltantes[0]).toMatchObject({
      total: CANARIO.total,
      docReceptor: CANARIO.docReceptor,
    }); // control: sí van en el cuerpo
    for (const t of CANARIOS) expect(logs, t).not.toContain(t);
    const auditoria = await b.textoAuditoria(E.tenantId);
    for (const t of CANARIOS) expect(auditoria, t).not.toContain(t);
  });

  it("POST: ni la respuesta, ni los logs, ni la auditoría llevan el RUC del cliente ni una clave puesta en el cuerpo", async () => {
    const c = await nuevo();
    const { resultado: r, logs } = await capturarLogs(() =>
      b.v.llamar(contador, "POST", rutaCruce(c.id), {
        claveSol: CANARIO.clave,
      }),
    );
    expect([202, 400], r.text).toContain(r.status); // la clave en el cuerpo se ignora o se rechaza, pero nunca se refleja
    expect(r.text).not.toContain(CANARIO.clave);
    expect(logs).not.toContain(CANARIO.clave);
    const ok = await capturarLogs(() => solicitar(contador, c));
    expect([200, 202], ok.resultado.text).toContain(ok.resultado.status);
    expect(ok.logs).not.toContain(c.ruc);
    expect(ok.resultado.text).not.toContain(c.ruc);
    expect(await b.textoAuditoria(E.tenantId)).not.toContain(CANARIO.clave);
    expect(await b.textoAuditoria(E.tenantId)).not.toContain(c.ruc);
  });

  it("los errores de 404, 403 y 409 no llevan datos del cliente ni montos", async () => {
    const c = await nuevo({ sol: "invalida" });
    await b.sembrarCruce(E.tenantId, c.id, [sucio()]);
    const casos: [Awaited<ReturnType<typeof solicitar>>, number][] = [
      [await solicitar(contador, c), 409],
      [await solicitar(lectura, c), 403],
      [await leer(contadorAjeno, c), 404],
    ];
    expect((await leer(contador, c)).status).toBe(200); // control: la ruta existe para quien sí puede
    for (const [r, estado] of casos) {
      expect(r.status, r.text).toBe(estado);
      expect(r.text).not.toContain(c.ruc);
      expect(r.text).not.toContain(CANARIO.total);
      expect(r.text).not.toContain(CANARIO.docReceptor);
      expect(r.text).not.toContain(CANARIO.nombre);
    }
  });
});

// Spec 059a (R-4, CA-2; P-4 aprobada). `CruceVentasDto.excluidas`: emitidos VIGENTES del cruce cuya clave es la de una venta excluida,
// en el orden de `faltantes`. No son faltantes y `conteos` no gana claves.
describe("059 CA-2 · emitidas en SOL y excluidas de la propuesta", () => {
  const f001 = (numero: string, extra: Record<string, unknown> = {}) =>
    emitido({ tipo: "01", serie: "F001", numero, baseGravada: "100.00", igv: "18.00", total: "118.00", ...extra });
  async function conF001(numeros: number[], excluidos: number[]): Promise<Cliente> {
    const c = await nuevo();
    const ids = await b.v.sembrarVentas(
      E.tenantId,
      c.id,
      numeros.map((n) => fila("F001", n, { tipo: "01" })),
      { usuarioId: E.titular.id },
    );
    for (const [i, n] of numeros.entries()) if (excluidos.includes(n)) await b.excluir(E.tenantId, c.id, ids[i]!, contador.id);
    return c;
  }

  it("F001-11 excluida y vigente en SOL: en excluidas, con la forma de un emitido, y no en faltantes", async () => {
    const c = await conF001([10, 11, 12], [11]);
    await b.sembrarCruce(E.tenantId, c.id, [f001("10"), f001("11"), f001("12")]);
    const r = await leer(contador, c);
    expect(r.status, r.text).toBe(200);
    expect(r.body.faltantes).toEqual([]);
    expect(r.body.conteos).toEqual({ emitidos: 3, vigentes: 3, anulados: 0, faltantes: 0 });
    expect(claves(r.body.excluidas)).toEqual(["01|F001|11"]);
    expect(Object.keys(r.body.excluidas[0]).sort()).toEqual(CLAVES_EMITIDO);
    expect(r.body.excluidas[0]).toMatchObject({ serie: "F001", numero: "11", total: "118.00", estado: "vigente" });
  });

  it("sin excluidas la lista va vacía; excluir después la llena sin volver a cruzar", async () => {
    const c = await conF001([10, 11], []);
    await b.sembrarCruce(E.tenantId, c.id, [f001("10"), f001("11")]);
    expect((await leer(contador, c)).body.excluidas).toEqual([]);
    const [fila11] = (await b.v.ventas(c.id)).filter((x) => x.numero === "11");
    await b.excluir(E.tenantId, c.id, fila11!.id, contador.id);
    expect(claves((await leer(contador, c)).body.excluidas)).toEqual(["01|F001|11"]);
  });

  it("anulada en SOL y excluida: solo en anulados; excluida que SOL no lista: en ninguna; orden numérico", async () => {
    const c = await conF001([9, 10, 11, 12], [9, 10, 11, 12]);
    await b.sembrarCruce(E.tenantId, c.id, [f001("10"), f001("9"), f001("11", { estado: "anulado" })]);
    const r = await leer(contador, c);
    expect(r.status, r.text).toBe(200);
    expect(claves(r.body.excluidas)).toEqual(["01|F001|9", "01|F001|10"]);
    expect(claves(r.body.anulados)).toEqual(["01|F001|11"]);
    expect(r.body.faltantes).toEqual([]);
  });
});
