# Resultados 059a · Excluir y exportar ventas

La evidencia la anota el orquestador con lo que devuelve cada agente.

## T1 · Pruebas de `shared`, dominio y backend (3163d2d2)
- Rojo/verde al escribirlas: `shared` 22/62, dominio 8/25, backend unitarias 9/6, int de ventas 36/154, `hu40` 5/828, worker 0/43 (el archivo de 3 líneas de CA-1 ya pasaba). Los rojos, solo por lo nuevo.
- Pruebas viejas que pasan a la regla nueva (012b D12, «solo con error»): `exclusion.int`, `exclusion-oficial.int`, `exclusion-por-id`, `exclusion.service`. Por el campo `excluidas`: `cruce.spec` del dominio y `cruce-sol.int`.
- Las cifras de CA-1 posteriores a la exclusión se comprobaron excluyendo por SQL en una copia temporal.

## T2 · Pruebas del frontend (15e557d4)
- 41 nuevas y 2 viejas en rojo, 319 verdes en ventas, archivos y exportar compras. Viejas cambiadas: el texto del 409 `no_excluible` en `page.archivo-t15` y `page.avisos-t1`.
- CA-6 de `cruce-sol.spec` exige que la tarjeta sola no relea: tras un «Agregar» rechazado, relee la página.

## T3 · `shared`, dominio y backend (2074c4fd)
- T1 en verde: `shared` 84/84, dominio 28/28, backend unitarias 15/15. Int de ventas, archivos, prorrata, exportar de compras y `hu40`: 2064/2064. Unitarias completas: `shared` 5402, dominio 4916, backend 1858. Lint y tipos limpios.
- Excel con 5.000 filas: 206 a 228 ms en tres corridas (límite, 2 s).
- Sin migración y sin cambios en `packages/db`, el worker ni las sumas.

## T5 · Ronda adversarial (16 pruebas, 2 en rojo)
- H-059-1 (baja): una excluida que SOL liste dos veces se contaba dos veces. H-059-2 (baja): un motivo hecho de U+FFFE o U+FFFF pasaba y salía vacío en el Excel. Ninguno mueve un monto. Se corrigen en T6; sin segunda ronda (ninguno medio ni alto).
- Aguantaron: las mismas cifras en resumen, previo, prorrata, IGV estimado, Excel y TXT, con notas, USD, 0.00, manuales y todas excluidas; la huella; la numeración; SOL; otra descarga; motivos; fórmulas; ids ajenos.
- Observación: excluir una factura y dejar su nota de crédito no avisa. La nota sigue restando de una venta que ya no se declara. Pregunta al usuario.

## T6 · Correcciones (b3a58d65)
- H-059-1: una excluida cuenta una vez por clave, sin depender del orden. `faltantes` y `anulados`, igual que en la 035.
- H-059-2: U+FFFE, U+FFFF y los sustitutos sueltos cuentan como invisibles, en la regla y en su espejo SQL.
- Verde: las 3 adversariales; int de ventas y compras, 1809; `shared` 5402; dominio 4916; `fragmentos.spec`. Los sustitutos sueltos se probaron solo a mano.

## T4 · Pantalla y Excel (cc967255)
- T2 en verde sin cambios; suite del frontend, 2625/2625; lint y tipos. En navegador con servidor real a 390, 1366 y 1440 px: sin desplazamiento horizontal, filas de 36 px, foco y teclado.
- Corregido de paso: el texto de error de un motivo con medio emoji (lo había cambiado T6) y el foco tras quitar, excluir y restaurar.
- Visto: un motivo de 200 caracteres ensanchaba «Comprobante». Va en T6d.

## T6b y T6c · Aviso de notas: pruebas y servidor (14e93a98, 0cd3a30f)
- 49 pruebas nuevas. Verde: int de ventas, archivos y `hu40`, 1759; worker 44; backend unitarias 1858; `shared` 5403; dominio.
- `ronda2b.adv` R2b-1 fija la lista de exportaciones del dominio: se añadió `notasDeVentas`, prevista en el plan.
- Coste con 5.000 ventas y 500 notas: 1.5 ms en el previo y 2.1 ms en la numeración.
