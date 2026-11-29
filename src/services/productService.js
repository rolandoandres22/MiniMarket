import { HttpError, fieldError, notFound, validationError } from '../utils/httpError.js';
import { escapeRegex } from '../utils/normalize.js';
import { isValidBarcode, normalizeBarcode } from '../utils/productNormalize.js';
import { withTransaction } from '../utils/transaction.js';
import {
  normalizePrimarySupplier,
  validateCommercialPatch,
  validateCreateProduct,
  validateObjectId,
  validatePricingForUpdate,
  validateStatusPatch
} from '../validators/product.validator.js';
import { PENDING_ORDER_UNAVAILABLE, resolvePendingOrderQuery } from './pendingOrderPort.js';

/**
 * Servicio de productos del Incremento 3. No expone HTTP: la capa de rutas se
 * agregará en el incremento siguiente. Todas las mutaciones ocurren dentro de
 * `withTransaction` con traducción acotada de WriteConflict (ADR-032/033).
 */
const TRANSACTION_OPTIONS = { translateWriteConflict: true };

const COMPARABLE_FIELDS = [
  'name',
  'description',
  'barcodeNormalized',
  'categoryId',
  'suppliers',
  'primarySupplier',
  'pricingMode',
  'costPriceCents',
  'profitPercentage',
  'salePriceCents',
  'minStock'
];

/**
 * Construye un error 409 con detalles por campo para conflictos de escritura.
 * @param {string} message Mensaje general del conflicto.
 * @param {Array} details Detalles por campo.
 * @returns {HttpError} Error listo para lanzar.
 */
function conflictWithDetails(message, details) {
  return new HttpError(409, 'CONFLICT', message, details);
}

/**
 * Construye un error 404 con detalles cuando una referencia no existe.
 * @param {string} message Mensaje general.
 * @param {Array} details Detalles por campo.
 * @returns {HttpError} Error listo para lanzar.
 */
function notFoundWithDetails(message, details) {
  return new HttpError(404, 'NOT_FOUND', message, details);
}

/**
 * Normaliza identificadores y referencias a cadena, dejando `null` como ausencia.
 * @param {*} value Valor a convertir.
 * @returns {string|null} Cadena del valor o `null` si era nulo o indefinido.
 */
function asId(value) {
  return value === null || value === undefined ? null : String(value);
}

/**
 * Convierte un documento de Mongoose en un objeto plano sin métodos.
 * @param {object|null|undefined} document Documento a convertir.
 * @returns {object|null|undefined} Copia plana, o el valor original si era falsy.
 */
function asPlain(document) {
  if (!document) {
    return document;
  }
  if (typeof document.toObject === 'function') {
    return document.toObject();
  }
  return { ...document };
}

/**
 * Produce la representación pública de un producto usando `toJSON` si está disponible.
 * @param {object|null|undefined} document Documento a exponer.
 * @returns {object|null|undefined} Objeto apto para la respuesta de la API.
 */
function toPublic(document) {
  if (document && typeof document.toJSON === 'function') {
    return document.toJSON();
  }
  return asPlain(document);
}

/**
 * Vincula una sesión de transacción a una consulta cuando el objeto lo permite.
 * @param {object} query Consulta de Mongoose.
 * @param {object|null} session Sesión externa, si existe.
 * @returns {object} Consulta con la sesión aplicada o la consulta original.
 */
function applySession(query, session) {
  if (session && query && typeof query.session === 'function') {
    return query.session(session);
  }
  return query;
}

/**
 * Busca un documento por identificador usando la sesión de transacción si se da.
 * @param {object} Model Modelo de Mongoose sobre el que se consulta.
 * @param {string} id Identificador del documento.
 * @param {object|null} session Sesión de la transacción, si existe.
 * @returns {Promise<object|null>} Documento encontrado o `null`.
 */
async function findById(Model, id, session) {
  return await applySession(Model.findById(id), session);
}

/**
 * Valida el identificador de producto y reúne los errores de formato.
 * @param {*} id Identificador a comprobar.
 * @returns {string} Identificador normalizado.
 * @throws {HttpError} Si el formato no es válido.
 */
function assertProductId(id) {
  const details = [];
  const productId = validateObjectId(id, 'id', details);
  if (details.length > 0) {
    throw validationError(details);
  }
  return productId;
}

/**
 * Normaliza y valida un barcode recibido como parámetro de consulta.
 * @param {*} code Valor crudo del barcode.
 * @returns {string} Barcode normalizado.
 * @throws {HttpError} Si no cumple la longitud o los caracteres permitidos.
 */
function assertBarcodeParam(code) {
  const normalized = normalizeBarcode(code);
  if (!isValidBarcode(normalized)) {
    throw validationError([
      fieldError('barcode', 'El barcode debe tener 1..64 caracteres A-Z, 0-9, guion o guion bajo')
    ]);
  }
  return normalized;
}

/**
 * Filtro común de listado y búsqueda: todos los criterios se combinan con AND.
 * @param {{categoryId?: string, supplierId?: string, isActive?: boolean, q?: string, barcode?: string}} [options] Criterios opcionales.
 * @returns {object} Filtro de MongoDB armado solo con los criterios presentes.
 */
export function buildProductFilter({ categoryId, supplierId, isActive, q, barcode } = {}) {
  const filter = {};
  if (categoryId !== undefined) {
    filter.categoryId = categoryId;
  }
  if (supplierId !== undefined) {
    filter.suppliers = supplierId;
  }
  if (isActive !== undefined) {
    filter.isActive = isActive;
  }
  if (q !== undefined) {
    filter.name = { $regex: escapeRegex(q), $options: 'i' };
  }
  if (barcode !== undefined) {
    // IMPORTANTE: la búsqueda por barcode usa un prefijo anclado sobre la clave
    // derivada; así MongoDB puede apoyarse en el índice parcial de ADR-037.
    filter.barcodeNormalized = { $regex: `^${escapeRegex(barcode)}` };
  }
  return filter;
}

/**
 * Comprueba que la versión recibida sea la vigente antes de escribir.
 * Compara versiones numéricas por igualdad y las ObjectId como cadenas.
 * @param {object} product Producto persistido cuyo `version` se valida.
 * @param {number|string} expectedVersion Versión enviada por el cliente.
 * @returns {void} No devuelve valor cuando la versión coincide.
 * @throws {HttpError} Si la versión no coincide con la del producto.
 */
function assertExpectedVersion(product, expectedVersion) {
  const current = product.version;
  const matches = typeof current === 'number'
    ? current === expectedVersion
    : asId(current) === asId(expectedVersion);

  if (!matches) {
    throw conflictWithDetails('La versión indicada no coincide', [
      fieldError('expectedVersion', 'La versión indicada no coincide con la versión vigente')
    ]);
  }
}

/**
 * Da un valor comparable según el campo: ordena proveedores y convierte
 * las referencias de categoría y proveedor principal a cadena.
 * @param {*} value Valor del campo a normalizar.
 * @param {string} field Nombre del campo.
 * @returns {*} Valor apto para comparar por igualdad.
 */
function comparable(value, field) {
  if (field === 'suppliers') {
    return (value ?? []).map(asId).sort().join('|');
  }
  if (field === 'categoryId' || field === 'primarySupplier') {
    return asId(value);
  }
  return value;
}

/**
 * Detecta si alguno de los campos comparables difiere entre dos estados.
 * @param {object} current Estado persistido del producto.
 * @param {object} desired Estado resultante de aplicar los cambios.
 * @returns {boolean} `true` cuando existe al menos un cambio efectivo.
 */
function hasEffectiveChange(current, desired) {
  return COMPARABLE_FIELDS.some(
    (field) => comparable(current[field], field) !== comparable(desired[field], field)
  );
}

/**
 * Verifica que el proveedor principal pertenezca a la lista de proveedores.
 * Acumula los problemas en `details` en lugar de lanzarlos directamente.
 * @param {Array} suppliers Proveedores del producto.
 * @param {*} primary Proveedor principal propuesto.
 * @param {Array} details Arreglo donde se agregan los errores de validación.
 * @returns {void} No devuelve valor; informa los problemas en `details`.
 */
function assertPrimaryCoherence(suppliers, primary, details) {
  const ids = (suppliers ?? []).map(asId);
  if (ids.length === 0) {
    if (primary !== null && primary !== undefined) {
      details.push(fieldError('primarySupplier', 'Debe ser null cuando no hay proveedores'));
    }
    return;
  }

  if (primary === null || primary === undefined || !ids.includes(asId(primary))) {
    details.push(fieldError('primarySupplier', 'El proveedor principal debe pertenecer a suppliers'));
  }
}

/**
 * Traduce la violación del índice único de barcode a un conflicto por el código.
 * Los errores de otros índices se propagan sin modificar.
 * @param {object} error Error capturado al escribir el producto.
 * @returns {never} No devuelve valor: siempre termina lanzando.
 * @throws {HttpError} El error original o un 409 por barcode duplicado.
 */
function translateBarcodeDuplicate(error) {
  if (error?.code !== 11000) {
    throw error;
  }

  const keyPattern = error.keyPattern ?? {};
  const keyValue = error.keyValue ?? {};
  const message = typeof error.message === 'string' ? error.message : '';
  const isBarcodeIndex =
    Object.prototype.hasOwnProperty.call(keyPattern, 'barcodeNormalized') ||
    Object.prototype.hasOwnProperty.call(keyValue, 'barcodeNormalized') ||
    message.includes('barcodeNormalized');

  if (!isBarcodeIndex) {
    throw error;
  }

  throw conflictWithDetails('El barcode ya está registrado', [
    fieldError('barcode', 'El barcode ya está registrado')
  ]);
}

/**
 * Arma el update que guarda los campos cambiados, fija `updatedAt` y
 * aumenta la versión; la revisión de precio se incrementa solo cuando corresponde.
 * @param {object} fields Campos efectivos a persistir.
 * @param {{incrementPriceRevision?: boolean}} [options] Indica si debe subir la revisión de precio.
 * @returns {{$set: object, $inc: object}} Documento de actualización para MongoDB.
 */
function buildVersionedUpdate(fields, { incrementPriceRevision = false } = {}) {
  // `updatedAt` se fija explícitamente; las escrituras usan `timestamps: false`
  // para que Mongoose no lo reemplace por un Date distinto al ejecutar la query.
  // IMPORTANTE: la revisión de precio se incrementa en el mismo `$inc` que la
  // versión; así el cambio queda registrado sin una lectura adicional.
  return {
    $set: { ...fields, updatedAt: new Date() },
    $inc: {
      version: 1,
      ...(incrementPriceRevision ? { priceRevision: 1 } : {})
    }
  };
}

/**
 * Construye el filtro de actualización optimista sobre `_id` y `version`.
 * D1: el $or conserva los documentos legacy sin `priceRevision` persistido.
 * `$lt` por sí solo los excluiría; `$inc` sobre el campo ausente lo inicializa
 * en 1 en el primer cambio efectivo, sin backfill obligatorio.
 * @param {string} productId Identificador del producto a actualizar.
 * @param {number|string} expectedVersion Versión que debía tener el documento.
 * @param {boolean} incrementPriceRevision Indica si se permite subir la revisión de precio.
 * @returns {object} Filtro para `updateOne`.
 */
function buildVersionedFilter(productId, expectedVersion, incrementPriceRevision) {
  if (!incrementPriceRevision) {
    return { _id: productId, version: expectedVersion };
  }

  return {
    _id: productId,
    version: expectedVersion,
    $or: [
      { priceRevision: { $exists: false } },
      { priceRevision: { $lt: Number.MAX_SAFE_INTEGER } }
    ]
  };
}

/**
 * D1: segunda barrera antes de escribir; el $lt del filtro es la atómica.
 * Comprueba que la revisión actual sea un entero seguro y que sumarle uno
 * no exceda el rango admitido.
 * @param {object} product Producto persistido con su `priceRevision`.
 * @returns {void} No devuelve valor si se puede incrementar.
 * @throws {HttpError} Si la revisión de precio está agotada.
 */
function assertPriceRevisionCanIncrement(product) {
  const actual = product.priceRevision ?? 0;
  if (!Number.isSafeInteger(actual) || !Number.isSafeInteger(actual + 1)) {
    throw new HttpError(500, 'INTERNAL_ERROR', 'Revisión de precio agotada');
  }
}

/**
 * Verifica que la escritura haya encontrado y modificado el documento esperado.
 * @param {object} result Resultado de `updateOne` de Mongoose.
 * @returns {void} No devuelve valor si la actualización se aplicó.
 * @throws {HttpError} Si no hubo coincidencia o no se modificó el documento.
 */
function assertUpdateApplied(result) {
  if (result && (result.matchedCount === 0 || result.modifiedCount === 0)) {
    throw conflictWithDetails('La versión indicada no coincide', [
      fieldError('expectedVersion', 'La versión indicada no coincide con la versión vigente')
    ]);
  }
}

/**
 * Crea el servicio de productos con los modelos, la conexión y el puerto de
 * pedidos inyectados. Las mutaciones usan transacciones con control optimista
 * por versión y traducción acotada de WriteConflict.
 * @param {{ProductModel: object, CategoryModel: object, SupplierModel: object, connection?: object, hasPendingOrders?: Function}} [options] Dependencias del servicio.
 * @returns {{create: Function, update: Function, setStatus: Function, getById: Function, getByBarcode: Function, list: Function, search: Function, searchByBarcode: Function}} Operaciones expuestas.
 */
export function createProductService({
  ProductModel,
  CategoryModel,
  SupplierModel,
  connection,
  hasPendingOrders
} = {}) {
  const pendingOrderQuery = resolvePendingOrderQuery(hasPendingOrders);

  /**
   * Busca la categoría indicada dentro de la transacción y falla si no existe.
   * @param {string} categoryId Identificador de la categoría.
   * @param {object|null} session Sesión de la transacción.
   * @returns {Promise<object>} Categoría encontrada.
   * @throws {HttpError} Si la categoría no existe.
   */
  async function findCategory(categoryId, session) {
    const category = await findById(CategoryModel, categoryId, session);
    if (!category) {
      throw notFoundWithDetails('Categoría no encontrada', [
        fieldError('categoryId', 'La categoría indicada no existe')
      ]);
    }
    return category;
  }

  /**
   * Comprueba que la categoría exista y no esté desactivada antes de usarla.
   * @param {string} categoryId Identificador de la categoría.
   * @param {object|null} session Sesión de la transacción.
   * @returns {Promise<void>} Resuelve si la categoría está activa.
   * @throws {HttpError} Si la categoría no existe o está inactiva.
   */
  async function assertCategoryActive(categoryId, session) {
    const category = await findCategory(categoryId, session);
    if (category.isActive === false) {
      throw conflictWithDetails('La categoría está inactiva', [
        fieldError('categoryId', 'La categoría indicada está inactiva')
      ]);
    }
  }

  /**
   * Verifica que el proveedor exista y esté activo, señalando el campo que lo referencia.
   * @param {string} supplierId Identificador del proveedor.
   * @param {string} field Nombre del campo del producto que se valida.
   * @param {object|null} session Sesión de la transacción.
   * @returns {Promise<void>} Resuelve si el proveedor es válido.
   * @throws {HttpError} Si el proveedor no existe o está inactivo.
   */
  async function assertSupplierActive(supplierId, field, session) {
    const supplier = await findById(SupplierModel, supplierId, session);
    if (!supplier) {
      throw notFoundWithDetails('Proveedor no encontrado', [
        fieldError(field, 'El proveedor indicado no existe')
      ]);
    }
    if (supplier.isActive === false) {
      throw conflictWithDetails('El proveedor está inactivo', [
        fieldError(field, 'El proveedor indicado está inactivo')
      ]);
    }
  }

  /**
   * Incrementa el contador de control de la categoría dentro de la transacción,
   * respetando el orden de escrituras de ADR-032.
   * @param {string} categoryId Identificador de la categoría a marcar.
   * @param {object|null} session Sesión de la transacción.
   * @returns {Promise<void>} Resuelve cuando se aplicó el incremento.
   */
  async function writeCategoryGuard(categoryId, session) {
    await CategoryModel.updateOne(
      { _id: categoryId },
      { $inc: { guardRevision: 1 } },
      { session, timestamps: false }
    );
  }

  /**
   * Bloquea la desactivación si hay pedidos pendientes o no se puede verificar.
   * Falla en cerrado: cualquier respuesta distinta de `false` impide el cambio.
   * @param {string} productId Identificador del producto.
   * @param {object|null} session Sesión de la transacción.
   * @returns {Promise<void>} Resuelve solo si se confirma que no hay pedidos pendientes.
   * @throws {HttpError} Si hay pedidos pendientes o el puerto no está disponible.
   */
  async function assertNoPendingOrders(productId, session) {
    let result;
    try {
      result = await pendingOrderQuery(productId, { session });
    } catch {
      result = PENDING_ORDER_UNAVAILABLE;
    }

    if (result === true) {
      throw conflictWithDetails('El producto tiene pedidos pendientes', [
        fieldError('isActive', 'No se puede desactivar un producto con pedidos pendientes')
      ]);
    }

    if (result !== false) {
      throw conflictWithDetails('Verificación de pedidos pendientes no disponible', [
        fieldError('isActive', 'Verificación de pedidos pendientes no disponible')
      ]);
    }
  }

  /**
   * Da de alta un producto validado, verificando categoría y proveedores antes
   * de escribir. Dentro de la transacción marca primero la categoría y traduce
   * un barcode duplicado a conflicto.
   * @param {object} data Datos del producto a crear.
   * @returns {Promise<object>} Producto creado en forma pública.
   */
  async function create(data) {
    const payload = validateCreateProduct(data);

    return withTransaction(
      connection,
      async (session) => {
        await assertCategoryActive(payload.categoryId, session);

        for (const supplierId of payload.suppliers) {
          await assertSupplierActive(supplierId, 'suppliers', session);
        }

        // Orden fijo ADR-032: Category antes que Product.
        await writeCategoryGuard(payload.categoryId, session);

        try {
          const product = new ProductModel(payload);
          await product.save({ session });
          return toPublic(product);
        } catch (error) {
          translateBarcodeDuplicate(error);
        }
      },
      TRANSACTION_OPTIONS
    );
  }

  /**
   * Aplica un parche comercial con control de versión y recálculo de precios.
   * Solo persiste campos con cambios efectivos; si cambia el precio final
   * incrementa la revisión y valida las referencias recién asignadas.
   * @param {*} id Identificador del producto.
   * @param {object} patch Cambios del cliente, con `expectedVersion`.
   * @returns {Promise<object>} Producto actualizado en forma pública.
   */
  async function update(id, patch) {
    const productId = assertProductId(id);
    const { expectedVersion, changes } = validateCommercialPatch(patch);

    return withTransaction(
      connection,
      async (session) => {
        const product = await findById(ProductModel, productId, session);
        if (!product) {
          throw notFound('Producto no encontrado');
        }

        assertExpectedVersion(product, expectedVersion);

        const current = asPlain(product);
        const desired = { ...current, ...changes };

        // ADR-037: PATCH omitido conserva la clave; `null` la quita y una cadena
        // válida la agrega/actualiza. El validador ya normalizó el valor público.
        if (Object.prototype.hasOwnProperty.call(changes, 'barcode')) {
          desired.barcodeNormalized = normalizeBarcode(changes.barcode);
        }

        // El validador puro ya implementó ADR-004/035; no se duplica el cálculo.
        Object.assign(desired, validatePricingForUpdate(current, changes));

        if (Object.prototype.hasOwnProperty.call(changes, 'primarySupplier')) {
          const details = [];
          desired.primarySupplier = normalizePrimarySupplier(
            changes.primarySupplier,
            desired.suppliers,
            details
          );
          if (details.length > 0) {
            throw validationError(details);
          }
        } else {
          const details = [];
          assertPrimaryCoherence(desired.suppliers, desired.primarySupplier, details);
          if (details.length > 0) {
            throw validationError(details);
          }
        }

        if (!hasEffectiveChange(current, desired)) {
          return toPublic(product);
        }

        // IMPORTANTE: solo el precio final en centavos gobierna la revisión técnica (D1).
        // Cambiar costo o porcentaje que redondean al mismo centavo no la incrementa.
        const priceChanged =
          comparable(current.salePriceCents, 'salePriceCents') !==
          comparable(desired.salePriceCents, 'salePriceCents');
        if (priceChanged) {
          assertPriceRevisionCanIncrement(current);
        }

        const effectiveFields = {};
        for (const field of COMPARABLE_FIELDS) {
          if (comparable(current[field], field) !== comparable(desired[field], field)) {
            effectiveFields[field] = desired[field];
          }
        }

        // ADR-030/037: la clave derivada ya se comparó y se escribió como campo
        // comparable; el valor público (string normalizado o `null`) también
        // debe persistir para que agregar y quitar el código sean atómicos.
        if (Object.prototype.hasOwnProperty.call(changes, 'barcode')) {
          effectiveFields.barcode = changes.barcode;
        }

        // ADR-031/032: reenviar la categoría persistida no es una asignación
        // nueva; solo una reasignación efectiva valida estado y escribe control.
        const categoryReassigned =
          comparable(current.categoryId, 'categoryId') !== comparable(desired.categoryId, 'categoryId');

        if (categoryReassigned) {
          await assertCategoryActive(desired.categoryId, session);
        }

        const previousSuppliers = new Set((current.suppliers ?? []).map(asId));
        for (const supplierId of desired.suppliers ?? []) {
          if (!previousSuppliers.has(asId(supplierId))) {
            await assertSupplierActive(supplierId, 'suppliers', session);
          }
        }

        const primaryChanged = asId(desired.primarySupplier) !== asId(current.primarySupplier);
        if (
          primaryChanged &&
          desired.primarySupplier !== null &&
          desired.primarySupplier !== undefined
        ) {
          await assertSupplierActive(desired.primarySupplier, 'primarySupplier', session);
        }

        if (categoryReassigned) {
          await writeCategoryGuard(desired.categoryId, session);
        }

        try {
          const result = await ProductModel.updateOne(
            buildVersionedFilter(productId, expectedVersion, priceChanged),
            buildVersionedUpdate(effectiveFields, { incrementPriceRevision: priceChanged }),
            { session, timestamps: false }
          );
          assertUpdateApplied(result);
        } catch (error) {
          translateBarcodeDuplicate(error);
        }

        return toPublic(await findById(ProductModel, productId, session));
      },
      TRANSACTION_OPTIONS
    );
  }

  /**
   * Activa o desactiva un producto validando la versión y las reglas de negocio.
   * Para activar exige categoría activa; para desactivar exige sin pedidos pendientes.
   * @param {*} id Identificador del producto.
   * @param {object} patch Cambios con `expectedVersion` e `isActive`.
   * @returns {Promise<object>} Producto con el estado actualizado.
   */
  async function setStatus(id, patch) {
    const productId = assertProductId(id);
    const { expectedVersion, isActive } = validateStatusPatch(patch);

    return withTransaction(
      connection,
      async (session) => {
        const product = await findById(ProductModel, productId, session);
        if (!product) {
          throw notFound('Producto no encontrado');
        }

        assertExpectedVersion(product, expectedVersion);

        const current = asPlain(product);
        if (current.isActive === isActive) {
          return toPublic(product);
        }

        if (isActive === true) {
          await assertCategoryActive(current.categoryId, session);
          await writeCategoryGuard(current.categoryId, session);
        } else {
          await assertNoPendingOrders(productId, session);
        }

        const result = await ProductModel.updateOne(
          { _id: productId, version: expectedVersion },
          buildVersionedUpdate({ isActive }),
          { session, timestamps: false }
        );
        assertUpdateApplied(result);

        return toPublic(await findById(ProductModel, productId, session));
      },
      TRANSACTION_OPTIONS
    );
  }

  /**
   * Devuelve un producto por su identificador en formato público.
   * @param {*} id Identificador del producto.
   * @returns {Promise<object>} Producto encontrado.
   * @throws {HttpError} Si el id es inválido o el producto no existe.
   */
  async function getById(id) {
    const product = await ProductModel.findById(assertProductId(id));
    if (!product) {
      throw notFound('Producto no encontrado');
    }
    return toPublic(product);
  }

  /**
   * Coincidencia exacta sobre la clave derivada, activos e inactivos (ADR-030).
   * @param {*} code Barcode recibido del cliente.
   * @returns {Promise<object>} Producto con ese barcode normalizado.
   * @throws {HttpError} Si el barcode es inválido o no hay coincidencia.
   */
  async function getByBarcode(code) {
    // IMPORTANTE: se compara `barcodeNormalized`, no el texto original;
    // así un mismo código con distinto formato encuentra al producto.
    const barcodeNormalized = assertBarcodeParam(code);
    const product = await ProductModel.findOne({ barcodeNormalized });
    if (!product) {
      throw notFound('Producto no encontrado');
    }
    return toPublic(product);
  }

  /**
   * Consulta productos con filtros, orden fijo y paginación calculada sobre el total.
   * Evita `skip` inseguros: si la página supera la última, devuelve una lista vacía.
   * @param {object} options Opciones de filtro, página y límite.
   * @returns {Promise<{items: Array, page: number, limit: number, total: number, totalPages: number}>} Página de productos en forma pública.
   */
  async function queryProducts(options) {
    const { page, limit } = options;
    const filter = buildProductFilter(options);
    const sort = { createdAt: -1, _id: -1 };

    // ADR-034: `page` puede ser un entero seguro cuyo producto por `limit`
    // excede el rango seguro de JavaScript/MongoDB. Se resuelve contra el total
    // observado: una página posterior a la última no consulta documentos y no
    // genera un `skip` inseguro. El envelope y el orden no se modifican.
    const total = await ProductModel.countDocuments(filter);
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    if (page > totalPages) {
      return { items: [], page, limit, total, totalPages };
    }

    const skip = Number((BigInt(page) - 1n) * BigInt(limit));
    const documents = await ProductModel.find(filter).sort(sort).skip(skip).limit(limit);

    return {
      items: documents.map(toPublic),
      page,
      limit,
      total,
      totalPages
    };
  }

  /**
   * Expone el listado paginado de productos.
   * @param {object} options Opciones de filtro y paginación.
   * @returns {Promise<object>} Envelope con `items`, `page`, `limit`, `total` y `totalPages`.
   */
  async function list(options) {
    return queryProducts(options);
  }

  /**
   * Expone la búsqueda de productos usando el mismo recorrido que el listado.
   * @param {object} options Criterios de búsqueda y paginación.
   * @returns {Promise<object>} Envelope de resultados.
   */
  async function search(options) {
    return queryProducts(options);
  }

  /**
   * Prefijo parcial sobre la clave derivada, activos e inactivos por omisión.
   * @param {object} options Opciones de consulta con `barcode`.
   * @returns {Promise<object>} Envelope de productos cuyo barcode empieza con el valor dado.
   */
  async function searchByBarcode(options) {
    // IMPORTANTE: el prefijo se aplica a la clave derivada para usar el índice
    // parcial y no excluir los productos inactivos del resultado.
    const barcode = assertBarcodeParam(options?.barcode);
    return queryProducts({ ...options, barcode });
  }

  return {
    create,
    update,
    setStatus,
    getById,
    getByBarcode,
    list,
    search,
    searchByBarcode
  };
}
