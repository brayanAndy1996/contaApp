# Cierre 048 · Pruebas de carga con k6

Hecha el 2026-12-15. Nivel D, sin ronda ADV. Sin migraciones ni cambios de código de producción.

- Entregado: `tests/carga/` (paquete `@contapp/tests-carga`): siembra, sesiones y borrado por SQL/API; k6 con 4 escenarios y 4 perfiles; resumen JSON/Markdown; `comparar`; README.
- CA-1 a CA-10 verificados en la pila local del contenedor (evidencia en `plan.md#evidencia`).
- Decisiones de diseño D-1 a D-7 en `plan.md`. La más relevante: k6 no inicia sesión (límite de 20 logins por IP cada 10 min); `pnpm sesiones` prepara una sesión por contador sembrado.
- Pendiente del usuario: desplegar en cada servidor candidato y correr `humo` → `carga` → `estres` (README).
- Nota para specs futuras: `compras/resumen` supera RNF-034 con 5.000 compras (en `ESTADO.md`).
