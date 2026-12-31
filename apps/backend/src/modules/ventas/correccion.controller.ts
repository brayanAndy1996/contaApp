import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import type { VentaDto, VersionesVenta, VistaCorregirVentaRespuesta } from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { Sesion } from "../auth/guards/decoradores.js";
import { Permiso, type PeticionAcceso } from "../acceso/guards/decoradores.js";
import { alcanceDe } from "../clientes/contexto.js";
import { accesoDe } from "./apoyo.js";
import { CorreccionVentasService } from "./correccion.service.js";

/**
 * Corregir los montos de una venta (spec 059b) y decidir en qué moneda están (072). Escribir y la vista previa: `sire.clasificar`; el historial: `clientes.ver`. El
 * alcance lo exige `ClienteScopeGuard`. El periodo y el cuerpo llegan crudos al servicio, que los valida.
 */
@Controller("clientes/:clienteId/periodos/:periodo/ventas/:ventaId")
export class CorreccionVentasController {
  constructor(@Inject(CorreccionVentasService) private readonly servicio: CorreccionVentasService) {}

  /** 200 `VentaDto` con la versión nueva. */
  @Permiso("sire.clasificar")
  @Post("corregir")
  @HttpCode(200)
  corregir(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Param("ventaId") ventaId: string,
    @Body() cuerpo: unknown,
  ): Promise<VentaDto> {
    return this.servicio.corregir(sesion, ...accesoDe(req), clienteId, periodo, ventaId, cuerpo);
  }

  /** 200 `{ antes, despues, bloqueos, avisos }`; no escribe. */
  @Permiso("sire.clasificar")
  @Post("corregir/vista")
  @HttpCode(200)
  vista(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Param("ventaId") ventaId: string,
    @Body() cuerpo: unknown,
  ): Promise<VistaCorregirVentaRespuesta> {
    return this.servicio.vista(sesion, ...accesoDe(req), clienteId, periodo, ventaId, cuerpo);
  }

  /** 200 `VentaDto` con sus 8 montos en 0.00. */
  @Permiso("sire.clasificar")
  @Post("cero")
  @HttpCode(200)
  cero(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Param("ventaId") ventaId: string,
    @Body() cuerpo: unknown,
  ): Promise<VentaDto> {
    return this.servicio.cero(sesion, ...accesoDe(req), clienteId, periodo, ventaId, cuerpo);
  }

  /** 072 (R-8): 200 `VentaDto` tras «Convertir a soles» o «Ya están en soles» una agregada en dólares por confirmar. */
  @Permiso("sire.clasificar")
  @Post("moneda-montos")
  @HttpCode(200)
  monedaMontos(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Param("ventaId") ventaId: string,
    @Body() cuerpo: unknown,
  ): Promise<VentaDto> {
    return this.servicio.monedaMontos(sesion, ...accesoDe(req), clienteId, periodo, ventaId, cuerpo);
  }

  /** 200 `VentaDto` con los montos originales. */
  @Permiso("sire.clasificar")
  @Post("original")
  @HttpCode(200)
  original(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Param("ventaId") ventaId: string,
    @Body() cuerpo: unknown,
  ): Promise<VentaDto> {
    return this.servicio.original(sesion, ...accesoDe(req), clienteId, periodo, ventaId, cuerpo);
  }

  @Permiso("clientes.ver")
  @Get("versiones")
  versiones(
    @Sesion() sesion: SesionResuelta,
    @Req() req: PeticionAcceso,
    @Param("clienteId") clienteId: string,
    @Param("periodo") periodo: string,
    @Param("ventaId") ventaId: string,
  ): Promise<VersionesVenta> {
    return this.servicio.versiones(sesion, alcanceDe(req.acceso), clienteId, periodo, ventaId);
  }
}
