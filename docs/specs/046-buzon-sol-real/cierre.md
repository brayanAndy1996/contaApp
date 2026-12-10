# Cierre 046 · Buzón SOL real

Fecha: 2026-12-10 · Rama: `spec/046-buzon-sol-real` (desde `spec/045-sol-base`) · Nivel A.

## Resultado
- **Implementación cerrada con la puerta de producción cerrada.** CA-1 a CA-13 y CA-15 cumplidos (`verificacion.md`, revisión T14 en `spec.md`). CA-8 con la decisión del usuario: adjuntos visibles como «no descargable desde ContApp: ábrelo en SOL»; `bajarArchivo` nunca se autoriza.
- **CA-14 (contrato con SOL real):** (a) `listar` de día y (c) `leer` favorables (`resultados.md`); los contadores del visor (1) y (9) no cambiaron en ninguna corrida. **Pendientes:** `listar` entre 00:00 y 06:00 y (b) `puerta` con autorización escrita del titular (T13 queda `[~]`).
- Rondas adversariales: ronda 1 (H1–H4), ronda 2 (R2-H1, R2-H2), ronda T13 (T13-H1, T13-H2) y revisión T14 (T14-1 a T14-6): todo corregido (`adversarial.md`).
- Pruebas al cierre: `sunat-sol` 531 (dos corridas), `sunat` 1023, `worker` 883, `backend` 1744, `db` 2704, `domain` 4170, `shared` 4722, `frontend` 2148, más integración del buzón con PostgreSQL 16 local.

## Confirmado en SOL real (T13)
Opción «Buzón Electrónico» en la cabecera (`a#aOpcionBuzon`); bandejas `a#aListNoti` (`tipoMsj` 2) y `a#aListMen` (1); paginación `button.nextCorreo`; JSON real del listado y del detalle; `indEstado === 1` = leído; `updateLeido` en el detalle. El visor intenta abrir el primer mensaje tras cada listado: la guarda lo bloquea siempre.

## Para abrir la puerta de producción (`SOL_PUERTA_BUZON`)
1. `puerta` favorable con acta en `resultados.md` (autorización escrita del titular, no leído más reciente).
2. `listar` de madrugada favorable.
3. Spec de despliegue: Xvfb, imagen del worker `sol`, prueba de contrato diaria.

## Decisiones técnicas del cierre
- Migraciones 0102–0104 (`0102_buzon_sol_real`, `0103_buzon_sol_motivo_marcado`, `0104_buzon_adjunto_no_descargable`): renumeradas desde 0100–0102 al integrar 043 (0100–0101 de `main`), con los snapshots regenerados por drizzle-kit y el mismo SQL. Siguiente libre: 0105.
- `no_descargable` (como `no_leido`) se comunica por el código del cuerpo de la respuesta 409; no se agrega a `CODIGOS_ERROR_BUZON`.
- Deuda diferida: cursor HMAC con clave en memoria (válido mientras se encadene en un mismo trabajo), `maxContextos` fijo, O-3, R2-1.
