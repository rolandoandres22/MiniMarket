import { el } from '../core/dom.js';
import { money, number, pesosToCents } from '../core/format.js';
import { operationKey } from '../core/idempotency.js';
import { errorMessage } from '../core/api.js';
import { notify, notifyError } from '../core/notifications.js';
import { badge, button, card, emptyState, field, section, selectInput } from '../components/ui.js';
import { showTicketDialog } from '../components/ticketDialog.js';
import { productService } from '../services/productService.js';
import { salesService } from '../services/salesService.js';

const PAYMENT_METHODS = [
  { value: 'cash', label: 'Efectivo' },
  { value: 'debit', label: 'Débito' },
  { value: 'credit', label: 'Crédito' },
  { value: 'transfer', label: 'Transferencia' }
];

const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_LIMIT = 20;
const CATALOG_SCAN_LIMIT = 100;
const ENTER_REPEAT_WINDOW_MS = 750;
const BARCODE_PATTERN = /^[A-Z0-9_-]{1,64}$/;

export function render() {
  const cart = new Map();
  let preview = null;
  let previewPayload = null;
  let previewKey = null;
  let submitting = false;
  let searchTimer;
  let searchRequestId = 0;
  let currentQuery = '';
  let currentItems = [];
  let lastEnterScan = { key: '', at: 0 };

  const search = el('input', {
    class: 'input',
    type: 'search',
    placeholder: 'Buscar por nombre o código de barras',
    autocomplete: 'off'
  });
  const results = el('div', { class: 'pos__results' });
  const cartList = el('div', { class: 'pos__cart-list' });
  const totals = el('div', { class: 'pos__totals' });
  const previewArea = el('div', { class: 'pos__preview' });
  const discountType = selectInput([
    { value: 'fixed', label: 'Monto fijo ($)' },
    { value: 'percentage', label: 'Porcentaje (%)' }
  ], 'fixed');
  const discountValue = el('input', { class: 'input', type: 'number', min: '0', step: '0.01', value: '0' });
  const paymentMethod = selectInput(PAYMENT_METHODS, 'cash');
  const acceptNegative = el('input', { type: 'checkbox' });
  const previewButton = button('Previsualizar venta', { variant: 'secondary' });
  const confirmButton = button('Confirmar venta', { variant: 'primary', disabled: true });
  const clearButton = button('Limpiar', { variant: 'ghost', disabled: true, onClick: clearSearch });

  function normalizeBarcode(value) {
    return String(value ?? '').trim().normalize('NFKC').toUpperCase();
  }

  function isBarcodeLike(value) {
    return BARCODE_PATTERN.test(value);
  }

  function barcodeOf(product) {
    return normalizeBarcode(product?.barcode);
  }

  function sellable(product) {
    return Boolean(
      product &&
      product.isActive === true &&
      Number.isFinite(Number(product.salePriceCents))
    );
  }

  function uniqueProducts(products) {
    const byId = new Map();
    for (const product of products) {
      if (!byId.has(product.id)) byId.set(product.id, product);
    }
    return [...byId.values()];
  }

  function addProduct(product) {
    if (!sellable(product)) return;
    const current = cart.get(product.id);
    cart.set(product.id, { product, quantity: (current?.quantity ?? 0) + 1 });
    invalidatePreview('El carrito cambió. Previsualizá nuevamente.');
    renderCart();
  }

  function invalidatePreview(message = '') {
    preview = null;
    previewPayload = null;
    previewKey = null;
    confirmButton.disabled = true;
    if (message) previewArea.replaceChildren(el('p', { class: 'muted', text: message }));
  }

  function renderResults(items, query = currentQuery) {
    currentItems = items;
    results.replaceChildren();
    if (!items.length) {
      results.append(emptyState(query
        ? `No se encontraron productos para "${query}"`
        : 'No hay productos activos para mostrar'));
      return;
    }

    for (const product of items) {
      results.append(
        el(
          'div',
          { class: 'pos__result' },
          el(
            'div',
            {},
            el('strong', { text: product.name }),
            el('small', { class: 'muted', text: `${product.barcode || 'Sin código'} · stock ${number(product.stock)}` })
          ),
          el(
            'div',
            { class: 'pos__result-right' },
            el('span', { class: 'pos__price', text: money(product.salePriceCents) }),
            product.stock <= 0 ? badge('Sin stock', 'warning') : null,
            button('Agregar', { variant: 'ghost', onClick: () => addProduct(product) })
          )
        )
      );
    }
  }

  async function loadProducts(query) {
    const requestId = ++searchRequestId;
    const trimmed = String(query ?? '').trim();
    const barcodeKey = normalizeBarcode(trimmed);
    const barcodeLike = Boolean(trimmed) && isBarcodeLike(barcodeKey);
    currentQuery = trimmed;
    currentItems = [];
    results.replaceChildren(el('p', { class: 'muted', text: 'Buscando...' }));

    try {
      // ADR-034/030: /search busca solo nombre y /barcode/:code es exacto.
      // El listado activo permite completar coincidencias parciales de código
      // sin ampliar el contrato del backend.
      const [nameData, exactProduct, catalogData] = await Promise.all([
        trimmed
          ? productService.search({ q: trimmed, isActive: 'true', limit: SEARCH_LIMIT })
          : productService.list({ isActive: 'true', limit: SEARCH_LIMIT }),
        barcodeLike
          ? productService.getByBarcode(barcodeKey).catch((error) => {
              if (error?.status === 404 || error?.status === 400) return null;
              throw error;
            })
          : Promise.resolve(null),
        barcodeLike
          ? productService.list({ isActive: 'true', limit: CATALOG_SCAN_LIMIT })
              .catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] })
      ]);

      if (requestId !== searchRequestId) return;

      const byName = (nameData.items ?? []).filter(sellable);
      const exact = exactProduct && sellable(exactProduct) ? exactProduct : null;
      const byPartialBarcode = (catalogData.items ?? []).filter(
        (product) => sellable(product) && barcodeOf(product).includes(barcodeKey)
      );
      const items = uniqueProducts([
        ...(exact ? [exact] : []),
        ...byName,
        ...byPartialBarcode
      ]).slice(0, SEARCH_LIMIT);

      renderResults(items, trimmed);
    } catch (error) {
      if (requestId !== searchRequestId) return;
      currentItems = [];
      results.replaceChildren(emptyState(errorMessage(error)));
    }
  }

  async function addByEnter() {
    const raw = String(search.value ?? '').trim();
    if (!raw) return;
    const barcodeKey = normalizeBarcode(raw);
    if (!isBarcodeLike(barcodeKey)) return;

    const now = Date.now();
    if (lastEnterScan.key === barcodeKey && now - lastEnterScan.at < ENTER_REPEAT_WINDOW_MS) return;
    lastEnterScan = { key: barcodeKey, at: now };

    clearTimeout(searchTimer);
    const requestId = ++searchRequestId;
    currentQuery = raw;
    currentItems = [];
    results.replaceChildren(el('p', { class: 'muted', text: 'Buscando...' }));

    try {
      const product = await productService.getByBarcode(barcodeKey);
      if (requestId !== searchRequestId) return;
      if (!sellable(product)) {
        renderResults([], raw);
        return;
      }
      renderResults([product], raw);
      addProduct(product);
    } catch (error) {
      if (requestId !== searchRequestId) return;
      if (error?.status === 404 || error?.status === 400) {
        renderResults([], raw);
        return;
      }
      results.replaceChildren(emptyState(errorMessage(error)));
    }
  }

  function syncClearButton() {
    clearButton.disabled = !String(search.value ?? '').trim();
  }

  function clearSearch() {
    clearTimeout(searchTimer);
    searchRequestId += 1;
    currentQuery = '';
    currentItems = [];
    results.replaceChildren();
    search.value = '';
    lastEnterScan = { key: '', at: 0 };
    syncClearButton();
    search.focus();
  }

  function renderCart() {
    cartList.replaceChildren();
    totals.replaceChildren();

    if (cart.size === 0) {
      cartList.append(emptyState('El carrito está vacío'));
      confirmButton.disabled = true;
      return;
    }

    let subtotal = 0;
    for (const [id, line] of cart.entries()) {
      const lineTotal = line.product.salePriceCents * line.quantity;
      subtotal += lineTotal;
      cartList.append(
        el(
          'div',
          { class: 'pos__line' },
          el(
            'div',
            {},
            el('strong', { text: line.product.name }),
            el('small', { class: 'muted', text: `${money(line.product.salePriceCents)} c/u · stock ${number(line.product.stock)}` })
          ),
          el(
            'div',
            { class: 'pos__line-actions' },
            button('−', { variant: 'icon', attrs: { 'aria-label': 'Quitar una unidad' }, onClick: () => changeQuantity(id, -1) }),
            el('span', { class: 'pos__quantity', text: number(line.quantity) }),
            button('+', { variant: 'icon', attrs: { 'aria-label': 'Agregar una unidad' }, onClick: () => changeQuantity(id, 1) }),
            el('strong', { text: money(lineTotal) }),
            button('Quitar', { variant: 'link', onClick: () => { cart.delete(id); invalidatePreview('El carrito cambió. Previsualizá nuevamente.'); renderCart(); } })
          )
        )
      );
    }

    totals.append(
      el('div', { class: 'pos__total-row' }, el('span', { text: 'Subtotal' }), el('strong', { text: money(subtotal) })),
      el('p', { class: 'muted', text: 'El total final se calcula en el servidor al previsualizar.' })
    );
  }

  function changeQuantity(id, delta) {
    const line = cart.get(id);
    if (!line) return;
    const next = line.quantity + delta;
    if (next <= 0) cart.delete(id);
    else cart.set(id, { ...line, quantity: next });
    invalidatePreview('El carrito cambió. Previsualizá nuevamente.');
    renderCart();
  }

  function buildPayload() {
    const discountCents = discountType.value === 'fixed' ? pesosToCents(discountValue.value) : null;
    const discountPercent = discountType.value === 'percentage' ? Number(discountValue.value) : null;

    return {
      items: [...cart.entries()].map(([productId, line]) => ({
        productId,
        quantity: line.quantity
      })),
      discount: discountType.value === 'fixed'
        ? { type: 'fixed', value: discountCents }
        : { type: 'percentage', value: discountPercent },
      paymentMethod: paymentMethod.value,
      ...(acceptNegative.checked ? { acceptsNegativeStock: true } : {})
    };
  }

  function validatePayload(payload) {
    if (payload.items.length === 0) return 'Agregá al menos un producto.';
    if (payload.items.length > 100) return 'El máximo es 100 productos por venta.';
    if (payload.discount.type === 'fixed' && payload.discount.value === null) return 'El descuento fijo no es válido.';
    if (
      payload.discount.type === 'percentage' &&
      (!Number.isFinite(payload.discount.value) || payload.discount.value < 0 || payload.discount.value > 100)
    ) {
      return 'El porcentaje debe estar entre 0 y 100.';
    }
    return '';
  }

  function renderPreview(data) {
    const children = [
      el('div', { class: 'pos__preview-summary' },
        el('span', { text: 'Subtotal' }), el('strong', { text: money(data.subtotalCents) }),
        el('span', { text: 'Descuento' }), el('strong', { text: money(data.discount.amountCents) }),
        el('span', { text: 'Total' }), el('strong', { class: 'pos__total', text: money(data.totalCents) })
      ),
      ...(data.items ?? []).map((item) =>
        el('p', { class: 'pos__preview-line', text: `${item.name} × ${number(item.quantity)} → ${money(item.subtotalCents)}` })
      )
    ];

    if (data.items?.some((item) => item.requiereAceptacionNegativo)) {
      children.push(el('p', {
        class: acceptNegative.checked ? 'muted' : 'warning-text',
        text: acceptNegative.checked
          ? 'Esta venta deja stock negativo y se confirmará con la aceptación marcada.'
          : 'Esta venta deja stock negativo. Marcá la casilla de aceptación y previsualizá de nuevo.'
      }));
    }

    previewArea.replaceChildren(...children);
  }

  async function doPreview() {
    const payload = buildPayload();
    const validation = validatePayload(payload);
    if (validation) {
      notify(validation, 'warning');
      return;
    }

    previewButton.disabled = true;
    try {
      const data = await salesService.preview(payload);
      preview = data;
      previewPayload = payload;
      // Se genera una sola clave para esta confirmación (evita doble envío).
      previewKey = operationKey('sale');
      confirmButton.disabled = false;
      renderPreview(data);
    } catch (error) {
      invalidatePreview(errorMessage(error));
      notifyError(error);
    } finally {
      previewButton.disabled = false;
    }
  }

  async function doConfirm() {
    if (submitting || !preview || !previewPayload || !previewKey) return;
    submitting = true;
    confirmButton.disabled = true;
    confirmButton.textContent = 'Confirmando...';

    try {
      const sale = await salesService.confirm(
        { ...previewPayload, revisionToken: preview.revisionToken },
        previewKey
      );
      cart.clear();
      invalidatePreview('Ya podés iniciar una nueva venta.');
      renderCart();
      notify(`Venta ${sale.saleNumber} confirmada`, 'success');
      await showTicketDialog(sale.id, sale.saleNumber);
    } catch (error) {
      notifyError(error);
      if (error.status === 409) invalidatePreview('El precio o el stock cambiaron. Previsualizá de nuevo.');
    } finally {
      submitting = false;
      confirmButton.textContent = 'Confirmar venta';
    }
  }

  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchRequestId += 1;
    currentQuery = String(search.value ?? '').trim();
    syncClearButton();
    currentItems = [];
    lastEnterScan = { key: '', at: 0 };
    results.replaceChildren(el('p', { class: 'muted', text: 'Buscando...' }));
    searchTimer = setTimeout(() => loadProducts(search.value.trim()), SEARCH_DEBOUNCE_MS);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (event.repeat) return;
    void addByEnter();
  });
  discountType.addEventListener('change', () => {
    discountValue.step = discountType.value === 'fixed' ? '0.01' : '0.01';
    invalidatePreview('Cambiaron las condiciones. Previsualizá de nuevo.');
  });
  discountValue.addEventListener('input', () => invalidatePreview('Cambiaron las condiciones. Previsualizá de nuevo.'));
  paymentMethod.addEventListener('change', () => invalidatePreview('Cambiaron las condiciones. Previsualizá de nuevo.'));
  acceptNegative.addEventListener('change', () => invalidatePreview('Cambiaron las condiciones. Previsualizá de nuevo.'));
  previewButton.addEventListener('click', doPreview);
  confirmButton.addEventListener('click', doConfirm);

  loadProducts('');
  renderCart();

  return el(
    'div',
    { class: 'pos' },
    section(
      'Buscar productos',
      'Resultados del catálogo activo por nombre o código',
      [clearButton]
    ),
    search,
    results,
    card(
      el('h2', { text: 'Carrito' }),
      cartList,
      totals,
      el('div', { class: 'pos__controls' },
        field('Descuento', discountType),
        field('Valor', discountValue),
        field('Medio de pago', paymentMethod)
      ),
      el('label', { class: 'checkbox' }, acceptNegative, el('span', { text: 'Aceptar saldo de stock negativo' })),
      el('div', { class: 'pos__buttons' }, previewButton, confirmButton),
      previewArea
    )
  );
}
