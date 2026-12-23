# Resultados 053 · Tasas de IGV con vigencia

## T1 · Pruebas de la tabla y de la función única (rojo, 2026-12-23)

- Archivo: `packages/domain/src/dinero/tasas-igv.spec.ts`, con el stub `dinero/tasas-igv.ts`.
- `npx vitest run src/dinero/tasas-igv.spec.ts`: 51 pruebas, 51 fallan. `tsc --noEmit` y ESLint de ambos archivos, limpios.
- Motivos: `tasasIgvDe` e `igvCuadraConAlguna` lanzan «sin implementar», la tabla está vacía y el paquete no exporta las funciones ni `TASA_IGV_10_5`/`TASA_IGV_15`.
- El plan no nombra la constante de la tabla: las pruebas fijan `TABLA_TASAS_IGV`. Su `texto` es «18 %», «10 %», «10.5 %», «15 %».
- Las pruebas no exigen orden entre las tasas especiales que devuelve `tasasIgvDe` en notas; solo 18 % primero.
