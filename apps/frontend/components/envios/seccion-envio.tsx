"use client";

import { useCallback, useEffect, useState } from "react";
import type { EnvioVistaDto } from "@contapp/shared";
import { fechaHoraLima } from "../../lib/fechas";
import {
  MENSAJES_ENVIO as M,
  admiteReenvio,
  envioActivo,
  leerEscrituraSire,
  listarEnvios,
  type LibroEnvio,
  type OperacionEnvio,
} from "../../lib/envios";
import { useSecuencia } from "../../lib/secuencia";
import { Autor } from "../autor";
import { BotonEnviar, type VersionEnviable } from "./boton-enviar";
import { EstadoEnvio } from "./estado-envio";

// Envío a SUNAT dentro de la pantalla del archivo de 012b (spec 032, T12; R-2, R-4, R-5, P-7, P-11, D-11, D-13, U-1, U-2).
// Junta el envío activo (el no final o, si no hay, el más reciente), el historial del periodo y los botones que corresponden:
// «Enviar a SUNAT» sin envíos, «Reenviar a SUNAT» tras un envío con errores, rechazado o incierto verificado sin coincidencia
// (D-13), «Registrar preliminar» tras un envío sin errores o tras `requiere_no_domiciliados` (U-2) y «Aceptar propuesta» sin
// cambios (CA-9). No se reenvía tras `sin_errores` (U-1). Aquí no se decide nada de negocio: los botones solo se ofrecen o no y
// el backend vuelve a validar cada paso (RNF-007).

export function SeccionEnvio({
  clienteId,
  periodo,
  libro,
  puedeEnviar,
  estadoPeriodo,
  version,
  sinCambios,
  recarga,
  alCambio,
}: {
  clienteId: string;
  periodo: string;
  libro: LibroEnvio;
  /** `sire.enviar`. Sin él se ve el estado y el historial, pero ninguna acción. */
  puedeEnviar: boolean;
  /** Estado del periodo según el previo de 012b. */
  estadoPeriodo: "abierto" | "revisado" | "generado" | "enviado";
  /** La versión vigente de `archivo_generado`, o `null` si aún no hay. */
  version: VersionEnviable | null;
  /** El resumen del archivo no trae modificadas, excluidas ni agregadas: se puede aceptar la propuesta tal cual. */
  sinCambios: boolean;
  /** Cambia cuando la página recargó el resumen o el estado: se vuelve a pedir el historial. */
  recarga?: unknown;
  /** Un envío nació o cambió de estado: la página recarga el estado del periodo (puede haber quedado `enviado`). */
  alCambio?: () => void;
}) {
  const [lista, setLista] = useState<EnvioVistaDto[] | null>(null);
  const [errorLista, setErrorLista] = useState<string | null>(null);
  const [escritura, setEscritura] = useState(false);
  const secuencia = useSecuencia();

  const cargar = useCallback(async () => {
    const id = secuencia.nueva();
    const r = await listarEnvios(clienteId, periodo, libro);
    if (!secuencia.vigente(id)) return;
    if (r.ok) {
      setLista(r.datos);
      setErrorLista(null);
      // Sin ruta (404) o sin respuesta (0) la sección calla: no hay nada que mostrar ni que prometer.
    } else if (r.status !== 401 && r.status !== 404 && r.status !== 0) {
      setErrorLista(M.errorHistorial);
    }
    // `secuencia` es estable (solo envuelve un ref).
  }, [clienteId, periodo, libro]);

  useEffect(() => {
    void cargar();
    return () => secuencia.invalidar();
  }, [cargar, recarga]);

  // La bandera de escritura solo importa a quien puede enviar (D-11): los demás no la piden.
  useEffect(() => {
    if (!puedeEnviar) return;
    let vigente = true;
    void leerEscrituraSire().then((h) => {
      if (vigente) setEscritura(h);
    });
    return () => {
      vigente = false;
    };
  }, [puedeEnviar, recarga]);

  const cambio = () => {
    void cargar();
    alCambio?.();
  };

  if (lista === null && errorLista === null) return null;
  // Sin envíos y sin nada que ofrecer (sin permiso o con la escritura apagada) no hay sección: no se dibuja un título vacío.
  if (lista !== null && lista.length === 0 && !(puedeEnviar && escritura)) return null;

  const activo = lista === null ? null : envioActivo(lista);
  const recientes = lista === null ? [] : [...lista].sort((a, b) => Date.parse(b.creadoEn) - Date.parse(a.creadoEn));

  // Qué se ofrece (solo con la lista leída: sin saber si hay un envío abierto no se promete nada).
  type Oferta = { operacion: OperacionEnvio; reenvio: boolean };
  const ofertas: Oferta[] = [];
  if (lista !== null) {
    if (activo === null || activo.estado === "cancelado") {
      ofertas.push({ operacion: "reemplazar", reenvio: false });
      if (version !== null && sinCambios && estadoPeriodo === "generado") ofertas.push({ operacion: "aceptar", reenvio: false });
    } else if (admiteReenvio(activo)) {
      ofertas.push({ operacion: activo.operacion, reenvio: true });
    } else if (
      (activo.estado === "sin_errores" && activo.operacion !== "preliminar") ||
      activo.estado === "requiere_no_domiciliados"
    ) {
      ofertas.push({ operacion: "preliminar", reenvio: false });
    }
  }

  return (
    <section aria-label={M.tituloSeccion} className="flex flex-col gap-3">
      <h4 className="m-0 font-titulo text-[15px] font-bold">{M.tituloSeccion}</h4>
      {errorLista !== null && <p className="m-0 text-sm text-tinta-suave">{errorLista}</p>}

      {activo !== null && (
        <EstadoEnvio
          key={activo.id}
          clienteId={clienteId}
          periodo={periodo}
          libro={libro}
          envioId={activo.id}
          puedeEnviar={puedeEnviar}
          ofrecerReenvio={false}
          alCambiar={cambio}
        />
      )}

      {activo?.estado === "sin_errores" && estadoPeriodo === "enviado" && (
        <p className="m-0 text-sm text-tinta-suave">{M.periodoEnviado}</p>
      )}

      {ofertas.length > 0 && (
        <div className="flex flex-wrap items-start gap-3">
          {ofertas.map((o) => (
            <BotonEnviar
              key={`${o.operacion}|${o.reenvio}`}
              clienteId={clienteId}
              periodo={periodo}
              libro={libro}
              version={version}
              periodoGenerado={
                estadoPeriodo === "generado" || (o.operacion === "preliminar" && estadoPeriodo === "enviado")
              }
              puedeEnviar={puedeEnviar}
              escrituraHabilitada={escritura}
              operacion={o.operacion}
              reenvio={o.reenvio}
              alEnviado={() => cambio()}
            />
          ))}
        </div>
      )}
      {ofertas.some((o) => o.operacion === "preliminar") && puedeEnviar && escritura && (
        <p className="m-0 text-xs text-tinta-suave">{M.ayudaPreliminar}</p>
      )}

      {recientes.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <h5 className="m-0 text-[13px] font-bold text-tinta-media">{M.tituloHistorial}</h5>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
            {recientes.map((e) => (
              <li key={e.id} className="flex flex-col gap-0.5 rounded-control border border-linea bg-hoja-alterna px-3 py-2">
                <span>{M.historialItem(M.operaciones[e.operacion], M.estados[e.estado])}</span>
                <span className="text-xs text-tinta-suave">
                  {fechaHoraLima(e.creadoEn)} {M.historialAutor} <Autor autor={e.autor} />
                  {e.numTicket !== null && ` · ${M.ticket(e.numTicket)}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
