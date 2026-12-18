import { HttpStatus } from "@nestjs/common";
import { ComprasRepoError, EnviosRepoError, MOTIVOS_ENVIO_SIRE, VentasRepoError } from "@contapp/db";
import { describe, expect, it } from "vitest";
import { AccesoError } from "../acceso/errores.js";
import { EnviosError, traducirEnvios, traducirReabrir, type CodigoEnvios } from "./errores.js";

// Spec 032 (T20c): la traducción de lo que lanzan las funciones acotadas de la BD a HTTP (plan «HTTP»). Sin BD ni red: los errores
// se construyen como los deja `EnviosRepoError.desde` (SQLSTATE y motivo fijo, nunca el texto de la BD).

const CONFLICTOS: CodigoEnvios[] = [
  "escritura_apagada",
  "envio_en_curso",
  "version_no_vigente",
  "formato_no_oficial",
  "periodo_no_generado",
  "hay_cambios_pendientes",
  "sin_ticket_sin_errores",
  "confirmacion_ajena",
  "confirmacion_usada",
  "confirmacion_vencida",
  "estado_no_verificable",
  "credencial_invalida",
  "requiere_confirmacion_enviado",
];

describe("EnviosError", () => {
  it.each(CONFLICTOS)("%s: 409 con el cuerpo { codigo } y nada más", (codigo) => {
    const e = new EnviosError(codigo);
    expect(e.getStatus()).toBe(HttpStatus.CONFLICT);
    expect(e.getResponse()).toEqual({ codigo });
    expect(e.codigo).toBe(codigo);
    expect(e.name).toBe("EnviosError");
  });

  it.each(["sha256_distinto", "periodo_escrito_distinto"] as const)("%s: 422 (R-5, lo confirmado no coincide con lo que se enviará)", (codigo) => {
    const e = new EnviosError(codigo);
    expect(e.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(e.getResponse()).toEqual({ codigo });
  });
});

describe("traducirEnvios", () => {
  it.each(MOTIVOS_ENVIO_SIRE.filter((m) => m !== "transicion_invalida"))("el motivo fijo `%s` de la BD sale con su código", (motivo) => {
    const t = traducirEnvios(new EnviosRepoError("CA409", motivo));
    expect(t).toBeInstanceOf(EnviosError);
    expect((t as EnviosError).codigo).toBe(motivo);
  });

  it("`transicion_invalida` es de la máquina de estados del worker: no tiene código HTTP y el error sigue como llegó", () => {
    const e = new EnviosRepoError("CA409", "transicion_invalida");
    expect(traducirEnvios(e)).toBe(e);
  });

  it.each([
    ["42501", "permiso_denegado", HttpStatus.FORBIDDEN],
    ["P0002", "no_encontrado", HttpStatus.NOT_FOUND],
    ["55000", "cliente_archivado", HttpStatus.CONFLICT],
    ["22023", "solicitud_invalida", HttpStatus.BAD_REQUEST],
  ] as const)("el SQLSTATE %s es AccesoError `%s` (%i)", (sqlstate, codigo, estado) => {
    const t = traducirEnvios(new EnviosRepoError(sqlstate));
    expect(t).toBeInstanceOf(AccesoError);
    expect((t as AccesoError).getStatus()).toBe(estado);
    expect((t as AccesoError).getResponse()).toEqual({ codigo });
  });

  it("lo demás sigue como estaba (500 sin eco): otro SQLSTATE y lo que no es un error de envíos", () => {
    const otro = new EnviosRepoError("57014");
    expect(traducirEnvios(otro)).toBe(otro);
    const ajeno = new Error("otra cosa");
    expect(traducirEnvios(ajeno)).toBe(ajeno);
    expect(traducirEnvios(undefined)).toBeUndefined();
  });
});

describe("traducirReabrir (R-7 en BD: reabrir con un envío no final)", () => {
  it.each([
    ["compras", new ComprasRepoError("CA409")],
    ["ventas", new VentasRepoError("CA409")],
  ] as const)("el CA409 del trigger al reabrir %s es 409 `envio_en_curso`", (_libro, e) => {
    const t = traducirReabrir(e);
    expect(t).toBeInstanceOf(EnviosError);
    expect((t as EnviosError).codigo).toBe("envio_en_curso");
  });

  it("otro SQLSTATE y lo que no es un error de compras o ventas siguen como estaban", () => {
    for (const e of [new ComprasRepoError("23505"), new VentasRepoError("40001"), new Error("CA409"), null]) {
      expect(traducirReabrir(e)).toBe(e);
    }
  });
});
