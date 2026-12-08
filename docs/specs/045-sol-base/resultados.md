# 045 · Resultados de la prueba de contrato contra SOL real (T11)

**CA-10 favorable** (corridas 7 y 8, 2026-12-08).

Solo formas y tiempos; ningún RUC, usuario, clave, URL con valores ni texto de pantalla. Corridas del usuario en Windows con Edge.

| # | Fecha | Modo | Resultado | Qué mostró | Cambio |
|---|---|---|---|---|---|
| 1 | 2026-12-08 | headless | `ErrorTransitorioSol` `red` (3,9 s) | Sin diagnóstico aún | Diagnóstico seguro (`diag`) |
| 2 | 2026-12-08 | headless | `red` | `net::ERR_CONNECTION_RESET` en el primer `MenuInternet.htm`, antes del login | — |
| 3 | 2026-12-08 | con ventana | `timeout` en `datos_contacto` | Login OK (POST `j_security_check` 302 → menú). SOL corta solo el modo headless | **P-7**: navegador con ventana (`SOL_NAVEGADOR`) |
| 4 | 2026-12-08 | con ventana | `timeout` | El iframe `#ifrVCE` se oculta y queda en el DOM | Solo cuenta si se ve |
| 5 | 2026-12-08 | con ventana | `selector` | «Continuar sin confirmar» abre dentro del iframe el modal «Informativo» con «Finalizar» | Botón libre (no tapado) por paso |
| 6 | 2026-12-08 | con ventana | `selector` | Igual | — |
| 8 | 2026-12-08 | con ventana | **OK** | `login > menu > datos_contacto > menu`; login hasta menú 6 860 ms; salir y cerrar 1 211 ms; **`salida=confirmada`** | — |
| 7 | 2026-12-08 | con ventana | **OK** | `login > menu > datos_contacto > menu`; login hasta menú 7 417 ms; salir y cerrar 618 ms | Botones por texto visible: el icono de Bootstrap (`::before`) cambiaba el nombre accesible |

## Corrida 7 (favorable)
```
[contrato-sol] canal=msedge visible=true msPorPaso=15000 msTotal=60000
[contrato-sol] pantallas vistas (4): login > menu > datos_contacto > menu
[contrato-sol] login hasta menú: 7417 ms
[contrato-sol] salir y cerrar contexto: 618 ms
[contrato-sol] resultado: OK (login, intermedias, menú y salida)
Tests  1 passed (1)
```

## Notas
- **«Salir»** (resuelto, corrida 8): el clic recarga `MenuInternet.htm` y luego SOL vuelve al login por OAuth (`authen` 302 → `loginMenuSol` 200). `SesionSol.salida = confirmada`.
- Formas confirmadas: login, «Valida tus datos de contacto» (dos pasos dentro del iframe). Sin ver aún: «Método de Autenticación» y «Ver más tarde» (no aparecieron en esta cuenta).
- Guardas: en todas las corridas solo se abortaron imágenes, fuentes y un script de un host externo; ningún pedido de lectura (`obtenerDetalleNotiMen`, `gendoc`, `bajarArchivo`) ni envío de datos de contacto.
