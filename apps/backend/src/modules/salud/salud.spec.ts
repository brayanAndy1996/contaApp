import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crearApp } from "../../app.js";
import { rutasRegistradas } from "../../../test/auditoria-rutas.js";

// Spec 048 (T1): ruta de salud para el healthcheck del contenedor. Sin BD, sin Redis, sin sesión.
const ENV = {
  APP_ORIGIN: "http://localhost:3000",
  DATABASE_URL: "postgres://usuario@127.0.0.1:1/inexistente",
  CORREO_PROVIDER: "consola",
  TOTP_CLAVE: `1:${Buffer.alloc(32, 7).toString("base64")}`,
};

describe("GET /salud (048)", () => {
  let app: INestApplication;
  let base: string;
  beforeAll(async () => {
    app = await crearApp({ env: ENV });
    await app.listen(0, "127.0.0.1");
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await app?.close();
  });

  it("responde 200 {estado: ok} sin sesión, sin Origin y con la BD inalcanzable", async () => {
    const r = await fetch(`${base}/salud`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ estado: "ok" });
  });

  it("está declarada como @Publico y no es una ruta de negocio", () => {
    const ruta = rutasRegistradas(app).find((x) => x.metodo === "GET" && x.ruta === "/salud");
    expect(ruta?.declaraciones).toEqual(["Publico"]);
    expect(ruta?.usaClienteId).toBe(false);
  });

  it("no expone detalles: el cuerpo solo trae `estado`", async () => {
    const r = await fetch(`${base}/salud`);
    expect(Object.keys((await r.json()) as object)).toEqual(["estado"]);
  });
});
