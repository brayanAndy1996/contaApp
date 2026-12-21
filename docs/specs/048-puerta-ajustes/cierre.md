# Cierre 048 · Prueba `puerta` (parcial: falta la corrida real)

## Hecho (2026-12-21)
- Veredicto puro en `packages/sunat-sol/test/puerta.ts`; pruebas `src/puerta-veredicto.spec.ts` (19) y adversariales
  `src/puerta-048.adv.spec.ts` (20).
- Contrato `puerta`: objetivo = los mensajes que el **marco del visor** pidió abrir (el primero de cada listado), solo en
  memoria; diagnóstico del contador (`diag contador …`) y de filas faltantes (`faltan`, vigencia) por bandeja.
- README de `sunat-sol` y `046/resultados.md` (corrida 6, 2026-12-19) actualizados.

## Revisión adversarial (CA-8): 4 defectos corregidos
1. Una llegada podía tapar la baja de un contador → con nuevos, FAVORABLE solo con los dos contadores vistos y suma = nuevos.
2. Intentado ausente del listado se ignoraba → INCONCLUSA (`intentados_fuera_del_listado`).
3. Códigos con ceros a la izquierda no casaban → canónicos como `idSunat`.
4. Filas duplicadas contradictorias → una fila leída gana (`capturaPuerta`).
Además: indicador de leído distinto de 0/1 → INCONCLUSA (`indicador_raro`).
Hallazgo con el SOL falso: la página del menú pide un detalle de prueba; solo cuentan los pedidos del marco del visor
(`otros_pedidos_de_lectura` aparte).

## Verificación
- `sunat-sol`: 570/570, tipos y lint. Contra el SOL falso (Chromium sin ventana, canarios en RUC, usuario, clave y
  asuntos): más reciente leído + primero de «Mensajes» no leído → `PUERTA FAVORABLE`; sin intentado no leído → falla
  antes de la 2.ª captura; 0 canarios y 0 códigos en la salida; 0 detalles servidos por el falso.

## Corrida real (2026-12-21, T4)
- **Requisito no cumplido, sin lecturas:** el visor intentó abrir 4 mensajes (el primero de cada listado: Notificaciones
  págs. 1–3 y Mensajes pág. 1) y los 4 ya estaban leídos; los 6 no leídos están más abajo. Con este buzón **no hay nada
  en riesgo al listar**: el riesgo aparece cuando llega un mensaje nuevo (queda primero de su bandeja). La `puerta` se
  corre cuando eso pase, antes de que alguien lo abra.
- **Contador de Notificaciones (decidido):** el `span.count-noti` existe dentro de su bandeja pero llega **vacío y
  oculto**; el de Mensajes sí se pinta. Hipótesis más probable: lo llena `consultarAlertas`, que la guarda aborta a
  propósito (9 por captura). No se desbloquea: el contador queda secundario (P-1) y la puerta usa el de Mensajes y el
  `indEstado` de SUNAT.
- **16 de 19 en Mensajes (CA-7, decidido):** los mensajes de «Buzón Mensajes» tienen vigencia (la más próxima de los
  visibles vence en 10 días); los de Notificaciones, no (~35 000 días). El 2026-12-09 se veían 19 y hoy 16 con
  `records=19`: SOL **oculta del listado los Mensajes vencidos pero los sigue contando**. Es comportamiento de SOL
  (su propia pantalla usa el mismo listado), no un error del adaptador: no se cambia código; `coherente=no` en Mensajes
  es un aviso esperado.

## Pendiente
- `puerta` con un no leído que sea primero de un listado (mensaje nuevo). Hasta entonces, `SOL_PUERTA_BUZON` sigue sin fijar.
