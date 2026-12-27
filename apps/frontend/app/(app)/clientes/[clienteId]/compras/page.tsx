"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  DiferenciaComprasDto,
  EstadoPeriodoRespuesta,
  FilaCompraVista,
  PropuestaComprasDto,
  ReglaVista,
  ResumenComprasVista,
  VistaCompras,
} from "@contapp/shared";
import { PanelGenerar } from "../../../../../components/archivos/panel-generar";
import { AccionesFilaCompras } from "../../../../../components/compras/acciones-fila-compras";
import { AgregarCompra } from "../../../../../components/compras/agregar-compra";
import { BarraMasiva } from "../../../../../components/compras/barra-masiva";
import {
  DeshacerCompras,
  useDeshacerCompras,
} from "../../../../../components/compras/deshacer-compras";
import { DescargaCompras } from "../../../../../components/compras/descarga-compras";
import { DiferenciasCompras } from "../../../../../components/compras/diferencias-compras";
import {
  EstadoPeriodo,
  calcularSoloLectura,
} from "../../../../../components/compras/estado-periodo";
import { HistorialCompra } from "../../../../../components/compras/historial-compra";
import { LupaCompra } from "../../../../../components/compras/lupa-compra";
import { ExportarCompras } from "../../../../../components/compras/exportar-compras";
import {
  FiltrosListado,
  SeleccionDelFiltro,
} from "../../../../../components/compras/filtros-compras";
import type { AlAvisar } from "../../../../../components/compras/accion-compras";
import {
  GrillaCompras,
  type ResultadoGuardado,
} from "../../../../../components/compras/grilla-compras";
import { ResumenCompras } from "../../../../../components/compras/resumen-compras";
import { AnfitrionAprender } from "../../../../../components/gastos/anfitrion-aprender";
import { VolverAEvaluar } from "../../../../../components/gastos/volver-a-evaluar";
import { Alert, Button, EncabezadoPagina, Input, Label, enlace, velo } from "../../../../../components/ui";
import { MENSAJES, cargarYo, mensajeDeError, tiene } from "../../../../../lib/acceso";
import { obtenerCliente, type ClienteDto } from "../../../../../lib/clientes";
import {
  FILTROS_INICIALES,
  MENSAJES_COMPRAS as M,
  MENSAJES_IMPORTAR_COMPRAS,
  PERIODO_VALIDO,
  PERMISO_APROBAR_GENERAR,
  PERMISO_CLASIFICAR,
  PERMISO_DESCARGAR,
  PERMISO_VER,
  calcularCompra,
  editarCompra,
  listarDiferenciasCompras,
  listarPropuestasCompras,
  obtenerResumenCompras,
  type ContextoCompras,
  type EstadoPeriodoCompras,
  type FiltrosCompras,
  type OrdenListado,
  type PermisosCompras,
} from "../../../../../lib/compras";
import { PERMISO_ENVIAR_SIRE } from "../../../../../lib/envios";
import type { CambiosFila } from "../../../../../lib/edicion-compras";
import {
  MENSAJES_REGLAS,
  PERMISO_REGLAS_GESTIONAR,
  listarReglas,
} from "../../../../../lib/reglas";
import {
  OCULTAS_INICIALES,
  guardarColumnasOcultas,
  leerColumnasOcultas,
} from "../../../../../lib/columnas-compras";
import { useFilasCompras } from "../../../../../lib/filas-compras";
import { useTotalesCompras } from "../../../../../lib/totales-compras";
import { MENSAJES_LUPA } from "../../../../../lib/lupa-compras";
import { useSecuencia } from "../../../../../lib/secuencia";

// Compras del periodo de un cliente (spec 015, D-1, D-12 a D-16; RF-060, RF-068, RF-069, RF-071). El periodo
// (AAAAMM) se escribe aquí o llega en `?periodo=`. La página solo pide y muestra: resumen, estado, descarga y
// diferencias son del servidor y los montos se muestran como cadenas. Ocultar acciones según permiso es
// comodidad (RNF-007): el backend vuelve a validar y su 403/404/409 se muestra con su mensaje. La grilla se carga
// por cursor con los filtros del servidor (T5, D-4): cada cambio de filtro cancela la carga anterior y descarta
// sus respuestas viejas; no hay actualización optimista de montos. Las piezas de escritura reciben
// `ContextoCompras` y `soloLectura`.

/** Cuánto dura el resalte de las filas afectadas por deshacer, «Ver filas» o ubicar una compra. */
const DURACION_RESALTE_MS = 6000;

/** Orden de siempre: el listado se pide sin parámetros de orden. */
const ORDEN_INICIAL: OrdenListado = { orden: "fecha", sentido: "asc" };

const SIN_PERMISOS: PermisosCompras = {
  ver: false,
  descargar: false,
  clasificar: false,
  aprobarGenerar: false,
  gestionarReglas: false,
};

function Compras() {
  const { clienteId } = useParams<{ clienteId: string }>();
  const busqueda = useSearchParams();
  const [permisos, setPermisos] = useState<PermisosCompras | null>(null);
  const [cliente, setCliente] = useState<ClienteDto | null>(null);
  const [errorGeneral, setErrorGeneral] = useState<string | null>(null);
  // Columna del panel «Generar archivo» (020 D-10): vive junto a la grilla, no encima.
  const [ranuraPanel, setRanuraPanel] = useState<HTMLElement | null>(null);

  const [periodo, setPeriodo] = useState(busqueda.get("periodo") ?? "");
  const periodoValido = PERIODO_VALIDO.test(periodo);

  const [resumen, setResumen] = useState<ResumenComprasVista | null>(null);
  const [estado, setEstado] = useState<EstadoPeriodoCompras>("abierto");
  const [marca, setMarca] = useState<{
    estado: EstadoPeriodoCompras;
    en: string;
    autor: EstadoPeriodoRespuesta["autor"];
  } | null>(null);
  const [propuestas, setPropuestas] = useState<PropuestaComprasDto[] | null>(
    null,
  );
  const [diferencias, setDiferencias] = useState<DiferenciaComprasDto[] | null>(
    null,
  );

  // `?q=` (enlace de 025, U-6) llega con la búsqueda por RUC ya puesta: una línea, sin controles, con el tope del servidor.
  const [filtros, setFiltros] = useState<FiltrosCompras>(() => ({
    ...FILTROS_INICIALES,
    q: (busqueda.get("q") ?? "").replace(/\p{Cc}/gu, "").trim().slice(0, 100),
  }));
  const sResumen = useSecuencia();
  const sPropuestas = useSecuencia();

  // Spec 058a (R-3): el orden lo aplica el servidor; las columnas ocultas se recuerdan por navegador y se leen en un
  // efecto (en el servidor no hay `localStorage`).
  const [orden, setOrden] = useState<OrdenListado>(ORDEN_INICIAL);
  const [ocultas, setOcultas] = useState<readonly string[]>(OCULTAS_INICIALES);
  useEffect(() => setOcultas(leerColumnasOcultas()), []);
  const cambiarColumnas = useCallback((siguientes: string[]) => {
    setOcultas(siguientes);
    guardarColumnasOcultas(siguientes);
  }, []);

  const verCompras = permisos?.ver === true;
  const archivado = cliente?.archivado === true;

  // Permisos y cliente (una sola vez: `GET /acceso/yo` y `GET /clientes/:id`).
  useEffect(() => {
    let vigente = true;
    (async () => {
      const { yo, status } = await cargarYo();
      if (!vigente) return;
      if (!yo) {
        if (status !== 401) setErrorGeneral(mensajeDeError(status, null));
        setPermisos(SIN_PERMISOS);
        return;
      }
      const ver = tiene(yo, PERMISO_VER);
      setPermisos({
        ver,
        descargar: tiene(yo, PERMISO_DESCARGAR),
        clasificar: tiene(yo, PERMISO_CLASIFICAR),
        aprobarGenerar: tiene(yo, PERMISO_APROBAR_GENERAR),
        gestionarReglas: tiene(yo, PERMISO_REGLAS_GESTIONAR),
        enviar: tiene(yo, PERMISO_ENVIAR_SIRE),
      });
      if (!ver) return;
      const c = await obtenerCliente(clienteId);
      if (vigente && c.ok && c.datos) setCliente(c.datos);
    })().catch(() => {
      if (vigente) {
        setPermisos(SIN_PERMISOS);
        setErrorGeneral(MENSAJES.errorGeneral);
      }
    });
    return () => {
      vigente = false;
    };
  }, [clienteId]);

  // Reglas aprendidas del cliente (spec 021): se leen UNA vez, solo con `reglas.gestionar`, y se vuelven a leer tras
  // crear o actualizar una. Si no se pueden leer, no se ofrece «Recordar» (no se adivina qué reglas hay).
  const [reglas, setReglas] = useState<readonly ReglaVista[] | null>(null);
  const puedeGestionarReglas = permisos?.gestionarReglas === true;
  const recargarReglas = useCallback(async () => {
    const r = await listarReglas(clienteId);
    if (r.ok) setReglas(r.datos);
  }, [clienteId]);
  useEffect(() => {
    setReglas(null);
    if (!puedeGestionarReglas) return;
    let vigente = true;
    void listarReglas(clienteId).then((r) => {
      if (vigente && r.ok) setReglas(r.datos);
    });
    return () => {
      vigente = false;
    };
  }, [clienteId, puedeGestionarReglas]);

  const falla = useCallback((status: number, mensaje: string) => {
    if (status !== 401) setErrorGeneral(mensaje);
  }, []);

  const cargarResumen = useCallback(async () => {
    const id = sResumen.nueva();
    const r = await obtenerResumenCompras(clienteId, periodo);
    if (!sResumen.vigente(id)) return;
    if (r.ok) {
      setResumen(r.datos);
      setEstado(r.datos.estado);
      // P-1: quién marcó y cuándo viene del resumen, así que sobrevive a recargar y a verlo otra persona.
      setMarca(
        r.datos.en === null
          ? null
          : { estado: r.datos.estado, en: r.datos.en, autor: r.datos.autor },
      );
    } else {
      falla(r.status, r.mensaje);
    }
    // `sResumen` es estable (solo envuelve un ref).
  }, [clienteId, periodo, falla]);

  const cargarPropuestas = useCallback(async () => {
    const id = sPropuestas.nueva();
    const r = await listarPropuestasCompras(clienteId, periodo);
    if (!sPropuestas.vigente(id)) return;
    if (!r.ok) {
      falla(r.status, r.mensaje);
      return;
    }
    setPropuestas(r.datos);
    const ultima = r.datos[0];
    if (!ultima) {
      setDiferencias(null);
      return;
    }
    const d = await listarDiferenciasCompras(clienteId, periodo, ultima.id);
    if (!sPropuestas.vigente(id)) return;
    if (d.ok) setDiferencias(d.datos);
    else falla(d.status, d.mensaje);
  }, [clienteId, periodo, falla]);

  const cargarTodo = useCallback(async () => {
    try {
      await Promise.all([cargarResumen(), cargarPropuestas()]);
    } catch {
      setErrorGeneral(MENSAJES.errorGeneral);
    }
  }, [cargarResumen, cargarPropuestas]);

  // Cambia el periodo o el cliente: lo anterior deja de valer y se vuelve a pedir todo.
  useEffect(() => {
    if (!verCompras || !periodoValido) return;
    void cargarTodo();
    return () => {
      sResumen.invalidar();
      sPropuestas.invalidar();
    };
  }, [verCompras, periodoValido, cargarTodo]);

  const {
    filas,
    carga,
    errorCarga,
    seleccion,
    setSeleccion,
    seleccionarTodas,
    aplicarFila,
    recargarFila,
    recargarFilas,
    reintentar,
  } = useFilasCompras({
    clienteId,
    periodo,
    activo: verCompras && periodoValido,
    filtros,
    orden: orden.orden === ORDEN_INICIAL.orden && orden.sentido === ORDEN_INICIAL.sentido ? undefined : orden,
    alFallar: falla,
  });

  // Spec 058a (R-2): totales al pie de todo lo filtrado. Se piden solos al cambiar los filtros; tras una acción que
  // cambie montos o filas, junto con el resumen.
  const {
    totales,
    estado: estadoTotales,
    recargar: recargarTotales,
  } = useTotalesCompras({ clienteId, periodo, activo: verCompras && periodoValido, filtros });
  const recargarResumen = useCallback(async () => {
    await Promise.all([cargarResumen(), recargarTotales()]);
  }, [cargarResumen, recargarTotales]);
  const recargarLista = useCallback(() => {
    reintentar();
    void recargarTotales();
  }, [reintentar, recargarTotales]);

  // Aviso de lo que pasó con una acción de la pantalla (único anunciador: `role` alert/status, D-16, 018 P-2).
  const [aviso, setAviso] = useState<{ texto: string; tipo: "ok" | "error" | "info" } | null>(null);
  const alAvisar = useCallback<AlAvisar>((texto, tipo) => setAviso({ texto, tipo }), []);

  // Deshacer (T8, P-4): cada escritura propia que el servidor puede deshacer se anota con `registrar()`. El control
  // se crea más abajo (necesita el contexto); la referencia evita la dependencia circular.
  const registrarRef = useRef<() => void>(() => undefined);
  const registrar = useCallback(() => registrarRef.current(), []);

  // Filas resaltadas un momento: las que tocó deshacer/rehacer, «Ver filas» y la compra ubicada (D-9, D-11).
  const [resaltadas, setResaltadas] = useState<ReadonlySet<string>>(new Set());
  const temporizadorResalte = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resaltar = useCallback((ids: string[]) => {
    if (temporizadorResalte.current) clearTimeout(temporizadorResalte.current);
    setResaltadas(new Set(ids));
    temporizadorResalte.current = setTimeout(() => setResaltadas(new Set()), DURACION_RESALTE_MS);
  }, []);
  useEffect(
    () => () => {
      if (temporizadorResalte.current) clearTimeout(temporizadorResalte.current);
    },
    [],
  );

  const [historialId, setHistorialId] = useState<string | null>(null);
  /** Lupa abierta (016): la compra y el orden que tenía la grilla al abrirla, para que ← → la recorran. */
  const [lupa, setLupa] = useState<{ id: string; orden: readonly string[] } | null>(null);
  /** Compra que la lupa pidió abrir en edición (P-3): la grilla la atiende y esto se limpia. */
  const [editarPedida, setEditarPedida] = useState<string | null>(null);
  const [agregando, setAgregando] = useState(false);
  /** Compra que hay que ubicar (duplicado o recién agregada): se espera a verla en la lista de la vista actual. */
  const [porUbicar, setPorUbicar] = useState<string | null>(null);

  /** Guarda la fila editada con un solo `editar` (P-3, D-6); la fila y el resumen vuelven del servidor (D-4). */
  const guardarFila = useCallback(
    async (
      id: string,
      versionBase: number,
      cambios: CambiosFila,
    ): Promise<ResultadoGuardado> => {
      const r = await editarCompra(clienteId, periodo, id, { versionBase, cambios });
      if (r.ok) {
        aplicarFila(r.datos.fila);
        void recargarResumen().catch(() => setErrorGeneral(MENSAJES.errorGeneral));
        alAvisar(M.filaGuardada, "ok");
        registrar();
        return "cerrar";
      }
      if (r.status === 401) return "mantener";
      alAvisar(r.codigo === "version_obsoleta" ? M.versionObsoleta : r.mensaje, "error");
      if (r.codigo === "version_obsoleta" || r.status === 404) {
        // La fila cambió o se quitó en otro lado: se recargan fila, resumen y pie (T14b) y se descarta el borrador
        // para que el usuario revise y repita.
        void recargarResumen().catch(() => setErrorGeneral(MENSAJES.errorGeneral));
        await recargarFila(id);
        return "cerrar";
      }
      return "mantener";
    },
    [clienteId, periodo, aplicarFila, recargarResumen, recargarFila, alAvisar, registrar],
  );

  /** Vista previa del total y del cuadre mientras se teclea (D-6, DU-10): no escribe nada. */
  const calcularFila = useCallback(
    (id: string, cambios: CambiosFila) => calcularCompra(clienteId, periodo, id, { cambios }),
    [clienteId, periodo],
  );

  function cambiarPeriodo(valor: string) {
    setAviso(null);
    setHistorialId(null);
    setLupa(null);
    setEditarPedida(null);
    setAgregando(false);
    setPorUbicar(null);
    setResaltadas(new Set());
    setFiltros(FILTROS_INICIALES);
    setPeriodo(valor.trim());
    setResumen(null);
    setEstado("abierto");
    setMarca(null);
    setPropuestas(null);
    setDiferencias(null);
    setErrorGeneral(null);
  }

  /** El servidor cambió el estado (revisar o reabrir): se guarda y se recarga el resumen del periodo. */
  function alCambiarEstado(r: EstadoPeriodoRespuesta) {
    setEstado(r.estado);
    setMarca(
      r.en === null ? null : { estado: r.estado, en: r.en, autor: r.autor },
    );
    void recargarResumen().catch(() => setErrorGeneral(MENSAJES.errorGeneral));
  }

  const permisosVigentes = permisos ?? SIN_PERMISOS;
  const soloLectura = calcularSoloLectura({
    archivado,
    permisos: permisosVigentes,
    estado,
  });
  const contexto = useMemo<ContextoCompras>(
    () => ({
      clienteId,
      periodo,
      permisos: permisosVigentes,
      estado,
      soloLectura,
      recargarFila,
      recargarFilas,
      recargarResumen,
      reglas: reglas === null ? undefined : { lista: reglas, recargar: recargarReglas },
    }),
    [
      clienteId,
      periodo,
      permisosVigentes,
      estado,
      soloLectura,
      recargarResumen,
      recargarFila,
      recargarFilas,
      reglas,
      recargarReglas,
    ],
  );

  // Lo que se ve en la lista según la vista (D-10): una excluida sale de la lista principal y una restaurada o
  // agregada sale de «Excluidas» sin esperar a otra carga. Solo decide si la fila va en esta vista; la carga y los
  // totales siguen siendo del servidor (T5 dejaba la fila actualizada en su lugar aunque el filtro ya no la incluyera).
  const filasVista = useMemo(
    () =>
      filas.filter((f) => (filtros.vista === "excluidas" ? f.excluida : !f.excluida)),
    [filas, filtros.vista],
  );
  // Al reordenar (spec 058a) una seleccionada puede no haber llegado todavía: sigue contando, y así la barra masiva
  // espera en vez de actuar sobre una parte.
  const seleccionVista = useMemo(() => {
    const visibles = new Set(filasVista.map((f) => f.id));
    const cargadas = new Set(filas.map((f) => f.id));
    const propias = new Set<string>();
    for (const id of seleccion) {
      if (visibles.has(id) || (carga !== "completa" && !cargadas.has(id))) propias.add(id);
    }
    return propias;
  }, [filas, filasVista, seleccion, carga]);

  // El control de deshacer/rehacer se muestra en su propio bloque, con sus avisos: no se repite en el aviso general.
  const deshacer = useDeshacerCompras({ contexto, filas: filasVista, alResaltar: resaltar });
  registrarRef.current = deshacer.registrarOperacion;

  /** Recarga una fila que pudo tocar otra persona; si cambió o ya no existe, también el resumen y el pie (T14b). */
  const revisarFila = useCallback(
    async (id: string) => {
      if (await recargarFila(id)) {
        void recargarResumen().catch(() => setErrorGeneral(MENSAJES.errorGeneral));
      }
    },
    [recargarFila, recargarResumen],
  );

  /** Ubica una compra que ya existe (duplicado): la pide al servidor y la deja resaltada en la vista que le toca. */
  const ubicar = useCallback(
    async (id: string) => {
      try {
        await revisarFila(id);
      } catch {
        // Si no se pudo pedir, igual se intenta ubicar entre las cargadas.
      }
      setPorUbicar(id);
    },
    [revisarFila],
  );

  useEffect(() => {
    if (porUbicar === null) return;
    const f = filas.find((x) => x.id === porUbicar);
    if (f) {
      const vista: VistaCompras = f.excluida
        ? "excluidas"
        : filtros.vista === "excluidas"
          ? "con_igv"
          : filtros.vista;
      if (vista !== filtros.vista) {
        // Está en otra vista (p. ej. «Excluidas»): se cambia y se resalta cuando llegue la carga.
        setFiltros({ ...filtros, vista });
        return;
      }
      resaltar([f.id]);
      setPorUbicar(null);
      return;
    }
    if (carga === "completa") {
      alAvisar(M.noSeUbico, "error");
      setPorUbicar(null);
    }
  }, [porUbicar, filas, filtros, carga, resaltar, alAvisar]);

  /**
   * Aviso de una acción de la fila. Un `ok` es una escritura propia que se puede deshacer y se anota para el atajo
   * (P-4), salvo descartar y excluir una agregada, que el servidor no deshace (014 DU-14, DU-16).
   */
  const avisarDeFila = (fila: FilaCompraVista): AlAvisar => (texto, tipo) => {
    alAvisar(texto, tipo);
    if (tipo !== "ok") return;
    const noSeDeshace =
      texto === M.compraDescartada ||
      texto === MENSAJES_REGLAS.recordada ||
      (fila.origen === "agregada" && texto === M.compraExcluida);
    if (!noSeDeshace) registrar();
  };

  if (permisos === null) {
    return <main className="p-4 text-tinta-suave md:p-6">{M.cargandoPantalla}</main>;
  }

  if (!permisos.ver) {
    return (
      <main className="flex flex-col gap-4 p-4 md:p-6">
        <Alert tono="error">{errorGeneral ?? M.sinPermisoVer}</Alert>
      </main>
    );
  }

  const puedeDescargar = permisos.descargar && !archivado;
  const clienteHref = encodeURIComponent(clienteId);
  const hrefVentas = `/clientes/${clienteHref}/ventas${
    periodoValido ? `?periodo=${periodo}` : ""
  }`;

  const hrefImportar = `/clientes/${clienteHref}/compras/importar${
    periodoValido ? `?periodo=${periodo}` : ""
  }`;

  return (
    // En celular (P-3) «Generar archivo» queda fijo abajo: el `pb-28` deja ver el final de la página.
    // T13a: «Aprender estas palabras» sale de un anfitrión por encima de la grilla (al excluir, la fila se desmonta).
    <AnfitrionAprender>
    <main className="flex flex-col gap-6 p-4 pb-28 md:p-6 md:pb-6">
      <EncabezadoPagina
        titulo={M.titulo}
        descripcion={
          <>
            <span className="block">{M.subtitulo}</span>
            {cliente && (
              <span className="block">
                {cliente.razonSocial} · RUC {cliente.ruc}
              </span>
            )}
          </>
        }
        acciones={
          <nav aria-label="Registros del cliente" className="flex gap-3 text-sm">
            <Link href={hrefVentas} className={`inline-flex min-h-11 items-center lg:min-h-0 ${enlace}`}>
              {M.enlaceVentas}
            </Link>
          </nav>
        }
      />
      <div className="flex flex-col gap-6 min-[1400px]:flex-row min-[1400px]:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">

        {soloLectura !== null && (
          <Alert tono="aviso" role="status" className="w-full max-w-xl">
            {soloLectura}
          </Alert>
        )}
        {errorGeneral && <Alert tono="error">{errorGeneral}</Alert>}

        <div className="flex flex-wrap items-end gap-3">
          <Label className="w-44">
            {M.etiquetaPeriodo}
            <Input
              type="text"
              inputMode="numeric"
              maxLength={6}
              autoComplete="off"
              value={periodo}
              onChange={(e) => cambiarPeriodo(e.target.value)}
              aria-describedby={
                periodo !== "" && !periodoValido ? "periodo-ayuda" : undefined
              }
              className="font-mono min-h-11 lg:min-h-10"
            />
          </Label>
          {puedeDescargar && estado !== "generado" && estado !== "enviado" && (
            <Button asChild variant="secundario" className="max-lg:h-11">
              <Link href={hrefImportar}>{MENSAJES_IMPORTAR_COMPRAS.enlaceImportar}</Link>
            </Button>
          )}
          <ExportarCompras
            key={`exportar|${clienteId}|${periodo}`}
            clienteId={clienteId}
            periodo={periodo}
            periodoValido={periodoValido}
          />
        </div>
        {periodo !== "" && !periodoValido && (
          <p id="periodo-ayuda" className="m-0 text-sm font-semibold text-error">
            {M.periodoInvalido}
          </p>
        )}

        {periodoValido && (
          <EstadoPeriodo
            key={`estado|${clienteId}|${periodo}`}
            contexto={contexto}
            archivado={archivado}
            en={marca !== null && marca.estado === estado ? marca.en : null}
            autor={marca !== null && marca.estado === estado ? marca.autor : null}
            alCambiar={alCambiarEstado}
            alRecargar={() =>
              void recargarResumen().catch(() =>
                setErrorGeneral(MENSAJES.errorGeneral),
              )
            }
          />
        )}

        {periodoValido && !archivado && (
          <VolverAEvaluar
            key={`reevaluar|${clienteId}|${periodo}`}
            contexto={contexto}
            alTerminar={reintentar}
          />
        )}

        {periodoValido && (
          <PanelGenerar
            key={`archivo|${clienteId}|${periodo}`}
            clienteId={clienteId}
            periodo={periodo}
            libro="compras"
            destino={ranuraPanel}
            puedeVer={permisos.ver}
            puedeGenerar={permisos.aprobarGenerar && !archivado}
            puedeEnviar={permisos.enviar === true && !archivado}
            alEnvioCambiado={() =>
              void recargarResumen().catch(() =>
                setErrorGeneral(MENSAJES.errorGeneral),
              )
            }
            recarga={resumen}
            alUbicarFila={(id) => void ubicar(id)}
            alGenerado={() =>
              void recargarResumen().catch(() =>
                setErrorGeneral(MENSAJES.errorGeneral),
              )
            }
          />
        )}

        <DescargaCompras
          key={`descarga|${clienteId}|${periodo}`}
          clienteId={clienteId}
          periodo={periodo}
          puedeDescargar={puedeDescargar}
          periodoValido={periodoValido}
          ultimaPropuesta={propuestas?.[0]}
          cargadas={propuestas !== null}
          alCompletar={() => {
            void cargarTodo();
            recargarLista();
          }}
        />

        {periodoValido && (
          <>
            <ResumenCompras resumen={resumen} />

            <section
              key={`compras|${clienteId}|${periodo}`}
              aria-labelledby="titulo-lista-compras"
              className="flex flex-col gap-3"
            >
              <h2 id="titulo-lista-compras" className="m-0 font-titulo text-lg font-bold">
                {M.tituloListado}
              </h2>
              <FiltrosListado
                key={`filtros|${clienteId}|${periodo}`}
                filtros={filtros}
                alCambiar={setFiltros}
              />
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <p role="status" className="m-0 text-tinta-suave">
                  {carga === "cargando"
                    ? filas.length === 0
                      ? M.cargando
                      : M.cargandoMas(filas.length)
                    : carga === "completa"
                      ? filas.length === 0
                        ? M.sinResultados
                        : M.cargaCompleta(filas.length)
                      : null}
                </p>
                {carga === "error" && (
                  <>
                    {/* Un aviso, un anunciador (018, T8a): si la pantalla ya anuncia este texto (p. ej. «No se
                        encontró lo que buscas.» de un cliente ajeno), la grilla lo muestra sin rol. */}
                    <p
                      role={
                        (errorCarga ?? M.errorCarga) === errorGeneral
                          ? undefined
                          : "alert"
                      }
                      className="m-0 font-semibold text-error"
                    >
                      {errorCarga ?? M.errorCarga}
                    </p>
                    <Button variant="secundario" size="sm" onClick={recargarLista} className="min-h-11 lg:min-h-8">
                      {M.reintentar}
                    </Button>
                  </>
                )}
              </div>
              <SeleccionDelFiltro
                key={`seleccion|${clienteId}|${periodo}`}
                cantidad={carga === "error" ? 0 : filasVista.length}
                cargando={carga !== "completa"}
                seleccionadas={seleccionVista.size}
                alSeleccionar={seleccionarTodas}
              />
              <div className="flex flex-wrap items-start gap-3">
                {permisos.clasificar && (
                  <fieldset
                    key={`escritura|${clienteId}|${periodo}`}
                    disabled={soloLectura !== null}
                    title={soloLectura ?? undefined}
                    className="m-0 flex min-w-0 flex-wrap items-start gap-3 border-0 p-0"
                  >
                    <Button
                      variant="secundario"
                      size="sm"
                      onClick={() => setAgregando(true)}
                      className="min-h-11 lg:min-h-8"
                    >
                      {M.agregarCompra}
                    </Button>
                    <DeshacerCompras control={deshacer} />
                  </fieldset>
                )}
                <BarraMasiva
                  key={`masiva|${clienteId}|${periodo}`}
                  contexto={contexto}
                  filas={filasVista}
                  seleccion={seleccionVista}
                  alAvisar={alAvisar}
                  alOperacion={registrar}
                  alLimpiarSeleccion={() => setSeleccion(new Set())}
                />
              </div>
              {aviso && (
                <Alert tono={aviso.tipo === "error" ? "error" : "ok"}>{aviso.texto}</Alert>
              )}
              {/* Ctrl+Z / Ctrl+Y con el foco en la grilla (P-4): dentro de un campo en edición son del campo. */}
              <div className="contents" onKeyDown={deshacer.alTeclear}>
                <GrillaCompras
                  key={`grilla|${clienteId}|${periodo}`}
                  filas={filasVista}
                  cargando={carga === "cargando"}
                  seleccion={seleccionVista}
                  alCambiarSeleccion={setSeleccion}
                  resaltadas={resaltadas}
                  soloLectura={soloLectura}
                  alGuardarFila={guardarFila}
                  alCalcular={calcularFila}
                  renderAcciones={(fila) => (
                    <AccionesFilaCompras
                      contexto={contexto}
                      fila={fila}
                      alAvisar={avisarDeFila(fila)}
                    />
                  )}
                  alAbrirHistorial={setHistorialId}
                  alAbrirLupa={(id, orden) => setLupa({ id, orden })}
                  edicionPedida={editarPedida}
                  alAtenderEdicion={(abierta, motivo) => {
                    setEditarPedida(null);
                    if (!abierta) alAvisar(motivo ?? MENSAJES_LUPA.editarNoDisponible, "error");
                  }}
                  columnasOcultas={ocultas}
                  alCambiarColumnas={cambiarColumnas}
                  orden={orden}
                  alOrdenar={setOrden}
                  totales={{ totales, estado: estadoTotales, alReintentar: () => void recargarTotales() }}
                />
              </div>
            </section>

            {agregando && (
              <div
                key={`agregar|${clienteId}|${periodo}`}
                className={`${velo} flex items-center justify-center p-4`}
              >
                <AgregarCompra
                  contexto={contexto}
                  // Los errores ya se ven dentro del diálogo; a la página solo le llega el éxito (y no se anota para
                  // deshacer: agregar no se deshace, 014 DU-14).
                  alAvisar={(texto, tipo) => {
                    if (tipo === "ok") alAvisar(texto, tipo);
                  }}
                  alCancelar={() => setAgregando(false)}
                  alAgregar={(fila) => {
                    // La fila ya se insertó con `recargarFila`; solo falta mostrarla en una vista que la incluya.
                    setAgregando(false);
                    setPorUbicar(fila.id);
                  }}
                  alUbicarExistente={(id) => {
                    setAgregando(false);
                    void ubicar(id);
                  }}
                />
              </div>
            )}
            {lupa !== null && (
              <LupaCompra
                key={`lupa|${clienteId}|${periodo}`}
                contexto={contexto}
                filas={filas}
                orden={lupa.orden}
                compraId={lupa.id}
                alCambiar={(id) => setLupa({ ...lupa, id })}
                alCerrar={() => setLupa(null)}
                alAvisarDe={avisarDeFila}
                alRevisarFila={revisarFila}
                alEditar={(id) => {
                  setLupa(null);
                  setEditarPedida(id);
                }}
              />
            )}
            {historialId !== null && (
              <div
                key={`historial|${clienteId}|${periodo}`}
                className="fixed inset-y-0 right-0 z-40 flex"
              >
                <HistorialCompra
                  contexto={contexto}
                  compraId={historialId}
                  alCerrar={() => setHistorialId(null)}
                />
              </div>
            )}

            {propuestas !== null && propuestas.length > 0 && (
              <DiferenciasCompras diferencias={diferencias} />
            )}
          </>
        )}
        </div>
        <div ref={setRanuraPanel} className="contents" />
      </div>
    </main>
    </AnfitrionAprender>
  );
}

// `useParams()` y `useSearchParams()` son datos de la URL en tiempo de petición: Next exige un límite de Suspense.
export default function Pagina() {
  return (
    <Suspense fallback={<main className="p-4 text-tinta-suave md:p-6">{M.cargandoPantalla}</main>}>
      <Compras />
    </Suspense>
  );
}
