import { describe, expect, it } from "vitest";
import { ErrorCredencial, ErrorDatos, ErrorEnvioIncierto, ErrorEnvioRechazado, ErrorTransitorio } from "../errores.js";
import { RUC_TERMINA_6, RUC_TERMINA_7, TOKEN, solicitudReemplazo } from "../http/pruebas/ayudas-escritura.js";
import { capturar } from "../http/pruebas/ayudas-http.js";
import { MockSireEscritura } from "./sire-escritura.mock.js";

// Spec 032 (T20b, F-3, CA-7): centinela por RUC terminado en 6. En la creación TUS (`reemplazarPropuesta`) el mock responde como un
// 422 de SUNAT con lista de errores (`ErrorEnvioRechazado`, que el worker convierte en `rechazado` con su lista). No cambia los
// centinelas 7 / 8 / 9 ni afecta a aceptar / preliminar.
describe("MockSireEscritura · centinela 6: 422 con lista de errores (CA-7)", () => {
  it("reemplazarPropuesta de un RUC terminado en 6 lanza ErrorEnvioRechazado con una lista de errores {cod, mensaje}", async () => {
    const m = new MockSireEscritura();
    const e = await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo({ ruc: RUC_TERMINA_6 })));
    expect(e).toBeInstanceOf(ErrorEnvioRechazado);
    expect(e).toBeInstanceOf(ErrorDatos);
    const { errores } = e as ErrorEnvioRechazado;
    expect(errores.length).toBeGreaterThanOrEqual(1);
    for (const f of errores) {
      expect(f.cod).toMatch(/^\d{1,20}$/);
      expect(f.mensaje.length).toBeGreaterThan(0);
    }
  });

  it("cuenta la llamada pero no recibe el archivo: sin registro ni ticket (SUNAT no lo aceptó)", async () => {
    const m = new MockSireEscritura();
    await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo({ ruc: RUC_TERMINA_6 })));
    expect(m.llamadasDe(RUC_TERMINA_6)).toBe(1);
    expect(m.registro()).toHaveLength(0);
  });

  it("es un rechazo permanente: no es transitorio, ni credencial, ni envío incierto", async () => {
    const m = new MockSireEscritura();
    const e = await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo({ ruc: RUC_TERMINA_6 })));
    expect(e).not.toBeInstanceOf(ErrorTransitorio);
    expect(e).not.toBeInstanceOf(ErrorCredencial);
    expect(e).not.toBeInstanceOf(ErrorEnvioIncierto);
  });

  it("es determinista: la misma lista en cada llamada y el mensaje del error no trae el RUC ni el token", async () => {
    const m = new MockSireEscritura();
    const a = (await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo({ ruc: RUC_TERMINA_6 })))) as ErrorEnvioRechazado;
    const b = (await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo({ ruc: RUC_TERMINA_6 })))) as ErrorEnvioRechazado;
    expect(b.errores).toEqual(a.errores);
    const texto = JSON.stringify([a.message, a.errores]);
    expect(texto).not.toContain(RUC_TERMINA_6);
    expect(texto).not.toContain(TOKEN.token);
  });

  it("los centinelas 7 y vecinos no cambian: un RUC terminado en 7 sigue siendo ErrorTransitorio", async () => {
    const m = new MockSireEscritura();
    const e = await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo({ ruc: RUC_TERMINA_7 })));
    expect(e).toBeInstanceOf(ErrorTransitorio);
    expect(e).not.toBeInstanceOf(ErrorEnvioRechazado);
  });

  it("fallar() tiene prioridad sobre el centinela (como con 7/8/9)", async () => {
    const m = new MockSireEscritura();
    m.fallar("datos");
    const e = await capturar(m.reemplazarPropuesta(TOKEN, solicitudReemplazo({ ruc: RUC_TERMINA_6 })));
    expect(e).toBeInstanceOf(ErrorDatos);
    expect(e).not.toBeInstanceOf(ErrorEnvioRechazado);
  });

  it("aceptar y preliminar no tienen centinela 6: devuelven ticket", async () => {
    const m = new MockSireEscritura();
    const s = { ruc: RUC_TERMINA_6, periodo: "202609", libro: "compras" as const };
    expect((await m.aceptarPropuesta(TOKEN, s)).numTicket).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(await m.registrarPreliminar(TOKEN, s)).toHaveProperty("numTicket");
  });
});
