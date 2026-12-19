# Spec 049 · Lectura real del SIRE en el VPS (casos reales, sin enviar)

Estado: en curso (pedida por el usuario el 2026-12-19: «esta versión es para probar todo lo que se pueda con casos reales»)
Nivel de riesgo: C — solo configuración de despliegue; no cambia código de la app. Maneja credenciales reales por el camino ya revisado (007b, 003, 041)
Cubre: RF-040, RF-045 y RF-046 (integración con el SIRE) en el despliegue · sin RF nuevo

## Objetivo
Que la v0.1 del VPS descargue la propuesta **real** del SIRE de SUNAT (compras, ventas, registro presentado) para probar correcciones, reglas, prevalidación y generación del archivo con casos reales. **No** envía nada a SUNAT.

## Alcance
- `compose.sire-real.yml`: añade al worker la red `salida` (con internet). Backend, PostgreSQL, Redis y Mailpit siguen sin salida.
- `scripts/probar-sunat.sh` (+ `.mjs`): comprueba, sin credenciales, que el VPS llega a `api-seguridad.sunat.gob.pe` y `api-sire.sunat.gob.pe`. Distingue «alcanzable», «posible bloqueo» y «sin conexión».
- `scripts/activar-sire-real.sh [--desactivar]`: corre la comprobación (si falla, no cambia nada), copia los `env`, pone `SIRE_CLIENT=http` en el worker y `XML_SIMULADO_EN_REGLAS=0` en backend y worker, crea la marca `.sire-real` y recrea backend y worker. `--desactivar` vuelve a `mock`.
- `scripts/comun.sh`: suma `compose.sire-real.yml` mientras exista la marca.
- Sección 12 de la guía 21.

## Fuera de alcance
- Envío a SUNAT (`SIRE_ESCRITURA` sigue `off`): módulo 20, con su doble interruptor.
- Buzón y login real de SOL (Chromium/Xvfb y puerta `SOL_PUERTA_BUZON`), consulta RUC real, XML real, PDT 621 y emitidos.
- Filtrar la salida del worker por dominio (Docker no filtra por nombre; queda como mejora).

## Criterios de aceptación
- [x] CA-1: con la marca `.sire-real`, el worker queda en `datos` y `salida`, y el backend sigue en `datos` y `web` (`docker compose config`).
- [x] CA-2: `activar-sire-real.sh` es idempotente, no cambia nada si `probar-sunat` falla, y `--desactivar` revierte (probado con `docker` simulado).
- [x] CA-3: `probar-sunat.mjs` distingue conexión, bloqueo y sin conexión (probado en el sandbox con un host permitido y uno rechazado).
- [ ] CA-4: en el VPS, `probar-sunat.sh` muestra ✔ en los dos hosts del SIRE.
- [ ] CA-5: en el VPS, «Verificar» la credencial SIRE de un cliente real y «Descargar» un periodo pasado dejan las filas de SUNAT en la grilla.
- [ ] Casos reales aplicables: los del cliente real que se pruebe.

## Riesgos conocidos
- La IP del VPS (Campinas) no está probada contra SUNAT: si hay bloqueo o captcha, esto no se arregla con configuración.
- Con SOL, RUC y XML simulados: la clave SOL no se verifica contra SOL (el primer rechazo real vendrá del SIRE); la razón social y la actividad (CIIU) de un cliente que ContApp «consulta» son inventadas: la razón social se escribe a mano al crearlo; el XML aparece marcado «XML simulado» y las reglas lo ignoran.
- Una clave SOL equivocada puede bloquear el acceso SOL del contribuyente: ContApp no reintenta una credencial inválida, pero tampoco repitas intentos a mano.
