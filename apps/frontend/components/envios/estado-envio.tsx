"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EnvioDetalleDto, TrabajoVista } from "@contapp/shared";
import { MENSAJES } from "../../lib/acceso";
import { MENSAJES_ARCHIVO } from "../../lib/archivos";
import {
  MENSAJES_ENVIO as M,
  TIPOS_TRABAJO_ENVIO,
  TIPO_TRABAJO_CONSULTA,
  admiteReenvio,
  esEnvioNoFinal,
  obtenerEnvio,
  verificarEnvio,
  type LibroEnvio,
} from "../../lib/envios";
import { useSecuencia } from "../../lib/secuencia";
import { seguirTrabajos } from "../../lib/trabajos";
import { AvisosMoneda } from "../archivos/avisos-moneda";
import { Alert, Badge, Button } from "../ui";
import { ErroresEnvio } from "./errores-envio";

// Estado de un envío a SUNAT (spec 032, T12; R-6, R-8, P-11, CA-5, CA-6, CA-11, U-4). Pide `GET …/envios/:envioId` y,
// mientras el estado NO sea final, sigue los trabajos del stream de 007b: cada evento de un trabajo de envío del mismo
// cliente (D-14) o cada reconexión vuelve a pedir el detalle; el servidor es la única fuente del estado. Al llegar a un
// final aborta el seguimiento. «Verificar en SUNAT» / «Consultar de nuevo» encolan la consulta del ticket y «Reenviar»
// avisa a la pantalla (`alReenviar`): los tres piden `sire.enviar`; ocultarlos es comodidad, el backend valida (RNF-007).

const TONO: Record<string, "ok" | "info" | "aviso" | "error" | "neutro"> = {
  pendiente: "info",
  subiendo: "info",
  en_proceso: "info",
  sin_errores: "ok",
  con_errores: "error",
  rechazado: "error",
  incierto: "aviso",
  sin_respuesta: "aviso",
  cancelado: "neutro",
  requiere_no_domiciliados: "aviso",
  estado_desconocido: "aviso",
};

type Carga = { tipo: "cargando" } | { tipo: "error"; mensaje: string } | { tipo: "lista"; envio: EnvioDetalleDto };

export function EstadoEnvio({
  clienteId,
  periodo,
  libro,
  envioId,
  puedeEnviar,
  alReenviar,
  alCambiar,
  ofrecerReenvio = true,
}: {
  clienteId: string;
  periodo: string;
  libro: LibroEnvio;
  envioId: string;
  /** `sire.enviar`: gobierna «Verificar en SUNAT», «Consultar de nuevo» y «Reenviar». */
  puedeEnviar: boolean;
  /** «Reenviar» no envía nada por sí mismo: la pantalla abre el flujo de `BotonEnviar`. */
  alReenviar?: () => void;
  /** El estado o `sinCoincidenciaEn` cambió respecto de la lectura anterior (no se llama en la primera lectura). */
  alCambiar?: (envio: EnvioDetalleDto) => void;
  /** `false`: la pantalla ya ofrece «Reenviar a SUNAT» con su propio botón (D-13) y aquí no se repite. */
  ofrecerReenvio?: boolean;
}) {
  const [carga, setCarga] = useState<Carga>({ tipo: "cargando" });
  const [verificando, setVerificando] = useState(false);
  const [ambiguo, setAmbiguo] = useState(false);
  const [errorAccion, setErrorAccion] = useState<string | null>(null);
  const secuencia = useSecuencia();
  const verificandoRef = useRef(false);
  const enCursoVerificar = useRef(false);
  // Lo que decide las acciones de la pantalla (D-13): el estado y, en `incierto`, si ya se verificó sin coincidencia.
  const ultimaFirma = useRef<string | null>(null);
  const alCambiarRef = useRef(alCambiar);
  useEffect(() => {
    alCambiarRef.current = alCambiar;
  });

  /** Vuelve a pedir el detalle; entrega el detalle leído, o `null` si falló o quedó obsoleto. */
  const cargar = useCallback(async (): Promise<EnvioDetalleDto | null> => {
    const id = secuencia.nueva();
    try {
      const r = await obtenerEnvio(clienteId, periodo, libro, envioId);
      if (!secuencia.vigente(id)) return null;
      if (!r.ok) {
        // 401: la sesión caducó y `api()` ya llevó al login.
        if (r.status !== 401) setCarga({ tipo: "error", mensaje: r.mensaje });
        return null;
      }
      setCarga({ tipo: "lista", envio: r.datos });
      const firma = `${r.datos.estado}|${r.datos.sinCoincidenciaEn ?? ""}`;
      if (ultimaFirma.current !== null && ultimaFirma.current !== firma) alCambiarRef.current?.(r.datos);
      ultimaFirma.current = firma;
      return r.datos;
    } catch {
      if (secuencia.vigente(id)) setCarga({ tipo: "error", mensaje: MENSAJES.errorGeneral });
      return null;
    }
    // `secuencia` es estable (solo envuelve un ref).
  }, [clienteId, periodo, libro, envioId]);

  useEffect(() => {
    void cargar();
    return () => secuencia.invalidar();
  }, [cargar]);

  const estado = carga.tipo === "lista" ? carga.envio.estado : null;
  const seguir = estado !== null && esEnvioNoFinal(estado);

  // Sigue los trabajos mientras el envío no sea final; al llegar a uno final (o al desmontar) se aborta.
  useEffect(() => {
    if (!seguir) return;
    const control = new AbortController();
    void seguirTrabajos({
      alListar: () => void cargar(),
      alEvento: (t: TrabajoVista) => {
        if (control.signal.aborted || t.clienteId !== clienteId || !TIPOS_TRABAJO_ENVIO.has(t.tipo)) return;
        const terminoLaConsulta = verificandoRef.current && t.tipo === TIPO_TRABAJO_CONSULTA && t.estado === "completado";
        void cargar().then((d) => {
          if (!terminoLaConsulta || control.signal.aborted) return;
          verificandoRef.current = false;
          setVerificando(false);
          // U-4: la consulta terminó y el envío sigue `incierto` sin `sinCoincidenciaEn`: SUNAT tiene varios con ese nombre.
          setAmbiguo(d !== null && d.estado === "incierto" && d.sinCoincidenciaEn === null);
        });
      },
      alError: () => undefined,
      senal: control.signal,
    });
    return () => control.abort();
  }, [seguir, clienteId, cargar]);

  async function verificar() {
    if (enCursoVerificar.current) return;
    enCursoVerificar.current = true;
    verificandoRef.current = true;
    setVerificando(true);
    setAmbiguo(false);
    setErrorAccion(null);
    try {
      const r = await verificarEnvio(clienteId, periodo, libro, envioId);
      if (!r.ok) {
        verificandoRef.current = false;
        setVerificando(false);
        if (r.status !== 401) setErrorAccion(r.mensaje);
      }
    } finally {
      enCursoVerificar.current = false;
    }
  }

  if (carga.tipo === "cargando") {
    return (
      <p role="status" className="m-0 text-sm text-tinta-suave">
        {M.cargando}
      </p>
    );
  }
  if (carga.tipo === "error") return <Alert tono="error">{carga.mensaje}</Alert>;

  const e = carga.envio;
  const sinCoincidencia = e.estado === "incierto" && e.sinCoincidenciaEn !== null;
  const sinVerificar = e.estado === "incierto" && e.sinCoincidenciaEn === null;
  const textoConsulta = e.estado === "incierto" ? M.verificar : M.consultarDeNuevo;
  const puedeConsultar =
    puedeEnviar && (e.estado === "incierto" || e.estado === "sin_respuesta" || e.estado === "estado_desconocido");
  const puedeReenviar = puedeEnviar && ofrecerReenvio && admiteReenvio(e);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge data-estado={e.estado} tono={TONO[e.estado] ?? "neutro"} className="h-auto min-h-7 whitespace-normal px-3 py-1 text-sm">
          {M.estados[e.estado]}
        </Badge>
        {e.numTicket !== null && <span className="text-sm text-tinta-media">{M.ticket(e.numTicket)}</span>}
      </div>

      <AvisosMoneda avisos={e.avisosMoneda} textos={MENSAJES_ARCHIVO.avisosMoneda.envio} />

      {puedeEnviar && sinVerificar && !ambiguo && <p className="m-0 text-sm text-tinta-suave">{M.verificarAntesDeReenviar}</p>}
      {puedeEnviar && sinCoincidencia && <p className="m-0 text-sm text-tinta-suave">{M.sinCoincidencia}</p>}
      {sinVerificar && ambiguo && <p className="m-0 text-sm text-aviso">{M.variosEnvios}</p>}
      {verificando && (
        <Alert tono="info" role="status">
          {M.verificando}
        </Alert>
      )}

      {(puedeConsultar || puedeReenviar) && (
        <div className="flex flex-wrap items-center gap-3">
          {puedeConsultar && (
            <Button
              variant="secundario"
              disabled={verificando}
              onClick={() => void verificar()}
              className="min-h-11 lg:min-h-10"
            >
              {textoConsulta}
            </Button>
          )}
          {puedeReenviar && (
            <Button variant="secundario" onClick={() => alReenviar?.()} className="min-h-11 lg:min-h-10">
              {M.reenviar}
            </Button>
          )}
        </div>
      )}
      <div aria-live="polite">{errorAccion && <Alert tono="error">{errorAccion}</Alert>}</div>

      <ErroresEnvio
        clienteId={clienteId}
        periodo={periodo}
        libro={libro}
        envioId={envioId}
        errores={e.errores}
        omitidos={e.erroresOmitidos}
        hayReporte={e.hayReporte}
      />
    </div>
  );
}
