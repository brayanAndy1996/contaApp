import type { EnvioSireFila, VersionArchivo } from "@contapp/db";
import { describe, expect, it } from "vitest";
import { aEnvioVista, aResumenEnvio } from "./vistas.js";

// Spec 032 (T20c): las vistas de un envío y de su resumen (R-5): qué sale al usuario y qué nunca (ruta del almacenamiento, SHA-256
// completo, estudio). Sin BD.

const ID = "0190a000-0000-7000-8000-0000000000e1";
const CREADOR = "0190a000-0000-7000-8000-0000000000f1";
const CLAVES_PROHIBIDAS = ["tenantId", "sha256Zip", "ruta", "archivoId", "clienteId"];

function fila(extra: Partial<EnvioSireFila> = {}): EnvioSireFila {
  return {
    id: ID,
    tenantId: "0190a000-0000-7000-8000-0000000000a1",
    clienteId: "0190a000-0000-7000-8000-0000000000c1",
    periodo: "202610",
    libro: "compras",
    operacion: "reemplazar",
    archivoId: "0190a000-0000-7000-8000-0000000000b1",
    sha256Zip: Buffer.alloc(32, 7),
    nomArchivo: "LE20700000002202610000804002111.zip",
    estado: "en_proceso",
    numTicket: "202610000001",
    codEstadoSunat: "02",
    proximaConsulta: new Date("2026-10-05T10:00:05.000Z"),
    sinCoincidenciaEn: new Date("2026-10-05T11:00:00.000Z"),
    creadoPor: CREADOR,
    creadoEn: new Date("2026-10-05T10:00:00.000Z"),
    actualizadoEn: new Date("2026-10-05T10:00:01.000Z"),
    ...extra,
  } as EnvioSireFila;
}

const autores = new Map([[CREADOR, { id: CREADOR, nombre: "Ana Pérez", activo: true }]]);

describe("aEnvioVista", () => {
  it("fechas en ISO, versión, autor resuelto y ninguna clave interna (estudio, SHA-256, archivo, cliente)", () => {
    const v = aEnvioVista(fila(), 3, autores);
    expect(v).toMatchObject({
      id: ID,
      libro: "compras",
      periodo: "202610",
      operacion: "reemplazar",
      estado: "en_proceso",
      numTicket: "202610000001",
      codEstadoSunat: "02",
      version: 3,
      creadoPor: CREADOR,
      autor: { id: CREADOR, nombre: "Ana Pérez", activo: true },
      creadoEn: "2026-10-05T10:00:00.000Z",
      actualizadoEn: "2026-10-05T10:00:01.000Z",
      proximaConsulta: "2026-10-05T10:00:05.000Z",
      sinCoincidenciaEn: "2026-10-05T11:00:00.000Z",
    });
    for (const c of CLAVES_PROHIBIDAS) expect(v).not.toHaveProperty(c);
  });

  it("sin próxima consulta ni «verificado sin coincidencia» van en null; sin archivo, versión null; autor desconocido no es un hueco", () => {
    const v = aEnvioVista(fila({ proximaConsulta: null, sinCoincidenciaEn: null }), null, new Map());
    expect(v.proximaConsulta).toBeNull();
    expect(v.sinCoincidenciaEn).toBeNull();
    expect(v.version).toBeNull();
    expect(v.autor).toEqual({ id: CREADOR, nombre: null, activo: false });
  });
});

describe("aResumenEnvio (lo que ve el usuario antes de confirmar, R-5)", () => {
  const version = {
    periodo: "202610",
    libro: "ventas",
    version: 2,
    nombreZip: "LE20700000002202610001404002111.zip",
    lineas: 12,
    modificadas: 1,
    excluidas: 2,
    agregadas: 3,
    impactoIgvDg: "-5.00",
    impactoIgvDgng: null,
    impactoIgvDng: "1.50",
    impactoIgvTotal: "-3.50",
    sha256Zip: "a".repeat(64),
    ruta: "archivos/estudio/cliente/archivo.zip",
  } as unknown as VersionArchivo;

  it("RUC, razón social, versión, filas, cambios e impacto; el SHA-256 abreviado a 12 y sin la ruta del almacenamiento", () => {
    const r = aResumenEnvio({ ruc: "20700000002", razonSocial: "Empresa SAC" }, version, "aceptar");
    expect(r).toEqual({
      ruc: "20700000002",
      razonSocial: "Empresa SAC",
      periodo: "202610",
      libro: "ventas",
      operacion: "aceptar",
      version: 2,
      nombreArchivo: "LE20700000002202610001404002111.zip",
      filas: 12,
      resumen: {
        modificadas: 1,
        excluidas: 2,
        agregadas: 3,
        impactoIgv: { DG: "-5.00", DGNG: null, DNG: "1.50", total: "-3.50" },
        filasSinConvertir: [],
      },
      sha256Abreviado: "a".repeat(12),
    });
    expect(JSON.stringify(r)).not.toContain("archivos/");
    expect(JSON.stringify(r)).not.toContain("a".repeat(13));
  });
});
