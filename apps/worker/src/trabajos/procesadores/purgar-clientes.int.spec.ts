import type { ContappDb } from "@contapp/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  auditoriaDe,
  limpiarFilas017,
  notificacionesDe,
  notificadorEspia,
  volcarTablas017,
} from "../../../test/notificaciones.js";
import {
  auditoriaAntigua,
  cargarPurgarClientes,
  contar,
  descifradoAntiguo,
  filaEliminacion,
  idsVivos,
  limpiarEliminaciones,
  prefijosDe,
  sembrarEliminacion,
  StoragePurgaDoble,
  terminarTrabajo,
  trabajoEjecutando,
  type OpcionesPurgarClientes,
} from "../../../test/purga.js";
import { crearDbAdmin, crearDbRol, Escenario } from "../../../test/trabajos.js";
import type { EventoLog } from "../registro.js";

// Spec 037 · T4 (rojo; integración con PostgreSQL real, rol contapp_worker): procesador `cliente.purgar` de punta a punta (D-3, D-4, D-8;
// CA-5, CA-8, CA-9, CA-11). El contrato del procesador está en apps/worker/test/purga.ts; las funciones `cliente_eliminacion_purgar`,
// `cliente_eliminacion_archivos_purgados` y `auditoria_retencion_purgar` y la tabla `cliente_eliminacion` llegan con la migración 0095 (T8/T9).
// La BD de pruebas puede traer eliminaciones vencidas ajenas: las aserciones se acotan a los estudios de cada prueba.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let admin: ContappDb;
let worker: ContappDb;
let e: Escenario;

beforeAll(async () => {
  admin = crearDbAdmin();
  worker = crearDbRol("contapp_worker", 4);
  e = new Escenario(admin);
});

afterAll(async () => {
  await limpiarEliminaciones(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarFilas017(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await Promise.all([worker?.close(), admin?.close()]);
});

function capturar() {
  const eventos: EventoLog[] = [];
  const logger = {
    info: (x: EventoLog) => eventos.push(x),
    warn: (x: EventoLog) => eventos.push(x),
    error: (x: EventoLog) => eventos.push(x),
  };
  return {
    eventos,
    logger,
    de: (evento: string, tenantId: string, clienteId?: string) =>
      eventos.filter(
        (x) =>
          x.evento === evento &&
          x.tenant_id === tenantId &&
          (clienteId === undefined || x.cliente_id === clienteId),
      ),
  };
}

type Captura = ReturnType<typeof capturar>;

/** Una corrida del trabajo diario con el rol del worker. */
async function correr(
  storage: StoragePurgaDoble,
  c: Captura,
  extra: Partial<OpcionesPurgarClientes> = {},
) {
  const purgarClientes = await cargarPurgarClientes();
  return purgarClientes({ db: worker, storage, logger: c.logger, ...extra });
}

const auditoriaDeCliente = async (tenantId: string, clienteId: string) =>
  (await auditoriaDe(admin, tenantId)).filter(
    (f) => f.cliente_id === clienteId || f.entidad_id === clienteId,
  );

describe("CA-5: el storage se borra después del commit, solo el del cliente, y se reintenta hasta marcar", () => {
  it("borra los 3 prefijos de A con la BD ya purgada y sin marcar; B (mismo estudio) y C (otro estudio) quedan intactos", async () => {
    const T = await e.estudio();
    const F = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const duenoF = await e.usuario(F, "dueno");
    const A = await e.cliente(T);
    const B = await e.cliente(T);
    const C = await e.cliente(F);
    await e.credencial(T, A.id);
    await e.credencial(T, B.id);
    await e.credencial(F, C.id);
    await e.asignar(T, A.id, dueno);
    await sembrarEliminacion(admin, T, A.id, dueno, "vencida");
    await sembrarEliminacion(admin, F, C.id, duenoF, "en_plazo");

    const s = new StoragePurgaDoble();
    s.sembrar(T, A.id);
    s.sembrar(T, B.id);
    s.sembrar(F, C.id);
    const alPrimerBorrado: Array<{
      clientes: number;
      purgada: boolean;
      marcada: boolean;
    }> = [];
    s.alLlamar = async () => {
      const f = await filaEliminacion(admin, A.id);
      alPrimerBorrado.push({
        clientes: await contar(admin, "cliente", A.id),
        purgada: f?.purgada_en != null,
        marcada: f?.archivos_purgados_en != null,
      });
    };
    const c = capturar();

    await correr(s, c);

    expect([...s.llamadasDe(T)].sort()).toEqual(prefijosDe(T, A.id).sort());
    expect(s.llamadasDe(F), "C está en plazo: no se toca").toEqual([]);
    expect(s.quedanDe(T, A.id)).toEqual([]);
    expect(s.quedanDe(T, B.id)).toHaveLength(10); // 032 (D-10): 5 prefijos por cliente
    expect(s.quedanDe(F, C.id)).toHaveLength(10); // 032 (D-10): 5 prefijos por cliente
    expect(
      alPrimerBorrado.length,
      "el storage corrió 3 veces para A",
    ).toBeGreaterThanOrEqual(3);
    expect(
      alPrimerBorrado.every((x) => x.clientes === 0 && x.purgada && !x.marcada),
      "al borrar el storage la BD ya estaba purgada (commit hecho) y aún sin marcar",
    ).toBe(true);
    expect((await filaEliminacion(admin, A.id))?.archivos_purgados_en).not.toBeNull();

    expect(await contar(admin, "cliente", A.id)).toBe(0);
    expect(await contar(admin, "credencial", A.id)).toBe(0);
    expect(await contar(admin, "asignacion", A.id)).toBe(0);
    expect(await contar(admin, "cliente", B.id)).toBe(1);
    expect(await contar(admin, "credencial", B.id)).toBe(1);
    expect(await contar(admin, "cliente", C.id)).toBe(1);
    expect(await contar(admin, "credencial", C.id)).toBe(1);
    expect((await filaEliminacion(admin, C.id))?.purgada_en).toBeNull();
    expect(c.de("cliente_purgado", T, A.id)).toHaveLength(1);
    expect(c.de("cliente_archivos_purgados", T, A.id)).toHaveLength(1);
  });

  it("un fallo del storage deja la BD purgada y sin marcar; la corrida siguiente lo reintenta hasta marcar y la tercera ya no hace nada", async () => {
    const T = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const A = await e.cliente(T);
    await sembrarEliminacion(admin, T, A.id, dueno, "vencida");
    const s = new StoragePurgaDoble();
    s.sembrar(T, A.id);
    s.fallarEn(prefijosDe(T, A.id)[1]!);

    const c1 = capturar();
    await correr(s, c1);
    let fila = await filaEliminacion(admin, A.id);
    expect(fila?.purgada_en, "la BD sí se purgó").not.toBeNull();
    expect(fila?.archivos_purgados_en, "sin marcar: queda pendiente").toBeNull();
    expect(await contar(admin, "cliente", A.id)).toBe(0);
    expect(s.quedan(prefijosDe(T, A.id)[1]!).length).toBeGreaterThan(0);
    expect(c1.de("cliente_archivos_pendientes", T, A.id)).toHaveLength(1);

    const c2 = capturar();
    await correr(s, c2);
    fila = await filaEliminacion(admin, A.id);
    expect(fila?.archivos_purgados_en).not.toBeNull();
    expect(s.quedanDe(T, A.id)).toEqual([]);
    expect(await contar(admin, "cliente", A.id), "nada de A reaparece").toBe(0);
    expect(c2.de("cliente_purgado", T, A.id), "no se purga dos veces").toHaveLength(0);

    // 3.ª corrida (D-9, CA-13): sin purga de BD ni archivos nuevos; solo el barrido de seguridad de los 3 prefijos del cliente ya purgado.
    const purgadaEn = fila?.purgada_en;
    const archivosEn = fila?.archivos_purgados_en;
    const auditoriaAntes = (await auditoriaDeCliente(T, A.id)).length;
    const antes = s.llamadas.length;
    const c3 = capturar();
    await correr(s, c3);
    fila = await filaEliminacion(admin, A.id);
    expect(fila?.purgada_en, "la BD no se purga otra vez").toEqual(purgadaEn);
    expect(fila?.archivos_purgados_en, "la marca de storage no se reescribe").toEqual(archivosEn);
    expect(c3.de("cliente_purgado", T, A.id), "no se reinvoca la purga de BD").toHaveLength(0);
    expect(c3.de("cliente_archivos_purgados", T, A.id), "sin archivos nuevos que marcar").toHaveLength(0);
    expect(c3.de("cliente_archivos_pendientes", T, A.id)).toHaveLength(0);
    expect((await auditoriaDeCliente(T, A.id)).length, "el barrido no escribe auditoría").toBe(auditoriaAntes);
    expect(await contar(admin, "cliente", A.id), "nada de A reaparece").toBe(0);
    const nuevas = s.llamadas.slice(antes).filter((p) => p.split("/")[1] === T);
    expect(
      [...nuevas].sort(),
      "solo el barrido: exactamente los 3 prefijos de A, una vez cada uno, y ningún otro cliente del estudio",
    ).toEqual(prefijosDe(T, A.id).sort());
    expect(c3.de("cliente_barrido", T, A.id), "el barrido del cliente purgado queda registrado").toHaveLength(1);
    expect(s.quedanDe(T, A.id)).toEqual([]);
  });

  it("una eliminación cancelada o aún en plazo no se purga aunque haya objetos", async () => {
    const T = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const cancelada = await e.cliente(T);
    const enPlazo = await e.cliente(T);
    await sembrarEliminacion(admin, T, cancelada.id, dueno, "cancelada");
    await sembrarEliminacion(admin, T, enPlazo.id, dueno, "en_plazo");
    const s = new StoragePurgaDoble();
    s.sembrar(T, cancelada.id);
    s.sembrar(T, enPlazo.id);

    await correr(s, capturar());

    expect(s.llamadasDe(T)).toEqual([]);
    expect(await contar(admin, "cliente", cancelada.id)).toBe(1);
    expect(await contar(admin, "cliente", enPlazo.id)).toBe(1);
    expect((await filaEliminacion(admin, cancelada.id))?.purgada_en).toBeNull();
  });
});

describe("CA-8: concurrencia", () => {
  it("con un trabajo del cliente ejecutando la purga espera sin cambiar nada ni tocar el storage; al terminar, la siguiente corrida purga", async () => {
    const T = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const A = await e.cliente(T);
    await sembrarEliminacion(admin, T, A.id, dueno, "vencida");
    const trabajo = await trabajoEjecutando(admin, T, A.id, A.ruc);
    const s = new StoragePurgaDoble();
    s.sembrar(T, A.id);

    const c1 = capturar();
    await correr(s, c1);
    expect(c1.de("cliente_purga_esperando", T, A.id)).toHaveLength(1);
    expect(s.llamadasDe(T)).toEqual([]);
    expect(s.quedanDe(T, A.id)).toHaveLength(10); // 032 (D-10): 5 prefijos por cliente
    expect(await contar(admin, "cliente", A.id)).toBe(1);
    expect(await contar(admin, "job_registro", A.id)).toBe(1);
    expect((await filaEliminacion(admin, A.id))?.purgada_en).toBeNull();

    await terminarTrabajo(admin, trabajo);
    const c2 = capturar();
    await correr(s, c2);
    expect(c2.de("cliente_purgado", T, A.id)).toHaveLength(1);
    expect(await contar(admin, "cliente", A.id)).toBe(0);
    expect(await contar(admin, "job_registro", A.id)).toBe(0);
    expect(s.quedanDe(T, A.id)).toEqual([]);
    expect((await filaEliminacion(admin, A.id))?.archivos_purgados_en).not.toBeNull();
  });

  it("dos purgas a la vez valen una: un solo `cliente.eliminado`, una campana por Dueño, sin fallos ni 40P01", async () => {
    const T = await e.estudio();
    const d1 = await e.usuario(T, "dueno");
    const d2 = await e.usuario(T, "dueno");
    const A = await e.cliente(T);
    await sembrarEliminacion(admin, T, A.id, d1, "vencida");
    const s = new StoragePurgaDoble();
    s.sembrar(T, A.id);
    const ca = capturar();
    const cb = capturar();

    await Promise.all([correr(s, ca), correr(s, cb)]);

    expect(ca.de("cliente_purgado", T, A.id).length + cb.de("cliente_purgado", T, A.id).length).toBe(1);
    expect(ca.de("cliente_purga_fallo", T)).toEqual([]);
    expect(cb.de("cliente_purga_fallo", T)).toEqual([]);
    expect(await contar(admin, "cliente", A.id)).toBe(0);
    expect((await auditoriaDe(admin, T, "cliente.eliminado")).filter((f) => f.cliente_id === A.id || f.entidad_id === A.id)).toHaveLength(1);
    const campanas = await notificacionesDe(admin, T, { tipo: "cliente_eliminacion" });
    expect(campanas.map((n) => n.usuario_id).sort()).toEqual([d1, d2].sort());
    expect(s.quedanDe(T, A.id)).toEqual([]);
    expect((await filaEliminacion(admin, A.id))?.archivos_purgados_en).not.toBeNull();
  });
});

describe("P-7: campana a los Dueños al completar", () => {
  it("la notificación `completada` va a cada Dueño (no al contador), sin cliente ni RUC, y el aviso en vivo sale tras el commit una sola vez", async () => {
    const T = await e.estudio();
    const d1 = await e.usuario(T, "dueno");
    const d2 = await e.usuario(T, "dueno");
    await e.usuario(T, "contador");
    const A = await e.cliente(T);
    await sembrarEliminacion(admin, T, A.id, d1, "vencida");
    const s = new StoragePurgaDoble();
    s.sembrar(T, A.id);
    const n = notificadorEspia();

    await correr(s, capturar(), { notificador: n });
    await vi.waitFor(() => expect(n.llamadas.filter((l) => l.tenantId === T)).toHaveLength(1));
    expect(n.llamadas.find((l) => l.tenantId === T)!.usuarioIds.sort()).toEqual([d1, d2].sort());

    const campanas = await notificacionesDe(admin, T, { tipo: "cliente_eliminacion" });
    expect(campanas.map((x) => x.usuario_id).sort()).toEqual([d1, d2].sort());
    for (const x of campanas) {
      expect(x.params).toMatchObject({ fase: "completada" });
      expect(x.cliente_id, "la completada no lleva cliente").toBeNull();
      expect(JSON.stringify(x)).not.toContain(A.ruc);
    }

    // Idempotente: otra corrida no repite ni la campana ni el aviso.
    await correr(s, capturar(), { notificador: n });
    expect(await notificacionesDe(admin, T, { tipo: "cliente_eliminacion" })).toHaveLength(2);
    expect(n.llamadas.filter((l) => l.tenantId === T)).toHaveLength(1);
  });

  it("si el aviso en vivo falla la purga queda hecha y marcada", async () => {
    const T = await e.estudio();
    const d1 = await e.usuario(T, "dueno");
    const A = await e.cliente(T);
    await sembrarEliminacion(admin, T, A.id, d1, "vencida");
    const s = new StoragePurgaDoble();
    s.sembrar(T, A.id);
    const c = capturar();

    await correr(s, c, { notificador: notificadorEspia("CANARIO-aviso") });

    expect(await contar(admin, "cliente", A.id)).toBe(0);
    expect((await filaEliminacion(admin, A.id))?.archivos_purgados_en).not.toBeNull();
    expect(JSON.stringify(c.eventos)).not.toContain("CANARIO");
  });
});

describe("CA-9: credenciales y secretos", () => {
  it("la credencial de A desaparece sin nuevas filas en auditoria_descifrado y ningún RUC ni razón social de A queda en logs, resultado, auditoría ni campanas", async () => {
    const T = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const A = await e.cliente(T);
    const razon = `CANARIO RAZON ${A.ruc} SAC`;
    await admin.pool.query("update cliente set razon_social = $2 where id = $1", [A.id, razon]);
    await e.credencial(T, A.id, "sol");
    await e.credencial(T, A.id, "sire_api");
    await sembrarEliminacion(admin, T, A.id, dueno, "vencida");
    const antes = (
      await admin.pool.query("select count(*)::int as n from auditoria_descifrado where tenant_id = $1", [T])
    ).rows[0].n as number;
    const s = new StoragePurgaDoble();
    s.sembrar(T, A.id);
    s.fallarEn(prefijosDe(T, A.id)[2]!); // el error del storage trae un canario que no puede salir en el log
    const c = capturar();

    const r = await correr(s, c, { notificador: notificadorEspia() });

    expect(await contar(admin, "credencial", A.id)).toBe(0);
    const despues = (
      await admin.pool.query("select count(*)::int as n from auditoria_descifrado where tenant_id = $1", [T])
    ).rows[0].n as number;
    expect(despues).toBe(antes);
    const salida = JSON.stringify({ r, eventos: c.eventos });
    for (const prohibido of [A.ruc, razon, "CANARIO", `/${T}/${A.id}`])
      expect(salida, `«${prohibido}» no debe salir en logs ni resultado`).not.toContain(prohibido);
    const volcado = await volcarTablas017(admin, [T]);
    expect(volcado).not.toContain(A.ruc);
    expect(volcado).not.toContain("CANARIO RAZON");
  });

  it("la auditoría de A queda con el hecho (acción, actor, fecha, ids) y `datos` anonimizados", async () => {
    const T = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const A = await e.cliente(T);
    await sembrarEliminacion(admin, T, A.id, dueno, "vencida");
    const s = new StoragePurgaDoble();
    s.sembrar(T, A.id);

    await correr(s, capturar());

    const filas = await auditoriaDeCliente(T, A.id);
    expect(filas.length).toBeGreaterThan(0);
    for (const f of filas) expect(f.datos).toEqual({ anonimizado: true });
    expect(filas.map((f) => f.accion)).toContain("cliente.eliminado");
  });
});

describe("D-8, CA-11: retención de auditoría de más de 5 años en el trabajo diario", () => {
  it("borra solo auditoria y auditoria_descifrado de más de 5 años; lo de 4 años y 364 días queda", async () => {
    const T = await e.estudio();
    const F = await e.estudio();
    const marca = `ret-${T}`;
    const viejaT = await auditoriaAntigua(admin, T, "5 years 1 day", marca);
    const recienteT = await auditoriaAntigua(admin, T, "4 years 364 days", marca);
    const viejaF = await auditoriaAntigua(admin, F, "7 years", marca);
    const desViejoT = await descifradoAntiguo(admin, T, "5 years 1 day");
    const desRecienteT = await descifradoAntiguo(admin, T, "4 years 364 days");
    const desViejoF = await descifradoAntiguo(admin, F, "6 years");
    const s = new StoragePurgaDoble();

    const r = await correr(s, capturar());

    expect(await idsVivos(admin, "auditoria", [viejaT, recienteT, viejaF])).toEqual([recienteT]);
    expect(await idsVivos(admin, "auditoria_descifrado", [desViejoT, desRecienteT, desViejoF])).toEqual([desRecienteT]);
    expect(r.auditoria).toBeGreaterThanOrEqual(2);
    expect(r.descifrado).toBeGreaterThanOrEqual(2);
    expect(s.llamadasDe(T), "la retención no toca el storage").toEqual([]);
  });

  it("con eliminaciones pendientes y retención en la misma corrida cada una hace lo suyo", async () => {
    const T = await e.estudio();
    const dueno = await e.usuario(T, "dueno");
    const A = await e.cliente(T);
    await sembrarEliminacion(admin, T, A.id, dueno, "vencida");
    const vieja = await auditoriaAntigua(admin, T, "6 years", `ret-${T}`);
    const s = new StoragePurgaDoble();
    s.sembrar(T, A.id);

    await correr(s, capturar());

    expect(await contar(admin, "cliente", A.id)).toBe(0);
    expect(await idsVivos(admin, "auditoria", [vieja])).toEqual([]);
    expect(s.quedanDe(T, A.id)).toEqual([]);
  });
});
