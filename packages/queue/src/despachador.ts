// Despachador justo (plan 008; D2, D3, D4, D5, D17, D19, D20, D21; CA-2, CA-3, CA-4, CA-9, CA-14, CA-15).
// Por cada cola con configuración: liderazgo con arriendo, round-robin de estudios, cupo global, cupo
// del estudio y lock del RUC. Cada estudio se atiende en un withTenant propio y secuencial (nunca
// anidado); la cola externa (BullMQ) y los eventos se tocan después de que el callback termina.
// Ventana de candidatos (D21): por estudio se miran hasta VENTANA_CANDIDATOS trabajos en orden y se
// despacha el primero cuyo RUC esté libre; saltar un RUC ocupado no toma locks (CA-3 intacto).
import {
  contarPendientes,
  estadoCredencial,
  leerTrabajo,
  revalidarEncolado,
  siguientesDisponibles,
  transicionar,
  type ConfigCola,
  type MotivoTrabajo,
  type TrabajoFila,
} from "@contapp/db";
import { randomUUID } from "node:crypto";
import {
  claveLockRuc,
  cuposVivos,
  horaRedisMs,
  reservarCupos,
  soltarCupos,
  soltarLockRuc,
  tomarLockRuc,
} from "./arriendos.js";
import { definicionDe } from "./catalogo.js";
import { crearClaves, type ClavesCola } from "./claves.js";
import { CacheConfig } from "./config.js";
import { payloadBullmq, publicar } from "./encolado.js";
import { publicarEvento, vistaDeFila } from "./eventos.js";
import {
  ARRIENDO_MS,
  PREFIJO_POR_DEFECTO,
  registrarFallo,
  type AgregarACola,
  type ClienteRedis,
  type DbCola,
  type NombreCola,
  type Reloj,
} from "./tipos.js";

/** Candidatos que el despachador mira por estudio y cola en cada ciclo (D21). */
export const VENTANA_CANDIDATOS = 20;

/**
 * Ids de la lista de pistas que una atención lee (y, como mucho, borra y relee en BD) por estudio y ciclo (022 RP-1,
 * D-1). Acota el costo de un estudio con muchos restos; no tiene que ver con `VENTANA_CANDIDATOS`, que acota los
 * candidatos de la BD. K = 100 por la medida de T1 (con 500 una atención cuesta 2,6 × la de N = 100). Si la lista tiene
 * más, el cierre repone al estudio en `tenants` y el siguiente ciclo toma otro tramo.
 */
export const TRAMO_PISTAS = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OpcionesDespachador {
  db: DbCola;
  redis: ClienteRedis;
  reloj: Reloj;
  prefijo?: string;
  agregarACola: AgregarACola;
  /**
   * Tras el commit, por cada trabajo que el despachador termina sin ejecutarlo (`cancelado` por acceso o credencial, `error` por tipo
   * desconocido). Spec 044: el worker borra ahí el archivo temporal de `sire.propuesta.importar`. Su fallo no cambia nada.
   */
  alDescartar?: (fila: TrabajoFila) => Promise<void>;
}

interface Descartado {
  fila: TrabajoFila;
  estado: "cancelado" | "error";
  motivo: MotivoTrabajo;
}

/** Lo que pasó dentro del withTenant de un estudio. Cupos, BullMQ y eventos van después del commit. */
interface Atencion {
  /** La ventana vino vacía. */
  vacia: boolean;
  /** Con la ventana vacía: si aún quedan en_cola (p. ej. con disponible_desde futuro). */
  quedan: boolean;
  despachado: TrabajoFila | null;
  descartados: Descartado[];
  /** Candidatos que otro actor cambió antes (transición perdida): solo se quitan de la pista. */
  perdidos: TrabajoFila[];
  /** La reserva atómica del cupo global falló (otro proceso lo llenó): el ciclo de esta cola termina. */
  sinCupoGlobal: boolean;
}

export class Despachador {
  private readonly db: DbCola;
  private readonly redis: ClienteRedis;
  private readonly prefijo: string;
  private readonly k: ClavesCola;
  private readonly agregarACola: AgregarACola;
  private readonly alDescartar: ((fila: TrabajoFila) => Promise<void>) | undefined;
  private readonly config: CacheConfig;
  /** Identidad de este despachador para el liderazgo. */
  private readonly id = randomUUID();
  /** Último estudio atendido por cola (round-robin). */
  private readonly ultimo = new Map<NombreCola, string>();

  constructor(o: OpcionesDespachador) {
    this.db = o.db;
    this.redis = o.redis;
    this.prefijo = o.prefijo ?? PREFIJO_POR_DEFECTO;
    this.k = crearClaves(this.prefijo);
    this.agregarACola = o.agregarACola;
    this.alDescartar = o.alDescartar;
    this.config = new CacheConfig(o.db, o.reloj);
  }

  /** Una pasada por todas las colas configuradas. Nunca lanza: los fallos se registran sin datos. */
  async ciclo(): Promise<void> {
    const config = await this.config.obtener();
    for (const [cola, cfg] of config) {
      try {
        if (await this.liderar(cola)) await this.despacharCola(cola, cfg);
      } catch {
        registrarFallo("despachador: fallo en el ciclo de una cola");
      }
    }
  }

  /** Toma (SET NX PX) o renueva el liderazgo de la cola (D4). */
  private async liderar(cola: NombreCola): Promise<boolean> {
    const clave = this.k.lider(cola);
    if (
      (await this.redis.set(clave, this.id, "PX", ARRIENDO_MS, "NX")) === "OK"
    ) {
      return true;
    }
    if ((await this.redis.get(clave)) !== this.id) return false;
    return (await this.redis.pexpire(clave, ARRIENDO_MS)) === 1;
  }

  private async despacharCola(
    cola: NombreCola,
    cfg: ConfigCola,
  ): Promise<void> {
    const tenants = (await this.redis.smembers(this.k.tenants(cola))).sort();
    if (tenants.length === 0) return;
    const ultimo = this.ultimo.get(cola);
    const orden =
      ultimo === undefined
        ? tenants
        : [
            ...tenants.filter((t) => t > ultimo),
            ...tenants.filter((t) => t <= ultimo),
          ];
    // Locks de RUC vistos ocupados (o tomados) en este ciclo y cola: cada uno se consulta una sola vez.
    const ocupados = new Set<string>();
    for (const tenantId of orden) {
      // Una sola fuente de tiempo (H-008-2a-2, H-008-2b-4): la poda de cupos, la ventana (`disponible_desde`) y la
      // reserva usan TIME de Redis, no la hora local del líder (un líder atrasado contaba cupos ya vencidos).
      const ms = await horaRedisMs(this.redis);
      const ahora = new Date(ms);
      if (
        (await cuposVivos(this.redis, this.k, this.k.cupoGlobal(cola), ms)) >=
        cfg.concurrenciaGlobal
      ) {
        return;
      }
      if (
        (await cuposVivos(
          this.redis,
          this.k,
          this.k.cupoTenant(cola, tenantId),
          ms,
        )) >= cfg.concurrenciaTenant
      ) {
        continue;
      }
      const r = await this.atenderEstudio(cola, cfg, tenantId, ahora, ocupados);
      if (r === "despachado") this.ultimo.set(cola, tenantId);
      if (r === "sin_cupo_global") return;
    }
  }

  /**
   * Recorre la ventana del estudio y despacha como máximo un trabajo. true solo si despachó: el puntero
   * del round-robin lo mueve únicamente un estudio que despacha; con la ventana agotada (todos los RUC
   * ocupados o todos cancelados) el ciclo sigue con el siguiente sin moverlo (D21 (5), Ratificaciones de
   * T5/T6 (7)).
   */
  private async atenderEstudio(
    cola: NombreCola,
    cfg: ConfigCola,
    tenantId: string,
    ahora: Date,
    ocupados: Set<string>,
  ): Promise<"despachado" | "nada" | "sin_cupo_global"> {
    // Restos de la lista de pistas ANTES de leer la BD: si la ventana sale vacía, solo estos se borran (T11c).
    const previos = await this.pistasPrevias(cola, tenantId);
    // Lock del RUC y cupos tomados dentro del callback (se sueltan si la transacción falla o se pierde).
    const tomado: { fila: TrabajoFila | null } = { fila: null };
    let a: Atencion;
    try {
      a = await this.db.withTenant({ tenantId }, async (tx) => {
        const r: Atencion = {
          vacia: false,
          quedan: false,
          despachado: null,
          descartados: [],
          perdidos: [],
          sinCupoGlobal: false,
        };
        const ventana = await siguientesDisponibles(
          tx,
          cola,
          ahora,
          VENTANA_CANDIDATOS,
        );
        if (ventana.length === 0) {
          r.vacia = true;
          r.quedan = (await contarPendientes(tx, cola)) > 0;
          return r;
        }
        const descartar = async (
          fila: TrabajoFila,
          estado: "cancelado" | "error",
          motivo: MotivoTrabajo,
        ): Promise<void> => {
          if (await transicionar(tx, fila.id, "en_cola", estado, { motivo })) {
            r.descartados.push({ fila, estado, motivo });
          } else {
            r.perdidos.push(fila);
          }
        };

        for (const fila of ventana) {
          // (2) RUC ocupado: se salta sin revalidar ni tocar el trabajo.
          const clave = claveLockRuc(this.k, fila);
          if (clave !== null) {
            if (ocupados.has(clave)) continue;
            if ((await this.redis.exists(clave)) > 0) {
              ocupados.add(clave);
              continue;
            }
          }
          // (3) RUC libre: tipo, acceso (D17) y credencial (CA-9); una cancelación no gasta el despacho.
          let def;
          try {
            def = definicionDe(fila.tipo);
          } catch {
            await descartar(fila, "error", "error_interno");
            continue;
          }
          // 028: `notificacion.enviar` no tiene cliente ni creador (la encola la BD): no hay acceso que revalidar aquí (el
          // procesador revalida membresía, preferencia y plan al enviar, R-3).
          const acceso =
            (fila.clienteId as string | null) === null
              ? "ok"
              : await revalidarEncolado(tx, {
                  id: fila.id,
                  clienteId: fila.clienteId,
                  creadoPor: fila.creadoPor,
                  permiso: def.permiso,
                });
          if (acceso !== "ok") {
            await descartar(fila, "cancelado", "acceso_retirado");
            continue;
          }
          if (
            def.credencial !== null &&
            (await estadoCredencial(tx, fila.clienteId, def.credencial)) ===
              "invalida"
          ) {
            await descartar(fila, "cancelado", "credencial_invalida");
            continue;
          }
          if (!(await tomarLockRuc(this.redis, this.k, fila))) {
            if (clave !== null) ocupados.add(clave); // lo ganó otro entre EXISTS y SET NX
            continue;
          }
          tomado.fila = fila;
          // Cupo reservado de forma atómica antes de la transición (H-008-1b-1): el conteo de antes del withTenant
          // pudo quedar viejo (otro líder, o este ciclo demorado más que el arriendo de liderazgo).
          const cupo = await reservarCupos(
            this.redis,
            this.k,
            fila,
            ahora.getTime(),
            { global: cfg.concurrenciaGlobal, tenant: cfg.concurrenciaTenant },
          );
          if (cupo !== true) {
            tomado.fila = null;
            await this.soltar(fila);
            r.sinCupoGlobal = cupo === "global";
            return r; // sin cupo: este estudio (o la cola entera) no despacha en este ciclo
          }
          if (!(await transicionar(tx, fila.id, "en_cola", "ejecutando"))) {
            tomado.fila = null;
            // Transición perdida (H-008-2a-1, H-008-2b-6). Si la ganó otro despachador (el trabajo ya está
            // `ejecutando`), el cupo y el lock son los de SU ejecución: tienen el mismo miembro/valor (jobId) y no se
            // tocan. Si lo cambió otro actor (p. ej. se canceló), la reserva es solo nuestra y se suelta. El UPDATE
            // perdido esperó al commit del otro, así que la relectura ve su estado.
            const actual = await leerTrabajo(tx, fila.id);
            if (actual?.estado !== "ejecutando") await this.soltar(fila, true);
            r.perdidos.push(fila);
            continue;
          }
          if (clave !== null) ocupados.add(clave);
          r.despachado = fila;
          return r; // (4) uno por estudio y cola en cada ciclo
        }
        return r;
      });
    } catch {
      registrarFallo("despachador: fallo al atender un estudio");
      if (tomado.fila !== null) await this.soltar(tomado.fila, true);
      return "nada";
    }
    if (await this.despuesDelCommit(cola, tenantId, ahora, a, previos))
      return "despachado";
    return a.sinCupoGlobal ? "sin_cupo_global" : "nada";
  }

  /** Primeros `TRAMO_PISTAS` ids que la lista de pistas del estudio ya tenía antes de leer la BD (vacío si Redis falla). */
  private async pistasPrevias(
    cola: NombreCola,
    tenantId: string,
  ): Promise<string[]> {
    try {
      return await this.redis.zrange(
        this.k.pend(cola, tenantId),
        "0",
        String(TRAMO_PISTAS - 1),
      );
    } catch {
      registrarFallo("despachador: no se pudo leer la lista de pistas");
      return [];
    }
  }

  /**
   * Cierra la pista de un estudio sin `en_cola` (T11c). El backend puede publicar un trabajo nuevo (ZADD pend y luego
   * SADD tenants) en cualquier momento entre la lectura vacía en BD y este cierre, así que NO se borra la lista entera:
   *  1. se quitan solo los ids que ya estaban antes de la lectura (restos de cancelados o ya despachados; un id
   *     publicado antes de esa lectura habría salido en ella como `en_cola`), sean uuid o no (un miembro corrupto se
   *     descarta aquí y no se lee: `leerTrabajo` fallaría con 22P02 y el estudio nunca se limpiaría, H-022-3);
   *  2. DESPUÉS del ZREM se lee cada uno de esos ids una sola vez (≤ K lecturas por atención, H-022-2) y los que están
   *     `en_cola` se publican otra vez: pudieron re-encolarse con el mismo id (ejecutor o reconciliador) entre la
   *     lectura vacía y el ZREM, incluso entre `contarPendientes` y su lectura (H-022-1). Si el commit del re-encolado
   *     fue antes de esta lectura, la lectura lo ve y se publica; si fue después, su ZADD es posterior al ZREM y
   *     sobrevive. Leer antes del ZREM no serviría: un re-encolado entre la lectura y el ZREM perdería su pista;
   *  3. se quita al estudio de `tenants`;
   *  4. si la lista no quedó vacía, se vuelve a anotar al estudio.
   * Un ZADD anterior a (4) se ve en (4) y el estudio se repone; uno posterior tiene su SADD después de (3). En ningún
   * caso queda un trabajo en la lista con el estudio fuera de `tenants`. Sin Lua ni transacción: tolera un Redis falso.
   * Si la lectura de (2) falla, el estudio sigue en `tenants` y el siguiente ciclo lo atiende (un `en_cola` saldría en
   * la ventana). Los `ejecutando` no tienen pista que conservar: no hay bucle de ciclos vacíos.
   * `previos` vale como mucho `TRAMO_PISTAS` (022 D-1): con más restos, el paso 4 repone al estudio y el siguiente ciclo
   * toma otro tramo (≤ ⌈N / K⌉ + 1 ciclos).
   */
  private async cerrarEstudioVacio(
    cola: NombreCola,
    tenantId: string,
    previos: readonly string[],
  ): Promise<void> {
    const pend = this.k.pend(cola, tenantId);
    if (previos.length > 0) {
      await this.redis.zrem(pend, ...previos);
      const validos = previos.filter((id) => UUID.test(id));
      if (validos.length > 0) {
        const reintentados = await this.db.withTenant(
          { tenantId },
          async (tx) => {
            const r: TrabajoFila[] = [];
            for (const id of validos) {
              const f = await leerTrabajo(tx, id);
              if (f?.estado === "en_cola") r.push(f);
            }
            return r;
          },
        );
        if (reintentados.length > 0)
          await publicar(
            this.redis,
            reintentados.map((f) => ({
              id: f.id,
              tenantId,
              cola: f.cola,
              prioridad: f.prioridad,
              creadoEn: f.creadoEn,
            })),
            { prefijo: this.prefijo },
          );
      }
    }
    await this.redis.srem(this.k.tenants(cola), tenantId);
    if ((await this.redis.zcard(pend)) > 0)
      await this.redis.sadd(this.k.tenants(cola), tenantId);
  }

  private async despuesDelCommit(
    cola: NombreCola,
    tenantId: string,
    ahora: Date,
    a: Atencion,
    previos: readonly string[],
  ): Promise<boolean> {
    const pend = this.k.pend(cola, tenantId);
    if (a.vacia) {
      if (!a.quedan) await this.cerrarEstudioVacio(cola, tenantId, previos);
      return false;
    }
    for (const f of a.perdidos) await this.redis.zrem(pend, f.id);
    for (const d of a.descartados) {
      await this.redis.zrem(pend, d.fila.id);
      await publicarEvento(
        this.redis,
        tenantId,
        vistaDeFila(d.fila, {
          estado: d.estado,
          motivo: d.motivo,
          terminadoEn: ahora,
        }),
        { prefijo: this.prefijo },
      );
      if (this.alDescartar !== undefined) {
        try {
          await this.alDescartar(d.fila);
        } catch {
          registrarFallo("despachador: fallo al limpiar un trabajo descartado");
        }
      }
    }
    const f = a.despachado;
    if (f === null) return false; // ventana agotada: el puntero no se mueve (D21 (5))
    await this.redis.zrem(pend, f.id); // los cupos ya quedaron reservados antes de la transición
    try {
      await this.agregarACola(cola, payloadBullmq(f), { intento: f.intentos });
    } catch {
      // Queda `ejecutando` con arriendo: al vencer, el reconciliador lo resuelve (CA-10).
      registrarFallo("despachador: no se pudo agregar a la cola externa");
    }
    await publicarEvento(
      this.redis,
      tenantId,
      vistaDeFila(f, {
        estado: "ejecutando",
        motivo: null,
        iniciadoEn: ahora,
      }),
      { prefijo: this.prefijo },
    );
    return true;
  }

  private async soltar(f: TrabajoFila, cupos = false): Promise<void> {
    try {
      if (cupos) await soltarCupos(this.redis, this.k, f);
      await soltarLockRuc(this.redis, this.k, f);
    } catch {
      registrarFallo("despachador: no se pudo soltar el lock (vence solo)");
    }
  }
}
