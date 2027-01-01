// Procesador `sol.buzon.abrir` (spec 023, plan «Worker»; D-1, D-3, D-4, D-10, P-1, P-10; CA-4, CA-8, CA-10, CA-11). Obtiene el
// contenido y los adjuntos de UN mensaje ya capturado. Abrirlo en SUNAT puede marcarlo como leído (RF-126): por eso solo se hace
// a pedido (`buzon.marcar_leido`).
//  (1) Parámetros revalidados con el catálogo y `withTenant` corto: el mensaje debe ser del cliente del trabajo (si no, o si no
//      existe, `ErrorDatos` sin llamar al portal). Si ya tiene contenido, termina sin llamar al portal ni escribir nada.
//      075 (D-3, CA-5): en el mismo `withTenant`, la autorización de lectura completa del cliente, leída AL EJECUTAR (no la que
//      había al encolar). Con el portal real (`soloLeidos`), un mensaje no leído en BD sin autorización ⇒ `no_leido` antes de
//      descifrar (nada a SUNAT). El 409 del backend es solo de interfaz.
//  (2) Descifrado auditado, UNA vez por trabajo (003).
//  (3)-(4) `obtenerYGuardarMensaje` (`apertura-buzon.ts`): portal sin transacción, con `lecturaCompleta: true` solo si el
//      cliente está autorizado en (1); storage y una transacción. El error sigue al ejecutor.
// `resultado` = {adjuntos, omitidos, marcoLeido}: solo conteos de lo que se guardó en BD (D-10, H-023-1-2).
import {
  leerIdSunatBuzon,
  leerLecturaCompleta,
  leerMensajeBuzon,
  type ContappDb,
} from "@contapp/db";
import { SOL_BUZON_ABRIR } from "@contapp/queue";
import type { StorageProvider } from "@contapp/storage";
import { ErrorDatos, type SolPortal } from "@contapp/sunat";
import { ErrorPortalSol } from "@contapp/sunat-sol";
import type { ServicioCredenciales } from "../../credenciales/descifrar-credencial.js";
import type { Procesador } from "../ejecutor.js";
import { obtenerYGuardarMensaje, type ResultadoAbrirMensaje } from "./apertura-buzon.js";
import { cerrarSesionSol, descifrarCredencialSol, ubicarCredencialSol } from "./credencial-sol.js";

export type { ResultadoAbrirMensaje } from "./apertura-buzon.js";

export interface DepsAbrirMensaje {
  db: Pick<ContappDb, "withTenant">;
  servicio: ServicioCredenciales;
  solPortal: SolPortal;
  storage: StorageProvider;
  /**
   * 075 (D-3): `true` con `SOL_PORTAL=playwright` (el portal real solo abre lo ya leído en SUNAT salvo autorización): un no
   * leído sin autorización vigente termina en `no_leido` sin descifrar. Por omisión `false` (portal simulado).
   */
  soloLeidos?: boolean;
}

export function abrirMensaje(d: DepsAbrirMensaje): Procesador {
  return async ({ trabajo: t }) => {
    const p = SOL_BUZON_ABRIR.parametros.safeParse(t.parametros);
    if (!p.success) throw new ErrorDatos(); // sin repetir lo recibido
    const { mensajeId } = p.data;
    const ctx = { tenantId: t.tenantId, trabajoId: t.id };

    // (1) El mensaje del cliente del trabajo y, si hay que pedirlo, la autorización vigente.
    const leido = await d.db.withTenant(ctx, async (tx) => {
      const mensaje = await leerMensajeBuzon(tx, t.clienteId, mensajeId);
      if (mensaje === null) return null;
      // `leerMensajeBuzon` no expone el id de SUNAT, que es lo que pide el portal.
      const idSunat = await leerIdSunatBuzon(tx, t.clienteId, mensajeId);
      if (idSunat === null) return null;
      if (mensaje.contenidoRuta !== null)
        return { mensaje, idSunat, credencialId: null, autorizada: false };
      const lectura = await leerLecturaCompleta(tx, t.clienteId);
      return {
        mensaje,
        idSunat,
        credencialId: await ubicarCredencialSol(tx, t.clienteId),
        autorizada: lectura?.activa === true,
      };
    });
    if (leido === null) throw new ErrorDatos();
    const { mensaje, autorizada } = leido;
    if (mensaje.contenidoRuta !== null) {
      // Ya obtenido: nada que pedir al portal ni que escribir.
      const r: ResultadoAbrirMensaje = {
        adjuntos: mensaje.adjuntos.filter((a) => a.ruta !== null).length,
        omitidos: mensaje.adjuntos.filter((a) => a.omitido !== null).length,
        marcoLeido: false,
      };
      return r;
    }
    // 075 (CA-5): no leído y sin autorización vigente con el portal real: nada a SUNAT (ni descifrado).
    if (d.soloLeidos === true && mensaje.leidoEnSunat !== true && !autorizada)
      throw new ErrorPortalSol("no_leido");

    // (2) Descifrado, sin transacción abierta.
    const cred = await descifrarCredencialSol(d, t, leido.credencialId);
    // 046 (CA-7): la sesión del portal se cierra siempre (éxito, error del portal, storage o BD), con la misma credencial.
    try {
      return await obtenerYGuardarMensaje(
        d,
        t,
        cred,
        { mensajeId, idSunat: leido.idSunat },
        { lecturaCompleta: autorizada },
      );
    } finally {
      await cerrarSesionSol(d.solPortal, cred);
    }
  };
}
