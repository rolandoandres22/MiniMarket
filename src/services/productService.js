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

function conflictWithDetails(message, details) {
  return new HttpError(409, 'CONFLICT', message, details);
}

function notFoundWithDetails(message, details) {
  return new HttpError(404, 'NOT_FOUND', message, details);
}

function asId(value) {
  return value === null || value === undefined ? null : String(value);
}

function asPlain(document) {
  if (!document) {
    return document;
  }
  if (typeof document.toObject === 'function') {
    return document.toObject();
  }
  return { ...document };
}

function toPublic(document) {
  if (document && typeof document.toJSON === 'function') {
    return document.toJSON();
  }
  return asPlain(document);
}

function applySession(query, session) {
  if (session && query && typeof query.session === 'function') {
    return query.session(session);
  }
  return query;
}

async function findById(Model, id, session) {
  return await applySession(Model.findById(id), session);
}

function assertProductId(id) {
  const details = [];
  const productId = validateObjectId(id, 'id', details);
  if (details.length > 0) {
    throw validationError(details);
  }
  return productId;
}

function assertBarcodeParam(code) {
  const normalized = normalizeBarcode(code);
  if (!isValidBarcode(normalized)) {
    throw validationError([
      fieldError('barcode', 'El barcode debe tener 1..64 caracteres A-Z, 0-9, guion o guion bajo')
    ]);
  }
  return normalized;
}

/** Filtro común de listado y búsqueda: todos los criterios se combinan con AND. */
export function buildProductFilter({ categoryId, supplierId, isActive, q } = {}) {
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
  return filter;
}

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

function comparable(value, field) {
  if (field === 'suppliers') {
    return (value ?? []).map(asId).sort().join('|');
  }
  if (field === 'categoryId' || field === 'primarySupplier') {
    return asId(value);
  }
  return value;
}

function hasEffectiveChange(current, desired) {
  return COMPARABLE_FIELDS.some(
    (field) => comparable(current[field], field) !== comparable(desired[field], field)
  );
}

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

function buildVersionedUpdate(fields, { incrementPriceRevision = false } = {}) {
  return {
    $set: { ...fields, updatedAt: new Date() },
    $inc: {
      version: 1,
      ...(incrementPriceRevision ? { priceRevision: 1 } : {})
    }
  };
}

/**
 * D1: el $or conserva los documentos legacy sin `priceRevision` persistido.
 * `$lt` por sí solo los excluiría; `$inc` sobre el campo ausente lo inicializa
 * en 1 en el primer cambio efectivo, sin backfill obligatorio.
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

/** D1: segunda barrera antes de escribir; el $lt del filtro es la atómica. */
function assertPriceRevisionCanIncrement(product) {
  const actual = product.priceRevision ?? 0;
  if (!Number.isSafeInteger(actual) || !Number.isSafeInteger(actual + 1)) {
    throw new HttpError(500, 'INTERNAL_ERROR', 'Revisión de precio agotada');
  }
}

function assertUpdateApplied(result) {
  if (result && (result.matchedCount === 0 || result.modifiedCount === 0)) {
    throw conflictWithDetails('La versión indicada no coincide', [
      fieldError('expectedVersion', 'La versión indicada no coincide con la versión vigente')
    ]);
  }
}

export function createProductService({
  ProductModel,
  CategoryModel,
  SupplierModel,
  connection,
  hasPendingOrders
} = {}) {
  const pendingOrderQuery = resolvePendingOrderQuery(hasPendingOrders);

  async function findCategory(categoryId, session) {
    const category = await findById(CategoryModel, categoryId, session);
    if (!category) {
      throw notFoundWithDetails('Categoría no encontrada', [
        fieldError('categoryId', 'La categoría indicada no existe')
      ]);
    }
    return category;
  }

  async function assertCategoryActive(categoryId, session) {
    const category = await findCategory(categoryId, session);
    if (category.isActive === false) {
      throw conflictWithDetails('La categoría está inactiva', [
        fieldError('categoryId', 'La categoría indicada está inactiva')
      ]);
    }
  }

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

  async function writeCategoryGuard(categoryId, session) {
    await CategoryModel.updateOne(
      { _id: categoryId },
      { $inc: { guardRevision: 1 } },
      { session, timestamps: false }
    );
  }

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

        if (Object.prototype.hasOwnProperty.call(changes, 'barcode')) {
          desired.barcodeNormalized = changes.barcode;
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

        // D1: solo el precio final resultante gobierna la revisión técnica.
        // Cambiar costo/porcentaje que redondean al mismo centavo no la toca.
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

        // ADR-030: la clave derivada ya se comparó y se escribió como campo
        // comparable, pero el valor público normalizado también debe persistir.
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
            { session, timestamps: true }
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
          { session, timestamps: true }
        );
        assertUpdateApplied(result);

        return toPublic(await findById(ProductModel, productId, session));
      },
      TRANSACTION_OPTIONS
    );
  }

  async function getById(id) {
    const product = await ProductModel.findById(assertProductId(id));
    if (!product) {
      throw notFound('Producto no encontrado');
    }
    return toPublic(product);
  }

  /** Coincidencia exacta sobre la clave derivada, activos e inactivos (ADR-030). */
  async function getByBarcode(code) {
    const barcodeNormalized = assertBarcodeParam(code);
    const product = await ProductModel.findOne({ barcodeNormalized });
    if (!product) {
      throw notFound('Producto no encontrado');
    }
    return toPublic(product);
  }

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

  async function list(options) {
    return queryProducts(options);
  }

  async function search(options) {
    return queryProducts(options);
  }

  return {
    create,
    update,
    setStatus,
    getById,
    getByBarcode,
    list,
    search
  };
}
