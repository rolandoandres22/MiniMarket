const errorResponse = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message', 'details'],
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        details: {
          type: 'array',
          items: { type: 'object' },
          default: []
        }
      }
    }
  }
};

/**
 * Arma el contenido de una respuesta de error de OpenAPI con el esquema
 * `ErrorResponse` y un ejemplo con código, mensaje y `details` vacío.
 * @param {string} code Código de error del ejemplo.
 * @param {string} message Mensaje legible del ejemplo.
 * @returns {object} Mapa de contenido `application/json` para Swagger.
 */
const errorContent = (code, message) => ({
  'application/json': {
    schema: { $ref: '#/components/schemas/ErrorResponse' },
    example: { error: { code, message, details: [] } }
  }
});

const sessionSecurity = [{ sessionCookie: [] }];
// Un único objeto de requisitos expresa AND en OpenAPI: cookie y CSRF son
// simultáneamente obligatorios en las mutaciones protegidas.
const sessionAndCsrfSecurity = [{ sessionCookie: [], csrfToken: [] }];

const setCookieHeader = {
  'Set-Cookie': { $ref: '#/components/headers/SetCookie' }
};

const userParams = {
  id: {
    name: 'id',
    in: 'path',
    required: true,
    description: 'ObjectId del usuario',
    schema: { type: 'string', example: '507f1f77bcf86cd799439011' }
  }
};

const pageParams = [
  {
    name: 'page',
    in: 'query',
    required: false,
    description: 'Página a partir de 1',
    schema: { type: 'integer', minimum: 1, default: 1 }
  },
  {
    name: 'limit',
    in: 'query',
    required: false,
    description: 'Cantidad por página, entre 1 y 100',
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 }
  }
];

const httpResponses = {
  200: { $ref: '#/components/responses/Ok' },
  201: { $ref: '#/components/responses/Created' },
  400: { $ref: '#/components/responses/BadRequest' },
  401: { $ref: '#/components/responses/Unauthorized' },
  403: { $ref: '#/components/responses/Forbidden' },
  404: { $ref: '#/components/responses/NotFound' },
  409: { $ref: '#/components/responses/Conflict' },
  429: { $ref: '#/components/responses/RateLimited' },
  500: { $ref: '#/components/responses/InternalError' }
};

/**
 * Selecciona las respuestas reutilizables indicadas y las devuelve como un
 * objeto indexado por código HTTP, listo para expandir en una operación.
 * @param {...number} codes Códigos HTTP a incluir.
 * @returns {object} Referencias `$ref` por código HTTP.
 */
function responses(...codes) {
  return Object.fromEntries(codes.map((code) => [code, httpResponses[code]]));
}

/**
 * Construye un cuerpo de solicitud JSON obligatorio que referencia un schema
 * de `components.schemas` y muestra un ejemplo concreto.
 * @param {string} schemaRef Nombre del schema referenciado.
 * @param {object} example Ejemplo a mostrar en la documentación.
 * @returns {object} Definición de `requestBody` de OpenAPI.
 */
function jsonBody(schemaRef, example) {
  return {
    required: true,
    content: {
      'application/json': {
        schema: { $ref: `#/components/schemas/${schemaRef}` },
        example
      }
    }
  };
}

/**
 * Igual que `errorContent`, pero permite incluir un arreglo de `details` en el
 * ejemplo para documentar errores con campos específicos.
 * @param {string} code Código de error del ejemplo.
 * @param {string} message Mensaje legible del ejemplo.
 * @param {object[]} details Detalles por campo del ejemplo.
 * @returns {object} Mapa de contenido `application/json` para Swagger.
 */
const errorContentDetailed = (code, message, details) => ({
  'application/json': {
    schema: { $ref: '#/components/schemas/ErrorResponse' },
    example: { error: { code, message, details } }
  }
});

/**
 * Genera el parámetro de ruta `id` de un catálogo con su descripción y un
 * ObjectId de ejemplo, para reutilizarlo en distintas operaciones.
 * @param {string} entity Nombre de la entidad incluido en la descripción.
 * @returns {object} Definición del parámetro de ruta en OpenAPI.
 */
const catalogIdParam = (entity) => ({
  name: 'id',
  in: 'path',
  required: true,
  description: `ObjectId de ${entity}`,
  schema: { type: 'string', example: '507f1f77bcf86cd799439011' }
});

const isActiveFilterParam = {
  name: 'isActive',
  in: 'query',
  required: false,
  description: 'Filtra por estado activo',
  schema: { type: 'boolean' }
};

const qParam = {
  name: 'q',
  in: 'query',
  required: false,
  description: 'Búsqueda parcial e insensible a mayúsculas, de hasta 100 caracteres',
  schema: { type: 'string', maxLength: 100, example: 'lact' }
};

const catalogListParams = [...pageParams, isActiveFilterParam, qParam];

/* 04-productos: contratos públicos derivados de ADR-004 y ADR-030 a ADR-036. */
const productObjectIdSchema = {
  type: 'string',
  pattern: '^[0-9a-fA-F]{24}$',
  example: '507f1f77bcf86cd799439011'
};

const productMoneySchema = {
  type: 'integer',
  minimum: 0,
  maximum: 999999999,
  example: 1000
};

const productCountSchema = {
  type: 'integer',
  minimum: 0,
  maximum: 999999999,
  example: 0
};

/* ADR-036: el DTO de alta acota el saldo inicial; el persistido no. */
const productPersistedStockSchema = {
  type: 'integer',
  description:
    'Saldo actual informado solo para lectura. 04 no declara mínimo ni máximo: admite valores negativos ' +
    'tras movimientos autorizados por 05.'
};

const productBarcodeNormalizedRule = {
  type: 'string',
  minLength: 1,
  maxLength: 64,
  pattern: '^[A-Z0-9_-]{1,64}$'
};

const productBarcodeStoredSchema = {
  type: 'string',
  nullable: true,
  ...productBarcodeNormalizedRule,
  description:
    'Valor normalizado y persistido: trim, NFKC y mayúsculas en el servidor. Se devuelve en este formato. ' +
    'ADR-037: `null` significa que el producto no tiene código; no se genera ningún valor sustituto.',
  example: 'LECHE-001'
};

const productBarcodeInputSchema = {
  type: 'string',
  nullable: true,
  description:
    'Opcional. `null` (o omitirlo en el alta) significa "sin código" y se devuelve como `null`. ' +
    'Si se informa, el servidor aplica trim, NFKC y mayúsculas; el resultado normalizado debe ' +
    'cumplir 1..64 caracteres y ^[A-Z0-9_-]{1,64}$, con el mismo valor que se persiste y se devuelve. ' +
    'Los ceros iniciales son significativos; " leche-001 " se normaliza a "LECHE-001". ' +
    'En PATCH, omitir conserva el código vigente, `null` lo quita y una cadena válida lo agrega o actualiza.',
  'x-normalized': productBarcodeNormalizedRule,
  example: 'leche-001'
};

const productProfitPercentageSchema = {
  type: 'number',
  minimum: 0,
  maximum: 1000,
  multipleOf: 0.01,
  description:
    'Recargo decimal sobre el costo. Debe ser número JSON, nunca cadena; "20.50" y 20.5 son el mismo valor. ' +
    'Máximo dos decimales significativos, sin redondeo automático de valores inválidos. ' +
    'La salida es numérica y no preserva ceros decimales finales.'
};

const productIdParam = {
  name: 'id',
  in: 'path',
  required: true,
  description: 'ObjectId del producto',
  schema: productObjectIdSchema
};

const productBarcodeParam = {
  name: 'code',
  in: 'path',
  required: true,
  description:
    'Valor recibido en la ruta. Se normaliza con trim, NFKC y mayúsculas antes de buscar coincidencia exacta ' +
    'en activos e inactivos; los ceros iniciales son significativos. El valor normalizado debe cumplir 1..64 ' +
    'caracteres y ^[A-Z0-9_-]{1,64}$ y puede diferir del recibido y del devuelto.',
  // Parámetro de ruta: nunca ausente ni null; exige un código válido.
  schema: { ...productBarcodeInputSchema, nullable: false }
};

const productCategoryFilterParam = {
  name: 'categoryId',
  in: 'query',
  required: false,
  description: 'ObjectId de categoría; coincidencia exacta',
  schema: productObjectIdSchema
};

const productSupplierFilterParam = {
  name: 'supplierId',
  in: 'query',
  required: false,
  description: 'ObjectId de proveedor; busca pertenencia a la lista de proveedores',
  schema: productObjectIdSchema
};

const productIsActiveFilterParam = {
  name: 'isActive',
  in: 'query',
  required: false,
  description: 'Solo las cadenas "true" o "false"; omitido incluye ambos estados',
  schema: { type: 'string', enum: ['true', 'false'], example: 'true' }
};

const productPageParam = {
  name: 'page',
  in: 'query',
  required: false,
  description:
    'Página positiva en notación decimal canónica; entero seguro. Una página posterior a la última responde 200 con items vacío.',
  schema: { type: 'integer', minimum: 1, default: 1, example: 1 }
};

const productLimitParam = {
  name: 'limit',
  in: 'query',
  required: false,
  description: 'Cantidad por página, entre 1 y 100, en notación decimal canónica',
  schema: { type: 'integer', minimum: 1, maximum: 100, default: 20, example: 20 }
};

const productSearchParam = {
  name: 'q',
  in: 'query',
  required: true,
  description:
    'Obligatorio solo en /search. De 1 a 100 caracteres tras trim; búsqueda parcial insensible a mayúsculas solo sobre name.',
  schema: { type: 'string', minLength: 1, maxLength: 100, example: 'lact' }
};

const productListParams = [
  productPageParam,
  productLimitParam,
  productCategoryFilterParam,
  productSupplierFilterParam,
  productIsActiveFilterParam
];

const productSearchParams = [...productListParams, productSearchParam];

const productBarcodeSearchParam = {
  name: 'barcode',
  in: 'query',
  required: true,
  description:
    'Obligatorio solo en /search/barcode. Se normaliza con trim, NFKC y mayúsculas y debe cumplir ' +
    '1..64 caracteres ^[A-Z0-9_-]{1,64}$. Coincidencia parcial por prefijo anclado sobre ' +
    'barcodeNormalized; los ceros iniciales son significativos.',
  schema: {
    type: 'string',
    minLength: 1,
    maxLength: 64,
    pattern: '^[A-Z0-9_-]{1,64}$',
    example: 'AB-1'
  }
};

const productBarcodeSearchParams = [...productListParams, productBarcodeSearchParam];
const inventoryProductIdQueryParam = {
  name: 'productId',
  in: 'query',
  required: true,
  description: 'ObjectId del producto',
  schema: { type: 'string', example: '507f1f77bcf86cd799439011' }
};

const idempotencyKeyHeaderParam = {
  name: 'Idempotency-Key',
  in: 'header',
  required: true,
  description:
    'Clave de idempotencia obligatoria para mutaciones de inventario. 1..255 caracteres, patrón [A-Za-z0-9._:-]. ' +
    'Misma clave y misma carga canónica: replay del mismo status/body. Misma clave y carga distinta: 409 CONFLICT.',
  schema: { type: 'string', minLength: 1, maxLength: 255, pattern: '^[A-Za-z0-9._:-]+$', example: 'entry-2026-11-22-0001' }
};

/* 08-pedidos: siete rutas canónicas (03:33-39) como nueve operaciones HTTP. */
const purchaseOrderIdParam = {
  name: 'id',
  in: 'path',
  required: true,
  description: 'ObjectId del pedido',
  schema: productObjectIdSchema
};

const purchaseOrderListParams = [
  {
    name: 'supplierId',
    in: 'query',
    required: false,
    description: 'ObjectId del proveedor; coincidencia exacta',
    schema: productObjectIdSchema
  },
  {
    name: 'status',
    in: 'query',
    required: false,
    description: 'Estado exacto del pedido',
    schema: { type: 'string', enum: ['draft', 'pending', 'received', 'cancelled'] }
  },
  {
    name: 'page',
    in: 'query',
    required: false,
    description:
      'Página positiva en notación decimal canónica; entero seguro entre 1 y 100000. ' +
      'La respuesta es un arreglo plano de DTO públicos, sin sobre de paginación; ' +
      'una página posterior a la última responde 200 con arreglo vacío.',
    schema: { type: 'integer', minimum: 1, maximum: 100000, default: 1 }
  },
  {
    name: 'limit',
    in: 'query',
    required: false,
    description: 'Cantidad por página, entre 1 y 100, en notación decimal canónica',
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 }
  }
];

const purchaseOrderReceiptKeyHeaderParam = {
  name: 'Idempotency-Key',
  in: 'header',
  required: true,
  description:
    'Clave de idempotencia obligatoria para la recepción, exclusivamente como cabecera HTTP (nunca en el cuerpo). ' +
    '1..255 caracteres, patrón [A-Za-z0-9._:-]. Misma clave y misma carga canónica (pedido + DTO): ' +
    'replay del mismo 201 y mismo body. Misma clave con carga distinta o en otro pedido: 409 CONFLICT. ' +
    'Si el commit queda ambiguo, el servidor no reejecuta stock: el cliente reintenta con la misma clave. ' +
    'La clave no se expone en respuestas ni en logs.',
  schema: { type: 'string', minLength: 1, maxLength: 255, pattern: '^[A-Za-z0-9._:-]+$', example: 'po-receipt-2026-11-23-0001' }
};

const purchaseOrderItemInputSchema = {
  type: 'object',
  required: ['productId', 'quantity'],
  additionalProperties: false,
  properties: {
    productId: productObjectIdSchema,
    quantity: { type: 'integer', minimum: 1, maximum: 999999999, description: 'Entero seguro positivo; sin fracciones ni cadenas.' }
  }
};


const productExamples = {
  calculated: {
    summary: 'Alta CALCULATED con stock inicial positivo',
    value: {
      name: 'Leche entera',
      description: 'Envase de 1 litro',
      stock: 12,
      minStock: 2,
      barcode: ' leche-001 ',
      categoryId: '507f1f77bcf86cd799439021',
      suppliers: ['507f1f77bcf86cd799439031'],
      primarySupplier: '507f1f77bcf86cd799439031',
      pricingMode: 'CALCULATED',
      costPriceCents: 1000,
      profitPercentage: 20.5
    }
  },
  manual: {
    summary: 'Alta MANUAL con precio fijado por el usuario',
    value: {
      name: 'Pan integral',
      barcode: 'PAN-002',
      categoryId: '507f1f77bcf86cd799439021',
      pricingMode: 'MANUAL',
      costPriceCents: 800,
      profitPercentage: null,
      salePriceCents: 1500
    }
  },
  withoutBarcode: {
    summary: 'Alta sin código de barras (barcode null)',
    value: {
      name: 'Banana',
      description: 'Por kilo',
      barcode: null,
      minStock: 1,
      categoryId: '507f1f77bcf86cd799439021',
      pricingMode: 'MANUAL',
      salePriceCents: 900
    }
  },
  commercialPatch: {
    summary: 'PATCH comercial con expectedVersion',
    value: {
      expectedVersion: 1,
      name: 'Leche entera completa',
      minStock: 3
    }
  },
  removeBarcodePatch: {
    summary: 'PATCH que quita el código de barras',
    value: { expectedVersion: 1, barcode: null }
  },
  statusPatch: {
    summary: 'PATCH de estado con expectedVersion',
    value: { expectedVersion: 1, isActive: false }
  },
  validationError: {
    summary: 'ObjectId mal formado en categoryId',
    value: {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Datos de entrada inválidos',
        details: [{ field: 'categoryId', message: 'El identificador no tiene un formato válido' }]
      }
    }
  },
  versionConflict: {
    summary: 'Conflicto por expectedVersion obsoleto',
    value: {
      error: {
        code: 'CONFLICT',
        message: 'La versión indicada no coincide',
        details: [{ field: 'expectedVersion', message: 'La versión indicada no es la vigente' }]
      }
    }
  },
  pendingOrderBlock: {
    summary: 'Bloqueo preventivo de desactivación',
    value: {
      error: {
        code: 'CONFLICT',
        message: 'Verificación de pedidos pendientes no disponible',
        details: [
          {
            field: 'isActive',
            message: 'Verificación de pedidos pendientes no disponible'
          }
        ]
      }
    }
  },
  emptyPage: {
    summary: 'Página válida sin coincidencias',
    value: { items: [], page: 9007199254740991, limit: 100, total: 0, totalPages: 0 }
  }
};

const productValidationContent = {
  'application/json': {
    schema: { $ref: '#/components/schemas/ErrorResponse' },
    example: productExamples.validationError.value
  }
};

const productCreateExamples = {
  calculated: productExamples.calculated,
  manual: productExamples.manual,
  withoutBarcode: productExamples.withoutBarcode
};

const productListExamples = {
  emptyPage: productExamples.emptyPage
};

const productResponseExamples = {
  calculated: {
    summary: 'Producto con precio calculado',
    value: {
      id: '507f1f77bcf86cd799439011',
      name: 'Leche entera',
      description: 'Envase de 1 litro',
      stock: 12,
      minStock: 2,
      barcode: 'LECHE-001',
      categoryId: '507f1f77bcf86cd799439021',
      suppliers: ['507f1f77bcf86cd799439031'],
      primarySupplier: '507f1f77bcf86cd799439031',
      pricingMode: 'CALCULATED',
      costPriceCents: 1000,
      profitPercentage: 20.5,
      salePriceCents: 1205,
      isActive: true,
      version: 1,
      createdAt: '2026-11-21T12:00:00.000Z',
      updatedAt: '2026-11-21T12:00:00.000Z'
    }
  },
  manual: {
    summary: 'Producto con precio manual',
    value: {
      id: '507f1f77bcf86cd799439012',
      name: 'Pan integral',
      description: '',
      stock: 0,
      minStock: 0,
      barcode: 'PAN-002',
      categoryId: '507f1f77bcf86cd799439021',
      suppliers: [],
      primarySupplier: null,
      pricingMode: 'MANUAL',
      costPriceCents: 800,
      profitPercentage: null,
      salePriceCents: 1500,
      isActive: true,
      version: 1,
      createdAt: '2026-11-21T12:00:00.000Z',
      updatedAt: '2026-11-21T12:00:00.000Z'
    }
  },
  withoutBarcode: {
    summary: 'Producto sin código de barras',
    value: {
      id: '507f1f77bcf86cd799439013',
      name: 'Banana',
      description: 'Por kilo',
      stock: 0,
      minStock: 1,
      barcode: null,
      categoryId: '507f1f77bcf86cd799439021',
      suppliers: [],
      primarySupplier: null,
      pricingMode: 'MANUAL',
      costPriceCents: null,
      profitPercentage: null,
      salePriceCents: 900,
      isActive: true,
      version: 1,
      createdAt: '2026-11-21T12:00:00.000Z',
      updatedAt: '2026-11-21T12:00:00.000Z'
    }
  }
};

const productVersionSchema = {
  type: 'integer',
  minimum: 1,
  format: 'int64',
  description: 'Versión de control entera y positiva'
};

const productExpectedVersionSchema = {
  ...productVersionSchema,
  description: 'Versión vigente exigida en toda edición y cambio de estado'
};

const productCalculatedInputPricingFields = {
  pricingMode: {
    type: 'string',
    enum: ['CALCULATED'],
    description:
      'Modalidad calculada: el servidor calcula y persiste el precio; el cliente no envía `salePriceCents`.'
  },
  costPriceCents: {
    ...productMoneySchema,
    description:
      'Costo en centavos ARS; obligatorio en el alta y en la transición desde MANUAL, opcional al recalcular un producto ya CALCULATED.'
  },
  profitPercentage: {
    ...productProfitPercentageSchema,
    description:
      'Recargo numérico de 0 a 1000 con hasta dos decimales; obligatorio en el alta y en la transición desde MANUAL, ' +
      'opcional al recalcular un producto ya CALCULATED. Debe ser número JSON, nunca cadena, sin redondeos ' +
      'automáticos; la salida no preserva ceros decimales finales.'
  }
};

/* La respuesta CALCULATED incluye el precio derivado; la entrada nunca lo acepta. */
const productCalculatedPricingFields = {
  ...productCalculatedInputPricingFields,
  salePriceCents: {
    ...productMoneySchema,
    description: 'Precio calculado y persistido por el servidor; siempre presente en la respuesta CALCULATED.'
  }
};

const productManualPricingFields = {
  pricingMode: {
    type: 'string',
    enum: ['MANUAL'],
    description: 'Modalidad manual: el cliente fija el precio de venta'
  },
  costPriceCents: {
    ...productMoneySchema,
    nullable: true,
    description: 'Costo informativo opcional en MANUAL; null cuando no se informa'
  },
  profitPercentage: {
    ...productProfitPercentageSchema,
    nullable: true,
    description:
      'Debe ser null en MANUAL; en un PATCH ordinario puede omitirse. Cuando se informa en otra modalidad ' +
      'es número JSON, nunca cadena, y la salida no preserva ceros decimales finales.'
  },
  salePriceCents: {
    ...productMoneySchema,
    description:
      'Precio fijado por el cliente en MANUAL; obligatorio en el alta y en la transición desde CALCULATED, ' +
      'opcional al editar un producto ya MANUAL.'
  }
};

const productCommonFields = {
  name: {
    type: 'string',
    minLength: 1,
    maxLength: 150,
    description: 'Obligatorio; se aplica trim y se cuentan puntos de código Unicode',
    example: 'Leche entera'
  },
  description: {
    type: 'string',
    maxLength: 500,
    default: '',
    description: 'Opcional; se aplica trim; 0 a 500 puntos de código Unicode',
    example: 'Envase de 1 litro'
  },
  minStock: {
    ...productCountSchema,
    default: 0,
    description: 'Umbral comercial opcional; no se exige minStock <= stock'
  },
  barcode: productBarcodeInputSchema,
  categoryId: {
    ...productObjectIdSchema,
    description: 'Categoría existente; toda asignación nueva exige categoría activa'
  },
  suppliers: {
    type: 'array',
    description: 'Lista opcional de ObjectIds sin duplicados',
    items: productObjectIdSchema,
    example: ['507f1f77bcf86cd799439031']
  },
  primarySupplier: {
    ...productObjectIdSchema,
    nullable: true,
    description: 'Debe pertenecer a suppliers, o null si la lista está vacía'
  }
};

const productBaseCreateProperties = {
  ...productCommonFields,
  stock: {
    ...productCountSchema,
    default: 0,
    description: 'Saldo inicial del alta; entero 0..999999999. No se informa en ediciones'
  },
  isActive: { type: 'boolean', default: true, description: 'Estado inicial opcional' }
};

const productBasePatchProperties = {
  expectedVersion: productExpectedVersionSchema,
  ...productCommonFields
};

const productResponseBaseProperties = {
  id: productObjectIdSchema,
  ...productCommonFields,
  barcode: productBarcodeStoredSchema,
  stock: productPersistedStockSchema,
  isActive: { type: 'boolean', example: true },
  version: productVersionSchema,
  createdAt: { type: 'string', format: 'date-time' },
  updatedAt: { type: 'string', format: 'date-time' }
};

const productResponseBaseRequired = [
  'id',
  'name',
  'description',
  'stock',
  'minStock',
  'barcode',
  'categoryId',
  'suppliers',
  'primarySupplier',
  'isActive',
  'version',
  'createdAt',
  'updatedAt'
];

const productCreateCalculatedSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'categoryId', 'pricingMode', 'costPriceCents', 'profitPercentage'],
  properties: { ...productBaseCreateProperties, ...productCalculatedInputPricingFields }
};

const productCreateManualSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'categoryId', 'pricingMode', 'salePriceCents'],
  properties: { ...productBaseCreateProperties, ...productManualPricingFields }
};

const productUpdateCalculatedSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['expectedVersion'],
  description:
    'PATCH ordinario o recálculo sobre un producto ya CALCULATED: `pricingMode` se omite o es CALCULATED; ' +
    'costo y porcentaje son opcionales y `salePriceCents` se rechaza.',
  properties: { ...productBasePatchProperties, ...productCalculatedInputPricingFields }
};

const productUpdateManualSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['expectedVersion'],
  description:
    'PATCH ordinario sobre un producto ya MANUAL: `pricingMode` se omite o es MANUAL y `salePriceCents` ' +
    'puede omitirse. Para CALCULATED → MANUAL use `ProductUpdateToManual`.',
  properties: { ...productBasePatchProperties, ...productManualPricingFields }
};

const productUpdateToCalculatedSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['expectedVersion', 'pricingMode', 'costPriceCents', 'profitPercentage'],
  description:
    'MANUAL → CALCULATED: modo, costo y porcentaje explícitos; el precio lo calcula el servidor y ' +
    '`salePriceCents` se rechaza.',
  properties: { ...productBasePatchProperties, ...productCalculatedInputPricingFields }
};

const productUpdateToManualSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['expectedVersion', 'pricingMode', 'salePriceCents'],
  description:
    'CALCULATED → MANUAL: modo MANUAL y precio explícito; `profitPercentage`, si se envía, debe ser null.',
  properties: { ...productBasePatchProperties, ...productManualPricingFields }
};

const productCalculatedSchema = {
  type: 'object',
  additionalProperties: false,
  required: [...productResponseBaseRequired, 'pricingMode', 'costPriceCents', 'profitPercentage', 'salePriceCents'],
  properties: { ...productResponseBaseProperties, ...productCalculatedPricingFields }
};

const productManualSchema = {
  type: 'object',
  additionalProperties: false,
  required: [...productResponseBaseRequired, 'pricingMode', 'salePriceCents'],
  properties: { ...productResponseBaseProperties, ...productManualPricingFields }
};

const productConflictContent = {
  'application/json': {
    schema: { $ref: '#/components/schemas/ErrorResponse' },
    examples: {
      version: { value: productExamples.versionConflict.value },
      pendingOrder: { value: productExamples.pendingOrderBlock.value },
      inactiveCategory: {
        value: {
          error: {
            code: 'CONFLICT',
            message: 'La categoría está inactiva',
            details: [{ field: 'categoryId', message: 'La categoría indicada está inactiva' }]
          }
        }
      },
      duplicateBarcode: {
        value: {
          error: {
            code: 'CONFLICT',
            message: 'El barcode ya está registrado',
            details: [{ field: 'barcode', message: 'El barcode ya está registrado' }]
          }
        }
      }
    }
  }
};

/**
 * Crea una respuesta 200 con descripción libre y un schema referenciado para
 * las operaciones de catálogos.
 * @param {string} schemaRef Nombre del schema devuelto.
 * @param {string} description Texto que explica la respuesta.
 * @returns {object} Definición de respuesta de OpenAPI.
 */
const catalogOk = (schemaRef, description) => ({
  description,
  content: { 'application/json': { schema: { $ref: `#/components/schemas/${schemaRef}` } } }
});

/**
 * Crea una respuesta 200 de listado paginado de productos, con el schema
 * `ProductList` y ejemplos predefinidos de página vacía.
 * @param {string} description Texto que explica la respuesta.
 * @returns {object} Definición de respuesta de OpenAPI.
 */
const productListOk = (description) => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/ProductList' },
      examples: productListExamples
    }
  }
});

/**
 * Crea una respuesta 200 de un único producto, con el schema `Product` y
 * ejemplos de las modalidades calculada, manual y sin código de barras.
 * @param {string} description Texto que explica la respuesta.
 * @returns {object} Definición de respuesta de OpenAPI.
 */
const productOk = (description) => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/Product' },
      examples: productResponseExamples
    }
  }
});

/* I3 de 06-ventas: preview sin escrituras y token firmado de 10 minutos. */
const salePreviewRequestExample = {
  items: [
    { productId: '507f1f77bcf86cd799439012', quantity: 5 },
    { productId: '507f1f77bcf86cd799439011', quantity: 3 }
  ],
  discount: { type: 'percentage', value: 10 },
  paymentMethod: 'cash',
  acceptsNegativeStock: true
};

const salePreviewResponseExample = {
  items: [
    {
      productId: '507f1f77bcf86cd799439011',
      name: 'Leche entera',
      barcode: 'LECHE-001',
      quantity: 3,
      unitPriceCents: 1200,
      subtotalCents: 3600,
      stockActual: 8,
      stockResultante: 5,
      deficitFinal: 0,
      deficitInicial: 0,
      incrementoDeficit: 0,
      requiereAceptacionNegativo: false
    },
    {
      productId: '507f1f77bcf86cd799439012',
      name: 'Pan fresco',
      barcode: null,
      quantity: 5,
      unitPriceCents: 500,
      subtotalCents: 2500,
      stockActual: 2,
      stockResultante: -3,
      deficitFinal: 3,
      deficitInicial: 0,
      incrementoDeficit: 3,
      requiereAceptacionNegativo: true
    }
  ],
  subtotalCents: 6100,
  discount: { type: 'percentage', value: 10, amountCents: 610 },
  totalCents: 5490,
  revisionToken: '<B64URL(payload canónico)>.<expEpochMs>.<HMAC_SHA256_HEX>'
};

const salePreviewValidationContent = errorContentDetailed('VALIDATION_ERROR', 'Datos inválidos', [
  { field: 'items[0].productId', message: 'Producto duplicado en la venta' }
]);

const salePreviewNotFoundContent = errorContentDetailed('NOT_FOUND', 'Producto no encontrado', [
  { field: 'items[0].productId', message: 'El producto indicado no existe' }
]);

const salePreviewInactiveContent = errorContentDetailed(
  'CONFLICT',
  'producto no habilitado para venta',
  [{ field: 'items[0].productId', message: 'producto no habilitado para venta' }]
);

/* I4 de 06-ventas: confirmación transaccional e idempotente. */
const salesIdempotencyKeyHeaderParam = {
  name: 'Idempotency-Key',
  in: 'header',
  required: true,
  description:
    'Clave de idempotencia de la confirmación comercial. 1..255 caracteres, patrón [A-Za-z0-9._:-]. ' +
    'El scope es propio de cada usuario (`sales.confirm:<userId>`) y no se reutiliza el de inventario. ' +
    'Misma clave, mismo fingerprint: replay exacto del status/body original, aunque el token esté vencido. ' +
    'Misma clave, carga distinta: 409 CONFLICT.',
  schema: { type: 'string', minLength: 1, maxLength: 255, pattern: '^[A-Za-z0-9._:-]+$', example: 'sale-2026-11-22-0001' }
};

const saleConfirmRequestExample = {
  ...salePreviewRequestExample,
  revisionToken: '<B64URL(payload canónico)>.<expEpochMs>.<HMAC_SHA256_HEX>'
};

const saleConfirmResponseExample = {
  id: '507f1f77bcf86cd799439099',
  saleNumber: 'S-000000000001',
  sellerId: '507f1f77bcf86cd799439088',
  items: [
    {
      productId: '507f1f77bcf86cd799439011',
      name: 'Leche entera',
      barcode: 'LECHE-001',
      quantity: 3,
      unitPriceCents: 1200,
      subtotalCents: 3600
    },
    {
      productId: '507f1f77bcf86cd799439012',
      name: 'Pan fresco',
      barcode: null,
      quantity: 5,
      unitPriceCents: 500,
      subtotalCents: 2500
    }
  ],
  discount: { type: 'percentage', value: 10, amountCents: 610 },
  totalCents: 5490,
  paymentMethod: 'cash',
  status: 'confirmed',
  businessSnapshot: {
    name: 'MiniMarket Central',
    address: 'Av. Siempre Viva 123',
    phone: '555-1234',
    footer: 'Gracias por su compra'
  },
  createdAt: '2026-11-22T12:00:00.000Z',
  updatedAt: '2026-11-22T12:00:00.000Z'
};

const saleConfirmValidationContent = errorContentDetailed('VALIDATION_ERROR', 'Datos inválidos', [
  { field: 'revisionToken', message: 'El revisionToken es obligatorio' }
]);

const saleConfirmNotFoundContent = errorContentDetailed('NOT_FOUND', 'Producto no encontrado', [
  { field: 'items[0].productId', message: 'El producto indicado no existe' }
]);

const saleConfirmConflictContent = errorContentDetailed('CONFLICT', 'preview obsoleto', [
  { field: 'items[0].productId', message: 'preview obsoleto' }
]);

const saleConfirmKeyConflictContent = errorContentDetailed(
  'CONFLICT',
  'La Idempotency-Key ya fue usada con una carga distinta'
);

/* I5 de 06-ventas: detalle para reconciliar y cancelación única. */
const saleIdParam = catalogIdParam('la venta');

// El ticket comparte el parámetro `id` con el detalle, pero documenta
// explícitamente la frontera 400 de su propia capa HTTP (07-I4).
const ticketIdParam = {
  ...catalogIdParam('la venta cuyo ticket se solicita'),
  description:
    'ObjectId de la venta. Un identificador con formato inválido responde 400 VALIDATION_ERROR.'
};

const saleCancellationRequestExample = { reason: 'Producto defectuoso' };

const saleCancellationAuditExample = {
  userId: '507f1f77bcf86cd799439088',
  at: '2026-11-22T12:30:00.000Z',
  reason: 'Producto defectuoso',
  deltas: [
    { productId: '507f1f77bcf86cd799439011', quantity: 3 },
    { productId: '507f1f77bcf86cd799439012', quantity: 2 }
  ],
  requestId: 'req-01JXYZ'
};

const saleCancelledResponseExample = {
  ...saleConfirmResponseExample,
  status: 'cancelled',
  updatedAt: '2026-11-22T12:30:00.000Z',
  cancellation: saleCancellationAuditExample
};

const saleListingValidationContent = errorContentDetailed(
  'VALIDATION_ERROR',
  'Parámetros de paginación inválidos',
  [{ field: 'limit', message: 'Debe ser un entero positivo hasta 100 y seguro' }]
);

const sellerDashboardValidationContent = errorContentDetailed(
  'VALIDATION_ERROR',
  'Parámetro no admitido',
  [{ field: 'sellerId', message: 'Parámetro no admitido' }]
);

const saleCancellationValidationContent = errorContentDetailed('VALIDATION_ERROR', 'Datos inválidos', [
  { field: 'reason', message: 'El motivo es obligatorio' }
]);

const saleCancellationNotFoundContent = errorContentDetailed('NOT_FOUND', 'Venta no encontrada');

const saleCancellationConflictContent = errorContentDetailed('CONFLICT', 'La venta ya fue cancelada');

const saleCancellationAmbiguousCommitContent = errorContentDetailed(
  'INTERNAL_ERROR',
  'No se pudo confirmar el estado de la cancelación. Consulte GET /api/sales/{id} para reconciliar la venta; no reenvíe esta cancelación'
);

const salePublicResponseProperties = {
  id: { type: 'string', example: '507f1f77bcf86cd799439099' },
  saleNumber: { type: 'string', example: 'S-000000000001' },
  sellerId: productObjectIdSchema,
  items: {
    type: 'array',
    items: { $ref: '#/components/schemas/SalePublicItem' }
  },
  discount: { $ref: '#/components/schemas/SaleAppliedDiscount' },
  totalCents: productMoneySchema,
  paymentMethod: { type: 'string', enum: ['cash', 'debit', 'credit', 'transfer'] },
  status: { type: 'string', enum: ['confirmed', 'cancelled'] },
  businessSnapshot: { $ref: '#/components/schemas/SalePublicBusinessSnapshot' },
  createdAt: { type: 'string', format: 'date-time' },
  updatedAt: { type: 'string', format: 'date-time' }
};

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'MiniMarket API',
    version: '1.0.0',
    description:
      'API REST para la gestión y ventas de una sucursal de minimercado. ' +
      'Módulo 01: base HTTP, seguridad, salud y documentación. ' +
      'Módulo 02: autenticación con JWT en cookie HTTPOnly, sesiones revocables, ' +
      'roles, perfil propio y gestión administrativa de empleados. ' +
      'Módulo 03: catálogos de categorías y proveedores con baja lógica, ' +
      'unicidad y listados paginados. ' +
      'Módulo 04: productos con modalidades de precio, barcode normalizado, ' +
      'relaciones con catálogos, búsqueda, listados paginados y control de versión. ' +
      'Incremento 2 de 06: configuración comercial única y snapshot fail-closed ' +
      'reutilizable por el ticket de 07. ' +
      'Incremento 3 de 06: preview de venta sin escrituras con importes calculados ' +
      'en el servidor, magnitudes de déficit y token firmado con vigencia de 10 minutos. ' +
      'Incremento 4 de 06: confirmación transaccional e idempotente con snapshots, ' +
      'numeración atómica y movimientos de stock. ' +
      'Incremento 5 de 06: detalle para reconciliación y cancelación única con compensación exacta. ' +
      'Módulo 08: pedidos de reposición a proveedores exclusivos de admin, con sugerencias ' +
      '(`faltante = max(0, minStock - stock)`, pendiente en camino informativo sin descontar), ' +
      'borradores editables, confirmación con guarda ADR-033, recepciones idempotentes y ' +
      'transaccionales, cierre administrativo con motivo y cancelación solo sin recepciones.\n\n' +
      '## Autenticación y CSRF\n' +
      'El login emite `minimarket_session` (HTTPOnly, `Path=/api`, `SameSite=Lax`, ' +
      '`Secure` en producción, 8 h) y `XSRF-TOKEN` (legible por JavaScript, ' +
      '`Path=/`, `SameSite=Lax`, 8 h). El futuro frontend debe leer `XSRF-TOKEN` ' +
      'con `document.cookie` y reenviarlo exactamente igual en `X-CSRF-Token` ' +
      'en toda mutación autenticada. El token CSRF está firmado y vinculado al ' +
      '`jti` de la sesión; no contiene ni expone ese identificador. Login está ' +
      'exento porque todavía no hay sesión autenticada. CORS mantiene ' +
      '`credentials: true` y autoriza `X-CSRF-Token`, pero no da acceso al jar ' +
      'de cookies de otro host. Para frontend en subdominios configurar ' +
      '`CSRF_COOKIE_DOMAIN=.example.com`; dominios registrables distintos ' +
      'requieren un ADR nuevo.'
  },
  servers: [{ url: 'http://localhost:3000', description: 'Desarrollo local' }],
  tags: [
    { name: 'Sistema', description: 'Estado y disponibilidad del servicio' },
    { name: 'Autenticación', description: 'Login, logout, perfil y contraseña propia' },
    { name: 'Usuarios', description: 'Gestión administrativa de empleados (solo admin)' },
    { name: 'Categorías', description: 'Catálogo de categorías (admin y seller)' },
    { name: 'Proveedores', description: 'Catálogo de proveedores (admin y seller)' },
    {
      name: 'Productos',
      description:
        'Precios, barcode, relaciones, baja lógica, búsqueda y listados paginados (admin y seller)'
    },
    {
      name: 'Inventario',
      description:
        'Ingresos, ajustes manuales, saldo y movimientos de stock (admin y seller). Mutaciones idempotentes con Idempotency-Key.'
    },
    {
      name: 'Configuración',
      description:
        'Documento comercial único reutilizado por el snapshot de ventas y por el ticket de 07 (GET autenticado, PATCH solo admin).'
    },
    {
      name: 'Ventas',
      description:
        'Preview sin persistir, confirmación idempotente, detalle para reconciliación y cancelación única (admin y seller). Las mutaciones exigen CSRF; la confirmación exige Idempotency-Key.'
    },
    {
      name: 'Pedidos',
      description:
        'Pedidos de reposición a proveedores, exclusivos de admin (siete rutas canónicas de reference/03-contratos-api.md:33-39, nueve operaciones HTTP). ' +
        'GET exentos de CSRF; POST y PATCH con CSRF. Las recepciones exigen Idempotency-Key en cabecera. Sobre de errores ADR-008: la entrada inválida responde 400, sin código de validación semántica separado.'
    },
    {
      name: 'Reportes',
      description:
        'Consultas administrativas de solo lectura (09-reportes). I1 publica únicamente el reporte de ventas: ' +
        'solo admin, fechas ISO 8601 con zona normalizadas a UTC, períodos de hasta 366 días y montos en centavos enteros. ' +
        'GET sin CSRF; sobre de errores ADR-008 con 400, 401, 403, 429 y 500.'
    }
  ],
  paths: {
    '/api/health': {
      get: {
        tags: ['Sistema'],
        summary: 'Estado del servicio',
        description:
          'Chequeo de liveness. No requiere autenticación ni consulta a la base de datos.',
        operationId: 'getHealth',
        responses: {
          200: {
            description: 'Servicio operativo',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/HealthResponse' }
              }
            }
          },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/auth/login': {
      post: {
        tags: ['Autenticación'],
        summary: 'Iniciar sesión',
        description:
          'Público y exento de CSRF. Establece las dos cookies de sesión y devuelve solo el usuario público. ' +
          'Credenciales inválidas, usuario inexistente y usuario desactivado comparten el mismo 401 genérico.',
        operationId: 'login',
        security: [],
        requestBody: jsonBody('LoginRequest', {
          email: 'admin@minimarket.local',
          password: 'administrador123'
        }),
        responses: {
          ...responses(200, 400, 401, 429, 500),
          200: {
            description: 'Sesión iniciada',
            headers: setCookieHeader,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      }
    },
    '/api/auth/logout': {
      post: {
        tags: ['Autenticación'],
        summary: 'Cerrar sesión',
        description: 'Revoca el `jti` actual y expira ambas cookies. Requiere CSRF.',
        operationId: 'logout',
        security: sessionAndCsrfSecurity,
        responses: {
          ...responses(200, 401, 403, 429, 500),
          200: {
            description: 'Sesión cerrada',
            headers: setCookieHeader,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { message: { type: 'string', example: 'Sesión cerrada' } }
                }
              }
            }
          }
        }
      }
    },
    '/api/auth/me': {
      get: {
        tags: ['Autenticación'],
        summary: 'Perfil propio',
        description: 'Devuelve la representación pública del usuario autenticado.',
        operationId: 'getMe',
        security: sessionSecurity,
        responses: {
          ...responses(200, 401, 429, 500),
          200: {
            description: 'Perfil del usuario',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      },
      patch: {
        tags: ['Autenticación'],
        summary: 'Editar perfil propio',
        description:
          'Solo acepta `firstName` y `lastName`. Requiere CSRF. ' +
          '`role`, `isActive` y `email` se rechazan con 400.',
        operationId: 'patchMe',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('ProfileUpdateRequest', {
          firstName: 'Ana',
          lastName: 'Pérez'
        }),
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: {
            description: 'Perfil actualizado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      }
    },
    '/api/auth/change-password': {
      patch: {
        tags: ['Autenticación'],
        summary: 'Cambiar contraseña propia',
        description:
          'Verifica la contraseña actual, actualiza el hash y revoca todas las sesiones del usuario, ' +
          'incluida la actual. Requiere CSRF y expira las cookies.',
        operationId: 'changePassword',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('ChangePasswordRequest', {
          currentPassword: 'administrador123',
          newPassword: 'nuevaClave123'
        }),
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: {
            description: 'Contraseña actualizada; debe iniciar sesión nuevamente',
            headers: setCookieHeader,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    message: {
                      type: 'string',
                      example: 'Contraseña actualizada; inicie sesión nuevamente'
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    '/api/users': {
      post: {
        tags: ['Usuarios'],
        summary: 'Crear empleado',
        description:
          'Solo `admin`. No existe registro público. Requiere CSRF. ' +
          'El email se normaliza a minúsculas; duplicados devuelven 409.',
        operationId: 'createUser',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('CreateUserRequest', {
          firstName: 'Carlos',
          lastName: 'López',
          email: 'carlos@minimarket.local',
          password: 'empleado123',
          role: 'seller',
          isActive: true
        }),
        responses: {
          ...responses(201, 400, 401, 403, 409, 429, 500),
          201: {
            description: 'Empleado creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      },
      get: {
        tags: ['Usuarios'],
        summary: 'Listar empleados',
        description: 'Solo `admin`. Devuelve metadatos de paginación.',
        operationId: 'listUsers',
        security: sessionSecurity,
        parameters: pageParams,
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: {
            description: 'Página de usuarios',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserList' } }
            }
          }
        }
      }
    },
    '/api/users/{id}': {
      parameters: [userParams.id],
      get: {
        tags: ['Usuarios'],
        summary: 'Detalle de empleado',
        description: 'Solo `admin`.',
        operationId: 'getUser',
        security: sessionSecurity,
        responses: {
          ...responses(200, 401, 403, 404, 429, 500),
          200: {
            description: 'Usuario encontrado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      },
      patch: {
        tags: ['Usuarios'],
        summary: 'Editar empleado',
        description:
          'Solo `admin`. Requiere CSRF. Cambiar `role` revoca todas sus sesiones. ' +
          'Degradar o desactivar al último administrador activo devuelve 409.',
        operationId: 'updateUser',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('UpdateUserRequest', {
          firstName: 'Carlos',
          role: 'admin'
        }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: {
            description: 'Usuario actualizado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      }
    },
    '/api/users/{id}/password': {
      parameters: [userParams.id],
      patch: {
        tags: ['Usuarios'],
        summary: 'Restablecer contraseña de empleado',
        description:
          'Solo `admin`. Requiere CSRF. Revoca todas las sesiones del usuario. ' +
          'La nueva contraseña nunca se devuelve en la respuesta.',
        operationId: 'resetUserPassword',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('ResetPasswordRequest', { newPassword: 'nuevaClave123' }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 429, 500),
          200: {
            description: 'Contraseña restablecida',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      }
    },
    '/api/users/{id}/status': {
      parameters: [userParams.id],
      patch: {
        tags: ['Usuarios'],
        summary: 'Activar o desactivar empleado',
        description:
          'Solo `admin`. Requiere CSRF. Desactivar revoca todas sus sesiones. ' +
          'Desactivar al último administrador activo devuelve 409.',
        operationId: 'setUserStatus',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('StatusRequest', { isActive: false }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: {
            description: 'Estado actualizado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      }
    },
    '/api/categories': {
      get: {
        tags: ['Categorías'],
        summary: 'Listar categorías',
        description:
          'Requiere sesión válida de admin o seller; GET no exige CSRF. ' +
          'Orden estable: `createdAt` descendente con desempate por `_id`.',
        operationId: 'listCategories',
        security: sessionSecurity,
        parameters: catalogListParams,
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: catalogOk('CategoryList', 'Página de categorías')
        }
      },
      post: {
        tags: ['Categorías'],
        summary: 'Crear categoría',
        description:
          'Requiere CSRF. `nameNormalized` se deriva en el servidor y no se devuelve. ' +
          'El nombre normalizado es único aun entre categorías inactivas.',
        operationId: 'createCategory',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('CreateCategoryRequest', {
          name: 'Bebidas',
          description: 'Bebidas frías y calientes'
        }),
        responses: {
          ...responses(201, 400, 401, 403, 409, 429, 500),
          201: catalogOk('Category', 'Categoría creada'),
          409: {
            description: 'Nombre normalizado duplicado (409 CONFLICT)',
            content: errorContentDetailed('CONFLICT', 'Ya existe una categoría con ese nombre', [
              { field: 'name', message: 'El nombre ya está registrado' }
            ])
          }
        }
      }
    },
    '/api/categories/{id}': {
      parameters: [catalogIdParam('categoría')],
      get: {
        tags: ['Categorías'],
        summary: 'Detalle de categoría',
        description: 'Requiere sesión válida de admin o seller.',
        operationId: 'getCategory',
        security: sessionSecurity,
        responses: {
          ...responses(200, 400, 401, 403, 404, 429, 500),
          200: catalogOk('Category', 'Categoría encontrada')
        }
      },
      patch: {
        tags: ['Categorías'],
        summary: 'Editar categoría',
        description:
          'Requiere CSRF. Acepta solo `name` y `description`. ' +
          'Enviar `isActive` responde 400; el estado solo cambia por `/status`.',
        operationId: 'updateCategory',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('UpdateCategoryRequest', { name: 'Bebidas frías' }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: catalogOk('Category', 'Categoría actualizada'),
          400: {
            description: 'Campo no editable, por ejemplo `isActive` (400 VALIDATION_ERROR)',
            content: errorContentDetailed(
              'VALIDATION_ERROR',
              'Datos inválidos',
              [{ field: 'isActive', message: 'El estado solo se cambia mediante PATCH /api/categories/:id/status' }]
            )
          }
        }
      }
    },
    '/api/categories/{id}/status': {
      parameters: [catalogIdParam('categoría')],
      patch: {
        tags: ['Categorías'],
        summary: 'Activar o desactivar categoría',
        description:
          'Requiere CSRF. Única ruta que modifica `isActive`. ' +
          'La desactivación consulta el puerto inyectable de productos activos: ' +
          'con productos activos responde 409; sin adaptador real también responde 409 (fail-closed). ' +
          'Sin borrado físico, cascadas ni reasignaciones.',
        operationId: 'setCategoryStatus',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('StatusRequest', { isActive: false }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: catalogOk('Category', 'Estado actualizado'),
          409: {
            description: 'No se puede desactivar (409 CONFLICT)',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                examples: {
                  activeProducts: {
                    value: {
                      error: {
                        code: 'CONFLICT',
                        message: 'La categoría tiene productos activos',
                        details: [
                          {
                            field: 'isActive',
                            message: 'No se puede desactivar una categoría con productos activos'
                          }
                        ]
                      }
                    }
                  },
                  verificationUnavailable: {
                    value: {
                      error: {
                        code: 'CONFLICT',
                        message: 'Verificación de productos activos no disponible',
                        details: [
                          {
                            field: 'isActive',
                            message: 'Verificación de productos activos no disponible'
                          }
                        ]
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    '/api/suppliers': {
      get: {
        tags: ['Proveedores'],
        summary: 'Listar proveedores',
        description:
          'Requiere sesión válida de admin o seller; GET no exige CSRF. ' +
          '`q` busca sobre `businessName` y CUIT normalizado.',
        operationId: 'listSuppliers',
        security: sessionSecurity,
        parameters: catalogListParams,
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: catalogOk('SupplierList', 'Página de proveedores')
        }
      },
      post: {
        tags: ['Proveedores'],
        summary: 'Crear proveedor',
        description:
          'Requiere CSRF. CUIT opcional con o sin guiones; se persisten solo 11 dígitos válidos. ' +
          'El CUIT informado es único; ausente, `null` y `""` comparten el mismo estado de ausencia.',
        operationId: 'createSupplier',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('CreateSupplierRequest', {
          businessName: 'Distribuidora Norte',
          cuit: '20-12345678-6',
          phone: '3815551234',
          email: 'ventas@distribuidora.local'
        }),
        responses: {
          ...responses(201, 400, 401, 403, 409, 429, 500),
          201: catalogOk('Supplier', 'Proveedor creado'),
          409: {
            description: 'CUIT duplicado (409 CONFLICT)',
            content: errorContentDetailed('CONFLICT', 'Ya existe un proveedor con ese CUIT', [
              { field: 'cuit', message: 'El CUIT ya está registrado' }
            ])
          }
        }
      }
    },
    '/api/suppliers/{id}': {
      parameters: [catalogIdParam('proveedor')],
      get: {
        tags: ['Proveedores'],
        summary: 'Detalle de proveedor',
        description: 'Requiere sesión válida de admin o seller.',
        operationId: 'getSupplier',
        security: sessionSecurity,
        responses: {
          ...responses(200, 400, 401, 403, 404, 429, 500),
          200: catalogOk('Supplier', 'Proveedor encontrado')
        }
      },
      patch: {
        tags: ['Proveedores'],
        summary: 'Editar proveedor',
        description:
          'Requiere CSRF. No acepta `isActive`: ese campo solo cambia por `/status`. ' +
          'No se exige unicidad de razón social, email ni teléfono.',
        operationId: 'updateSupplier',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('UpdateSupplierRequest', { phone: '3815559999' }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: catalogOk('Supplier', 'Proveedor actualizado'),
          400: {
            description: 'Campo no editable, por ejemplo `isActive` (400 VALIDATION_ERROR)',
            content: errorContentDetailed(
              'VALIDATION_ERROR',
              'Datos inválidos',
              [{ field: 'isActive', message: 'El estado solo se cambia mediante PATCH /api/suppliers/:id/status' }]
            )
          }
        }
      }
    },
    '/api/suppliers/{id}/status': {
      parameters: [catalogIdParam('proveedor')],
      patch: {
        tags: ['Proveedores'],
        summary: 'Activar o desactivar proveedor',
        description:
          'Requiere CSRF. Única ruta que modifica `isActive`. ' +
          'Un proveedor inactivo puede seguir referenciado: no hay borrado, cascadas ni reasignación automática.',
        operationId: 'setSupplierStatus',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('StatusRequest', { isActive: false }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: catalogOk('Supplier', 'Estado actualizado')
        }
      }
    },
    '/api/products': {
      post: {
        tags: ['Productos'],
        summary: 'Crear producto',
        description:
          'Requiere CSRF y rol `admin` o `seller`. `name` y `categoryId` son obligatorios; `barcode` es opcional. ' +
          'En `CALCULATED` el servidor calcula `salePriceCents`; en `MANUAL` el cliente lo fija. ' +
          'Si se informa, el barcode se normaliza con trim, NFKC y mayúsculas; no se valida EAN/UPC. ' +
          'Ausencia o `null` se almacenan y devuelven como `null`, sin generar códigos ficticios. ' +
          'No existe baja física: las referencias históricas se conservan.',
        operationId: 'createProduct',
        security: sessionAndCsrfSecurity,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateProductRequest' },
              examples: productCreateExamples
            }
          }
        },
        responses: {
          ...responses(201, 400, 401, 403, 404, 409, 429, 500),
          201: productOk('Producto creado'),
          400: {
            description: 'Validación de campos, modalidad o decimales (400 VALIDATION_ERROR)',
            content: productValidationContent
          },
          404: {
            description: 'Categoría o proveedor inexistente (404 NOT_FOUND)',
            content: errorContentDetailed('NOT_FOUND', 'Recurso no encontrado', [
              { field: 'categoryId', message: 'La categoría indicada no existe' }
            ])
          },
          409: {
            description: 'Barcode duplicado, referencia inactiva o conflicto transaccional (409 CONFLICT)',
            content: productConflictContent
          }
        }
      },
      get: {
        tags: ['Productos'],
        summary: 'Listar productos',
        description:
          'Requiere sesión válida de admin o seller; GET no exige CSRF. ' +
          'Filtros combinados con AND; `q` no está permitido aquí, use `/api/products/search`. ' +
          'Orden estable `createdAt DESC, _id DESC`. Una página posterior a la última responde 200 con `items: []`.',
        operationId: 'listProducts',
        security: sessionSecurity,
        parameters: productListParams,
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: productListOk('Página de productos'),
          400: {
            description: 'Parámetros desconocidos, repetidos o inválidos (400 VALIDATION_ERROR)',
            content: productValidationContent
          }
        }
      }
    },
    '/api/products/search': {
      get: {
        tags: ['Productos'],
        summary: 'Buscar productos por nombre',
        description:
          'Ruta estática registrada antes de `/:id`. Exige `q` de 1 a 100 caracteres tras trim; ' +
          'búsqueda parcial insensible a mayúsculas solo sobre `name`, con metacaracteres escapados. ' +
          'Acepta los mismos filtros y paginación que el listado.',
        operationId: 'searchProducts',
        security: sessionSecurity,
        parameters: productSearchParams,
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: productListOk('Página de resultados'),
          400: {
            description: 'Búsqueda o filtros inválidos (400 VALIDATION_ERROR)',
            content: productValidationContent
          }
        }
      }
    },
    '/api/products/search/barcode': {
      get: {
        tags: ['Productos'],
        summary: 'Buscar productos por prefijo de barcode',
        description:
          'Ruta estática registrada antes de `/barcode/:code` y `/:id`. Coincidencia parcial por ' +
          'prefijo anclado sobre la clave derivada normalizada, con metacaracteres escapados. ' +
          'Acepta los mismos filtros y paginación que el listado; incluye activos e inactivos por omisión. ' +
          'No modifica `/api/products/search` (solo nombre) ni `/api/products/barcode/{code}` (exacto).',
        operationId: 'searchProductsByBarcode',
        security: sessionSecurity,
        parameters: productBarcodeSearchParams,
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: productListOk('Página de resultados por prefijo de barcode'),
          400: {
            description: 'Búsqueda o filtros inválidos (400 VALIDATION_ERROR)',
            content: errorContentDetailed('VALIDATION_ERROR', 'Datos de entrada inválidos', [
              { field: 'barcode', message: 'El barcode debe tener 1..64 caracteres A-Z, 0-9, guion o guion bajo' }
            ])
          }
        }
      }
    },
    '/api/products/barcode/{code}': {
      get: {
        tags: ['Productos'],
        summary: 'Buscar producto por barcode exacto',
        description:
          'Ruta estática registrada antes de `/:id`. Normaliza el parámetro con la misma regla del alta ' +
          'y busca coincidencia exacta entre productos activos e inactivos; los ceros iniciales son significativos.',
        operationId: 'getProductByBarcode',
        security: sessionSecurity,
        parameters: [productBarcodeParam],
        responses: {
          ...responses(200, 400, 401, 403, 404, 429, 500),
          200: productOk('Producto encontrado'),
          400: {
            description: 'Formato de barcode inválido (400 VALIDATION_ERROR)',
            content: errorContentDetailed('VALIDATION_ERROR', 'Datos de entrada inválidos', [
              { field: 'barcode', message: 'El barcode debe tener 1..64 caracteres A-Z, 0-9, guion o guion bajo' }
            ])
          },
          404: {
            description: 'No existe producto con ese barcode (404 NOT_FOUND)',
            content: errorContentDetailed('NOT_FOUND', 'Producto no encontrado', [
              { field: 'barcode', message: 'No existe un producto con ese barcode' }
            ])
          }
        }
      }
    },
    '/api/products/{id}': {
      parameters: [productIdParam],
      get: {
        tags: ['Productos'],
        summary: 'Detalle de producto',
        description: 'Requiere sesión válida de admin o seller; GET no exige CSRF. Sin baja física.',
        operationId: 'getProduct',
        security: sessionSecurity,
        responses: {
          ...responses(200, 400, 401, 403, 404, 429, 500),
          200: productOk('Producto encontrado'),
          400: {
            description: 'Identificador mal formado (400 VALIDATION_ERROR)',
            content: productValidationContent
          },
          404: {
            description: 'Producto inexistente (404 NOT_FOUND)',
            content: errorContentDetailed('NOT_FOUND', 'Producto no encontrado', [
              { field: 'id', message: 'El producto indicado no existe' }
            ])
          }
        }
      },
      patch: {
        tags: ['Productos'],
        summary: 'Editar producto',
        description:
          'Requiere CSRF. Solo modificación comercial con `expectedVersion` vigente. ' +
          'No acepta `stock` ni `isActive`: el saldo pertenece a operaciones de inventario y el estado se cambia en `/status`. ' +
          'El cambio efectivo incrementa `version` una vez; el equivalente conserva versión y timestamps.',
        operationId: 'updateProduct',
        security: sessionAndCsrfSecurity,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/UpdateProductRequest' },
              example: productExamples.commercialPatch.value
            }
          }
        },
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: productOk('Producto actualizado'),
          400: {
            description: 'Campo no editable, dato inválido o versión mal formada (400 VALIDATION_ERROR)',
            content: productValidationContent
          },
          404: {
            description: 'Producto, categoría o proveedor inexistente (404 NOT_FOUND)',
            content: errorContentDetailed('NOT_FOUND', 'Recurso no encontrado', [
              { field: 'categoryId', message: 'La categoría indicada no existe' }
            ])
          },
          409: {
            description: 'Versión obsoleta, referencia inactiva o barcode duplicado (409 CONFLICT)',
            content: productConflictContent
          }
        }
      }
    },
    '/api/products/{id}/status': {
      parameters: [productIdParam],
      patch: {
        tags: ['Productos'],
        summary: 'Activar o desactivar producto',
        description:
          'Requiere CSRF. Única ruta que modifica `isActive`; exige `expectedVersion`. ' +
          'La activación exige categoría activa. La desactivación efectiva consulta el puerto de pedidos pendientes: ' +
          'con pedido, verificación no disponible o adaptador sin implementar responde 409 (fail-closed); ' +
          'mientras el módulo de pedidos no entregue el adaptador real, el valor por defecto bloquea la baja. ' +
          'La no-op y la reactivación no consultan ese puerto.',
        operationId: 'setProductStatus',
        security: sessionAndCsrfSecurity,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ProductStatusRequest' },
              example: productExamples.statusPatch.value
            }
          }
        },
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: productOk('Estado actualizado'),
          400: {
            description: 'Cuerpo inválido o campo no editable (400 VALIDATION_ERROR)',
            content: errorContentDetailed('VALIDATION_ERROR', 'Datos de entrada inválidos', [
              { field: 'expectedVersion', message: 'Debe indicarse un entero positivo' }
            ])
          },
          404: {
            description: 'Producto inexistente (404 NOT_FOUND)',
            content: errorContentDetailed('NOT_FOUND', 'Producto no encontrado', [
              { field: 'id', message: 'El producto indicado no existe' }
            ])
          },
          409: {
            description: 'Versión obsoleta, categoría inactiva o pedido pendiente (409 CONFLICT)',
            content: productConflictContent
          }
        }
      }
    },
    '/api/sales': {
      get: {
        tags: ['Ventas'],
        summary: 'Listar ventas de forma paginada y de solo lectura',
        description:
          'Requiere sesión válida de admin o seller. No exige CSRF porque es una lectura. ' +
          'ADR-038: el listado general de un admin incluye todas las ventas; un seller consulta solo sus ' +
          'ventas propias, con `total` acotado a su historial. Esta restricción no amplía sus permisos ' +
          'sobre `GET /api/sales/{id}`, el ticket ni la cancelación. Solo admite `page` (default 1) y `limit` (default 20, ' +
          'máximo 100); cualquier otro parámetro se rechaza. Orden `createdAt DESC, _id DESC`. ' +
          'Envelope `{ items, page, limit, total, totalPages }` con proyección pública: nunca aparecen ' +
          '`confirmation`, revisiones técnicas, tokens ni claves de idempotencia. No escribe ventas, ' +
          'movimientos, contadores ni registros de idempotencia.',
        operationId: 'listSales',
        security: sessionSecurity,
        parameters: pageParams,
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: {
            description: 'Página de ventas',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SaleList' } }
            }
          },
          400: {
            description: 'Parámetros de paginación inválidos (400 VALIDATION_ERROR)',
            content: saleListingValidationContent
          }
        }
      },
      post: {
        tags: ['Ventas'],
        summary: 'Confirmar una venta de forma transaccional e idempotente',
        description:
          'Requiere sesión válida de admin o seller y token CSRF de doble envío, además de `Idempotency-Key`. ' +
          'El orden es obligatorio: validación sintáctica del DTO, fingerprint canónico, consulta del registro ' +
          'de idempotencia y solo entonces validación del `revisionToken`. Un replay con la misma clave y el ' +
          'mismo fingerprint devuelve exactamente el status y el body originales sin decodificar el token ni ' +
          'consultar el catálogo; con otra carga responde 409 CONFLICT. Las revisiones de precio y stock viajan ' +
          'firmadas en el token y se comparan con el catálogo dentro de la transacción, detectando cambios ' +
          'A→B→A. La confirmación consume un número del contador, congela el snapshot comercial, descuenta ' +
          'el stock y crea un movimiento `sale` por producto en un único commit; cualquier error aborta todo. ' +
          'Los campos técnicos internos (estado de confirmación y revisiones) nunca se publican.',
        operationId: 'confirmSale',
        security: sessionAndCsrfSecurity,
        parameters: [salesIdempotencyKeyHeaderParam],
        requestBody: jsonBody('SaleConfirmRequest', saleConfirmRequestExample),
        responses: {
          201: {
            description: 'Venta confirmada; respuesta idéntica en reimportes con la misma clave',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/SaleConfirmationResponse' },
                example: saleConfirmResponseExample
              }
            }
          },
          400: { description: 'Payload inválido (400 VALIDATION_ERROR)', content: saleConfirmValidationContent },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { description: 'Producto inexistente (404 NOT_FOUND)', content: saleConfirmNotFoundContent },
          409: {
            description:
              'Preview obsoleto, token inválido/vencido, configuración comercial ausente o clave reutilizada (409 CONFLICT)',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                examples: {
                  stalePreview: { value: { error: { code: 'CONFLICT', message: 'preview obsoleto', details: [] } } },
                  keyReused: { value: { error: { code: 'CONFLICT', message: 'La Idempotency-Key ya fue usada con una carga distinta', details: [] } } },
                  businessSettings: { value: { error: { code: 'CONFLICT', message: 'configuración del comercio no disponible', details: [] } } }
                }
              }
            }
          },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/sales/preview': {
      post: {
        tags: ['Ventas'],
        summary: 'Calcular una vista previa de venta sin persistir',
        description:
          'Requiere sesión válida de admin o seller y token CSRF de doble envío. Valida renglones únicos, ' +
          'ordena canónicamente por `productId`, exige productos existentes y activos y recalcula todos los ' +
          'importes desde los precios vigentes del servidor. Publica el déficit final y el incremento de ' +
          'déficit por renglón; las revisiones técnicas viajan solo dentro del payload firmado, nunca como ' +
          'propiedades JSON. No crea ventas, movimientos ni registros de idempotencia, no consume contadores ' +
          'y no modifica stock, precios ni revisiones. No requiere `Idempotency-Key`: no hay operación ' +
          'idempotente que confirmar en este endpoint.\n\n' +
          '`revisionToken` usa tres segmentos `<B64URL(payload canónico)>.<expEpochMs>.<HMAC_SHA256_HEX>`, ' +
          'con TTL fijo de 10 minutos. Base64URL es legible: HMAC-SHA256 firmado con una clave derivada de ' +
          '`JWT_SECRET` da integridad y autenticidad, **no cifrado**. Rotar `JWT_SECRET` invalida sesiones ' +
          'y previews. El token no se vincula a una clave de idempotencia.',
        operationId: 'previewSale',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('SalePreviewRequest', salePreviewRequestExample),
        responses: {
          200: {
            description: 'Preview calculado; no se realizó ninguna escritura',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/SalePreviewResponse' },
                example: salePreviewResponseExample
              }
            }
          },
          400: { description: 'Payload inválido (400 VALIDATION_ERROR)', content: salePreviewValidationContent },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { description: 'Producto inexistente (404 NOT_FOUND)', content: salePreviewNotFoundContent },
          409: {
            description: 'Producto no habilitado para venta (409 CONFLICT)',
            content: salePreviewInactiveContent
          },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/sales/mine': {
      get: {
        tags: ['Ventas'],
        summary: 'Resumen individual del seller autenticado',
        description:
          'ADR-038: operación de solo lectura reservada al rol `seller`; un admin recibe 403. ' +
          'Sin CSRF y sin parámetros de consulta: la identidad del vendedor se toma de la sesión, ' +
          'por lo que `sellerId`, `from`, `to`, `status`, `page`, `limit` y cualquier otro nombre ' +
          'se rechazan con 400 VALIDATION_ERROR. `summary` cuenta y suma `totalCents` de las ventas ' +
          'confirmadas del día actual en `America/Argentina/Buenos_Aires`; `items` son las últimas ' +
          'cinco ventas propias de cualquier día, ordenadas `createdAt DESC, _id DESC`, con la misma ' +
          'proyección pública del detalle. Las canceladas se listan con su auditoría pero no cuentan ' +
          'en el resumen. Sin ventas, el resumen es cero y `items` está vacío.',
        operationId: 'getMySalesDashboard',
        security: sessionSecurity,
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: {
            description: 'Resumen diario y últimas cinco ventas del seller',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SellerDashboardResponse' } }
            }
          },
          400: {
            description: 'Parámetro de consulta no admitido (400 VALIDATION_ERROR)',
            content: sellerDashboardValidationContent
          }
        }
      }
    },
    '/api/sales/{id}': {
      get: {
        tags: ['Ventas'],
        summary: 'Consultar el detalle de una venta para reconciliación',
        description:
          'Requiere sesión válida de admin o seller. No exige CSRF porque es una lectura. ' +
          'Un seller solo puede consultar sus propias ventas; un admin, cualquier venta. ' +
          'Es el recurso de reconciliación ante un commit ambiguo: **nunca** debe usarse como ' +
          'replay ni como autorización para reenviar la operación. Devuelve snapshots inmutables ' +
          'y, si la venta fue cancelada, la auditoría correspondiente.',
        operationId: 'getSaleById',
        security: sessionSecurity,
        parameters: [saleIdParam],
        responses: {
          200: {
            description: 'Detalle de la venta',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/SaleDetailResponse' },
                example: saleConfirmResponseExample
              }
            }
          },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { description: 'Venta inexistente (404 NOT_FOUND)', content: saleCancellationNotFoundContent },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/sales/{id}/ticket': {
      get: {
        tags: ['Ventas'],
        summary: 'Obtener el ticket térmico histórico no fiscal de 58 mm en PDF',
        description:
          'Requiere sesión válida de admin o seller; el JWT viaja en la cookie HTTPOnly ' +
          '`minimarket_session` y una sesión revocada se rechaza con 401. Un admin puede obtener ' +
          'el ticket de cualquier venta; un seller solo de las propias, con 403 en caso contrario. ' +
          'Es una lectura autenticada: **no exige CSRF**, no admite cuerpo, parámetros de ' +
          'configuración ni `Idempotency-Key`, y no realiza escrituras.\n\n' +
          'El contenido se construye exclusivamente desde los snapshots persistidos por 06-ventas ' +
          'en `Sale`: no se consultan `Product`, `User` ni la configuración comercial vigente, ' +
          'no se recalculan importes y no se alteran ventas históricas. Sirve igual para ventas ' +
          'confirmadas y canceladas; estas últimas incluyen la leyenda `CANCELADA`. El documento ' +
          'es un PDF no fiscal de 58 mm y se entrega en línea con un nombre de archivo seguro ' +
          'derivado de `saleNumber`.\n\n' +
          'Un `id` con formato inválido responde 400 y una venta inexistente 404. Los datos ' +
          'históricos incoherentes, los problemas de maquetación o glifos y los fallos de render ' +
          'responden 500 INTERNAL_ERROR sin detalles, trazas ni PDF parcial; nunca se devuelve ' +
          'una respuesta de entidad no procesable.',
        operationId: 'getSaleTicket',
        security: sessionSecurity,
        parameters: [ticketIdParam],
        responses: {
          200: {
            description: 'Ticket PDF histórico de 58 mm de una venta confirmada o cancelada',
            headers: {
              'Content-Disposition': { $ref: '#/components/headers/ContentDisposition' }
            },
            content: {
              'application/pdf': {
                schema: { type: 'string', format: 'binary' }
              }
            }
          },
          400: {
            description: 'Identificador de venta con formato inválido (400 VALIDATION_ERROR)',
            content: errorContentDetailed('VALIDATION_ERROR', 'Datos inválidos', [
              { field: 'saleId', message: 'El identificador no tiene un formato válido' }
            ])
          },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { $ref: '#/components/responses/NotFound' },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/sales/{id}/cancel': {
      patch: {
        tags: ['Ventas'],
        summary: 'Cancelar una venta confirmada con compensación exacta',
        description:
          'Requiere sesión válida de admin o seller y token CSRF de doble envío. ' +
          'Un admin puede cancelar cualquier venta; un seller solo las propias. ' +
          'Transición única `confirmed → cancelled` con filtro condicional dentro de una ' +
          'transacción: se releen estado, permisos y renglones históricos en cada intento, ' +
          'se reponen exactamente las cantidades vendidas, se crea un movimiento ' +
          '`saleCancellation` por producto con `originRef` `sales.cancel:<id>` y ' +
          '`stockRevision +1`, y se persiste la auditoría. No recalcula importes ni precios, ' +
          'no altera movimientos originales ni snapshots y **no usa Idempotency-Key**. ' +
          'Una segunda cancelación responde 409 sin nueva reposición. Ante commit ambiguo ' +
          'responde 500 con orientación a `GET /api/sales/{id}` como reconciliación, nunca ' +
          'como replay; un WriteConflict identificado con certeza y agotado responde 409.',
        operationId: 'cancelSale',
        security: sessionAndCsrfSecurity,
        parameters: [saleIdParam],
        requestBody: jsonBody('SaleCancellationRequest', saleCancellationRequestExample),
        responses: {
          200: {
            description: 'Venta cancelada y stock repuesto en un único commit',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/SaleCancelledResponse' },
                example: saleCancelledResponseExample
              }
            }
          },
          400: {
            description: 'Motivo inválido o campos desconocidos (400 VALIDATION_ERROR)',
            content: saleCancellationValidationContent
          },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { description: 'Venta inexistente (404 NOT_FOUND)', content: saleCancellationNotFoundContent },
          409: {
            description: 'Venta ya cancelada o WriteConflict agotado (409 CONFLICT)',
            content: saleCancellationConflictContent
          },
          429: { $ref: '#/components/responses/RateLimited' },
          500: {
            description:
              'Fallo de infraestructura o commit ambiguo. En este último caso se indica ' +
              '`GET /api/sales/{id}` para reconciliar; no se reejecuta la cancelación.',
            content: saleCancellationAmbiguousCommitContent
          }
        }
      }
    },
    '/api/business-settings': {
      get: {
        tags: ['Configuración'],
        summary: 'Obtener la configuración comercial',
        description:
          'Devuelve el documento único con nombre, dirección, teléfono y pie opcional. ' +
          'Requiere sesión válida (admin o seller). Si aún no se configuró, responde 404 NOT_FOUND; ' +
          'nunca devuelve datos comerciales inventados ni campos técnicos.',
        operationId: 'getBusinessSettings',
        security: sessionSecurity,
        responses: {
          200: {
            description: 'Configuración comercial vigente',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/BusinessSettings' } }
            }
          },
          401: { $ref: '#/components/responses/Unauthorized' },
          404: { $ref: '#/components/responses/NotFound' },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      patch: {
        tags: ['Configuración'],
        summary: 'Crear o actualizar la configuración comercial',
        description:
          'Solo admin, con token CSRF de doble envío (ADR-001). Exige los tres campos obligatorios ' +
          'y acepta `footer` opcional; rechaza campos desconocidos con 400 VALIDATION_ERROR. ' +
          'Como el contrato solo prevé GET/PATCH, la operación crea o reemplaza el documento único; ' +
          'no hay defaults comerciales y los cambios no alteran ventas confirmadas.',
        operationId: 'patchBusinessSettings',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('BusinessSettingsPatch', {
          name: 'Nombre del comercio',
          address: 'Dirección del comercio',
          phone: 'Teléfono del comercio',
          footer: 'Texto opcional del pie'
        }),
        responses: {
          200: {
            description: 'Configuración comercial guardada',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/BusinessSettings' } }
            }
          },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/inventory/entries': {
      post: {
        tags: ['Inventario'],
        summary: 'Registrar ingreso manual de stock',
        description:
          'Crea un movimiento de ingreso y actualiza stock atómicamente. Requiere Idempotency-Key. ' +
          'Misma clave y carga canónica equivalente: replay del mismo 201 y mismo body. Misma clave y carga distinta: 409. ' +
          'Si el commit queda ambiguo, el servidor no reejecuta ciegamente: el cliente debe reintentar con la misma clave. ' +
          'No expone claves/fingerprints internos.',
        security: [{ sessionCookie: [], csrfToken: [] }],
        parameters: [idempotencyKeyHeaderParam],
        requestBody: jsonBody('InventoryEntryRequest', { productId: '507f1f77bcf86cd799439011', quantity: 10 }),
        responses: {
          201: { description: 'Ingreso registrado', content: { 'application/json': { schema: { $ref: '#/components/schemas/InventoryMutationResponse' } } } },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { $ref: '#/components/responses/NotFound' },
          409: { $ref: '#/components/responses/Conflict' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/inventory/adjustments': {
      post: {
        tags: ['Inventario'],
        summary: 'Registrar ajuste manual de stock',
        description:
          'Crea un movimiento de ajuste relativo (positivo o negativo) con motivo obligatorio. Requiere Idempotency-Key. ' +
          'Replay y conflicto de idempotencia con la misma semántica que entries, incluida la recuperación ante commit ambiguo reintentando con la misma clave.',
        security: [{ sessionCookie: [], csrfToken: [] }],
        parameters: [idempotencyKeyHeaderParam],
        requestBody: jsonBody('InventoryAdjustmentRequest', { productId: '507f1f77bcf86cd799439011', quantityChange: -2, reason: 'Rotura detectada' }),
        responses: {
          201: { description: 'Ajuste registrado', content: { 'application/json': { schema: { $ref: '#/components/schemas/InventoryMutationResponse' } } } },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { $ref: '#/components/responses/NotFound' },
          409: { $ref: '#/components/responses/Conflict' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/inventory/stock': {
      get: {
        tags: ['Inventario'],
        summary: 'Consultar saldo actual de un producto',
        security: sessionSecurity,
        parameters: [inventoryProductIdQueryParam],
        responses: {
          200: { description: 'Saldo actual', content: { 'application/json': { schema: { $ref: '#/components/schemas/InventoryStockResponse' } } } },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          404: { $ref: '#/components/responses/NotFound' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/inventory/movements': {
      get: {
        tags: ['Inventario'],
        summary: 'Listar movimientos de stock de un producto',
        security: sessionSecurity,
        parameters: [inventoryProductIdQueryParam, ...pageParams],
        responses: {
          200: { description: 'Historial paginado', content: { 'application/json': { schema: { $ref: '#/components/schemas/InventoryMovementsResponse' } } } },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          404: { $ref: '#/components/responses/NotFound' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/purchase-orders/suggestions': {
      get: {
        tags: ['Pedidos'],
        summary: 'Sugerencias de reposición agrupadas por proveedor principal',
        description:
          'Solo admin. Consulta pura: no escribe, no crea pedidos y no selecciona proveedores. ' +
          '`faltante = max(0, minStock - stock)` sin acotar stock negativo (stock -3, minStock 10 → 13). ' +
          '`pendingInOrder` se muestra aparte y no se descuenta del faltante ni se suma al stock ' +
          '(decisión P08-D aprobada el 2026-11-23). Principal inactivo o ausente: advertencia y ' +
          'alternativos activos para elección manual, sin reemplazo automático. ' +
          'Datos internos inválidos: 500 INTERNAL_ERROR, nunca 400 del cliente.',
        security: sessionSecurity,
        responses: {
          200: {
            description: 'Grupos deterministas por proveedor principal; sin sugerencias responde arreglo vacío',
            content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/PurchaseOrderSuggestionGroup' } } } }
          },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/purchase-orders': {
      post: {
        tags: ['Pedidos'],
        summary: 'Crear pedido de reposición en draft',
        description:
          'Solo admin. Crea un borrador con numeración atómica asignada una sola vez ' +
          '(la confirmación no reasigna ni incrementa el contador). Proveedor activo y productos ' +
          'activos asociados; si el principal está inactivo se admite elegir manualmente un ' +
          'alternativo activo asociado. No escribe stock ni movimientos. DTO estricto: solo ' +
          '`supplierId` e `items[{productId, quantity}]`; campos desconocidos o técnicos → 400.',
        security: [{ sessionCookie: [], csrfToken: [] }],
        requestBody: jsonBody('PurchaseOrderCreateRequest', {
          supplierId: '507f1f77bcf86cd799439031',
          items: [{ productId: '507f1f77bcf86cd799439011', quantity: 20 }]
        }),
        responses: {
          201: { description: 'Borrador creado con número único', content: { 'application/json': { schema: { $ref: '#/components/schemas/PurchaseOrderPublic' } } } },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { $ref: '#/components/responses/NotFound' },
          409: { $ref: '#/components/responses/Conflict' },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      get: {
        tags: ['Pedidos'],
        summary: 'Listar pedidos de reposición',
        description:
          'Solo admin. Listado ordenado por creación descendente con filtros opcionales ' +
          '`supplierId` y `status`. Responde un arreglo plano de DTO públicos, sin sobre de ' +
          'paginación; `page` 1..100000 y `limit` 1..100. Una página posterior a la última ' +
          'responde 200 con arreglo vacío.',
        security: sessionSecurity,
        parameters: purchaseOrderListParams,
        responses: {
          200: { description: 'Arreglo de pedidos públicos', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/PurchaseOrderPublic' } } } } },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/purchase-orders/{id}': {
      get: {
        tags: ['Pedidos'],
        summary: 'Detalle de un pedido de reposición',
        description:
          'Solo admin. DTO público con ítems (`ordered`, `received`, `pending` derivado), ' +
          'recepciones append-only sin `idempotencyKey`, cierre y auditoría legible. ' +
          'ID malformado → 400; pedido inexistente → 404.',
        security: sessionSecurity,
        parameters: [purchaseOrderIdParam],
        responses: {
          200: { description: 'Pedido público', content: { 'application/json': { schema: { $ref: '#/components/schemas/PurchaseOrderPublic' } } } },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { $ref: '#/components/responses/NotFound' },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      patch: {
        tags: ['Pedidos'],
        summary: 'Editar pedido (draft o pending sin recepciones)',
        description:
          'Solo admin. Edición restringida: `draft` editable; `pending` editable únicamente ' +
          'antes de cualquier recepción (04:22). Exige `version` vigente: versión obsoleta → 409; ' +
          'no-op sin incremento. Con recepción previa o estado terminal → 409. No escribe stock ' +
          'ni movimientos. DTO estricto: `supplierId`, `items[{productId, quantity}]` y `version`.',
        security: [{ sessionCookie: [], csrfToken: [] }],
        parameters: [purchaseOrderIdParam],
        requestBody: jsonBody('PurchaseOrderUpdateRequest', {
          supplierId: '507f1f77bcf86cd799439031',
          items: [{ productId: '507f1f77bcf86cd799439011', quantity: 25 }],
          version: 1
        }),
        responses: {
          200: { description: 'Pedido editado con versión incrementada', content: { 'application/json': { schema: { $ref: '#/components/schemas/PurchaseOrderPublic' } } } },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { $ref: '#/components/responses/NotFound' },
          409: { $ref: '#/components/responses/Conflict' },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/purchase-orders/{id}/confirm': {
      patch: {
        tags: ['Pedidos'],
        summary: 'Confirmar pedido (draft → pending)',
        description:
          'Solo admin. Revalida productos y proveedor activos dentro de la transacción; ' +
          'catálogo cambiado → 409. Escribe `Product.pendingOrderGuardRevision` (ADR-033) ' +
          'sin tocar stock, precios ni `Product.version`. Conserva el `orderNumber` asignado ' +
          'al crear. Confirmar no incrementa stock. Repetida o sobre estado terminal → 409.',
        security: [{ sessionCookie: [], csrfToken: [] }],
        parameters: [purchaseOrderIdParam],
        responses: {
          200: { description: 'Pedido confirmado en pending', content: { 'application/json': { schema: { $ref: '#/components/schemas/PurchaseOrderPublic' } } } },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { $ref: '#/components/responses/NotFound' },
          409: { $ref: '#/components/responses/Conflict' },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/purchase-orders/{id}/receipts': {
      post: {
        tags: ['Pedidos'],
        summary: 'Registrar recepción idempotente y transaccional',
        description:
          'Solo admin. Exige `Idempotency-Key` en cabecera. Acumula `received` por producto ' +
          '(parciales, sucesivas y excedentes: ordered 20, received 25 → stock +25 y pending 0); ' +
          'el estado permanece `pending`. Una sola transacción cubre acumulados, `receipts[]`, ' +
          'stock, movimientos y resultado idempotente. Replay con misma clave y carga devuelve ' +
          'el mismo 201 y body; carga distinta → 409. Commit ambiguo: no se reejecuta stock, ' +
          'reintentar con la misma clave. Presupuesto BSON preventivo de 12 MiB: 409 antes de ' +
          'escribir stock, sin truncar historial. Cada producto genera un movimiento ' +
          '`purchaseOrderReceipt` con `originRef` del servidor. Solo `pending` admite ' +
          'recepciones; `received`/`cancelled` → 409. DTO estricto: `items` y `note` opcional; ' +
          '`idempotencyKey`/`originRef` en el cuerpo → 400.',
        security: [{ sessionCookie: [], csrfToken: [] }],
        parameters: [purchaseOrderIdParam, purchaseOrderReceiptKeyHeaderParam],
        requestBody: jsonBody('PurchaseOrderReceiveRequest', {
          items: [{ productId: '507f1f77bcf86cd799439011', quantity: 10 }],
          note: 'Primera entrega parcial'
        }),
        responses: {
          201: { description: 'Recepción registrada; devuelve el DTO completo del pedido', content: { 'application/json': { schema: { $ref: '#/components/schemas/PurchaseOrderPublic' } } } },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { $ref: '#/components/responses/NotFound' },
          409: { $ref: '#/components/responses/Conflict' },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/purchase-orders/{id}/close': {
      patch: {
        tags: ['Pedidos'],
        summary: 'Cierre administrativo con motivo (pending → received)',
        description:
          'Solo admin. Motivo obligatorio. `closureOutcome` se calcula por producto: `none` ' +
          'sin unidades recibidas, `short` si algún producto conserva faltante, `complete` solo ' +
          'si todos están completos; un excedente no compensa faltantes ajenos. `received` es ' +
          'terminal administrativo y no prueba recepción física completa. No escribe stock, ' +
          'movimientos ni contadores. `draft`, `received` o `cancelled` → 409. DTO estricto: ' +
          'solo `reason`; `closureOutcome` del cliente → 400.',
        security: [{ sessionCookie: [], csrfToken: [] }],
        parameters: [purchaseOrderIdParam],
        requestBody: jsonBody('PurchaseOrderCloseRequest', { reason: 'Proveedor discontinuó la línea; se cierra con lo recibido' }),
        responses: {
          200: { description: 'Pedido cerrado con closureOutcome derivado', content: { 'application/json': { schema: { $ref: '#/components/schemas/PurchaseOrderPublic' } } } },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { $ref: '#/components/responses/NotFound' },
          409: { $ref: '#/components/responses/Conflict' },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/purchase-orders/{id}/cancel': {
      patch: {
        tags: ['Pedidos'],
        summary: 'Cancelar pedido solo sin recepciones',
        description:
          'Solo admin. `draft → cancelled` y `pending → cancelled` únicamente con cero ' +
          'unidades recibidas y `receipts[]` vacío (decisión B). Cualquier recepción previa o ' +
          'estado terminal → 409. Sin stock, movimientos ni compensaciones; conserva el ' +
          '`orderNumber`. Motivo opcional (04:22 solo lo exige al cerrar); si se aporta se ' +
          'audita como `cancellationReason`. DTO estricto: solo `reason` opcional.',
        security: [{ sessionCookie: [], csrfToken: [] }],
        parameters: [purchaseOrderIdParam],
        requestBody: {
          required: false,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/PurchaseOrderCancelRequest' },
              example: { reason: 'Compra reemplazada por otro proveedor' }
            }
          }
        },
        responses: {
          200: { description: 'Pedido cancelado sin efectos de inventario', content: { 'application/json': { schema: { $ref: '#/components/schemas/PurchaseOrderPublic' } } } },
          400: { $ref: '#/components/responses/BadRequest' },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: { $ref: '#/components/responses/Forbidden' },
          404: { $ref: '#/components/responses/NotFound' },
          409: { $ref: '#/components/responses/Conflict' },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/reports/sales': {
      get: {
        tags: ['Reportes'],
        summary: 'Reporte de ventas confirmadas agrupadas por día UTC',
        description:
          'Solo admin; requiere la cookie `minimarket_session` vigente, usuario activo y sesión no revocada. ' +
          'GET no exige CSRF. `from` y `to` son timestamps ISO 8601 con zona explícita (Z o ±HH:MM), ' +
          'se normalizan a UTC y se aplican como intervalo semicerrado [from, to) sobre `Sale.createdAt`. ' +
          'El período no puede superar 366 días (366 * 24 * 60 * 60 * 1000 milisegundos); ' +
          'solo se computan ventas con `status: confirmed` y sus `totalCents` netos en centavos enteros. ' +
          '`summary` cubre todo el período y no depende de la paginación; `items` son días UTC con ventas, ' +
          'ordenados de forma ascendente. Sin escrituras ni colecciones persistentes; sobre ADR-008.',
        operationId: 'getSalesReport',
        security: [{ sessionCookie: [] }],
        parameters: [
          {
            name: 'from',
            in: 'query',
            required: true,
            description: 'Inicio semicerrado del período, ISO 8601 con zona explícita y máximo 366 días antes de to',
            schema: { type: 'string', format: 'date-time', example: '2026-11-23T00:00:00Z' }
          },
          {
            name: 'to',
            in: 'query',
            required: true,
            description: 'Fin abierto del período, ISO 8601 con zona explícita y posterior a from',
            schema: { type: 'string', format: 'date-time', example: '2026-11-25T00:00:00Z' }
          },
          ...pageParams
        ],
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: {
            description: 'Resumen global y días paginados del reporte',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/SalesReportResponse' },
                example: {
                  summary: {
                    from: '2026-11-23T00:00:00.000Z',
                    to: '2026-11-25T00:00:00.000Z',
                    salesCount: 3,
                    revenueCents: 37500
                  },
                  items: [
                    { date: '2026-11-23', salesCount: 1, revenueCents: 12000 },
                    { date: '2026-11-24', salesCount: 2, revenueCents: 25500 }
                  ],
                  page: 1,
                  limit: 20,
                  total: 2,
                  totalPages: 1
                }
              }
            }
          }
        }
      }
    },
    '/api/reports/top-products': {
      get: {
        tags: ['Reportes'],
        summary: 'Ranking histórico de productos por unidades vendidas',
        description:
          'Solo admin; requiere la cookie `minimarket_session` vigente, usuario activo y sesión no revocada. ' +
          'GET no exige CSRF. `from` y `to` son opcionales pero indivisibles; si se aportan, son timestamps ' +
          'ISO 8601 con zona explícita (Z o ±HH:MM), se normalizan a UTC y se aplican como intervalo ' +
          'semicerrado [from, to) sobre `Sale.createdAt`, con un máximo de 366 días. Sin ellos el ranking ' +
          'es histórico. Solo se computan ventas con `status: confirmed` y se agrupan sus `items` ' +
          'embebidos como snapshot histórico, sin consultar el catálogo actual ni movimientos de stock. ' +
          '`unitsSold` es la suma de `items.quantity`; `grossLineAmountCents` es la suma de ' +
          '`items.subtotalCents` en centavos enteros, un importe bruto por líneas: no es un ingreso neto ' +
          'por producto y el descuento general no se prorratea. Orden `unitsSold` descendente con ' +
          'desempate `productId` ascendente; snapshot representativo de la venta más reciente del ' +
          'conjunto consultado, desempatado por identificador de venta y posición de línea. ' +
          'Sin escrituras ni colecciones intermedias; sobre ADR-008.',
        operationId: 'getTopProductsReport',
        security: [{ sessionCookie: [] }],
        parameters: [
          {
            name: 'from',
            in: 'query',
            required: false,
            description: 'Inicio semicerrado opcional; exige `to`, ISO 8601 con zona explícita',
            schema: { type: 'string', format: 'date-time', example: '2026-11-23T00:00:00Z' }
          },
          {
            name: 'to',
            in: 'query',
            required: false,
            description: 'Fin abierto opcional; exige `from`, ISO 8601 con zona explícita',
            schema: { type: 'string', format: 'date-time', example: '2026-11-25T00:00:00Z' }
          },
          {
            name: 'page',
            in: 'query',
            required: false,
            description: 'Página a partir de 1',
            schema: { type: 'integer', minimum: 1, default: 1 }
          },
          {
            name: 'limit',
            in: 'query',
            required: false,
            description: 'Cantidad por página, entre 1 y 100; default 10 en el ranking',
            schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 }
          }
        ],
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: {
            description: 'Ranking paginado de productos distintos',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/TopProductsReportResponse' },
                example: {
                  items: [
                    {
                      productId: '507f1f77bcf86cd799439011',
                      name: 'Café molido 500 g',
                      barcode: 'CAFE-500',
                      unitsSold: 12,
                      grossLineAmountCents: 155000
                    },
                    {
                      productId: '507f1f77bcf86cd799439012',
                      name: 'Leche entera 1 L',
                      barcode: 'LECHE-1L',
                      unitsSold: 8,
                      grossLineAmountCents: 92000
                    },
                    {
                      productId: '507f1f77bcf86cd799439013',
                      name: 'Banana',
                      barcode: null,
                      unitsSold: 5,
                      grossLineAmountCents: 4500
                    }
                  ],
                  page: 1,
                  limit: 10,
                  total: 3,
                  totalPages: 1
                }
              }
            }
          }
        }
      }
    },
    '/api/reports/low-stock': {
      get: {
        tags: ['Reportes'],
        summary: 'Productos activos con stock en o por debajo del mínimo, faltante y pendiente de recibir',
        description:
          'Solo admin; requiere la cookie `minimarket_session` vigente, usuario activo y sesión no revocada. ' +
          'GET no exige CSRF. Acepta únicamente `page` (default 1) y `limit` (default 20, máximo 100); ' +
          'parámetros desconocidos, repetidos, cero, negativos, decimales, exponenciales o enteros no seguros ' +
          'responden `400 VALIDATION_ERROR`. Incluye **solo** productos activos con `stock <= minStock`: se ' +
          'admiten stock negativo, cero e igual al mínimo, y se excluyen los productos con stock superior al ' +
          'mínimo y los inactivos. No se aceptan filtros de categoría, proveedor, fecha ni estado. El filtro se ' +
          'aplica antes de ordenar, calcular `total`/`totalPages` y paginar, de modo que ambos contadores cubren ' +
          'únicamente el conjunto filtrado. `shortage = max(0, minStock - stock)` admite stock negativo sin ' +
          'acotarlo y nunca corrige ni suma existencias. `pendingInOrder = sum(max(0, ordered - received))` se ' +
          'calcula solo sobre pedidos `status: pending`, suma varios pedidos del mismo producto y excluye `draft`, ' +
          '`received` y `cancelled`; es un campo independiente que no se suma al stock ni se descuenta del ' +
          'faltante. Orden determinista `shortage DESC`, `stock ASC`, `productId ASC`; `total` cuenta los ' +
          'productos activos que cumplen `stock <= minStock` y no depende de la página. Las dos colecciones se ' +
          'leen por separado sin fotografía transaccional. Ante datos internos inválidos o fallos de lectura ' +
          'responde `500 INTERNAL_ERROR` sin detalles de MongoDB; sobre ADR-008, sin respuestas de entidad no ' +
          'procesable y sin escrituras.',
        operationId: 'getLowStockReport',
        security: [{ sessionCookie: [] }],
        parameters: [
          {
            name: 'page',
            in: 'query',
            required: false,
            description: 'Página a partir de 1',
            schema: { type: 'integer', minimum: 1, default: 1 }
          },
          {
            name: 'limit',
            in: 'query',
            required: false,
            description: 'Cantidad por página, entre 1 y 100; default 20',
            schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 }
          }
        ],
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: {
            description:
              'Productos activos con stock <= mínimo, paginados, con faltante y pendiente separados',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/LowStockReportResponse' },
                example: {
                  items: [
                    {
                      productId: '507f1f77bcf86cd799439011',
                      name: 'Café molido 500 g',
                      barcode: 'CAFE-500',
                      stock: -5,
                      minStock: 10,
                      shortage: 15,
                      pendingInOrder: 8
                    },
                    {
                      productId: '507f1f77bcf86cd799439012',
                      name: 'Banana',
                      barcode: null,
                      stock: 1,
                      minStock: 2,
                      shortage: 1,
                      pendingInOrder: 0
                    },
                    {
                      productId: '507f1f77bcf86cd799439013',
                      name: 'Aceite de girasol 1 L',
                      barcode: 'ACEITE-1L',
                      stock: 10,
                      minStock: 10,
                      shortage: 0,
                      pendingInOrder: 0
                    }
                  ],
                  page: 1,
                  limit: 20,
                  total: 3,
                  totalPages: 1
                }
              }
            }
          }
        }
      }
    }
  },
  components: {
    securitySchemes: {
      sessionCookie: {
        type: 'apiKey',
        in: 'cookie',
        name: 'minimarket_session',
        description: 'JWT HS256 firmado, HTTPOnly, vigente 8 horas.'
      },
      csrfToken: {
        type: 'apiKey',
        in: 'header',
        name: 'X-CSRF-Token',
        description:
          'Debe repetir exactamente el valor de la cookie `XSRF-TOKEN`. ' +
          'Se exige en POST y PATCH autenticados, salvo login.'
      }
    },
    headers: {
      SetCookie: {
        description:
          'Cookies emitidas por login o expiradas por logout/cambio de contraseña. ' +
          'La sesión es HTTPOnly con `Path=/api`; el token CSRF es legible con `Path=/`.',
        schema: { type: 'string' },
        example:
          'minimarket_session=eyJhbGciOiJIUzI1NiJ9...; Max-Age=28800; Path=/api; HttpOnly; SameSite=Lax'
      },
      RetryAfter: {
        description: 'Segundos restantes antes de reintentar',
        schema: { type: 'integer' },
        example: 900
      },
      ContentDisposition: {
        description:
          'Entrega en línea del comprobante. El nombre de archivo se deriva de `saleNumber` ' +
          'solo si contiene caracteres seguros; en caso contrario se usa `ticket.pdf`.',
        schema: { type: 'string' },
        example: 'inline; filename="S-000000000001.pdf"'
      }
    },
    schemas: {
      ErrorResponse: errorResponse,
      BusinessSettings: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'address', 'phone', 'createdAt', 'updatedAt'],
        properties: {
          name: {
            type: 'string',
            minLength: 1,
            maxLength: 150,
            description: 'Nombre comercial obligatorio (1..150 puntos de código, recortado).'
          },
          address: {
            type: 'string',
            minLength: 1,
            maxLength: 200,
            description: 'Dirección comercial obligatoria (1..200 puntos de código, recortada).'
          },
          phone: {
            type: 'string',
            minLength: 1,
            maxLength: 30,
            description: 'Teléfono comercial obligatorio (1..30 puntos de código, recortado).'
          },
          footer: {
            type: 'string',
            minLength: 0,
            maxLength: 500,
            description: 'Pie opcional (0..500 puntos de código). Se omite si no se informó.'
          },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      BusinessSettingsPatch: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'address', 'phone'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 150 },
          address: { type: 'string', minLength: 1, maxLength: 200 },
          phone: { type: 'string', minLength: 1, maxLength: 30 },
          footer: { type: 'string', minLength: 0, maxLength: 500 }
        }
      },
      SalePreviewItemRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['productId', 'quantity'],
        properties: {
          productId: productObjectIdSchema,
          quantity: {
            type: 'integer',
            minimum: 1,
            maximum: 999999999,
            description: 'Cantidad solicitada; los duplicados se rechazan antes de consultar el catálogo.'
          }
        }
      },
      SaleDiscount: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'value'],
        description:
          'Para `fixed`, `value` es un entero de centavos 0..999999999; para `percentage`, un número 0..100 con hasta dos decimales.',
        properties: {
          type: { type: 'string', enum: ['fixed', 'percentage'] },
          value: {
            oneOf: [
              { type: 'integer', minimum: 0, maximum: 999999999 },
              { type: 'number', minimum: 0, maximum: 100 }
            ]
          }
        }
      },
      SalePreviewRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['items', 'discount', 'paymentMethod'],
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            maxItems: 100,
            items: { $ref: '#/components/schemas/SalePreviewItemRequest' }
          },
          discount: { $ref: '#/components/schemas/SaleDiscount' },
          paymentMethod: { type: 'string', enum: ['cash', 'debit', 'credit', 'transfer'] },
          acceptsNegativeStock: {
            type: 'boolean',
            default: false,
            description:
              'Obligatoria en `true` cuando algún renglón termina con saldo negativo; se rechaza en `true` cuando ninguno lo hace.'
          }
        }
      },
      SaleAppliedDiscount: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'value', 'amountCents'],
        properties: {
          type: { type: 'string', enum: ['fixed', 'percentage'] },
          value: { type: 'number', description: 'Valor recibido, sin convertir a importe.' },
          amountCents: productMoneySchema
        }
      },
      SalePreviewItemResponse: {
        type: 'object',
        additionalProperties: false,
        required: [
          'productId',
          'name',
          'barcode',
          'quantity',
          'unitPriceCents',
          'subtotalCents',
          'stockActual',
          'stockResultante',
          'deficitFinal',
          'deficitInicial',
          'incrementoDeficit',
          'requiereAceptacionNegativo'
        ],
        properties: {
          productId: productObjectIdSchema,
          name: { type: 'string' },
          barcode: { type: 'string', nullable: true, description: 'null para productos sin código (ADR-037)' },
          quantity: { type: 'integer', minimum: 1, maximum: 999999999 },
          unitPriceCents: productMoneySchema,
          subtotalCents: productMoneySchema,
          stockActual: {
            type: 'integer',
            description: 'Saldo vigente leído del catálogo; admite valores negativos.'
          },
          stockResultante: { type: 'integer', description: '`stockActual - quantity` calculado con aritmética entera segura.' },
          deficitFinal: { type: 'integer', minimum: 0, description: 'Profundidad negativa después de la operación.' },
          deficitInicial: { type: 'integer', minimum: 0, description: 'Profundidad negativa antes de la operación.' },
          incrementoDeficit: { type: 'integer', minimum: 0, description: 'Déficit adicional generado por esta venta.' },
          requiereAceptacionNegativo: {
            type: 'boolean',
            description: 'Verdadero cuando `stockResultante < 0`; `minStock` no interviene.'
          }
        }
      },
      SalePreviewResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['items', 'subtotalCents', 'discount', 'totalCents', 'revisionToken'],
        properties: {
          items: {
            type: 'array',
            items: { $ref: '#/components/schemas/SalePreviewItemResponse' }
          },
          subtotalCents: productMoneySchema,
          discount: { $ref: '#/components/schemas/SaleAppliedDiscount' },
          totalCents: productMoneySchema,
          revisionToken: {
            type: 'string',
            pattern: '^[A-Za-z0-9_-]+\\.[0-9]+\\.[0-9a-f]{64}$',
            description:
              'Token firmado de tres segmentos con vigencia de 10 minutos. El payload es legible en Base64URL: ' +
              'HMAC-SHA256 garantiza integridad y autenticidad, no confidencialidad. Las revisiones técnicas ' +
              'no aparecen como propiedades de esta respuesta.'
          }
        }
      },
      SaleConfirmRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['items', 'discount', 'paymentMethod', 'revisionToken'],
        description:
          'DTO validado del preview más el `revisionToken` firmado. El token entra como valor opaco en el fingerprint ' +
          'de idempotencia y solo se interpreta cuando la operación es nueva.',
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            maxItems: 100,
            items: { $ref: '#/components/schemas/SalePreviewItemRequest' }
          },
          discount: { $ref: '#/components/schemas/SaleDiscount' },
          paymentMethod: { type: 'string', enum: ['cash', 'debit', 'credit', 'transfer'] },
          acceptsNegativeStock: {
            type: 'boolean',
            default: false,
            description:
              'Debe ser `true` solo cuando el preview firmó un saldo final negativo; se conserva dentro del token.'
          },
          revisionToken: {
            type: 'string',
            pattern: '^[A-Za-z0-9_-]+\\.[0-9]+\\.[0-9a-f]{64}$',
            description: 'Token del preview; obligatorio en la confirmación.'
          }
        }
      },
      SalePublicItem: {
        type: 'object',
        additionalProperties: false,
        required: ['productId', 'name', 'barcode', 'quantity', 'unitPriceCents', 'subtotalCents'],
        properties: {
          productId: productObjectIdSchema,
          name: { type: 'string' },
          barcode: { type: 'string', nullable: true, description: 'null en el snapshot de productos sin código' },
          quantity: { type: 'integer', minimum: 1, maximum: 999999999 },
          unitPriceCents: productMoneySchema,
          subtotalCents: productMoneySchema
        }
      },
      SalePublicBusinessSnapshot: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'address', 'phone'],
        properties: {
          name: { type: 'string' },
          address: { type: 'string' },
          phone: { type: 'string' },
          footer: { type: 'string' }
        }
      },
      Sale: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id', 'saleNumber', 'sellerId', 'items', 'discount', 'totalCents',
          'paymentMethod', 'status', 'businessSnapshot', 'createdAt', 'updatedAt'
        ],
        description:
          'Modelo público de `Sale`. Los renglones, importes, snapshots y número son inmutables; ' +
          'solo `status` y `cancellation` cambian después del commit. El campo interno ' +
          '`confirmation` no se publica.',
        properties: {
          ...salePublicResponseProperties,
          cancellation: { $ref: '#/components/schemas/SaleCancellationAudit' }
        }
      },
      Counter: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'sequence'],
        description:
          'Documento interno de numeración `saleNumber`. Se documenta para trazabilidad del modelo, ' +
          'pero ningún endpoint lo devuelve: `sequence` no es un campo comercial ni una revisión.',
        properties: {
          key: { type: 'string', enum: ['saleNumber'] },
          sequence: {
            type: 'integer',
            minimum: 0,
            description: 'Último número confirmado; se incrementa dentro de la transacción de venta.'
          }
        }
      },
      SaleConfirmationResponse: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id', 'saleNumber', 'sellerId', 'items', 'discount', 'totalCents',
          'paymentMethod', 'status', 'businessSnapshot', 'createdAt', 'updatedAt'
        ],
        description:
          'Venta confirmada con snapshots inmutables. No incluye el estado de confirmación, ' +
          'las revisiones técnicas ni ningún identificador interno.',
        properties: salePublicResponseProperties
      },
      SaleCancellationRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['reason'],
        description:
          'Motivo obligatorio de la cancelación. 1..500 puntos de código después de `trim`. ' +
          'No se admite `Idempotency-Key`: la cancelación usa transición condicional y no registra idempotencia.',
        properties: {
          reason: {
            type: 'string',
            minLength: 1,
            maxLength: 500,
            example: 'Producto defectuoso'
          }
        }
      },
      SaleCancellationDelta: {
        type: 'object',
        additionalProperties: false,
        required: ['productId', 'quantity'],
        description: 'Delta exacto repuesto desde los renglones históricos de la venta.',
        properties: {
          productId: productObjectIdSchema,
          quantity: { type: 'integer', minimum: 1, maximum: 999999999 }
        }
      },
      SaleCancellationAudit: {
        type: 'object',
        additionalProperties: false,
        required: ['userId', 'at', 'reason', 'deltas'],
        description:
          'Auditoría de la cancelación. `requestId` es solo correlación con la request; ' +
          'no es una clave de idempotencia ni autoriza reenvíos.',
        properties: {
          userId: productObjectIdSchema,
          at: { type: 'string', format: 'date-time' },
          reason: { type: 'string' },
          deltas: {
            type: 'array',
            items: { $ref: '#/components/schemas/SaleCancellationDelta' }
          },
          requestId: { type: 'string', example: 'req-01JXYZ' }
        }
      },
      SaleCancelledResponse: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id', 'saleNumber', 'sellerId', 'items', 'discount', 'totalCents',
          'paymentMethod', 'status', 'businessSnapshot', 'createdAt', 'updatedAt', 'cancellation'
        ],
        description:
          'Venta cancelada en un único commit. Los snapshots y los importes históricos ' +
          'no se recalculan; solo cambian `status` y `cancellation`.',
        properties: {
          ...salePublicResponseProperties,
          status: { type: 'string', enum: ['cancelled'] },
          cancellation: { $ref: '#/components/schemas/SaleCancellationAudit' }
        }
      },
      SaleList: {
        type: 'object',
        additionalProperties: false,
        required: ['items', 'page', 'limit', 'total', 'totalPages'],
        description:
          'Envelope de `GET /api/sales`. `items` usa la misma proyección pública que el detalle; ' +
          'sin filtros, sin campos técnicos y sin claves de idempotencia.',
        properties: {
          items: {
            type: 'array',
            items: { $ref: '#/components/schemas/SaleDetailResponse' }
          },
          page: { type: 'integer', minimum: 1, default: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          total: { type: 'integer', minimum: 0 },
          totalPages: { type: 'integer', minimum: 0 }
        }
      },
      SellerDashboardSummary: {
        type: 'object',
        additionalProperties: false,
        required: ['salesCount', 'revenueCents', 'from', 'to', 'timezone'],
        description:
          'Resumen del día del negocio en centavos enteros. `from` es inclusivo y `to` exclusivo; ' +
          'ambos se calculan en el servidor para `America/Argentina/Buenos_Aires`.',
        properties: {
          salesCount: { type: 'integer', minimum: 0 },
          revenueCents: { type: 'integer', minimum: 0 },
          from: { type: 'string', format: 'date-time' },
          to: { type: 'string', format: 'date-time' },
          timezone: { type: 'string', enum: ['America/Argentina/Buenos_Aires'] }
        }
      },
      SellerDashboardResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['summary', 'items'],
        description:
          'Envelope de `GET /api/sales/mine`. Usa la misma proyección pública que el detalle, ' +
          'sin campos técnicos ni filtros enviados por el cliente.',
        properties: {
          summary: { $ref: '#/components/schemas/SellerDashboardSummary' },
          items: {
            type: 'array',
            maxItems: 5,
            items: { $ref: '#/components/schemas/SaleDetailResponse' }
          }
        }
      },
      SaleDetailResponse: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id', 'saleNumber', 'sellerId', 'items', 'discount', 'totalCents',
          'paymentMethod', 'status', 'businessSnapshot', 'createdAt', 'updatedAt'
        ],
        description:
          'Detalle de una venta para reconciliación. `cancellation` aparece solo cuando ' +
          'el estado es `cancelled`; nunca expone campos técnicos ni el motivo de confirmación interno.',
        properties: {
          ...salePublicResponseProperties,
          cancellation: { $ref: '#/components/schemas/SaleCancellationAudit' }
        }
      },
      HealthResponse: {
        type: 'object',
        required: ['status', 'uptime', 'timestamp', 'dbState'],
        properties: {
          status: { type: 'string', example: 'ok' },
          uptime: {
            type: 'number',
            description: 'Segundos de actividad del proceso',
            example: 12.34
          },
          timestamp: {
            type: 'string',
            format: 'date-time',
            example: '2026-11-20T12:00:00.000Z'
          },
          dbState: {
            type: 'string',
            enum: ['disconnected', 'connected', 'connecting', 'disconnecting', 'unknown'],
            example: 'connected'
          }
        }
      },
      UserPublic: {
        type: 'object',
        description:
          'Representación pública. Nunca incluye `passwordHash`, `__v`, JWT, `jti` ni datos de sesión.',
        required: ['id', 'firstName', 'lastName', 'email', 'role', 'isActive', 'createdAt', 'updatedAt'],
        properties: {
          id: { type: 'string', example: '507f1f77bcf86cd799439011' },
          firstName: { type: 'string', example: 'Ana' },
          lastName: { type: 'string', example: 'Pérez' },
          email: { type: 'string', format: 'email', example: 'ana@minimarket.local' },
          role: { type: 'string', enum: ['admin', 'seller'] },
          isActive: { type: 'boolean', example: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      UserList: {
        type: 'object',
        required: ['items', 'page', 'limit', 'total', 'totalPages'],
        properties: {
          items: {
            type: 'array',
            items: { $ref: '#/components/schemas/UserPublic' }
          },
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 20 },
          total: { type: 'integer', example: 42 },
          totalPages: { type: 'integer', example: 3 }
        }
      },
      Session: {
        type: 'object',
        description:
          'Contrato interno de la colección de sesiones. El `jti` se persiste y se usa para la firma, ' +
          'pero nunca se expone en respuestas ni en el token CSRF.',
        properties: {
          id: { type: 'string' },
          userId: { type: 'string' },
          expiresAt: { type: 'string', format: 'date-time' },
          revokedAt: { type: 'string', format: 'date-time', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', example: 'admin@minimarket.local' },
          password: { type: 'string', format: 'password', example: 'administrador123' }
        }
      },
      ProfileUpdateRequest: {
        type: 'object',
        minProperties: 1,
        properties: {
          firstName: { type: 'string', minLength: 1, maxLength: 50 },
          lastName: { type: 'string', minLength: 1, maxLength: 50 }
        }
      },
      CreateUserRequest: {
        type: 'object',
        required: ['firstName', 'lastName', 'email', 'password'],
        properties: {
          firstName: { type: 'string', minLength: 1, maxLength: 50 },
          lastName: { type: 'string', minLength: 1, maxLength: 50 },
          email: { type: 'string', format: 'email' },
          password: {
            type: 'string',
            format: 'password',
            description: '8 a 72 bytes, con al menos una letra y un dígito'
          },
          role: { type: 'string', enum: ['admin', 'seller'], default: 'seller' },
          isActive: { type: 'boolean', default: true }
        }
      },
      UpdateUserRequest: {
        type: 'object',
        minProperties: 1,
        description: 'No acepta `password`; use la ruta `/password`.',
        properties: {
          firstName: { type: 'string', minLength: 1, maxLength: 50 },
          lastName: { type: 'string', minLength: 1, maxLength: 50 },
          email: { type: 'string', format: 'email' },
          role: { type: 'string', enum: ['admin', 'seller'] },
          isActive: { type: 'boolean' }
        }
      },
      ChangePasswordRequest: {
        type: 'object',
        required: ['currentPassword', 'newPassword'],
        properties: {
          currentPassword: { type: 'string', format: 'password' },
          newPassword: {
            type: 'string',
            format: 'password',
            description: '8 a 72 bytes, con al menos una letra y un dígito'
          }
        }
      },
      ResetPasswordRequest: {
        type: 'object',
        required: ['newPassword'],
        properties: {
          newPassword: {
            type: 'string',
            format: 'password',
            description: '8 a 72 bytes, con al menos una letra y un dígito'
          }
        }
      },
      Category: {
        type: 'object',
        description: '`nameNormalized` es interno y nunca se devuelve.',
        required: ['id', 'name', 'isActive', 'createdAt', 'updatedAt'],
        properties: {
          id: { type: 'string', example: '507f1f77bcf86cd799439011' },
          name: { type: 'string', minLength: 1, maxLength: 100, example: 'Bebidas' },
          description: { type: 'string', maxLength: 500, example: 'Bebidas frías y calientes' },
          isActive: { type: 'boolean', example: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      CategoryList: {
        type: 'object',
        required: ['items', 'page', 'limit', 'total', 'totalPages'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/Category' } },
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 20 },
          total: { type: 'integer', example: 42 },
          totalPages: { type: 'integer', example: 3 }
        }
      },
      CreateCategoryRequest: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 100, example: 'Bebidas' },
          description: { type: 'string', maxLength: 500 },
          isActive: { type: 'boolean', default: true }
        }
      },
      UpdateCategoryRequest: {
        type: 'object',
        minProperties: 1,
        description: 'No acepta `isActive`; use `/status`.',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 100 },
          description: { type: 'string', maxLength: 500 }
        }
      },
      Supplier: {
        type: 'object',
        required: ['id', 'businessName', 'isActive', 'createdAt', 'updatedAt'],
        properties: {
          id: { type: 'string', example: '507f1f77bcf86cd799439011' },
          businessName: { type: 'string', minLength: 1, maxLength: 150, example: 'Distribuidora Norte' },
          cuit: { type: 'string', description: '11 dígitos sin guiones; ausente si no se informó', example: '20123456786' },
          phone: { type: 'string', maxLength: 30, example: '3815551234' },
          email: { type: 'string', format: 'email', example: 'ventas@distribuidora.local' },
          address: { type: 'string', maxLength: 200 },
          notes: { type: 'string', maxLength: 1000 },
          isActive: { type: 'boolean', example: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      SupplierList: {
        type: 'object',
        required: ['items', 'page', 'limit', 'total', 'totalPages'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/Supplier' } },
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 20 },
          total: { type: 'integer', example: 42 },
          totalPages: { type: 'integer', example: 3 }
        }
      },
      CreateSupplierRequest: {
        type: 'object',
        required: ['businessName'],
        properties: {
          businessName: { type: 'string', minLength: 1, maxLength: 150 },
          cuit: { type: 'string', description: '11 dígitos, con o sin guiones' },
          phone: { type: 'string', minLength: 1, maxLength: 30 },
          email: { type: 'string', format: 'email', maxLength: 254 },
          address: { type: 'string', minLength: 1, maxLength: 200 },
          notes: { type: 'string', maxLength: 1000 },
          isActive: { type: 'boolean', default: true }
        }
      },
      UpdateSupplierRequest: {
        type: 'object',
        minProperties: 1,
        description: 'No acepta `isActive`; use `/status`.',
        properties: {
          businessName: { type: 'string', minLength: 1, maxLength: 150 },
          cuit: {
            type: 'string',
            nullable: true,
            description: 'Enviar null o cadena vacía para dejar el proveedor sin CUIT'
          },
          phone: { type: 'string', minLength: 1, maxLength: 30 },
          email: { type: 'string', format: 'email', maxLength: 254 },
          address: { type: 'string', minLength: 1, maxLength: 200 },
          notes: { type: 'string', maxLength: 1000 }
        }
      },
      ProductCreateCalculated: productCreateCalculatedSchema,
      ProductCreateManual: productCreateManualSchema,
      CreateProductRequest: {
        description:
          'Alternativa calculada o manual. En CALCULATED no se envía `salePriceCents`; ' +
          'en MANUAL `profitPercentage` es null y `salePriceCents` es obligatorio.',
        oneOf: [
          { $ref: '#/components/schemas/ProductCreateCalculated' },
          { $ref: '#/components/schemas/ProductCreateManual' }
        ]
      },
      ProductUpdateCalculated: productUpdateCalculatedSchema,
      ProductUpdateManual: productUpdateManualSchema,
      ProductUpdateToCalculated: productUpdateToCalculatedSchema,
      ProductUpdateToManual: productUpdateToManualSchema,
      UpdateProductRequest: {
        description:
          'Edición comercial con `expectedVersion` obligatorio. No acepta `stock` ni `isActive`. ' +
          '`ProductUpdateCalculated` y `ProductUpdateManual` son PATCH ordinarios sobre la modalidad vigente: ' +
          'sus campos de precio pueden omitirse. `ProductUpdateToCalculated` y `ProductUpdateToManual` ' +
          'describen las transiciones con campos explícitos. `salePriceCents` solo es válido cuando el producto ' +
          'es o pasa a ser MANUAL; el servidor lo rechaza si la modalidad resultante es CALCULATED.',
        anyOf: [
          { $ref: '#/components/schemas/ProductUpdateCalculated' },
          { $ref: '#/components/schemas/ProductUpdateManual' },
          { $ref: '#/components/schemas/ProductUpdateToCalculated' },
          { $ref: '#/components/schemas/ProductUpdateToManual' }
        ]
      },
      ProductStatusRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['expectedVersion', 'isActive'],
        properties: {
          expectedVersion: productExpectedVersionSchema,
          isActive: { type: 'boolean', description: 'Estado destino del producto' }
        }
      },
      ProductCalculated: productCalculatedSchema,
      ProductManual: productManualSchema,
      Product: {
        description: 'Representación pública del producto; el precio numérico depende de `pricingMode`.',
        oneOf: [
          { $ref: '#/components/schemas/ProductCalculated' },
          { $ref: '#/components/schemas/ProductManual' }
        ]
      },
      ProductList: {
        type: 'object',
        required: ['items', 'page', 'limit', 'total', 'totalPages'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/Product' } },
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 20 },
          total: { type: 'integer', example: 42 },
          totalPages: { type: 'integer', example: 3 }
        }
      },
      StockMovement: {
        type: 'object',
        required: ['id', 'productId', 'type', 'quantityChange', 'previousStock', 'newStock', 'userId', 'originRef', 'timestamp'],
        properties: {
          id: { type: 'string', example: '507f1f77bcf86cd799439099' },
          productId: { type: 'string', example: '507f1f77bcf86cd799439011' },
          // P5 sincroniza el enum del modelo con el contrato público; la ruta y
          // los esquemas de recepciones siguen documentándose en P7.
          type: { type: 'string', enum: ['entry', 'adjustment', 'sale', 'saleCancellation', 'purchaseOrderReceipt'] },
          quantityChange: { type: 'integer', description: 'Delta con signo; distinto de cero.' , example: 10 },
          previousStock: { type: 'integer', description: 'Puede ser negativo.', example: -5 },
          newStock: { type: 'integer', description: 'Puede ser negativo.', example: 5 },
          userId: { type: 'string', example: '507f1f77bcf86cd799439012' },
          reason: { type: 'string', nullable: true, example: 'Conteo físico' },
          originRef: { type: 'string', example: 'inventory.entries' },
          timestamp: { type: 'string', format: 'date-time' }
        }
      },
      InventoryEntryRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['productId', 'quantity'],
        properties: {
          productId: { type: 'string', example: '507f1f77bcf86cd799439011' },
          quantity: { type: 'integer', minimum: 1, maximum: 999999999, example: 10 }
        }
      },
      InventoryAdjustmentRequest: {
        type: 'object',
        additionalProperties: false,
        required: ['productId', 'quantityChange', 'reason'],
        properties: {
          productId: { type: 'string', example: '507f1f77bcf86cd799439011' },
          quantityChange: { type: 'integer', description: 'Entero con signo, distinto de cero, magnitud <= 999999999.', example: -3 },
          reason: { type: 'string', minLength: 1, maxLength: 500, description: 'Trim aplicado; longitud 1..500 puntos de código.', example: 'Rotura detectada en conteo' }
        }
      },
      InventoryMutationResponse: {
        type: 'object',
        required: ['productId', 'previousStock', 'newStock', 'movement'],
        properties: {
          productId: { type: 'string' },
          previousStock: { type: 'integer' },
          newStock: { type: 'integer' },
          movement: { $ref: '#/components/schemas/StockMovement' }
        }
      },
      InventoryStockResponse: {
        type: 'object',
        required: ['productId', 'stock'],
        properties: {
          productId: { type: 'string' },
          stock: { type: 'integer', description: 'Saldo actual; puede ser negativo.' }
        }
      },
      InventoryMovementsResponse: {
        type: 'object',
        required: ['items', 'page', 'limit', 'total', 'totalPages'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/StockMovement' } },
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 20 },
          total: { type: 'integer', example: 2 },
          totalPages: { type: 'integer', example: 1 }
        }
      },
      StatusRequest: {
        type: 'object',
        required: ['isActive'],
        properties: { isActive: { type: 'boolean' } }
      },
      PurchaseOrderItemPublic: {
        type: 'object',
        required: ['productId', 'ordered', 'received', 'pending'],
        properties: {
          productId: productObjectIdSchema,
          ordered: { type: 'integer', minimum: 1, maximum: 999999999, description: 'Cantidad solicitada; se conserva incluso tras recibir excedentes.' },
          received: { type: 'integer', minimum: 0, maximum: 999999999, description: 'Acumulado recibido; puede superar ordered.' },
          pending: { type: 'integer', minimum: 0, description: 'Derivado en la serialización: max(0, ordered - received). No se persiste.' }
        }
      },
      PurchaseOrderReceiptLine: {
        type: 'object',
        required: ['productId', 'quantity'],
        properties: {
          productId: productObjectIdSchema,
          quantity: { type: 'integer', minimum: 1, maximum: 999999999 }
        }
      },
      PurchaseOrderReceiptPublic: {
        type: 'object',
        description:
          'Recepción append-only: nunca se edita ni elimina. No expone `idempotencyKey` ni ' +
          'identificadores internos; `originRef` vincula los movimientos de stock.',
        required: ['createdBy', 'createdAt', 'originRef', 'lines'],
        properties: {
          createdBy: productObjectIdSchema,
          createdAt: { type: 'string', format: 'date-time' },
          originRef: {
            type: 'string',
            description: 'Generado por el servidor: purchaseOrders.receipt:<orderId>:<receiptId>. El cliente no lo envía.',
            example: 'purchaseOrders.receipt:507f1f77bcf86cd799439011:507f1f77bcf86cd799439099'
          },
          note: { type: 'string', maxLength: 500, description: 'Nota opcional de la recepción; trim y hasta 500 puntos de código. No existe nota a nivel pedido.' },
          lines: { type: 'array', minItems: 1, items: { $ref: '#/components/schemas/PurchaseOrderReceiptLine' } }
        }
      },
      PurchaseOrderPublic: {
        type: 'object',
        description:
          'Representación pública del pedido. `pending` es derivado. Nunca expone ' +
          '`idempotencyKey`, `__v`, `pendingOrderGuardRevision` de Product, `stockRevision`, ' +
          'hashes, JWT ni datos de sesión.',
        required: ['id', 'orderNumber', 'supplierId', 'status', 'items', 'receipts', 'createdBy', 'createdAt', 'updatedAt', 'version'],
        properties: {
          id: { type: 'string', example: '507f1f77bcf86cd799439011' },
          orderNumber: { type: 'integer', minimum: 1, description: 'Numeración atómica propia, asignada una sola vez al crear el draft; se conserva en todas las transiciones.' },
          supplierId: productObjectIdSchema,
          status: { type: 'string', enum: ['draft', 'pending', 'received', 'cancelled'] },
          items: { type: 'array', minItems: 1, items: { $ref: '#/components/schemas/PurchaseOrderItemPublic' } },
          receipts: { type: 'array', items: { $ref: '#/components/schemas/PurchaseOrderReceiptPublic' } },
          closureReason: { type: 'string', description: 'Solo en received: motivo obligatorio del cierre administrativo.' },
          closureOutcome: {
            type: 'string',
            enum: ['none', 'short', 'complete'],
            description:
              'Solo en received; derivado por producto, no por sumas globales. none: ninguna unidad recibida; ' +
              'short: algún producto conserva faltante; complete: todos completos. Un excedente no compensa faltantes ajenos.'
          },
          cancellationReason: { type: 'string', maxLength: 500, description: 'Solo en cancelled; opcional, auditado cuando el administrador lo aporta.' },
          createdBy: productObjectIdSchema,
          createdAt: { type: 'string', format: 'date-time' },
          updatedBy: { ...productObjectIdSchema, description: 'Usuario de la última modificación efectiva.' },
          updatedAt: { type: 'string', format: 'date-time' },
          confirmedBy: productObjectIdSchema,
          confirmedAt: { type: 'string', format: 'date-time' },
          closedBy: productObjectIdSchema,
          closedAt: { type: 'string', format: 'date-time' },
          cancelledBy: productObjectIdSchema,
          cancelledAt: { type: 'string', format: 'date-time' },
          version: { type: 'integer', minimum: 1, description: 'Revisión optimista propia del pedido; no es Product.version ni stockRevision. Cada transición efectiva la incrementa una vez.' },
          warnings: { type: 'array', items: { type: 'string' }, description: 'Presente solo cuando la selección amerita advertencias (p. ej. proveedor alternativo manual).' }
        }
      },
      PurchaseOrderCreateRequest: {
        type: 'object',
        required: ['supplierId', 'items'],
        additionalProperties: false,
        description:
          'DTO estricto de creación. Se rechazan con 400 campos desconocidos y técnicos ' +
          '(idempotencyKey, originRef, received, receipts, status, orderNumber, auditoría).',
        properties: {
          supplierId: productObjectIdSchema,
          items: { type: 'array', minItems: 1, items: purchaseOrderItemInputSchema }
        }
      },
      PurchaseOrderUpdateRequest: {
        type: 'object',
        required: ['supplierId', 'items', 'version'],
        additionalProperties: false,
        description:
          'DTO estricto de edición con control optimista: version obligatoria y vigente. ' +
          'Misma composición que el alta; campos desconocidos o técnicos → 400.',
        properties: {
          supplierId: productObjectIdSchema,
          items: { type: 'array', minItems: 1, items: purchaseOrderItemInputSchema },
          version: { type: 'integer', minimum: 1, description: 'Versión esperada del pedido; obsoleta → 409 CONFLICT.' }
        }
      },
      PurchaseOrderReceiveRequest: {
        type: 'object',
        required: ['items'],
        additionalProperties: false,
        description:
          'DTO estricto de recepción: solo items y note opcional. idempotencyKey va en la ' +
          'cabecera Idempotency-Key y originRef lo genera el servidor; ambos en el cuerpo → 400. ' +
          'Productos duplicados dentro de una misma recepción → 400.',
        properties: {
          items: { type: 'array', minItems: 1, items: purchaseOrderItemInputSchema },
          note: { type: 'string', maxLength: 500, description: 'Nota opcional de la recepción; trim y hasta 500 puntos de código.' }
        }
      },
      PurchaseOrderCloseRequest: {
        type: 'object',
        required: ['reason'],
        additionalProperties: false,
        description: 'DTO estricto de cierre: solo el motivo obligatorio. closureOutcome es derivado y se rechaza si lo envía el cliente.',
        properties: {
          reason: { type: 'string', minLength: 1, maxLength: 500, description: 'Motivo no vacío del cierre administrativo; trim y hasta 500 puntos de código.' }
        }
      },
      PurchaseOrderCancelRequest: {
        type: 'object',
        additionalProperties: false,
        description: 'DTO estricto de cancelación: motivo opcional (04:22 solo lo exige al cerrar). Cuerpo vacío admitido.',
        properties: {
          reason: { type: 'string', maxLength: 500, description: 'Motivo opcional; si se aporta se audita como cancellationReason.' }
        }
      },
      PurchaseOrderSuggestionItem: {
        type: 'object',
        required: ['productId', 'name', 'barcode', 'stock', 'minStock', 'faltante', 'pendingInOrder', 'primarySupplierId', 'primarySupplierInactive', 'alternativeSuppliers'],
        properties: {
          productId: productObjectIdSchema,
          name: { type: 'string' },
          barcode: { type: 'string', nullable: true, description: 'null para productos sin código (ADR-037)' },
          stock: { type: 'integer', description: 'Saldo vigente del catálogo; admite valores negativos.' },
          minStock: { type: 'integer', minimum: 0, maximum: 999999999 },
          faltante: {
            type: 'integer',
            minimum: 1,
            description:
              'max(0, minStock - stock) sin acotar stock negativo: stock -3, minStock 10 → 13. ' +
              'No se descuenta pendingInOrder (decisión P08-D aprobada el 2026-11-23).'
          },
          pendingInOrder: {
            type: 'integer',
            minimum: 0,
            description:
              'Suma de pending en pedidos pending que contienen el producto. Solo informativo: ' +
              'no se suma al stock disponible ni se resta del faltante.'
          },
          primarySupplierId: { ...productObjectIdSchema, nullable: true, description: 'Proveedor principal; null si no hay asignación confiable. No se infiere por orden de arreglo.' },
          primarySupplierInactive: { type: 'boolean', description: 'true si el principal declarado está inactivo; la sugerencia no lo reemplaza automáticamente.' },
          alternativeSuppliers: {
            type: 'array',
            description: 'Proveedores activos asociados, excluido el principal, para elección manual en POST /api/purchase-orders.',
            items: {
              type: 'object',
              required: ['supplierId', 'businessName'],
              properties: {
                supplierId: productObjectIdSchema,
                businessName: { type: 'string' }
              }
            }
          },
          warning: { type: 'string', description: 'Presente cuando el principal está inactivo/ausente o no hay alternativos activos; exige selección manual.' }
        }
      },
      PurchaseOrderSuggestionGroup: {
        type: 'object',
        required: ['supplierId', 'supplierName', 'primarySupplierInactive', 'items', 'totalFaltante'],
        properties: {
          supplierId: { ...productObjectIdSchema, nullable: true, description: 'Proveedor principal del grupo; null para productos sin asignación confiable.' },
          supplierName: { type: 'string' },
          primarySupplierInactive: { type: 'boolean' },
          warning: { type: 'string', description: 'Advertencia del grupo cuando corresponde selección manual.' },
          items: { type: 'array', items: { $ref: '#/components/schemas/PurchaseOrderSuggestionItem' } },
          totalFaltante: { type: 'integer', minimum: 0, description: 'Suma entera segura de los faltantes del grupo.' }
        }
      },
      SalesReportSummary: {
        type: 'object',
        additionalProperties: false,
        required: ['from', 'to', 'salesCount', 'revenueCents'],
        properties: {
          from: { type: 'string', format: 'date-time', description: 'Inicio normalizado a UTC' },
          to: { type: 'string', format: 'date-time', description: 'Fin normalizado a UTC' },
          salesCount: { type: 'integer', minimum: 0, description: 'Ventas confirmadas en todo el período' },
          revenueCents: {
            type: 'integer',
            minimum: 0,
            description: 'Suma de Sale.totalCents en centavos enteros, neta de descuentos'
          }
        }
      },
      SalesReportDay: {
        type: 'object',
        additionalProperties: false,
        required: ['date', 'salesCount', 'revenueCents'],
        properties: {
          date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Día UTC' },
          salesCount: { type: 'integer', minimum: 0 },
          revenueCents: { type: 'integer', minimum: 0, description: 'Centavos enteros del día' }
        }
      },
      SalesReportResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['summary', 'items', 'page', 'limit', 'total', 'totalPages'],
        properties: {
          summary: { $ref: '#/components/schemas/SalesReportSummary' },
          items: { type: 'array', items: { $ref: '#/components/schemas/SalesReportDay' } },
          page: { type: 'integer', minimum: 1, default: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          total: { type: 'integer', minimum: 0, description: 'Días UTC con ventas, no ventas individuales' },
          totalPages: { type: 'integer', minimum: 0 }
        }
      },
      TopProduct: {
        type: 'object',
        additionalProperties: false,
        required: ['productId', 'name', 'barcode', 'unitsSold', 'grossLineAmountCents'],
        properties: {
          productId: {
            type: 'string',
            pattern: '^[0-9a-fA-F]{24}$',
            description: 'Identificador histórico del producto en el snapshot de la venta'
          },
          name: {
            type: 'string',
            minLength: 1,
            description: 'Nombre conservado en el snapshot histórico de la venta más reciente del conjunto'
          },
          barcode: {
            type: 'string',
            nullable: true,
            minLength: 1,
            description:
              'Código conservado en el snapshot histórico de la venta más reciente del conjunto; ' +
              '`null` cuando el producto no tenía código'
          },
          unitsSold: {
            type: 'integer',
            minimum: 0,
            description: 'Suma histórica de items.quantity en ventas confirmadas'
          },
          grossLineAmountCents: {
            type: 'integer',
            minimum: 0,
            description: 'Importe bruto por líneas: suma de items.subtotalCents, sin prorratear descuentos'
          }
        }
      },
      TopProductsReportResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['items', 'page', 'limit', 'total', 'totalPages'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/TopProduct' } },
          page: { type: 'integer', minimum: 1, default: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
          total: { type: 'integer', minimum: 0, description: 'Cantidad de productId distintos en el ranking' },
          totalPages: { type: 'integer', minimum: 0 }
        }
      },
      LowStockProduct: {
        type: 'object',
        additionalProperties: false,
        required: ['productId', 'name', 'barcode', 'stock', 'minStock', 'shortage', 'pendingInOrder'],
        properties: {
          productId: {
            type: 'string',
            pattern: '^[0-9a-fA-F]{24}$',
            description: 'Identificador del producto activo del catálogo actual'
          },
          name: { type: 'string', minLength: 1, description: 'Nombre público del producto activo' },
          barcode: {
            type: 'string',
            nullable: true,
            minLength: 1,
            description: 'Código único público del producto; `null` cuando no tiene código'
          },
          stock: {
            type: 'integer',
            description: 'Stock real entero seguro; admite valores negativos y no se corrige'
          },
          minStock: { type: 'integer', minimum: 0, description: 'Mínimo configurado como entero seguro' },
          shortage: {
            type: 'integer',
            minimum: 0,
            description: 'max(0, minStock - stock); cero también se lista porque el único filtro es isActive'
          },
          pendingInOrder: {
            type: 'integer',
            minimum: 0,
            description: 'Suma de max(0, ordered - received) solo de pedidos pending; no modifica stock ni shortage'
          }
        }
      },
      LowStockReportResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['items', 'page', 'limit', 'total', 'totalPages'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/LowStockProduct' } },
          page: { type: 'integer', minimum: 1, default: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          total: {
            type: 'integer',
            minimum: 0,
            description: 'Cantidad de productos activos con stock <= minStock, antes de paginar'
          },
          totalPages: { type: 'integer', minimum: 0 }
        }
      }
    },
    responses: {
      Ok: { description: 'Operación exitosa' },
      Created: { description: 'Recurso creado' },
      BadRequest: {
        description: 'Entrada inválida (400 VALIDATION_ERROR)',
        content: errorContent('VALIDATION_ERROR', 'Datos de entrada inválidos')
      },
      Unauthorized: {
        description: 'No autenticado o credenciales inválidas (401 UNAUTHORIZED)',
        content: errorContent('UNAUTHORIZED', 'No autenticado')
      },
      Forbidden: {
        description: 'Permisos insuficientes o CSRF inválido (403 FORBIDDEN)',
        content: errorContent('FORBIDDEN', 'No tiene permisos para realizar esta operación')
      },
      NotFound: {
        description: 'Recurso no encontrado (404 NOT_FOUND)',
        content: errorContent('NOT_FOUND', 'Recurso no encontrado')
      },
      Conflict: {
        description:
          'Conflicto: email duplicado, último administrador, nombre de categoría o CUIT duplicados, ' +
          'o verificación de productos no disponible (409 CONFLICT)',
        content: errorContent('CONFLICT', 'Conflicto con el estado actual del recurso')
      },
      RateLimited: {
        description: 'Límite de solicitudes excedido (429 RATE_LIMITED)',
        headers: { 'Retry-After': { $ref: '#/components/headers/RetryAfter' } },
        content: errorContent('RATE_LIMITED', 'Demasiadas solicitudes')
      },
      InternalError: {
        description: 'Error interno del servidor (500 INTERNAL_ERROR)',
        content: errorContent('INTERNAL_ERROR', 'Error interno del servidor')
      }
    }
  }
};
