// 045 · T3 · Errores (plan «Contratos»): `ErrorPortalSol` y `ErrorTransitorioSol` con `detalle` literal y mensaje fijo.
import { ErrorCredencial, ErrorPortal, ErrorSunat, ErrorTransitorio, clasificarError } from "@contapp/sunat";
import { describe, expect, it } from "vitest";
import { ErrorMarcadoSol, ErrorPortalSol, ErrorTransitorioSol } from "./errores.js";

const DETALLES_PORTAL = ["captcha", "mfa_obligatorio", "pantalla_desconocida", "no_disponible", "selector"] as const;
const DETALLES_TRANSITORIO = ["timeout", "red", "retorno_oauth", "navegador"] as const;

describe("ErrorPortalSol", () => {
  it.each(DETALLES_PORTAL)("«%s»: es un ErrorPortal con detalle literal, código portal_cambio y clase portal", (detalle) => {
    const e = new ErrorPortalSol(detalle);
    expect(e).toBeInstanceOf(ErrorPortalSol);
    expect(e).toBeInstanceOf(ErrorPortal);
    expect(e).toBeInstanceOf(ErrorSunat);
    expect(e).toBeInstanceOf(Error);
    expect(e.detalle).toBe(detalle);
    expect(e.codigo).toBe("portal_cambio");
    expect(e.clase).toBe("portal");
    expect(e.name).toBe("ErrorPortalSol");
    expect(clasificarError(e)).toEqual({ clase: "portal", motivo: "portal_cambio" });
  });

  it("no es un ErrorCredencial ni un ErrorTransitorio (no se reintenta ni invalida la credencial)", () => {
    const e = new ErrorPortalSol("captcha");
    expect(e).not.toBeInstanceOf(ErrorCredencial);
    expect(e).not.toBeInstanceOf(ErrorTransitorio);
  });

  it("el mensaje es fijo por clase (igual en todos los detalles e igual al de ErrorPortal) y no lleva causa", () => {
    const fijo = new ErrorPortal().message;
    for (const d of DETALLES_PORTAL) {
      const e = new ErrorPortalSol(d);
      expect(e.message).toBe(fijo);
      expect((e as { cause?: unknown }).cause).toBeUndefined();
    }
  });

  it("al serializarse solo viaja el detalle literal (nada de la pantalla ni de Playwright)", () => {
    const json = JSON.parse(JSON.stringify(new ErrorPortalSol("pantalla_desconocida"))) as Record<string, unknown>;
    expect(json.detalle).toBe("pantalla_desconocida");
    expect(Object.keys(json).sort()).toEqual(expect.arrayContaining(["detalle"]));
    for (const v of Object.values(json)) expect(typeof v).toBe("string");
  });
});

describe("ErrorTransitorioSol", () => {
  it.each(DETALLES_TRANSITORIO)("«%s»: es un ErrorTransitorio con detalle literal (se reintenta por 008)", (detalle) => {
    const e = new ErrorTransitorioSol(detalle);
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
    expect(e).toBeInstanceOf(ErrorTransitorio);
    expect(e).toBeInstanceOf(ErrorSunat);
    expect(e.detalle).toBe(detalle);
    expect(e.codigo).toBe("sunat_no_responde");
    expect(e.clase).toBe("transitorio");
    expect(e.name).toBe("ErrorTransitorioSol");
    expect(clasificarError(e)).toEqual({ clase: "transitorio", motivo: "sunat_no_responde" });
  });

  it("el mensaje es fijo (igual al de ErrorTransitorio) y no lleva causa", () => {
    const fijo = new ErrorTransitorio().message;
    for (const d of DETALLES_TRANSITORIO) {
      const e = new ErrorTransitorioSol(d);
      expect(e.message).toBe(fijo);
      expect((e as { cause?: unknown }).cause).toBeUndefined();
    }
  });
});

describe("ErrorMarcadoSol (046 T14-3)", () => {
  it("es la ALERTA con clase y motivo propios: ni portal_cambio, ni transitorio, ni credencial", () => {
    const e = new ErrorMarcadoSol();
    expect(e).toBeInstanceOf(ErrorSunat);
    expect(e).not.toBeInstanceOf(ErrorPortal);
    expect(e).not.toBeInstanceOf(ErrorTransitorio);
    expect(e).not.toBeInstanceOf(ErrorCredencial);
    expect(e.detalle).toBe("marcado_por_sunat");
    expect(e.name).toBe("ErrorMarcadoSol");
    expect(clasificarError(e)).toEqual({ clase: "marcado", motivo: "marcado_por_sunat" });
  });

  it("mensaje fijo en español, sin causa; serializado solo lleva literales", () => {
    const e = new ErrorMarcadoSol();
    expect(e.message).toBe("SUNAT marcó el mensaje como leído al abrirlo");
    expect((e as { cause?: unknown }).cause).toBeUndefined();
    const json = JSON.parse(JSON.stringify(e)) as Record<string, unknown>;
    for (const v of Object.values(json)) expect(typeof v).toBe("string");
  });
});
