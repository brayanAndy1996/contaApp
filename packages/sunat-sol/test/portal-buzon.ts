// 046 · T2: ayudas de las pruebas del buzón real. No son pruebas: solo se importan desde `src/buzon-*.spec.ts`.
// El portal se obtiene del `index.ts` del paquete (contrato de T5: `PlaywrightSolPortal` exportado). Si aún no existe, cada
// prueba falla con un mensaje claro en vez de romper la carga del archivo.
import type { CredencialSol, MetadatosMensajeSol, PaginaMensajesSol, SolPortal } from "@contapp/sunat";
import { expect } from "vitest";
import * as paquete from "../src/index.js";
import type { PoolNavegador } from "../src/navegador.js";
import type { OpcionesSol } from "../src/sesion.js";
import { OP, type SolFalso } from "./ayudas.js";

export type OpcionesPortal = Partial<OpcionesSol & { msTotalCaptura: number; maxPaginasPortal: number }>;

/** Lo que T5 agrega al puerto (`SolPortal.cerrarSesion?`): aquí se exige presente. */
export type PortalBuzon = SolPortal & { cerrarSesion(credencial: CredencialSol): Promise<void> };

/** Tiempos de las pruebas del buzón: pasos de 2,5 s y captura de 25 s. */
export const OP_BUZON = { ...OP, msTotalCaptura: 25_000 };

export function crearPortal(pool: PoolNavegador, op: OpcionesPortal): PortalBuzon {
  const Clase = (paquete as unknown as Record<string, unknown>)["PlaywrightSolPortal"];
  if (typeof Clase !== "function") throw new Error("PlaywrightSolPortal no está exportado por src/index.ts (046 T5)");
  return new (Clase as new (pool: PoolNavegador, op?: OpcionesPortal) => PortalBuzon)(pool, op);
}

export const topes = { maxBytesAdjunto: 1_000_000, maxBytesMensaje: 5_000_000 } as const;

/** Una credencial nueva (el adaptador ata la sesión al OBJETO, como el worker, que descifra una vez por trabajo). */
export const credencial = (ruc = "20999999991"): CredencialSol => ({ ruc, usuarioSol: "USUPRUEBA", claveSol: "clave-falsa-123" });

/** Corre `fn` y cierra la sesión pase lo que pase (como el `finally` del procesador). */
export async function conSesion<T>(portal: PortalBuzon, cred: CredencialSol, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } finally {
    await portal.cerrarSesion(cred).catch(() => undefined);
  }
}

/** Sigue los cursores hasta `siguiente = null` (o `maxLlamadas`). Devuelve las páginas y todos los mensajes en orden. */
export async function capturaCompleta(
  portal: PortalBuzon,
  cred: CredencialSol,
  limite = 200,
  maxLlamadas = 60,
  desde: string | null = null,
): Promise<{ paginas: PaginaMensajesSol[]; mensajes: MetadatosMensajeSol[] }> {
  const paginas: PaginaMensajesSol[] = [];
  let cursor = desde;
  for (let i = 0; i < maxLlamadas; i++) {
    const p = await portal.listarMensajes(cred, { cursor, limite });
    paginas.push(p);
    cursor = p.siguiente;
    if (cursor === null) break;
  }
  return { paginas, mensajes: paginas.flatMap((p) => p.mensajes) };
}

export const codigos = (ms: readonly { idSunat: string }[]): string[] => ms.map((m) => m.idSunat);

/** `expect` de que no hubo ninguna lectura que pueda marcar como leído ni pedido fuera de la lista blanca del visor. */
export function esperarSinLecturas(sol: SolFalso): void {
  const c = sol.contadores;
  expect({
    obtenerDetalle: c.obtenerDetalle,
    gendoc: c.gendoc,
    bajarArchivo: c.bajarArchivo,
    lecturas: c.lecturas,
    consultarAlertas: c.consultarAlertas,
    postsVisor: c.postsVisor,
    rutasInesperadasVisor: c.rutasInesperadasVisor,
    marcadosLeido: c.marcadosLeido,
    clicIrBuzon: c.clicIrBuzon,
  }).toEqual({
    obtenerDetalle: 0,
    gendoc: 0,
    bajarArchivo: 0,
    lecturas: 0,
    consultarAlertas: 0,
    postsVisor: 0,
    rutasInesperadasVisor: [],
    marcadosLeido: [],
    clicIrBuzon: 0,
  });
}

/** Comprobación común de cierre de cada prueba: nada fuera de la lista blanca y nunca `consultarAlertas`. */
export function esperarVisorLimpio(sol: SolFalso): void {
  expect(sol.contadores.rutasInesperadasVisor).toEqual([]);
  expect(sol.contadores.consultarAlertas).toBe(0);
}

export const ISO_CON_ZONA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
