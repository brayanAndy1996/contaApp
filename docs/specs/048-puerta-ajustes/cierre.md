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

## Pendiente
- T4: corrida real del usuario. Con su salida: causa de `notificaciones=no_visto` (línea `diag contador`) y de 16 de 19
  (`faltan`, vigencia) → CA-7. Si es error nuestro, se corrige aquí; si es de SOL, se documenta.
