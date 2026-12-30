"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { CruceVentasDto, EmitidoDto, TrabajoVista } from "@contapp/shared";
import { MENSAJES } from "../../lib/acceso";
import {
  MENSAJES_CRUCE as C,
  cruzarConSol,
  leerCruce,
  mensajeDeErrorCruce,
  prellenadoDe,
} from "../../lib/cruce-ventas";
import { seguirTrabajos } from "../../lib/trabajos";
import { Alert, Button, Card, CardTitle } from "../ui";
import { AgregarVenta } from "./agregar-venta";

// Tarjeta «Cruce con SOL» del periodo de ventas (spec 035, D-7, D-8; RF-050). Lee el último cruce, ofrece «Cruzar con SOL»
// (encola `sol.ventas.cruzar` y sigue el trabajo con el lector de 008) y lista lo emitido en SOL que falta en la propuesta con
// «Agregar», que abre el formulario de 013 prellenado (origen `manual`). Lo que el contador excluyó (059a, P-4) y los
// anulados van aparte, solo informativos. La pantalla sube `recarga` cuando cambian las ventas y la tarjeta relee. El cruce
// corre en cualquier estado del periodo; el servidor decide si se puede agregar (409 `periodo_generado`, 403 `periodo_revisado`).
// Los montos son cadenas del servidor: aquí solo se muestran.

type Estado =
  | { fase: "cargando" }
  | { fase: "error"; http: boolean }
  | { fase: "listo"; cruce: CruceVentasDto };

/**
 * SOL puede listar dos veces un comprobante (misma `clave`: el número con y sin ceros a la izquierda) y se muestran todos:
 * la llave de React lleva además la aparición. Con llaves repetidas las filas se duplicaban al releer (H-B11-1).
 */
function conLlave(emitidos: readonly EmitidoDto[]): { e: EmitidoDto; llave: string }[] {
  const apariciones = new Map<string, number>();
  return emitidos.map((e) => {
    const n = apariciones.get(e.clave) ?? 0;
    apariciones.set(e.clave, n + 1);
    return { e, llave: `${e.clave}#${n}` };
  });
}

function FilaEmitido({ e, accion }: { e: EmitidoDto; accion?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-linea py-2 text-sm last:border-b-0">
      <span className="font-mono font-bold text-tinta">{`${e.serie}-${e.numero}`}</span>
      <span className="text-tinta-suave">{e.fechaEmision}</span>
      <span className="min-w-0 flex-1 break-words text-tinta">
        {e.nombreReceptor ?? "—"}
      </span>
      <span className="cifra text-right font-mono text-tinta">{e.total}</span>
      {accion}
    </li>
  );
}

export function CruceSol({
  clienteId,
  periodo,
  puedeCruzar,
  puedeAgregar,
  alAgregar,
  alRechazarAlta,
  recarga,
}: {
  clienteId: string;
  periodo: string;
  /** `sire.descargar` y cliente activo: sin él no hay «Cruzar con SOL». */
  puedeCruzar: boolean;
  /** `sire.clasificar` y cliente activo: sin él no hay «Agregar». */
  puedeAgregar: boolean;
  /** Se llama tras agregar una venta (201), para que la pantalla recargue grilla, resumen y correlatividad. */
  alAgregar: () => void;
  /** El servidor rechazó el alta: la pantalla decide qué vuelve a pedir (la tarjeta sola no relee). */
  alRechazarAlta?: (status: number) => void;
  /** Cambia cuando las ventas del periodo cambiaron: se relee el cruce sin cerrar «Agregar». */
  recarga: number;
}) {
  const [estado, setEstado] = useState<Estado>({ fase: "cargando" });
  const [trabajoId, setTrabajoId] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agregando, setAgregando] = useState<EmitidoDto | null>(null);

  const avisar = useRef(alAgregar);
  useEffect(() => {
    avisar.current = alAgregar;
  });

  const lectura = useRef(0);
  const cargar = useCallback(async (): Promise<void> => {
    const mia = ++lectura.current;
    try {
      const r = await leerCruce(clienteId, periodo);
      if (mia !== lectura.current) return;
      setEstado(
        r.cruce
          ? { fase: "listo", cruce: r.cruce }
          : { fase: "error", http: true },
      );
    } catch {
      // Sin respuesta (red caída): se avisa en texto, sin interrumpir; el rechazo del servidor sí es un `alert`.
      if (mia === lectura.current) setEstado({ fase: "error", http: false });
    }
  }, [clienteId, periodo]);

  useEffect(() => {
    setAgregando(null);
    setTrabajoId(null);
    setError(null);
    void cargar();
    return () => {
      lectura.current += 1;
    };
  }, [cargar]);

  const recargaVista = useRef(recarga);
  useEffect(() => {
    if (recargaVista.current === recarga) return;
    recargaVista.current = recarga;
    void cargar();
  }, [recarga, cargar]);

  const recargar = useRef(cargar);
  useEffect(() => {
    recargar.current = cargar;
  });

  useEffect(() => {
    if (!trabajoId) return;
    const control = new AbortController();
    let cerrado = false;
    const aplicar = (t: TrabajoVista) => {
      if (cerrado || t.id !== trabajoId) return;
      if (t.estado === "en_cola" || t.estado === "ejecutando") return;
      cerrado = true;
      control.abort();
      setTrabajoId(null);
      if (t.estado === "completado") void recargar.current();
      else setError(C.cruceFallido);
    };
    void seguirTrabajos({
      alListar: (lista) => {
        const t = lista.find((x) => x.id === trabajoId);
        if (t) aplicar(t);
      },
      alEvento: aplicar,
      alError: () => undefined,
      senal: control.signal,
    });
    return () => {
      cerrado = true;
      control.abort();
    };
  }, [trabajoId]);

  async function cruzar(): Promise<void> {
    setEnviando(true);
    setError(null);
    try {
      const r = await cruzarConSol(clienteId, periodo);
      if (r.ok && r.datos?.trabajoId) setTrabajoId(r.datos.trabajoId);
      else if (r.status !== 401)
        setError(mensajeDeErrorCruce(r.status, r.datos));
    } catch {
      setError(MENSAJES.errorGeneral);
    } finally {
      setEnviando(false);
    }
  }

  function alGuardar(): void {
    setAgregando(null);
    void cargar();
    avisar.current();
  }

  const idFaltantes = useId();
  const idAnulados = useId();
  const idExcluidas = useId();
  const cruzando = trabajoId !== null;
  const cruce = estado.fase === "listo" ? estado.cruce : null;

  return (
    <Card aria-label={C.titulo}>
      <CardTitle>{C.titulo}</CardTitle>

      {puedeCruzar && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            onClick={() => void cruzar()}
            disabled={enviando || cruzando}
            className="max-lg:h-11"
          >
            {C.cruzar}
          </Button>
        </div>
      )}

      {cruzando && <Alert tono="info">{C.cruzando}</Alert>}
      {error && <Alert tono="error">{error}</Alert>}
      {estado.fase === "error" &&
        (estado.http ? (
          <Alert tono="error">{C.errorCarga}</Alert>
        ) : (
          <p className="m-0 text-sm text-tinta-suave">{C.errorCarga}</p>
        ))}

      {cruce?.estado === "sin_cruce" && (
        <p className="m-0 text-sm text-tinta-suave">{C.sinCruce}</p>
      )}

      {cruce?.estado === "listo" && (
        <>
          <p className="m-0 text-sm text-tinta-suave">
            {C.ultimoCruce(cruce.ejecutadoEn)}
          </p>

          {cruce.faltantes.length === 0 ? (
            <p className="m-0 text-sm text-tinta">{C.todoEnPropuesta}</p>
          ) : (
            <div className="flex flex-col gap-1">
              <h3 id={idFaltantes} className="m-0 text-sm font-bold text-tinta">
                {C.listaFaltantes}
              </h3>
              <ul
                aria-labelledby={idFaltantes}
                className="m-0 flex list-none flex-col p-0"
              >
                {conLlave(cruce.faltantes).map(({ e, llave }) => (
                  <FilaEmitido
                    key={llave}
                    e={e}
                    accion={
                      puedeAgregar ? (
                        <Button
                          type="button"
                          variant="secundario"
                          size="sm"
                          onClick={() => setAgregando(e)}
                          className="max-lg:h-11"
                        >
                          {C.agregar}
                        </Button>
                      ) : undefined
                    }
                  />
                ))}
              </ul>
            </div>
          )}

          {cruce.excluidas.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 id={idExcluidas} className="m-0 text-sm font-bold text-tinta">
                {C.listaExcluidas(cruce.excluidas.length)}
              </h3>
              <ul
                aria-labelledby={idExcluidas}
                className="m-0 flex list-none flex-col p-0 text-tinta-suave"
              >
                {conLlave(cruce.excluidas).map(({ e, llave }) => (
                  <FilaEmitido key={llave} e={e} />
                ))}
              </ul>
            </div>
          )}

          {cruce.anulados.length === 0 ? (
            <p className="m-0 text-sm text-tinta-suave">{C.sinAnulados}</p>
          ) : (
            <div className="flex flex-col gap-1">
              <h3 id={idAnulados} className="m-0 text-sm font-bold text-tinta">
                {C.listaAnulados}
              </h3>
              <ul
                aria-labelledby={idAnulados}
                className="m-0 flex list-none flex-col p-0 text-tinta-suave"
              >
                {conLlave(cruce.anulados).map(({ e, llave }) => (
                  <FilaEmitido key={llave} e={e} />
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {puedeAgregar && agregando && (
        <AgregarVenta
          // Dos con la misma clave pueden diferir: al pasar de uno a otro el formulario empieza de nuevo.
          key={JSON.stringify(agregando)}
          clienteId={clienteId}
          periodo={periodo}
          salto={null}
          prellenado={prellenadoDe(agregando)}
          alAgregar={alGuardar}
          alFallar={alRechazarAlta}
          alCancelar={() => setAgregando(null)}
        />
      )}
    </Card>
  );
}
