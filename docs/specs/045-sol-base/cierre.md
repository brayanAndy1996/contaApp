# Cierre 045 · SOL base + SolAuth real

Fecha: 2026-12-08 · Rama: `spec/045-sol-base` · Nivel A.

## Resultado
- **CA-1 a CA-10 cumplidos.** Evidencia en `verificacion.md` (CA-1 a CA-9) y `resultados.md` (CA-10: 8 corridas del usuario contra SOL real; las dos últimas favorables, con `salida=confirmada`).
- Pruebas: `sunat-sol` 225/225, `worker` 812/812, `sunat` 1023/1023; build, typecheck y lint OK.
- Rondas adversariales: 12 hallazgos (ronda 1) y 6 medios/altos (ronda 2), todos corregidos (`adversarial.md`).
- Revisión T12: **aprobada con observaciones**. O-1 (tope de «Salir») corregida en el cierre; O-2 a O-7 pasan a 046.

## Decisiones tomadas durante la implementación
- **P-7 (2026-12-08):** SOL real corta el navegador sin ventana (`ERR_CONNECTION_RESET`). El robot corre con ventana (`SOL_NAVEGADOR=con_ventana` por omisión; en servidor, Xvfb). No se altera la identificación del navegador. Pendiente del usuario: revisar los términos de uso de SOL.
- Botones por texto visible (el icono de Bootstrap cambia el nombre accesible), con el filtro de `aria-label` de H11.
- «Valida tus datos de contacto»: iframe que se oculta sin salir del DOM; «Continuar sin confirmar» → modal «Informativo» dentro del iframe → «Finalizar».

## Deuda para 046
Ver `spec.md` § «Revisión T12»: O-2 (aviso sin `DISPLAY`), O-3 (diagnóstico en el worker), O-4 (prueba de `conVentana`), O-5 (intermedia tardía tras el menú estable), O-6, O-7; pantallas aún no vistas en SOL real («Método de Autenticación», «Ver más tarde»); riesgo residual R2-1 (speculation rules); `maxContextos` fijo y presupuestos de P-6.
