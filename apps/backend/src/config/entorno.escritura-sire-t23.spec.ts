import { describe, expect, it } from "vitest";
import { EntornoInvalidoError, leerEntorno } from "./entorno.js";

// Spec 032 · T23 (H-T23-2, plan D-37): con NODE_ENV=production, `SIRE_ESCRITURA=mock` impide arrancar el backend igual que el
// worker (`verificarEscrituraProduccion`), también con `PERMITIR_ADAPTADORES_MOCK=1` (el worker no la respeta para esta variable).
// El error nombra la variable, nunca el valor.
const TOTP_CLAVE = `1:${Buffer.alloc(32, 7).toString("base64")}`;
const PROD = {
  TOTP_CLAVE,
  NODE_ENV: "production",
  APP_ORIGIN: "https://app.estudio.pe",
  CORREO_PROVIDER: "smtp",
  SMTP_URL: "smtp://h:587",
  CORREO_REMITENTE: "a@x.pe",
};

function errorDe(env: Record<string, string>): unknown {
  try {
    leerEntorno(env);
  } catch (e) {
    return e;
  }
  return undefined;
}

describe("032 T23 · SIRE_ESCRITURA=mock en producción (backend)", () => {
  it.each<Record<string, string>>([{}, { PERMITIR_ADAPTADORES_MOCK: "1" }])("mock no arranca en producción (%j) y nombra la variable sin el valor", (extra) => {
    const e = errorDe({ ...PROD, ...extra, SIRE_ESCRITURA: "mock" });
    expect(e).toBeInstanceOf(EntornoInvalidoError);
    expect((e as EntornoInvalidoError).variable).toBe("SIRE_ESCRITURA");
    expect((e as Error).message).toContain("SIRE_ESCRITURA");
    expect((e as Error).message).not.toContain("mock");
  });

  it.each(["off", "http"] as const)("%s arranca en producción", (valor) => {
    expect(leerEntorno({ ...PROD, SIRE_ESCRITURA: valor }).escrituraSire).toBe(valor);
  });

  it("mock sigue valiendo fuera de producción", () => {
    expect(leerEntorno({ TOTP_CLAVE, APP_ORIGIN: "http://localhost:3000", SIRE_ESCRITURA: "mock" }).escrituraSire).toBe("mock");
  });
});
