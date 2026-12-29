import type { NotificacionVista } from "../../lib/notificaciones";
import { MENSAJES_NOTIFICACIONES } from "../../lib/notificaciones";
import { etiquetaCategoria } from "../../lib/buzon";
import { fechaCorta } from "../../lib/fechas";

// Texto en español de una notificación (spec 017, D-11; CA-16), armado desde `tipo` y `params`. Un tipo o un código
// que este cliente no conoce da un texto genérico: nunca se muestra el código crudo. Todo sale como texto de React
// (sin `dangerouslySetInnerHTML`): una razón social con `<script>` se ve literal.

const CREDENCIALES: Record<string, string> = {
  sol: "clave SOL",
  sire_api: "credencial de la API del SIRE",
};

const TAREAS: Record<string, string> = {
  "cliente.consultar_ruc": "La consulta de datos del RUC",
  "credencial.verificar_sol": "La verificación de la clave SOL",
  "credencial.verificar_sire": "La verificación de la credencial del SIRE",
  "sire.propuesta.descargar": "La descarga de la propuesta del SIRE",
  "archivo.generar": "La generación del archivo",
};

const MOTIVOS: Record<string, string> = {
  sunat_no_responde: "SUNAT no responde",
  credencial_invalida: "la credencial es inválida",
  datos_invalidos: "los datos son inválidos",
  portal_cambio: "el portal de SUNAT cambió",
  interrumpido: "se interrumpió",
  acceso_retirado: "se retiró el acceso",
  cancelado_usuario: "lo canceló un usuario",
  error_interno: "ocurrió un error interno",
  marcado_por_sunat: "SUNAT marcó el mensaje como leído al abrirlo; no se volverá a intentar. Revisa el buzón en SOL",
  credencial_ilegible: "no se pudo leer la credencial guardada. Vuelve a ingresarla en el cliente",
  rango_no_soportado:
    "la propuesta trae comprobantes agrupados por rango (columna «Nro Final (Rango)»), que ContApp aún no maneja",
};

// Spec 032 (D-23, D-24): aviso al creador cuando su envío a SUNAT llega a un estado final. Solo códigos en `params`.
const ENVIO_OPERACIONES: Record<string, string> = {
  reemplazar: "Envío a SUNAT",
  aceptar: "Aceptación de la propuesta en SUNAT",
  preliminar: "Registro del preliminar en SUNAT",
};

const ENVIO_FINALES: Record<string, string> = {
  sin_errores: "terminó sin errores",
  con_errores: "terminó con errores; revísalos en el periodo",
  rechazado: "SUNAT rechazó el envío",
  cancelado: "se canceló; no se envió nada a SUNAT",
  requiere_no_domiciliados: "SUNAT pide completar los no domiciliados en el portal",
};

const ENVIO_LIBROS: Record<string, string> = { compras: "compras", ventas: "ventas" };

const RECURSOS: Record<string, string> = {
  rucs: "RUC",
  usuarios: "usuarios",
};

export function textoNotificacion(n: NotificacionVista): string {
  const de = n.cliente ? ` de ${n.cliente.razonSocial}` : "";
  switch (n.tipo) {
    case "credencial_invalida": {
      const cred = CREDENCIALES[n.params.credencial];
      return cred
        ? `La ${cred}${de} fue rechazada por SUNAT. Actualízala para seguir trabajando.`
        : `Una credencial${de} fue rechazada por SUNAT. Actualízala para seguir trabajando.`;
    }
    case "trabajo_terminado": {
      const tarea = TAREAS[n.params.tipoTrabajo] ?? "Un trabajo en segundo plano";
      if (n.params.estado === "completado") return `${tarea}${de} terminó.`;
      const motivo = n.params.motivo ? MOTIVOS[n.params.motivo] : undefined;
      return motivo
        ? `${tarea}${de} terminó con error: ${motivo}.`
        : `${tarea}${de} terminó con error.`;
    }
    case "plan_limite": {
      // La unidad va junto a la cifra («usas 9 de 10 RUC»). Si el aviso del 90 % llega ya con el plan lleno (p. ej. 5 de 5
      // usuarios, junto al del 100 %), no dice «estás por llegar»: dice que se superó el 90 %.
      const recurso = RECURSOS[n.params.recurso] ?? "recursos";
      const { usado, limite, umbral } = n.params;
      const uso = `usas ${usado} de ${limite} ${recurso}`;
      if (umbral >= 100) return `Llegaste al límite de tu plan: ${uso}.`;
      return usado >= limite
        ? `Superaste el 90 % del límite de tu plan: ${uso}.`
        : `Estás por llegar al límite de tu plan: ${uso}.`;
    }
    case "buzon_critico":
      // El asunto no viaja en `params` (D-10): solo la categoría, siempre en español.
      return `Mensaje crítico en el buzón SOL${de}: ${etiquetaCategoria(n.params.categoria)}`;
    case "cliente_eliminacion": {
      // Spec 037 (D-7): la de `completada` va sin cliente (ya no existe). Una fase desconocida da el texto genérico.
      const nombre = n.cliente?.razonSocial ?? "un cliente";
      switch (n.params.fase) {
        case "solicitada":
          return n.params.purgaEn
            ? `Se solicitó eliminar definitivamente a ${nombre}. Se borrará el ${fechaCorta(n.params.purgaEn)} salvo que se cancele.`
            : `Se solicitó eliminar definitivamente a ${nombre}.`;
        case "cancelada":
          return `Se canceló la eliminación de ${nombre}. El cliente sigue archivado.`;
        case "completada":
          return "Se eliminó definitivamente un cliente del estudio.";
        default:
          return MENSAJES_NOTIFICACIONES.genericoTexto;
      }
    }
    case "envio_finalizado": {
      const operacion = ENVIO_OPERACIONES[n.params.operacion];
      const final = ENVIO_FINALES[n.params.estado];
      const libro = ENVIO_LIBROS[n.params.libro];
      const periodo = /^[0-9]{6}$/.test(n.params.periodo) ? `${n.params.periodo.slice(4)}/${n.params.periodo.slice(0, 4)}` : null;
      if (!operacion || !final || !libro || !periodo) return MENSAJES_NOTIFICACIONES.genericoTexto;
      return `${operacion}${de} (${libro} ${periodo}): ${final}.`;
    }
    default:
      return MENSAJES_NOTIFICACIONES.genericoTexto;
  }
}

export function TextoNotificacion({ notificacion }: { notificacion: NotificacionVista }) {
  return <span>{textoNotificacion(notificacion)}</span>;
}
