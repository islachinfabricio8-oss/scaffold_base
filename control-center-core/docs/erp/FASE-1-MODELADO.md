# Control Center ERP — Fase 1: Análisis y modelado

> Estado: **borrador para validación conceptual**. No incluye decisiones técnicas (stack, PWA/nativa, backend):
> esas son las fases 2 a 4 y se abordan solo cuando este modelo quede validado.

## 1. La idea, estructurada

**Control Center ERP** es un sistema de gestión empresarial (ERP) para **empresas medianas peruanas**
que se opera con ayuda de un **asistente de IA (Claude)**. Se construye sobre **Control Center Core**, el
núcleo ya desarrollado: cada área del ERP es un **módulo** independiente del núcleo, y el núcleo aporta
seguridad, auditoría, memoria operativa, conectores de IA y agentes en planta.

| Aspecto | Definición (según tus respuestas) |
|---|---|
| Problema | Las empresas medianas que diseñan y fabrican a medida gestionan ventas, ingeniería, producción, inventario, contabilidad y personal en herramientas separadas (Excel, sistemas contables, carpetas de planos). Pierden trazabilidad entre lo que se vendió, lo que se diseñó y lo que se fabricó, y dedican mucho tiempo a registrar y consultar datos |
| Propuesta de valor | Un único sistema que une **venta → ingeniería → producción → facturación SUNAT → contabilidad**, con un asistente de IA que **prepara** operaciones, consultas e informes en lenguaje natural, mientras **una persona confirma** antes de registrar |
| Cliente objetivo | Empresas medianas en Perú; por los procesos elegidos, especialmente **manufactura e ingeniería bajo pedido**: metalmecánica, estructuras, mobiliario, equipos industriales |
| Papel de la IA | **Asistente que propone**: consulta, analiza y prepara borradores; nunca registra sola. Toda propuesta queda auditada con quién la aprobó |
| Modelo de negocio | Primero uso propio (piloto) y luego venta: **SaaS multiempresa** para la mayoría e **instalación propia** para clientes grandes |
| Primer país | Perú: facturación y guía de remisión electrónicas SUNAT, IGV, PLE, PCGE, PLAME, EsSalud, AFP/ONP, CTS y gratificaciones |
| Equipo | Tú (visión y negocio) y un programador (Java, Go, JS/TS, Python) |

### 1.1 Alcance funcional (primera versión completa)

| Módulo | Qué cubre |
|---|---|
| **Maestros** | Empresa (tenant), sucursales, almacenes, clientes, proveedores, artículos, unidades, listas de precios, impuestos, series de comprobantes |
| **Ventas** | Cotizaciones (con ingeniería preliminar), pedidos, seguimiento del pedido, despacho |
| **Facturación electrónica SUNAT** | Factura, boleta, nota de crédito y débito, guía de remisión electrónica, resumen diario, comunicación de baja, constancias (CDR) |
| **Compras** | Requerimientos, órdenes de compra, recepción, factura del proveedor, pago |
| **Inventario** | Almacenes, stock, lotes y series, kardex valorizado, transferencias, toma de inventario |
| **Diseño e ingeniería** (PLM ligero) | Proyectos a medida, documentos técnicos y planos CAD versionados con aprobación, listas de materiales (BOM) versionadas, cambios de ingeniería (ECR/ECO) |
| **Producción** | Rutas y centros de trabajo, órdenes de producción, planificación de materiales (MRP), consumo, avance desde planta, costeo |
| **Contabilidad y finanzas** | PCGE, asientos automáticos desde cada operación, bancos, cuentas por cobrar y pagar, cierre, libros electrónicos (PLE), reportes |
| **RR.HH. y planilla** | Empleados, contratos, asistencia, planilla (AFP/ONP, EsSalud, CTS, gratificaciones), exportación PLAME/T-Registro |
| **Asistente IA** | Consultas en lenguaje natural, borradores de operaciones (propuestas), análisis e informes, delegación de tareas |
| **Plataforma** (Control Center Core) | Usuarios, roles, sesiones, MFA, auditoría con usuario y dispositivo, memoria operativa, agentes y dispositivos, conectores IA, respaldos |

## 2. Actores

| Actor | Tipo | Responsabilidad principal |
|---|---|---|
| Gerente / Propietario | Humano | Supervisa indicadores, aprueba operaciones críticas; usa Claude en la tablet (Emisor Principal de la plataforma) |
| Vendedor | Humano | Cotiza, registra pedidos, consulta el avance para el cliente |
| Ingeniero de diseño | Humano | Diseña a medida, sube planos, define la BOM, gestiona cambios de ingeniería |
| Jefe de producción | Humano | Planifica y libera órdenes de producción, controla capacidad y avance |
| Supervisor / operario de planta | Humano | Reporta consumos, avance y mermas desde la planta |
| Comprador | Humano | Gestiona requerimientos, órdenes de compra y proveedores |
| Almacenero | Humano | Recibe, despacha, transfiere y hace inventarios |
| Contador | Humano | Revisa asientos, concilia bancos, cierra periodos y genera el PLE |
| Analista de RR.HH. | Humano | Gestiona empleados, asistencia y planilla |
| Administrador del sistema | Humano | Usuarios, roles, módulos, dispositivos, configuración de la empresa |
| **Asistente IA (Claude)** | Sistema | Interpreta solicitudes, consulta datos autorizados y **propone** operaciones e informes |
| SUNAT (directamente o vía OSE) | Sistema externo | Recibe comprobantes y guías electrónicas y devuelve la constancia (CDR) |
| Bancos | Sistema externo | Extractos y pagos (archivos o API) para conciliación |
| Agente de planta | Sistema (Control Center Agent) | Equipo en planta o laptop que ejecuta tareas locales: lectores, impresoras de etiquetas, archivos CAD |
| Cliente final | Humano externo | Recibe cotizaciones, comprobantes y el estado de su pedido |

## 3. Procesos de negocio principales

| # | Proceso | Flujo resumido |
|---|---|---|
| P1 | **Ingeniería bajo pedido (Order-to-Cash ETO)** | Cotización → diseño preliminar → aprobación del cliente → pedido → proyecto de ingeniería → BOM y planos liberados → orden de producción → despacho con guía electrónica → factura SUNAT → cobro → asiento contable |
| P2 | **Compra a pago (Procure-to-Pay)** | Requerimiento (manual o desde MRP) → orden de compra → recepción en almacén → factura del proveedor → pago → asiento |
| P3 | **Planificar y producir (Plan-to-Produce)** | Necesidades (pedidos y stock mínimo) → MRP → órdenes de producción y compra sugeridas → liberación → consumo de materiales → reporte de avance → producto terminado → costeo |
| P4 | **Cambio de ingeniería (ECR → ECO)** | Solicitud de cambio → análisis de impacto (órdenes abiertas, stock, compras) → aprobación → nueva versión de BOM y planos → aplicación a órdenes afectadas |
| P5 | **Facturación electrónica** | Emisión → firma digital → envío a SUNAT/OSE → CDR aceptado, observado o rechazado → registro contable → resumen diario o baja cuando corresponde |
| P6 | **Registro a reporte (Record-to-Report)** | Asientos automáticos → conciliación bancaria → cierre mensual → PLE → estados financieros |
| P7 | **Planilla (Hire-to-Pay)** | Alta del empleado → asistencia → cálculo de planilla → boletas → PLAME → pago → asiento |
| P8 | **IA propone, persona aprueba** | Solicitud en lenguaje natural → contexto autorizado → borrador (propuesta) → revisión humana → aprobar, modificar o rechazar → registro en el módulo → auditoría |

## 4. Diagramas UML

### 4.1 Diagrama de casos de uso

Mermaid no tiene una notación nativa de casos de uso; se representa con actores, el límite del sistema
(recuadro) y casos de uso (círculos). Se divide en cuatro vistas por área para que sea legible.

#### a) Comercial e ingeniería

```mermaid
flowchart LR
  VEN([👤 Vendedor])
  ING([👤 Ingeniero de diseño])
  JPR([👤 Jefe de producción])
  CLI([👤 Cliente final])
  subgraph S1["Control Center ERP — Ventas e Ingeniería"]
    direction TB
    UC1((Cotizar pedido a medida))
    UC2((Registrar pedido de venta))
    UC3((Consultar avance del pedido))
    UC4((Gestionar proyecto de diseño))
    UC5((Versionar y aprobar planos CAD))
    UC6((Definir BOM y ruta))
    UC7((Solicitar y aprobar cambio ECR/ECO))
  end
  VEN --- UC1 & UC2 & UC3
  ING --- UC4 & UC5 & UC6 & UC7
  JPR --- UC7
  UC1 -. «include» .-> UC4
  UC2 -. «include» .-> UC4
  UC3 -.-> CLI
```

#### b) Producción, compras e inventario

```mermaid
flowchart LR
  JPR([👤 Jefe de producción])
  OPE([👤 Operario de planta])
  COM([👤 Comprador])
  ALM([👤 Almacenero])
  subgraph S2["Control Center ERP — Operaciones"]
    direction TB
    UC8((Ejecutar MRP))
    UC9((Liberar orden de producción))
    UC10((Reportar consumo y avance))
    UC11((Emitir orden de compra))
    UC12((Recepcionar mercadería))
    UC13((Despachar con guía electrónica))
    UC14((Controlar stock y kardex))
  end
  AGP([🖥 Agente de planta])
  SUNAT([🏛 SUNAT / OSE])
  JPR --- UC8 & UC9
  OPE --- UC10
  COM --- UC11
  ALM --- UC12 & UC13 & UC14
  UC8 -. «extend» genera sugerencias .-> UC11
  UC10 -.-> AGP
  UC13 -.-> SUNAT
```

#### c) Facturación, contabilidad y RR.HH.

```mermaid
flowchart LR
  CON([👤 Contador])
  RRH([👤 Analista RR.HH.])
  VEN([👤 Vendedor])
  subgraph S3["Control Center ERP — Finanzas y Personas"]
    direction TB
    UC15((Emitir comprobante electrónico))
    UC16((Registrar cobros y pagos))
    UC17((Conciliar bancos))
    UC18((Cerrar periodo y generar PLE))
    UC19((Calcular planilla))
    UC20((Generar PLAME))
  end
  SUNAT([🏛 SUNAT / OSE])
  BAN([🏦 Bancos])
  VEN --- UC15
  CON --- UC15 & UC16 & UC17 & UC18
  RRH --- UC19 & UC20
  UC15 -.-> SUNAT
  UC18 -.-> SUNAT
  UC20 -.-> SUNAT
  UC17 -.-> BAN
  UC16 -.-> BAN
```

#### d) Plataforma e IA (transversal)

```mermaid
flowchart LR
  GER([👤 Gerente / Propietario])
  USR([👤 Cualquier usuario del ERP])
  ADM([👤 Administrador])
  subgraph S4["Control Center ERP — Plataforma"]
    direction TB
    UC21((Consultar en lenguaje natural))
    UC25((Pedir a la IA un borrador de operación))
    UC22((Aprobar, modificar o rechazar propuesta de la IA))
    UC24((Ver tablero de indicadores))
    UC23((Administrar usuarios, roles y módulos))
    UC26((Revisar auditoría))
  end
  IA([🤖 Asistente IA - Claude])
  USR --- UC21 & UC25 & UC22
  GER --- UC24 & UC22 & UC26
  ADM --- UC23 & UC26
  UC21 -.-> IA
  UC25 -.-> IA
  UC25 -. «include» .-> UC22
```

**Casos de uso clave y su relación con la IA:** cualquier caso de uso puede iniciarse en pantalla o
pidiéndoselo a Claude (UC25). Por ejemplo, *"cotiza 20 estanterías como las del pedido 154 con 10 % de
descuento"* genera una **propuesta** de cotización (UC1) que el vendedor aprueba (UC22).

### 4.2 Diagrama de clases (modelo de dominio)

Se divide en cuatro vistas para que sea legible. Todas las entidades de negocio pertenecen a una
**Empresa** (tenant), lo que permite el modelo multiempresa del SaaS.

#### a) Plataforma, organización e IA

```mermaid
classDiagram
  direction LR
  class Empresa {
    +id
    +ruc
    +razonSocial
    +regimenTributario
    +monedaBase
    +certificadoDigital
  }
  class Sucursal {
    +codigoEstablecimientoSunat
    +direccion
  }
  class Almacen {
    +codigo
    +nombre
  }
  class Usuario {
    +username
    +mfaActivo
    +activo
  }
  class Rol {
    +nombre
    +permisos[]
  }
  class Empleado {
    +dni
    +cargo
    +fechaIngreso
  }
  class Dispositivo {
    +tipo
    +estado
    +esEmisorPrincipal
  }
  class PropuestaIA {
    +tipoOperacion
    +borrador JSON
    +justificacion
    +estado
    +aprobar(usuario)
    +rechazar(usuario, motivo)
  }
  class Conversacion {
    +titulo
    +estado
  }
  class RegistroAuditoria {
    +fechaHora
    +usuario
    +dispositivo
    +evento
    +accion
    +resultado
    +estadoFinal
  }

  Empresa "1" *-- "1..*" Sucursal
  Sucursal "1" *-- "0..*" Almacen
  Empresa "1" *-- "1..*" Usuario
  Usuario "*" -- "1..*" Rol
  Usuario "0..1" -- "0..1" Empleado
  Usuario "1" -- "0..*" Dispositivo
  Usuario "1" -- "0..*" Conversacion
  Conversacion "1" -- "0..*" PropuestaIA : origina
  PropuestaIA "*" --> "0..1" Usuario : aprobadaPor
  Empresa "1" -- "0..*" RegistroAuditoria
```

#### b) Comercial, compras e inventario

```mermaid
classDiagram
  direction LR
  class TerceroBase {
    <<abstract>>
    +tipoDocumento
    +numeroDocumento
    +razonSocial
  }
  class Cliente {
    +limiteCredito
    +condicionPago
  }
  class Proveedor {
    +condicionPago
    +esAgenteRetencion
  }
  TerceroBase <|-- Cliente
  TerceroBase <|-- Proveedor

  class Articulo {
    +codigo
    +descripcion
    +tipo
    +controlLote
    +controlSerie
  }
  class UnidadMedida { +codigoSunat }
  class Cotizacion {
    +numero
    +fecha
    +validez
    +estado
    +total
  }
  class PedidoVenta {
    +numero
    +fechaEntrega
    +estado
    +total
  }
  class LineaDocumento {
    +cantidad
    +precioUnitario
    +descuento
    +igv
  }
  class OrdenCompra {
    +numero
    +estado
    +total
  }
  class Recepcion { +fecha }
  class MovimientoInventario {
    +tipo
    +cantidad
    +costoUnitario
    +fecha
  }
  class Stock {
    +cantidad
    +costoPromedio
  }
  class Lote {
    +codigo
    +vencimiento
  }
  class Almacen

  Cliente "1" -- "0..*" Cotizacion
  Cotizacion "0..1" --> "0..1" PedidoVenta : seConvierteEn
  Cliente "1" -- "0..*" PedidoVenta
  Proveedor "1" -- "0..*" OrdenCompra
  Cotizacion "1" *-- "1..*" LineaDocumento
  PedidoVenta "1" *-- "1..*" LineaDocumento
  OrdenCompra "1" *-- "1..*" LineaDocumento
  LineaDocumento "*" --> "1" Articulo
  Articulo "*" --> "1" UnidadMedida
  OrdenCompra "1" -- "0..*" Recepcion
  Recepcion "1" --> "1..*" MovimientoInventario
  MovimientoInventario "*" --> "1" Articulo
  MovimientoInventario "*" --> "1" Almacen
  MovimientoInventario "*" --> "0..1" Lote
  Stock "*" --> "1" Articulo
  Stock "*" --> "1" Almacen
```

#### c) Diseño, ingeniería y producción

```mermaid
classDiagram
  direction LR
  class ProyectoIngenieria {
    +codigo
    +estado
    +fechaCompromiso
  }
  class DocumentoTecnico {
    +tipo
    +codigo
  }
  class VersionDocumento {
    +revision
    +archivo
    +hash
    +estado
    +aprobadoPor
  }
  class BOM {
    +articuloPadre
    +revision
    +estado
    +vigenteDesde
  }
  class LineaBOM {
    +articuloComponente
    +cantidad
    +mermaPorcentaje
  }
  class Ruta { +revision }
  class Operacion {
    +secuencia
    +tiempoPreparacion
    +tiempoUnitario
  }
  class CentroTrabajo {
    +nombre
    +capacidadHorasDia
    +costoHora
  }
  class SolicitudCambio_ECR {
    +motivo
    +impactoEstimado
    +estado
  }
  class OrdenCambio_ECO {
    +estado
    +fechaEfectiva
    +aprobar()
  }
  class OrdenProduccion {
    +numero
    +cantidad
    +estado
    +liberar()
    +cerrar()
  }
  class ConsumoMaterial {
    +cantidad
    +lote
  }
  class ReporteAvance {
    +operacion
    +cantidadBuena
    +cantidadMerma
    +horas
  }
  class PedidoVenta

  PedidoVenta "1" -- "0..1" ProyectoIngenieria : origina
  ProyectoIngenieria "1" *-- "0..*" DocumentoTecnico
  DocumentoTecnico "1" *-- "1..*" VersionDocumento
  ProyectoIngenieria "1" -- "0..*" BOM
  BOM "1" *-- "1..*" LineaBOM
  BOM "1" -- "0..*" VersionDocumento : referencia
  Ruta "1" *-- "1..*" Operacion
  Operacion "*" --> "1" CentroTrabajo
  SolicitudCambio_ECR "1" --> "0..1" OrdenCambio_ECO : apruebaComo
  OrdenCambio_ECO "1" --> "1..*" BOM : nuevaRevision
  OrdenCambio_ECO "1" --> "0..*" VersionDocumento : nuevaRevision
  OrdenProduccion "*" --> "1" BOM : fabricaSegun
  OrdenProduccion "*" --> "1" Ruta
  OrdenProduccion "*" --> "0..1" PedidoVenta
  OrdenProduccion "1" *-- "0..*" ConsumoMaterial
  OrdenProduccion "1" *-- "0..*" ReporteAvance
```

#### d) Facturación electrónica, contabilidad y planilla

```mermaid
classDiagram
  direction LR
  class ComprobanteElectronico {
    +tipoSunat
    +serie
    +correlativo
    +moneda
    +total
    +estadoSunat
    +xmlFirmado
    +cdr
    +emitir()
    +anular()
  }
  class GuiaRemisionElectronica {
    +serie
    +correlativo
    +motivoTraslado
    +estadoSunat
  }
  class Cobro {
    +fecha
    +monto
    +medioPago
  }
  class Pago {
    +fecha
    +monto
    +detraccion
    +retencion
  }
  class FacturaProveedor {
    +serie
    +numero
    +total
  }
  class CuentaContable {
    +codigoPCGE
    +nombre
    +nivel
  }
  class AsientoContable {
    +fecha
    +glosa
    +origen
    +estado
  }
  class LineaAsiento {
    +debe
    +haber
  }
  class PeriodoContable {
    +anio
    +mes
    +estado
  }
  class CuentaBancaria {
    +banco
    +moneda
    +numero
  }
  class MovimientoBancario {
    +fecha
    +importe
    +conciliado
  }
  class Planilla {
    +periodo
    +estado
  }
  class BoletaPago {
    +remuneracion
    +aportes
    +descuentos
    +neto
  }
  class Empleado
  class PedidoVenta
  class OrdenCompra

  PedidoVenta "1" -- "0..*" ComprobanteElectronico
  PedidoVenta "1" -- "0..*" GuiaRemisionElectronica
  ComprobanteElectronico "1" -- "0..*" Cobro
  OrdenCompra "1" -- "0..*" FacturaProveedor
  FacturaProveedor "1" -- "0..*" Pago
  AsientoContable "1" *-- "2..*" LineaAsiento
  LineaAsiento "*" --> "1" CuentaContable
  AsientoContable "*" --> "1" PeriodoContable
  ComprobanteElectronico "1" --> "1" AsientoContable : genera
  FacturaProveedor "1" --> "1" AsientoContable : genera
  Cobro "1" --> "1" AsientoContable : genera
  Pago "1" --> "1" AsientoContable : genera
  CuentaBancaria "1" *-- "0..*" MovimientoBancario
  MovimientoBancario "0..1" -- "0..1" Cobro : concilia
  MovimientoBancario "0..1" -- "0..1" Pago : concilia
  Planilla "1" *-- "1..*" BoletaPago
  BoletaPago "*" --> "1" Empleado
  Planilla "1" --> "1" AsientoContable : genera
```

### 4.3 Diagramas de secuencia

#### S1. Pedido a medida de punta a punta (ingeniería bajo pedido)

```mermaid
sequenceDiagram
  autonumber
  actor V as Vendedor
  actor I as Ingeniero
  actor J as Jefe de producción
  participant VEN as Módulo Ventas
  participant ING as Módulo Ingeniería
  participant PRO as Módulo Producción
  participant INV as Módulo Inventario
  participant FAC as Facturación SUNAT
  participant CON as Contabilidad

  V->>VEN: Crear cotización con requisitos del cliente
  VEN->>ING: Solicitar diseño preliminar y costo estimado
  I->>ING: Cargar plano preliminar y BOM estimada
  ING-->>VEN: Costo de materiales y horas estimadas
  VEN-->>V: Cotización lista para enviar
  V->>VEN: Cliente acepta → convertir en pedido
  VEN->>ING: Crear proyecto de ingeniería del pedido
  I->>ING: Diseño final, planos y BOM en revisión
  ING->>ING: Aprobación y liberación (versión R1)
  ING->>PRO: BOM y ruta liberadas
  J->>PRO: Ejecutar MRP y liberar orden de producción
  PRO->>INV: Reservar materiales / generar requerimientos de compra
  PRO->>INV: Consumos y producto terminado (reportes de planta)
  INV-->>VEN: Producto disponible para despacho
  V->>VEN: Despachar
  VEN->>FAC: Emitir guía de remisión y factura electrónica
  FAC-->>VEN: CDR aceptado por SUNAT
  FAC->>CON: Asiento de venta y costo de venta
```

#### S2. Emisión de comprobante electrónico SUNAT

```mermaid
sequenceDiagram
  autonumber
  actor U as Usuario
  participant FAC as Facturación SUNAT
  participant FIR as Firma digital
  participant OSE as SUNAT / OSE
  participant CON as Contabilidad
  participant AUD as Auditoría (Core)

  U->>FAC: Emitir factura del pedido
  FAC->>FAC: Validar RUC, serie, correlativo, IGV y totales
  FAC->>FIR: Generar XML UBL 2.1 y firmar con el certificado
  FIR-->>FAC: XML firmado
  FAC->>OSE: Enviar comprobante
  alt Aceptado
    OSE-->>FAC: CDR aceptado
    FAC->>CON: Generar asiento contable
    FAC-->>U: Comprobante emitido (PDF + XML + CDR)
  else Aceptado con observaciones
    OSE-->>FAC: CDR con observaciones
    FAC-->>U: Emitido, corregir en siguientes emisiones
  else Rechazado
    OSE-->>FAC: Rechazo con código de error
    FAC-->>U: No emitido: corregir y reenviar (correlativo según norma)
  else Sin respuesta
    FAC->>FAC: Encolar reintento automático
  end
  FAC->>AUD: Registrar evento con usuario, dispositivo y resultado
```

#### S3. La IA propone y una persona aprueba (patrón transversal)

```mermaid
sequenceDiagram
  autonumber
  actor U as Usuario (p. ej. comprador)
  participant C as Claude (asistente)
  participant CC as Control Center Core
  participant MEM as Memoria operativa
  participant M as Módulo ERP (Compras)
  participant AUD as Auditoría

  U->>C: "Prepara las compras de acero para los pedidos de esta semana"
  C->>CC: Pedir contexto (permisos del usuario)
  CC->>MEM: Conversación y datos recordados
  CC->>M: Consultar necesidades de MRP y stock (solo lectura)
  CC-->>C: Contexto autorizado
  C->>CC: Crear PropuestaIA (borrador de 3 órdenes de compra + justificación)
  CC->>M: Validar borrador (proveedores, precios, presupuesto)
  CC->>AUD: Propuesta creada (usuario, dispositivo, conversación)
  CC-->>C: Propuesta pendiente de aprobación
  C-->>U: Resumen de la propuesta y enlace para revisar
  U->>CC: Aprobar (o modificar / rechazar)
  CC->>CC: Verificar permiso "compras.aprobar" del USUARIO, no de la IA
  CC->>M: Registrar órdenes de compra definitivas
  CC->>AUD: Aprobación y registro (quién aprobó y qué cambió)
  CC-->>U: Órdenes registradas
```

#### S4. Cambio de ingeniería (ECR → ECO)

```mermaid
sequenceDiagram
  autonumber
  actor S as Solicitante (planta o cliente)
  actor I as Ingeniero
  actor A as Aprobador (jefe de ingeniería)
  participant ING as Módulo Ingeniería
  participant PRO as Módulo Producción
  participant INV as Inventario / Compras

  S->>ING: Registrar solicitud de cambio (ECR) con motivo
  I->>ING: Analizar impacto
  ING->>PRO: Órdenes abiertas que usan la BOM afectada
  ING->>INV: Stock y compras pendientes del componente afectado
  ING-->>I: Informe de impacto (costo, retrasos, material obsoleto)
  I->>ING: Proponer nueva revisión de BOM y planos
  A->>ING: Aprobar ECO con fecha efectiva
  ING->>ING: Liberar revisión R2, marcar R1 obsoleta
  ING->>PRO: Actualizar órdenes no iniciadas y señalar las que están en curso
  ING->>INV: Ajustar requerimientos de compra
```

#### S5. Reporte de avance desde planta (agente de Control Center)

```mermaid
sequenceDiagram
  autonumber
  actor O as Operario
  participant AG as Agente de planta (tablet/PC de taller)
  participant CC as Control Center Hub
  participant PRO as Módulo Producción
  participant INV as Módulo Inventario
  participant CON as Contabilidad

  O->>AG: Escanear orden y material (lote)
  AG->>CC: Reportar consumo (conexión saliente segura)
  CC->>PRO: Registrar consumo en la orden
  PRO->>INV: Salida de almacén (kardex)
  O->>AG: Reportar operación terminada (cantidad buena y merma)
  AG->>CC: Reporte de avance
  CC->>PRO: Actualizar avance y horas
  alt Última operación
    PRO->>INV: Ingreso de producto terminado
    PRO->>CON: Costeo y asiento de producción
  end
  Note over AG,CC: Sin conexión: el agente guarda los reportes y los envía al reconectar
```

### 4.4 Diagramas adicionales

#### Componentes: cómo encaja el ERP sobre Control Center Core

```mermaid
flowchart TB
  subgraph Clientes
    T[Claude Tablet<br/>Emisor Principal]
    W[Navegador / app de usuarios ERP]
    D[Claude Desktop<br/>recurso asistido]
  end
  subgraph Core["Control Center Core (plataforma)"]
    SEC[Seguridad y RBAC]
    AUD[Auditoría]
    MEM[Memoria operativa]
    GW[Gateway / API / MCP]
    MM[Gestor de módulos]
    TSK[Tareas y agentes]
  end
  subgraph Modulos["Módulos ERP (independientes)"]
    MA[Maestros]
    VE[Ventas]
    FE[Facturación SUNAT]
    CO[Compras]
    IN[Inventario]
    IG[Ingeniería / PLM]
    PR[Producción / MRP]
    CT[Contabilidad]
    RH[RR.HH. / Planilla]
    IA[Propuestas IA]
  end
  subgraph Externos
    SU[(SUNAT / OSE)]
    BA[(Bancos)]
    PL[Agentes de planta]
    FS[(Archivos CAD)]
  end
  T & W & D --> GW
  GW --> SEC --> MM
  MM --> MA & VE & FE & CO & IN & IG & PR & CT & RH & IA
  VE & CO & PR & FE & RH -. eventos .-> CT
  FE --> SU
  CT --> BA
  TSK <--> PL
  IG --> FS
  MM --- AUD & MEM
```

#### Estados: orden de producción

```mermaid
stateDiagram-v2
  [*] --> Borrador
  Borrador --> Planificada: MRP / creación manual
  Planificada --> Liberada: materiales y BOM liberada
  Liberada --> EnProceso: primer consumo o avance
  EnProceso --> EnProceso: reportes de avance
  EnProceso --> Terminada: última operación completa
  Terminada --> Cerrada: costeo y asiento
  Planificada --> Anulada
  Liberada --> Anulada: sin consumos
  EnProceso --> Suspendida: cambio de ingeniería / falta material
  Suspendida --> EnProceso
  Cerrada --> [*]
  Anulada --> [*]
```

#### Estados: comprobante electrónico

```mermaid
stateDiagram-v2
  [*] --> Borrador
  Borrador --> Firmado: generar XML y firmar
  Firmado --> Enviado
  Enviado --> Aceptado: CDR aceptado
  Enviado --> Observado: CDR con observaciones
  Enviado --> Rechazado: código de error
  Enviado --> PendienteReenvio: sin respuesta
  PendienteReenvio --> Enviado: reintento
  Aceptado --> DadoDeBaja: comunicación de baja / NC
  Observado --> DadoDeBaja
  Rechazado --> [*]
  Aceptado --> [*]
```

#### Estados: propuesta de la IA

```mermaid
stateDiagram-v2
  [*] --> Pendiente: la IA crea el borrador
  Pendiente --> Aprobada: usuario con permiso aprueba
  Pendiente --> Modificada: usuario edita el borrador
  Modificada --> Aprobada
  Pendiente --> Rechazada: con motivo (se guarda para aprender)
  Pendiente --> Expirada: sin respuesta en el plazo
  Aprobada --> Registrada: el módulo registra la operación
  Aprobada --> Fallida: validación del módulo falla
  Registrada --> [*]
  Rechazada --> [*]
  Expirada --> [*]
  Fallida --> [*]
```

#### Actividad: de la cotización al cobro (vista por áreas)

```mermaid
flowchart TD
  A([Solicitud del cliente]) --> B[Ventas: cotización]
  B --> C{¿Requiere diseño?}
  C -- Sí --> D[Ingeniería: diseño preliminar y costo]
  C -- No --> E[Precio de lista]
  D --> F[Ventas: enviar cotización]
  E --> F
  F --> G{¿Cliente acepta?}
  G -- No --> Z1([Cotización perdida: registrar motivo])
  G -- Sí --> H[Pedido de venta]
  H --> I[Ingeniería: diseño final, planos y BOM liberados]
  I --> J[Producción: MRP]
  J --> K{¿Hay material?}
  K -- No --> L[Compras: orden de compra y recepción]
  L --> M
  K -- Sí --> M[Producción: orden liberada y fabricación]
  M --> N[Almacén: producto terminado]
  N --> O[Despacho con guía electrónica]
  O --> P[Factura electrónica SUNAT]
  P --> Q[Cobro y conciliación bancaria]
  Q --> R([Asientos y cierre contable])
```

## 5. Reglas de negocio principales (para validar)

1. Toda operación de un módulo genera su **asiento contable automático** según reglas configurables por empresa.
2. Una orden de producción solo se libera con **BOM y planos en estado liberado**.
3. Un cambio de ingeniería aprobado crea una **nueva revisión** y nunca modifica la anterior (trazabilidad).
4. La IA **nunca registra** operaciones: crea propuestas. La aprobación verifica los permisos de **la persona** que aprueba.
5. Los comprobantes aceptados por SUNAT no se editan: se corrigen con nota de crédito o débito, o con comunicación de baja.
6. Los periodos contables cerrados no admiten asientos nuevos.
7. Cada registro de auditoría incluye usuario, dispositivo, evento, acción, resultado y estado final (ya implementado en el núcleo).
8. Los datos de cada empresa están aislados (multiempresa); en la instalación propia hay una sola empresa por servidor.

## 6. Puntos que necesito que valides

| # | Punto | Por qué importa |
|---|---|---|
| V1 | **Emisor Principal frente a un ERP con muchos usuarios.** La plataforma define que solo la tablet del propietario emite órdenes, pero en un ERP decenas de personas registran operaciones a diario. Propongo **dos planos**: el *plano de control* (módulos, dispositivos, configuración global), solo desde el Emisor Principal; y el *plano de negocio* (ventas, compras, producción...), donde cada usuario opera según su rol. ¿Estás de acuerdo? | Sin esta separación, el modelo de emisor único haría imposible el uso diario del ERP |
| V2 | **Segmento inicial.** Con producción e ingeniería a medida, propongo empezar por **manufactura bajo pedido** (metalmecánica, estructuras, mobiliario). ¿Te parece bien o tienes otro rubro en mente? | Un ERP para todos los rubros a la vez es inviable para un equipo de dos personas |
| V3 | **Alcance del primer MVP.** Pediste todos los módulos. Para el MVP propondría el flujo P1 completo (ventas → ingeniería → producción → inventario → factura SUNAT) con contabilidad automática básica, dejando planilla y PLE completo para después. | Define el tiempo de las fases 2 y 4 |
| V4 | **Diseño CAD.** Asumo que el ERP **guarda, versiona y aprueba** archivos CAD, pero no diseña ni los visualiza en 3D. ¿Correcto? | La visualización 3D o la integración con SolidWorks o AutoCAD multiplica el costo |
| V5 | **Facturación electrónica.** Propongo usar un **OSE o PSE** (proveedor autorizado por SUNAT) en vez de certificarse como emisor directo. | Es lo habitual para empezar rápido |
| V6 | **Piloto.** Como aún no tienes negocio, ¿conoces alguna empresa manufacturera que pueda probar el MVP? | Sin piloto real es difícil validar procesos y precio |
| V7 | **Nombre del producto.** Uso provisionalmente «Control Center ERP». | — |

Cuando confirmes o corrijas estos puntos, la Fase 1 quedará validada y pasaré a la **Fase 2 (evaluación
tecnológica del POC)**, luego a la **Fase 3 (mercado)** y a la **Fase 4 (IDempiere frente a Go)**.
