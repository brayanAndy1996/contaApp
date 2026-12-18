// Spec 032 (T8): acceso a BD del envío (packages/db/src/envios) con una `tx` falsa: SQL a las funciones acotadas con sus
// parámetros, filas en camelCase, guardas de entrada (22023 sin ir a la BD) y errores reducidos a SQLSTATE + motivo (nunca el
// mensaje de pg). Las reglas reales (RLS, transiciones, carreras) las prueba tests/aislamiento/envios-032.int.spec.ts.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { errorPg, txFalso } from "../trabajos/soporte-prueba";
import {
  confirmarEnvio,
  encolarConsultaTicket,
  envioEnCurso,
  EnviosRepoError,
  erroresDeEnvio,
  escrituraSireHabilitada,
  fijarEscrituraSire,
  leerConfirmacionEnvio,
  leerEnvio,
  listarEnvios,
  prepararEnvio,
  transicionarEnvio,
} from "./index";

const ID = randomUUID();
const CLIENTE = randomUUID();
const SHA = Buffer.alloc(32, 7);
const FILA = {
  id: ID,
  cliente_id: CLIENTE,
  periodo: "202610",
  libro: "compras",
  operacion: "reemplazar",
  archivo_id: randomUUID(),
  sha256_zip: SHA,
  nom_archivo: "LE20123456789202610000804000211112.zip",
  estado: "en_proceso",
  num_ticket: "20261000012345",
  cod_estado_sunat: "01",
  proxima_consulta: new Date(),
  sin_coincidencia_en: null,
  creado_por: randomUUID(),
  creado_en: new Date(),
  actualizado_en: new Date(),
};
const conflicto = (motivo: string, code = "CA409") =>
  Object.assign(errorPg(code, "20123456789"), { message: `envio_sire: ${motivo}` });

async function codigo(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    expect(e).toBeInstanceOf(EnviosRepoError);
    const x = e as EnviosRepoError;
    return x.motivo ? `${x.codigo}:${x.motivo}` : x.codigo;
  }
}

describe("prepararEnvio y confirmarEnvio (backend)", () => {
  it("llaman a las funciones acotadas con los parámetros en orden y devuelven el id", async () => {
    const { tx, llamadas } = txFalso({ rows: [{ id: ID }] }, { rows: [{ id: ID }] });
    const archivoId = randomUUID();
    expect(
      await prepararEnvio(tx, { clienteId: CLIENTE, periodo: "202610", libro: "compras", operacion: "reemplazar", archivoId }),
    ).toBe(ID);
    expect(await confirmarEnvio(tx, { confirmacionId: ID, sha256: SHA, periodoEscrito: "202610" })).toBe(ID);
    expect(llamadas[0]!.texto).toContain("public.envio_sire_preparar(");
    expect(llamadas[0]!.valores).toEqual([CLIENTE, "202610", "compras", "reemplazar", archivoId]);
    expect(llamadas[1]!.texto).toContain("public.envio_sire_confirmar(");
    expect(llamadas[1]!.valores).toEqual([ID, SHA, "202610"]);
  });

  it("el CA409/CA422 sale con su motivo y sin el mensaje de pg; la entrada mal formada da 22023 sin ir a la BD", async () => {
    const { tx } = txFalso(conflicto("escritura_apagada"), conflicto("sha256_distinto", "CA422"));
    expect(
      await codigo(prepararEnvio(tx, { clienteId: CLIENTE, periodo: "202610", libro: "compras", operacion: "reemplazar", archivoId: ID })),
    ).toBe("CA409:escritura_apagada");
    const e = await confirmarEnvio(tx, { confirmacionId: ID, sha256: SHA, periodoEscrito: "202610" }).catch((x: unknown) => x);
    expect(e).toMatchObject({ codigo: "CA422", motivo: "sha256_distinto" });
    expect(JSON.stringify(e) + String((e as Error).message)).not.toContain("20123456789");

    const vacia = txFalso();
    expect(
      await codigo(prepararEnvio(vacia.tx, { clienteId: "x", periodo: "202610", libro: "compras", operacion: "aceptar", archivoId: ID })),
    ).toBe("22023");
    expect(await codigo(confirmarEnvio(vacia.tx, { confirmacionId: ID, sha256: Buffer.alloc(31), periodoEscrito: "202610" }))).toBe(
      "22023",
    );
    expect(vacia.llamadas).toEqual([]);
  });
});

describe("transicionarEnvio (worker)", () => {
  it("pasa destino, código, ticket, próxima consulta y los errores como JSON; devuelve el estado", async () => {
    const { tx, llamadas } = txFalso({ rows: [{ estado: "con_errores" }] });
    const errores = [{ cod: "1024", mensaje: "El archivo fue previamente enviado", linea: 3 }];
    expect(await transicionarEnvio(tx, { envioId: ID, hacia: "con_errores", cod: "03", errores })).toBe("con_errores");
    expect(llamadas[0]!.texto).toContain("public.envio_sire_transicionar(");
    expect(llamadas[0]!.valores).toEqual([ID, "con_errores", "03", null, null, JSON.stringify(errores)]);
  });

  it("transición inválida -> CA409 transicion_invalida; más de 200 errores -> 22023 sin ir a la BD", async () => {
    const { tx } = txFalso(conflicto("transicion_invalida"));
    expect(await codigo(transicionarEnvio(tx, { envioId: ID, hacia: "subiendo" }))).toBe("CA409:transicion_invalida");
    const vacia = txFalso();
    const muchos = Array.from({ length: 201 }, () => ({ cod: "1", mensaje: "x", linea: null }));
    expect(await codigo(transicionarEnvio(vacia.tx, { envioId: ID, hacia: "rechazado", errores: muchos }))).toBe("22023");
    expect(vacia.llamadas).toEqual([]);
  });
});

describe("encolarConsultaTicket (worker, T10b D-22)", () => {
  it("llama a la función acotada con el envío y la hora; devuelve el trabajo y si es nuevo", async () => {
    const trabajo = randomUUID();
    const creado = new Date();
    const { tx, llamadas } = txFalso({ rows: [{ id: trabajo, nuevo: true, estado: "en_cola", creado_en: creado }] });
    const desde = new Date(Date.now() + 5_000);
    expect(await encolarConsultaTicket(tx, { envioId: ID, disponibleDesde: desde })).toEqual({
      trabajoId: trabajo,
      nuevo: true,
      estado: "en_cola",
      creadoEn: creado,
    });
    expect(llamadas[0]!.texto).toContain("public.envio_sire_encolar_consulta(");
    expect(llamadas[0]!.valores).toEqual([ID, desde]);
  });

  it("envío final -> CA409 transicion_invalida; id o fecha inválidos -> 22023 sin ir a la BD", async () => {
    const { tx } = txFalso(conflicto("transicion_invalida"));
    expect(await codigo(encolarConsultaTicket(tx, { envioId: ID, disponibleDesde: new Date() }))).toBe("CA409:transicion_invalida");
    const vacia = txFalso();
    expect(await codigo(encolarConsultaTicket(vacia.tx, { envioId: "x", disponibleDesde: new Date() }))).toBe("22023");
    expect(await codigo(encolarConsultaTicket(vacia.tx, { envioId: ID, disponibleDesde: new Date(Number.NaN) }))).toBe("22023");
    expect(vacia.llamadas).toEqual([]);
  });
});

describe("fijarEscrituraSire (super-admin)", () => {
  it("devuelve el valor nuevo", async () => {
    const { tx, llamadas } = txFalso({ rows: [{ habilitada: true }] });
    expect(await fijarEscrituraSire(tx, { tokenHash: Buffer.alloc(32, 1), tenantId: ID, habilitada: true })).toBe(true);
    expect(llamadas[0]!.texto).toContain("auth.estudio_escritura_sire_fijar(");
  });

  it("sesión que no es de plataforma -> 42501", async () => {
    const { tx } = txFalso(errorPg("42501"));
    expect(await codigo(fijarEscrituraSire(tx, { tokenHash: Buffer.alloc(32, 1), tenantId: ID, habilitada: false }))).toBe("42501");
  });
});

describe("lecturas", () => {
  it("leerEnvio, listarEnvios y envioEnCurso devuelven filas en camelCase", async () => {
    const { tx } = txFalso({ rows: [FILA] });
    const e = await leerEnvio(tx, ID);
    expect(e).toMatchObject({ id: ID, clienteId: CLIENTE, estado: "en_proceso", numTicket: "20261000012345", sinCoincidenciaEn: null });
    expect(await listarEnvios(tx, { clienteId: CLIENTE, periodo: "202610", libro: "compras" })).toHaveLength(1);
    expect((await envioEnCurso(tx, { clienteId: CLIENTE, periodo: "202610", libro: "compras" }))?.id).toBe(ID);
  });

  it("ids que no son uuid no van a la BD; un error de pg sale solo con su SQLSTATE", async () => {
    const vacia = txFalso();
    expect(await leerEnvio(vacia.tx, "no-es-uuid")).toBeNull();
    expect(await leerConfirmacionEnvio(vacia.tx, "1234")).toBeNull();
    expect(await erroresDeEnvio(vacia.tx, "x")).toEqual({ errores: [], total: 0 });
    expect(await listarEnvios(vacia.tx, { clienteId: "x", periodo: "202610", libro: "compras" })).toEqual([]);
    expect(vacia.llamadas).toEqual([]);
    const { tx } = txFalso(errorPg("42501"));
    expect(await codigo(leerEnvio(tx, ID))).toBe("42501");
  });

  it("erroresDeEnvio devuelve la lista y el total; escrituraSireHabilitada lee la bandera (false si no se ve)", async () => {
    const { tx } = txFalso(
      { rows: [{ cod: "1024", mensaje: "m", linea: null }] },
      { rows: [{ n: 1 }] },
      { rows: [{ escritura_sire: true }] },
      { rows: [] },
    );
    expect(await erroresDeEnvio(tx, ID)).toEqual({ errores: [{ cod: "1024", mensaje: "m", linea: null }], total: 1 });
    expect(await escrituraSireHabilitada(tx)).toBe(true);
    expect(await escrituraSireHabilitada(tx)).toBe(false);
  });
});
