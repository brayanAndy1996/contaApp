# Tareas 054 · XML real por la API de CPE

Solo está definida la puerta. `plan.md` y las demás tareas se escriben **después** de T0 y de aprobar la spec: la respuesta real decide R-1 a R-6 y P-1.

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T0 | Puerta: prueba en Postman con credenciales reales | **usuario** | — | — | — | — | [ ] |

## T0 · Puerta
- **Contexto**: `tools/sire-postman/README.md` («Descarga de comprobantes»), `docs/investigacion/descarga-xml-cpe.md` §4
- **Hacer**: correr la colección `cpe-descarga` con la empresa propia y anotar **solo formas** en la tabla de §4.
- **Hecho cuando**: hay respuesta para P-1, el orden de los sufijos, el formato, una serie F, una nota y el ritmo. Si el paso 1 da 422 y no se puede habilitar, avisar: la spec se detiene.
