/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 044 (T2, rojo): «Importar propuesta» de COMPRAS con el archivo real del SIRE (TXT de 80 columnas o ese TXT en un ZIP):
// RF-060 «o importarla», diferida por 014 (DU-8) hasta conocer el formato real; A3, A4, A5, A6, A7; CA-2 (parte HTTP), CA-3, CA-4, CA-5,
// CA-6, CA-7. El trabajo y sus efectos los prueba el worker (`importar-propuesta*.spec.ts`).
// Contrato (plan «Contratos» y «Archivos»; el cuerpo es el archivo crudo `application/octet-stream`, el estudio sale de la sesión):
//  - POST …/compras/importar/vista-previa -> 200 `{ filas: [{ n, estado: "valida" | "error", motivos }], validas, conError }` (misma forma que
//    la de ventas; `n` = línea del archivo, la primera de datos es la 2). `mapearCompras(leerTxt(bytes), { ruc, periodo })` con el RUC del
//    cliente y el periodo de la ruta. NO escribe nada (ni BD, ni storage, ni cola) y no lleva contenido de celdas.
//  - POST …/compras/importar/confirmar -> 202 `{ trabajoId }` y nada más. Revalida, guarda el archivo tal como llegó en
//    `importaciones/{tenant}/{cliente}/…` (la ruta va en `parametros.objeto`), encola `sire.propuesta.importar` con
//    `{ periodo, libro: "compras", objeto }` (`creado_por` = quien confirmó) y registra la auditoría `compras.propuesta_importada`
//    (`datos` = { periodo, trabajoId }: sin montos, sin RUC de proveedores, sin contenido). No escribe compras: eso es del worker.
//  - Permiso `sire.descargar` (403 `permiso_denegado`); cliente no asignado o de otro estudio = 404 `no_encontrado`; periodo `generado` = 409
//    `periodo_generado`; archivado = 409 `cliente_archivado`; periodo mal formado = 400 `solicitud_invalida`.
//  - Errores del archivo (mismos códigos y estados que ventas): `archivo_ajeno` 422, `columnas_faltantes` 400, `filas_con_errores` 422,
//    `columna_sin_equivalente` 422, `archivo_invalido` 400 (vacío, ZIP malo, TXT que no es UTF-8, xlsx o CSV: compras no tiene formato
//    provisional), `archivo_demasiado_grande` 413 sobre 8 MB. Siempre sin guardar nada.
//  - El formato real se acepta en todos los entornos, también con `NODE_ENV=production` (A5).
// Rojo: las dos rutas no existen (404 de ruta).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { leerTxt, mapearCompras } from "@contapp/sire-archivo";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirBancoCompras,
  base,
  PERIODO,
  type Actor,
  type BancoCompras,
  type Estudio,
} from "../../../test/soporte-compras.js";
import {
  conCelda,
  COMPRAS_REAL,
  enZip,
  filasDeDatos,
  fixtureSire,
  RUC_FIXTURE,
  sinColumna,
  VENTAS_REAL,
} from "../../../test/soporte-sire-archivo.js";
import { archivosBajo, prepararStorage, trabajosDeTipo, type StoragePrueba } from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

const TIPO = "sire.propuesta.importar";
const TXT = fixtureSire(COMPRAS_REAL);
const ZIP = enZip(TXT, "LE20700000002202610.txt");
const FILAS = filasDeDatos(TXT);

let st: StoragePrueba;
let v: BancoCompras;
/** Estudio de las pruebas que NO escriben: cliente con el RUC del contribuyente de prueba. */
let F: Estudio;
let real: { id: string; ruc: string };
let contador: Actor;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
  F = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(F.tenantId, "contador");
  real = await v.cliente(F, { ruc: RUC_FIXTURE, responsable: contador.id });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await v?.cerrar();
  st?.restaurar();
});

const ruta = (clienteId: string, paso: "vista-previa" | "confirmar", periodo = PERIODO) =>
  `${base(clienteId, periodo)}/importar/${paso}`;
const previa = (a: Actor, clienteId: string, bytes: Uint8Array, periodo?: string) =>
  v.bin(a, "POST", ruta(clienteId, "vista-previa", periodo), bytes);
const confirmar = (a: Actor, clienteId: string, bytes: Uint8Array, periodo?: string) =>
  v.bin(a, "POST", ruta(clienteId, "confirmar", periodo), bytes);
const enRedis = (cola: string, tenantId: string, id: string) =>
  v.b.redis.zscore(v.b.claves.pend(cola, tenantId), id) as Promise<string | null>;
const objetos = (tenantId: string, clienteId: string) => archivosBajo(st.dir, `importaciones/${tenantId}/${clienteId}/`);

/** Estudio y cliente nuevos con el RUC del contribuyente de prueba (un RUC es único por estudio): las pruebas que escriben. */
async function fresco(): Promise<{ F2: Estudio; c: { id: string; ruc: string }; a: Actor }> {
  const F2 = await v.estudio();
  const c = await v.cliente(F2, { ruc: RUC_FIXTURE });
  return { F2, c, a: F2.titular };
}

/** Nada quedó: ni compras ni propuestas ni trabajos ni auditoría ni objetos en storage. */
async function nadaGuardado(tenantId: string, clienteId: string): Promise<void> {
  const f = await v.foto(clienteId);
  expect(f.compras).toHaveLength(0);
  expect(f.propuestas).toBe(0);
  expect(await trabajosDeTipo(v, clienteId, TIPO)).toHaveLength(0);
  expect(objetos(tenantId, clienteId)).toEqual([]);
  expect(await v.b.sql("select 1 from auditoria where tenant_id = $1 and accion = 'compras.propuesta_importada'", [tenantId])).toHaveLength(0);
}

describe("CA-2 · vista previa: las filas válidas son las que produce el mapeo de 041 y no escribe nada", () => {
  it.each([
    ["TXT", TXT],
    ["ZIP con el TXT", ZIP],
  ] as const)("%s: 200, todas las filas de datos válidas (n desde 2), sin contenido de celdas", async (_n, bytes) => {
    const esperadas = mapearCompras(leerTxt(TXT), { ruc: RUC_FIXTURE, periodo: PERIODO });
    expect(esperadas).toHaveLength(FILAS);
    const r = await previa(contador, real.id, bytes);
    expect(r.status, r.texto).toBe(200);
    expect(r.json).toMatchObject({ validas: FILAS, conError: 0 });
    expect(r.json.filas.map((x: any) => [x.n, x.estado])).toEqual(
      Array.from({ length: FILAS }, (_, i) => [i + 2, "valida"]),
    );
    for (const prohibido of ["PRUEBA PROVEEDOR", "20700000011", "F001", "770.00"]) expect(r.texto).not.toContain(prohibido);
    await nadaGuardado(F.tenantId, real.id);
  });

  it("no toca el periodo del cliente: ni estado ni historial ni cola (foto antes y después)", async () => {
    const antes = await v.foto(real.id);
    expect((await previa(contador, real.id, TXT)).status).toBe(200);
    expect(await v.foto(real.id)).toEqual(antes);
  });
});

describe("CA-2 / A3 · confirmar: 202 con el trabajoId, guarda el archivo y encola sire.propuesta.importar", () => {
  it.each([
    ["TXT", TXT],
    ["ZIP con el TXT", ZIP],
  ] as const)("%s: 202 { trabajoId }, un objeto en importaciones/{tenant}/{cliente}/ y el trabajo en cola", async (_n, bytes) => {
    const { F2, c, a } = await fresco();
    const r = await confirmar(a, c.id, bytes);
    expect(r.status, r.texto).toBe(202);
    expect(Object.keys(r.json)).toEqual(["trabajoId"]);
    expect(r.json.trabajoId).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.headers["cache-control"]).toMatch(/no-store/);

    const filas = await trabajosDeTipo(v, c.id, TIPO);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      id: r.json.trabajoId,
      tenant_id: F2.tenantId,
      cliente_id: c.id,
      tipo: TIPO,
      estado: "en_cola",
      intentos: 0,
      creado_por: a.id,
      ruc: c.ruc,
    });
    const guardados = objetos(F2.tenantId, c.id);
    expect(guardados).toHaveLength(1);
    expect(filas[0].parametros).toEqual({ periodo: PERIODO, libro: "compras", objeto: guardados[0] });
    expect(readFileSync(join(st.dir, guardados[0]!))).toEqual(Buffer.from(bytes));
    expect(await enRedis(filas[0].cola, F2.tenantId, r.json.trabajoId)).not.toBeNull();
  });

  it("no escribe compras ni propuestas: eso es del worker (y no llama a SUNAT)", async () => {
    const { F2, c, a } = await fresco();
    const antes = await v.foto(c.id);
    const t0 = Date.now();
    const r = await confirmar(a, c.id, TXT);
    expect(r.status, r.texto).toBe(202);
    expect(Date.now() - t0).toBeLessThan(3000);
    const despues = await v.foto(c.id);
    expect(despues.compras).toEqual(antes.compras);
    expect(despues.propuestas).toBe(0);
    expect(objetos(F2.tenantId, c.id)).toHaveLength(1);
  });

  it("A7 · auditoría compras.propuesta_importada: quién y qué periodo, sin montos, sin RUC de proveedores, sin contenido", async () => {
    const { F2, c, a } = await fresco();
    const r = await confirmar(a, c.id, TXT);
    expect(r.status, r.texto).toBe(202);
    const aud = await v.b.sql(
      "select actor_tipo, usuario_id, cliente_id, datos from auditoria where tenant_id = $1 and accion = 'compras.propuesta_importada'",
      [F2.tenantId],
    );
    expect(aud).toHaveLength(1);
    expect(aud[0]).toMatchObject({ actor_tipo: "usuario", usuario_id: a.id, cliente_id: c.id });
    expect(aud[0].datos).toMatchObject({ periodo: PERIODO, trabajoId: r.json.trabajoId });
    const texto = JSON.stringify(aud[0].datos);
    for (const prohibido of ["PRUEBA PROVEEDOR", "20700000011", "770.00", "F001", "importaciones/"]) expect(texto).not.toContain(prohibido);
    expect(texto).not.toMatch(/\d+\.\d{2}/);
  });

  it("el nombre del archivo del usuario no entra en la ruta ni en la respuesta (la ruta solo lleva uuid)", async () => {
    const { F2, c, a } = await fresco();
    const r = await confirmar(a, c.id, TXT);
    expect(r.status).toBe(202);
    expect(objetos(F2.tenantId, c.id)[0]).toMatch(
      /^importaciones\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}(\.[a-z]+)?$/,
    );
  });

  it("CA-4 · con NODE_ENV=production el archivo real se acepta (vista previa 200, confirmar 202)", async () => {
    const { c, a } = await fresco();
    vi.stubEnv("NODE_ENV", "production");
    try {
      const p = await previa(a, c.id, TXT);
      expect(p.status, p.texto).toBe(200);
      const r = await confirmar(a, c.id, ZIP);
      expect(r.status, r.texto).toBe(202);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("CA-3 · RUC o periodo ajeno: 422 archivo_ajeno, sin guardar nada", () => {
  const AJENOS: Array<[string, Uint8Array]> = [
    ["una fila de otro RUC (fixture)", fixtureSire("compras-propuesta-202610-ruc-ajeno.txt")],
    ["una fila de otro periodo (fixture)", fixtureSire("compras-propuesta-202610-periodo-ajeno.txt")],
    ["una sola fila con otro RUC", conCelda(TXT, 4, "RUC", "20700000011")],
    ["una sola fila con otro periodo", conCelda(TXT, 4, "Periodo", "202609")],
    ["el TXT ajeno dentro de un ZIP", enZip(fixtureSire("compras-propuesta-202610-ruc-ajeno.txt"))],
  ];

  it.each(AJENOS)("%s: vista previa y confirmar", async (_n, bytes) => {
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, real.id, bytes);
      expect(r.status, r.texto).toBe(422);
      expect(r.json).toEqual({ codigo: "archivo_ajeno" });
    }
    await nadaGuardado(F.tenantId, real.id);
  });

  it("el archivo de 202610 subido al periodo 202609 de la ruta es ajeno", async () => {
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, real.id, TXT, "202609");
      expect(r.status, r.texto).toBe(422);
      expect(r.json).toEqual({ codigo: "archivo_ajeno" });
    }
    await nadaGuardado(F.tenantId, real.id);
  });

  it("el archivo del contribuyente de prueba subido a OTRO cliente (otro RUC) es ajeno", async () => {
    const otro = await v.cliente(F, { responsable: contador.id });
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, otro.id, TXT);
      expect(r.status, r.texto).toBe(422);
      expect(r.json).toEqual({ codigo: "archivo_ajeno" });
    }
    await nadaGuardado(F.tenantId, otro.id);
  });

  it("la respuesta no lleva el RUC del archivo ni el del cliente", async () => {
    const r = await confirmar(contador, real.id, fixtureSire("compras-propuesta-202610-ruc-ajeno.txt"));
    expect(r.status).toBe(422);
    expect(r.texto).not.toMatch(/\d{11}/);
  });
});

describe("CA-3 / CA-5 · archivo ilegible o de otro libro: se rechaza entero y no se guarda nada", () => {
  it("columna faltante (fixture) o quitada: 400 columnas_faltantes", async () => {
    for (const bytes of [fixtureSire("compras-propuesta-202610-columna-faltante.txt"), sinColumna(TXT, "Total CP")]) {
      for (const paso of [previa, confirmar]) {
        const r = await paso(contador, real.id, bytes);
        expect(r.status, r.texto).toBe(400);
        expect(r.json).toEqual({ codigo: "columnas_faltantes" });
      }
    }
    await nadaGuardado(F.tenantId, real.id);
  });

  it("columnas permutadas (mismos nombres, otro orden) o con una columna extra se aceptan", async () => {
    for (const nombre of ["compras-propuesta-202610-permutado.txt", "compras-propuesta-202610-columna-extra.txt"]) {
      const r = await previa(contador, real.id, fixtureSire(nombre));
      expect(r.status, `${nombre}: ${r.texto}`).toBe(200);
      expect(r.json).toMatchObject({ validas: FILAS, conError: 0 });
    }
  });

  it("un monto ilegible en una fila: 422 filas_con_errores", async () => {
    const malo = conCelda(TXT, 2, "BI Gravado DG", "12,5x");
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, real.id, malo);
      expect(r.status, r.texto).toBe(422);
      expect(r.json).toEqual({ codigo: "filas_con_errores" });
    }
    await nadaGuardado(F.tenantId, real.id);
  });

  it("el TXT de VENTAS subido en compras: 400 (columnas_faltantes o archivo_invalido)", async () => {
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, real.id, fixtureSire(VENTAS_REAL));
      expect(r.status, r.texto).toBe(400);
      expect(["columnas_faltantes", "archivo_invalido"]).toContain(r.json?.codigo);
    }
    await nadaGuardado(F.tenantId, real.id);
  });

  it("vacío, CSV, xlsx, ZIP truncado y ZIP con un TXT en latin1: 400 archivo_invalido (compras no tiene formato provisional)", async () => {
    const latin1 = new Uint8Array(Buffer.from(Buffer.from(TXT).toString("utf8"), "latin1"));
    const casos: Array<[string, Uint8Array]> = [
      ["vacío", new Uint8Array(0)],
      ["CSV", new TextEncoder().encode("tipo,serie,numero,total\n01,F001,1,118.00\n")],
      ["xlsx", enZip(new TextEncoder().encode("<Types/>"), "[Content_Types].xml")],
      ["ZIP truncado", ZIP.slice(0, Math.floor(ZIP.length / 2))],
      ["ZIP con un TXT en latin1", enZip(latin1)],
    ];
    for (const [nombre, bytes] of casos) {
      for (const paso of [previa, confirmar]) {
        const r = await paso(contador, real.id, bytes);
        expect(r.status, `${nombre}: ${r.texto}`).toBe(400);
        expect(r.json, nombre).toEqual({ codigo: "archivo_invalido" });
      }
    }
    await nadaGuardado(F.tenantId, real.id);
  });

  it("A6 · más de 8 MB: 413 y no se guarda nada", async () => {
    const grande = Buffer.alloc(9 * 1024 * 1024, 0x41);
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, real.id, grande);
      expect([413, 0], `${paso === previa ? "vista previa" : "confirmar"}: ${r.texto.slice(0, 80)}`).toContain(r.status);
      if (r.status === 413) expect(r.json?.codigo).toBe("archivo_demasiado_grande");
    }
    await nadaGuardado(F.tenantId, real.id);
  });
});

describe("CA-6 · columna sin equivalente con monto: 422 columna_sin_equivalente", () => {
  // 060a (T22): la respuesta nombra la columna y nunca el dato que traía.
  it.each([
    ["IMB", "987654.32"],
    ["Nro Final (Rango)", "87654321"],
  ])("%s con %s: se rechaza el archivo entero, también dentro de un ZIP, nombrando la columna", async (columna, monto) => {
    const malo = conCelda(TXT, 2, columna, monto);
    for (const bytes of [malo, enZip(malo)]) {
      for (const paso of [previa, confirmar]) {
        const r = await paso(contador, real.id, bytes);
        expect(r.status, `${columna}: ${r.texto}`).toBe(422);
        expect(r.json).toEqual({ codigo: "columna_sin_equivalente", columna });
        expect(r.texto).not.toContain(monto);
      }
    }
    await nadaGuardado(F.tenantId, real.id);
  });
});

describe("CA-7 · permisos y aislamiento: los mismos que la descarga", () => {
  it("el Dueño, el contador y el asistente asignados importan; lectura recibe 403 permiso_denegado y no se guarda nada", async () => {
    const F2 = await v.estudio();
    const p = v.b.c.p.b;
    const [con, asi, lec] = [await p.miembro(F2.tenantId, "contador"), await p.miembro(F2.tenantId, "asistente"), await p.miembro(F2.tenantId, "lectura")];
    const c = await v.cliente(F2, { ruc: RUC_FIXTURE, responsable: con.id, colaboradores: [asi.id, lec.id] });
    for (const paso of [previa, confirmar]) {
      const r = await paso(lec, c.id, TXT);
      expect(r.status).toBe(403);
      expect(r.json).toEqual({ codigo: "permiso_denegado" });
    }
    await nadaGuardado(F2.tenantId, c.id);
    for (const a of [F2.titular, con, asi]) {
      const r = await previa(a, c.id, TXT);
      expect(r.status, `${a.rol}: ${r.texto}`).toBe(200);
    }
    expect((await confirmar(asi, c.id, TXT)).status).toBe(202); // control: con permiso sí
    expect(await trabajosDeTipo(v, c.id, TIPO)).toHaveLength(1);
  });

  it("el contador no asignado recibe el mismo 404 que un cliente inexistente y no se lee ni guarda el archivo", async () => {
    const { F2, c } = await fresco(); // sin responsable ni colaboradores
    const noAsignado = await v.b.c.p.b.miembro(F2.tenantId, "contador");
    expect((await previa(F2.titular, c.id, TXT)).status).toBe(200); // control: la ruta existe
    for (const paso of [previa, confirmar]) {
      const r = await paso(noAsignado, c.id, TXT);
      expect(r.status).toBe(404);
      expect(r.json).toEqual({ codigo: "no_encontrado" });
      const inexistente = await paso(noAsignado, randomUUID(), TXT);
      expect([inexistente.status, inexistente.json]).toEqual([r.status, r.json]);
    }
    await nadaGuardado(F2.tenantId, c.id);
  });

  it("otro estudio: el cliente de F es un 404 para el Dueño de G", async () => {
    const G = await v.estudio();
    expect((await previa(F.titular, real.id, TXT)).status).toBe(200); // control: la ruta existe
    for (const paso of [previa, confirmar]) {
      const r = await paso(G.titular, real.id, TXT);
      expect(r.status).toBe(404);
      expect(r.json).toEqual({ codigo: "no_encontrado" });
    }
    expect(objetos(G.tenantId, real.id)).toEqual([]);
    await nadaGuardado(F.tenantId, real.id);
  });

  it("sin sesión: 401 y no se guarda nada", async () => {
    const { F2, c } = await fresco();
    for (const paso of ["vista-previa", "confirmar"] as const) {
      const r = await v.sinSesion("POST", ruta(c.id, paso));
      expect(r.status, r.text).toBe(401);
    }
    await nadaGuardado(F2.tenantId, c.id);
  });

  it("periodo generado: 409 periodo_generado en las dos rutas, para todos, y no se guarda nada", async () => {
    const { F2, c, a } = await fresco();
    await v.estadoPeriodo(F2.tenantId, c.id, PERIODO, "generado", a.id);
    for (const paso of [previa, confirmar]) {
      const r = await paso(a, c.id, TXT);
      expect(r.status, r.texto).toBe(409);
      expect(r.json).toEqual({ codigo: "periodo_generado" });
    }
    await nadaGuardado(F2.tenantId, c.id);
  });

  it("periodo revisado: sin sire.aprobar_generar 403 periodo_revisado; con él, 202", async () => {
    const F2 = await v.estudio();
    const asist = await v.b.c.p.b.miembro(F2.tenantId, "asistente");
    const a = F2.titular;
    const c = await v.cliente(F2, { ruc: RUC_FIXTURE, colaboradores: [asist.id] });
    await v.estadoPeriodo(F2.tenantId, c.id, PERIODO, "revisado", a.id);
    const bloq = await confirmar(asist, c.id, TXT);
    expect(bloq.status, bloq.texto).toBe(403);
    expect(bloq.json).toEqual({ codigo: "periodo_revisado" });
    expect(objetos(F2.tenantId, c.id)).toEqual([]);
    expect((await confirmar(a, c.id, TXT)).status).toBe(202);
  });

  it("cliente archivado: 409 cliente_archivado en confirmar y no se guarda nada", async () => {
    const F2 = await v.estudio();
    const c = await v.cliente(F2, { ruc: RUC_FIXTURE, archivado: true });
    const r = await confirmar(F2.titular, c.id, TXT);
    expect(r.status, r.texto).toBe(409);
    expect(r.json).toEqual({ codigo: "cliente_archivado" });
    await nadaGuardado(F2.tenantId, c.id);
  });

  it.each(["2026-10", "202613", "209912"])("periodo «%s»: 400 solicitud_invalida y no se guarda nada", async (periodo) => {
    for (const paso of [previa, confirmar]) {
      const r = await paso(contador, real.id, TXT, periodo);
      expect(r.status, r.texto).toBe(400);
      expect(r.json).toEqual({ codigo: "solicitud_invalida" });
    }
    await nadaGuardado(F.tenantId, real.id);
  });
});
