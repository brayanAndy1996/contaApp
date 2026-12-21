# Plan 052 · Ajustes de la prueba `puerta`

- `packages/sunat-sol/test/puerta.ts` (nuevo, puro): `capturaPuerta` (una fila leída gana), `intentadosNoLeidos`
  (códigos canónicos), `veredictoPuerta` (FAVORABLE / NO FAVORABLE / INCONCLUSA), `formaTexto` y `diasVigencia`.
- `src/sol.contrato.spec.ts`: el observador anota en memoria los `codigoMensaje` que pide el MARCO DEL VISOR
  (`ctx.on("request")`); otros pedidos de lectura se cuentan aparte. Cuenta filas con indicador raro. Contador: si no
  está dentro de la bandeja pero hay uno solo en el visor, se usa ese; línea `diag contador`. Por bandeja, `faltan` y
  vigencia. El modo `puerta` usa el veredicto puro.
- Sin cambios en el worker ni en el adaptador (el adaptador ya tolera 16 de 19: lista los que llegan).
