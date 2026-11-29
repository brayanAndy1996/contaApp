import { Inject, Injectable } from "@nestjs/common";
import { crearAuthRepo, crearCatalogoRepo, type ContappDb, type Tx } from "@contapp/db";
import type { CatalogoRepo, HistorialCatalogo, ProveedorGlobal, SenalCatalogoFila } from "@contapp/db";
import {
  busquedaCatalogoSchema,
  crearProveedorGlobalSchema,
  editarProveedorGlobalSchema,
  historialCatalogoDtoSchema,
  proveedorGlobalDtoSchema,
  rucCatalogoSchema,
  senalCatalogoDtoSchema,
  type HistorialCatalogoDto,
  type ProveedorGlobalDto,
  type SenalCatalogoDto,
} from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { hashToken } from "../auth/sesion/token.js";
import { aErrorCatalogo, CatalogoError } from "./errores-catalogo.js";

/** Tope de `auth.catalogo_listar` (1 a 200) y página del historial (`auth.catalogo_historial` acepta 1 a 200). */
const LIMITE_LISTA = 200;
const LIMITE_HISTORIAL_POR_OMISION = 50;
const LIMITE_HISTORIAL_MAX = 200;
const ENTERO_POSITIVO = /^[0-9]{1,3}$/;

/** El esquema es la última puerta: descarta toda clave que el DTO no declara (nunca fechas internas ni nada de otro estudio). */
const aProveedorDto = (p: ProveedorGlobal): ProveedorGlobalDto =>
  proveedorGlobalDtoSchema.parse({
    ruc: p.ruc,
    razonSocial: p.razonSocial,
    emisorIsc: p.emisorIsc,
    emisorIcbper: p.emisorIcbper,
    nota: p.nota,
    activa: p.activa,
    version: p.version,
  });

/** Las instantáneas del historial se guardan con los nombres de columna (`emisor_isc`); la API las entrega en camelCase como el DTO. */
const aCamel = (o: Record<string, unknown> | null): Record<string, unknown> | null =>
  o === null ? null : Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase()), v]));

const aHistorialDto = (h: HistorialCatalogo): HistorialCatalogoDto =>
  historialCatalogoDtoSchema.parse({
    ruc: h.ruc,
    accion: h.accion,
    antes: aCamel(h.antes),
    despues: aCamel(h.despues),
    usuarioId: h.usuarioId,
    ocurridaEn: h.ocurridaEn.toISOString(),
  });

const aSenalDto = (s: SenalCatalogoFila): SenalCatalogoDto => senalCatalogoDtoSchema.parse({ ruc: s.ruc, senal: s.senal, n: s.n });

/** Una cadena de la ruta que no es un RUC 20 es 400 (sin tocar la BD). */
function rucDeRuta(valor: string | undefined): string {
  const r = rucCatalogoSchema.safeParse(valor);
  if (!r.success) throw new CatalogoError("entrada_invalida");
  return r.data;
}

/** `?limite=` del historial: entero 1 a 200 (por omisión 50) o 400; ninguna otra clave de consulta. */
function limiteDe(consulta: unknown): number {
  const q = (typeof consulta === "object" && consulta !== null ? consulta : {}) as Record<string, unknown>;
  for (const k of Object.keys(q)) if (k !== "limite") throw new CatalogoError("entrada_invalida");
  if (q.limite === undefined) return LIMITE_HISTORIAL_POR_OMISION;
  if (typeof q.limite !== "string" || !ENTERO_POSITIVO.test(q.limite)) throw new CatalogoError("entrada_invalida");
  const n = Number(q.limite);
  if (n < 1 || n > LIMITE_HISTORIAL_MAX) throw new CatalogoError("entrada_invalida");
  return n;
}

/**
 * Catálogo global de proveedores del super-admin (spec 033, D-3, D-4, D-8). Cada operación corre en UNA transacción sin estudio con el
 * hash de la sesión viva: primero `plataformaYo` (un no-admin recibe el mismo 403 con cualquier cuerpo o RUC, antes de validar nada) y
 * después la función `auth.catalogo_*` / `catalogo_senales`, que vuelve a revalidar el alta y el factor (42501). Nada del catálogo ni de
 * la sesión se registra ni sale en un error: solo el código. La traza es el historial del catálogo (la auditoría de 017 es por estudio).
 */
@Injectable()
export class CatalogoService {
  constructor(@Inject(DB) private readonly db: Pick<ContappDb, "withUsuario">) {}

  private async ejecutar<T>(s: SesionResuelta, fn: (r: CatalogoRepo, hash: Buffer) => Promise<T>): Promise<T> {
    const hash = hashToken(s.token);
    try {
      return await this.db.withUsuario({ userId: s.usuarioId }, async (tx: Tx) => {
        if ((await crearAuthRepo(tx).plataformaYo(hash)) === null) throw new CatalogoError("permiso_denegado");
        return fn(crearCatalogoRepo(tx), hash);
      });
    } catch (e) {
      throw aErrorCatalogo(e);
    }
  }

  listar(s: SesionResuelta, consulta: unknown): Promise<{ proveedores: ProveedorGlobalDto[] }> {
    return this.ejecutar(s, async (r, h) => {
      const q = busquedaCatalogoSchema.safeParse(consulta ?? {});
      if (!q.success) throw new CatalogoError("entrada_invalida");
      const filas = await r.listar(h, q.data.busqueda === undefined || q.data.busqueda === "" ? null : q.data.busqueda, LIMITE_LISTA);
      return { proveedores: filas.map(aProveedorDto) };
    });
  }

  crear(s: SesionResuelta, cuerpo: unknown): Promise<ProveedorGlobalDto> {
    return this.ejecutar(s, async (r, h) => {
      const v = crearProveedorGlobalSchema.safeParse(cuerpo);
      if (!v.success) throw new CatalogoError("entrada_invalida");
      return aProveedorDto(await r.crear(h, v.data));
    });
  }

  editar(s: SesionResuelta, rucCrudo: string | undefined, cuerpo: unknown): Promise<ProveedorGlobalDto> {
    return this.ejecutar(s, async (r, h) => {
      const ruc = rucDeRuta(rucCrudo);
      const v = editarProveedorGlobalSchema.safeParse(cuerpo);
      if (!v.success) throw new CatalogoError("entrada_invalida");
      return aProveedorDto(await r.editar(h, ruc, v.data));
    });
  }

  historial(s: SesionResuelta, rucCrudo: string | undefined, consulta: unknown): Promise<{ items: HistorialCatalogoDto[] }> {
    return this.ejecutar(s, async (r, h) => {
      const ruc = rucDeRuta(rucCrudo);
      const limite = limiteDe(consulta);
      const filas = await r.historial(h, ruc, limite);
      // Un RUC con catálogo siempre tiene su fila `creado`: sin filas, el RUC no existe.
      if (filas.length === 0) throw new CatalogoError("no_encontrado");
      return { items: filas.map(aHistorialDto) };
    });
  }

  /** D-4: sin filtros ni ventana; la k-anonimidad (n >= 3) la impone `catalogo_senales`. */
  senales(s: SesionResuelta, consulta: unknown): Promise<{ senales: SenalCatalogoDto[] }> {
    return this.ejecutar(s, async (r, h) => {
      if (typeof consulta === "object" && consulta !== null && Object.keys(consulta).length > 0) throw new CatalogoError("entrada_invalida");
      return { senales: (await r.senales(h)).map(aSenalDto) };
    });
  }
}
