import assert from 'node:assert/strict';
import test from 'node:test';

import {
  calculatePriceFromPercentage,
  calculateSalePriceCents as backendCalculateSalePriceCents
} from '../../src/utils/productPricing.js';
import {
  calculateDisplayedPriceCents,
  calculateSalePriceCents,
  centsToPesosInput,
  pesosToCentsExact,
  percentageToCentiseconds
} from '../../frontend/js/core/pricing.js';

/** DOM mínimo para ejecutar el formulario de productos con node:test. */
class FakeNode {
  constructor(kind = 'element', tag = '') {
    this.kind = kind;
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.className = '';
    this.attributes = {};
    this.listeners = {};
    this.dataset = {};
    this.style = {};
    this._text = '';
    this._value = '';
    this.hidden = false;
    this.readOnly = false;
    this.required = false;
    this.disabled = false;
    this.checked = false;
    this.selected = false;
  }

  get value() {
    if (this.tagName !== 'SELECT' || this._value !== '') return this._value;
    return this.children.find((option) => option.selected)?.value
      ?? this.children[0]?.value
      ?? '';
  }

  set value(value) {
    this._value = String(value);
  }

  append(...nodes) {
    for (const child of nodes.flat(Infinity)) {
      if (child === null || child === undefined || typeof child === 'boolean') continue;
      const node = child instanceof FakeNode ? child : document.createTextNode(String(child));
      node.parentNode = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }

  get textContent() {
    return this.kind === 'text'
      ? this._text
      : this.children.map((child) => child.textContent).join('');
  }

  set textContent(value) {
    this.children = [];
    if (this.kind === 'text') {
      this._text = String(value);
    } else {
      this.append(document.createTextNode(String(value)));
    }
  }

  addEventListener(type, handler) {
    this.listeners[type] = [...(this.listeners[type] ?? []), handler];
  }

  removeEventListener(type, handler) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((item) => item !== handler);
  }

  async dispatch(type, overrides = {}) {
    const event = {
      target: this,
      preventDefault() {},
      stopPropagation() {},
      ...overrides
    };
    for (const handler of this.listeners[type] ?? []) await handler(event);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  get parentElement() {
    return this.parentNode instanceof FakeNode ? this.parentNode : null;
  }

  get isConnected() {
    return true;
  }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }

  matchesSimple(selector) {
    if (selector.startsWith('.')) {
      return this.className.split(/\s+/).includes(selector.slice(1));
    }
    return this.tagName === selector.toUpperCase();
  }

  matches(selector) {
    const parts = selector.trim().split(/\s+/);
    if (parts.length === 1) return this.matchesSimple(parts[0]);

    let node = this;
    for (let index = parts.length - 1; index >= 0; index -= 1) {
      if (!node?.matchesSimple(parts[index])) return false;
      node = node.parentNode;
    }
    return true;
  }

  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

globalThis.Node = FakeNode;
globalThis.document = {
  cookie: '',
  body: new FakeNode('element', 'body'),
  createElement(tag) {
    return new FakeNode('element', tag);
  },
  createTextNode(text) {
    const node = new FakeNode('text');
    node._text = String(text);
    return node;
  },
  addEventListener() {},
  removeEventListener() {}
};
globalThis.window = {
  location: { hash: '' },
  addEventListener() {},
  removeEventListener() {}
};

const { render: renderProducts } = await import('../../frontend/js/pages/products.js');

const CATEGORY = { id: 'cat-1', name: 'Bebidas' };
const SUPPLIER = { id: 'sup-1', businessName: 'Distribuidora' };
const EDIT_PRODUCT = {
  id: 'p-edit',
  name: 'Café en grano',
  barcode: 'CAFE-1',
  categoryId: CATEGORY.id,
  description: '',
  pricingMode: 'MANUAL',
  costPriceCents: 500000,
  profitPercentage: null,
  salePriceCents: 200000,
  minStock: 2,
  stock: 10,
  version: 3,
  isActive: true,
  primarySupplier: SUPPLIER.id,
  suppliers: [SUPPLIER.id]
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function envelope(items) {
  return { items, total: items.length, page: 1, limit: 20, totalPages: 1 };
}

function stubApi(listItems = []) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const pathname = url.split('?')[0];
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, pathname, method, body });

    if (pathname === '/api/categories') return jsonResponse(envelope([CATEGORY]));
    if (pathname === '/api/suppliers') return jsonResponse(envelope([SUPPLIER]));
    if (pathname === '/api/products') {
      return jsonResponse(method === 'POST'
        ? { id: 'p-new', ...body, version: 1 }
        : envelope(listItems));
    }
    if (pathname === `/api/products/${EDIT_PRODUCT.id}` && method === 'PATCH') {
      return jsonResponse({ ...EDIT_PRODUCT, ...body });
    }
    throw new Error(`Ruta inesperada en el stub de API: ${method} ${pathname}`);
  };
  return calls;
}

async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
}

function resetDom() {
  document.body = new FakeNode('element', 'body');
}

function findByText(selector, text) {
  const node = document.body.querySelectorAll(selector).find((item) => item.textContent.trim() === text);
  assert.ok(node, `No se encontró ${selector} con texto "${text}"`);
  return node;
}

function controlFor(labelText, root = document.body) {
  const label = root.querySelectorAll('.field__label')
    .find((item) => item.textContent === labelText);
  assert.ok(label, `No se encontró la etiqueta "${labelText}"`);
  const control = label.parentNode.querySelectorAll('input')[0]
    ?? label.parentNode.querySelectorAll('select')[0];
  assert.ok(control, `No se encontró el control de "${labelText}"`);
  return control;
}

function selectedLabel(select) {
  return select.querySelectorAll('option').find((option) => option.value === select.value)?.textContent ?? '';
}

function lastForm() {
  const forms = document.body.querySelectorAll('form');
  assert.ok(forms.length > 0, 'No se abrió el formulario de producto');
  return forms[forms.length - 1];
}

function formError(form) {
  return form.querySelectorAll('.form-error')[0];
}

async function openForm({ product = null, listItems = [] } = {}) {
  resetDom();
  const calls = stubApi(listItems);
  const view = renderProducts();
  document.body.append(view);
  await settle();

  findByText('button', product ? 'Editar' : 'Nuevo producto').dispatch('click');
  await settle();

  return {
    calls,
    form: lastForm(),
    mode: controlFor('Modalidad de precio'),
    cost: controlFor('Costo ($)'),
    profit: controlFor('% ganancia'),
    price: controlFor('Precio de venta ($)')
  };
}

function productPayload(calls, method) {
  return calls.find((call) => call.pathname === '/api/products' && call.method === method)?.body;
}

test('Nuevo producto abre con CALCULATED y la opción visible "Costo + % ganancia"', async () => {
  const ui = await openForm();
  const options = ui.mode.querySelectorAll('option');

  assert.deepEqual(options.map((option) => option.value), ['CALCULATED', 'MANUAL']);
  assert.deepEqual(options.map((option) => option.textContent), ['Costo + % ganancia', 'Precio manual']);
  assert.equal(ui.mode.value, 'CALCULATED');
  assert.equal(selectedLabel(ui.mode), 'Costo + % ganancia');
  assert.doesNotMatch(document.body.textContent, /Calculado \(costo \+ utilidad\)/);
});

test('CALCULATED muestra costo y % ganancia obligatorios y precio calculado no editable', async () => {
  const ui = await openForm();

  assert.equal(ui.cost.parentElement.hidden, false);
  assert.equal(ui.cost.required, true);
  assert.equal(ui.profit.parentElement.hidden, false);
  assert.equal(ui.profit.required, true);
  assert.equal(ui.price.parentElement.hidden, false);
  assert.equal(ui.price.readOnly, true);
  assert.equal(ui.price.required, false);
});

test('CALCULATED recalcula en tiempo real con la regla exacta del backend', async () => {
  const ui = await openForm();

  ui.cost.value = '10000';
  await ui.cost.dispatch('input');
  ui.profit.value = '30';
  await ui.profit.dispatch('input');

  assert.equal(ui.price.value, centsToPesosInput(
    calculatePriceFromPercentage(pesosToCentsExact('10000'), 30, [])
  ));
  assert.equal(ui.price.value, '13000.00');

  ui.profit.value = '0.29';
  await ui.profit.dispatch('input');
  assert.equal(ui.price.value, centsToPesosInput(
    calculatePriceFromPercentage(pesosToCentsExact('10000'), 0.29, [])
  ));

  ui.cost.value = '';
  await ui.cost.dispatch('input');
  assert.equal(ui.price.value, '');
});

test('MANUAL muestra costo opcional y precio editable, y oculta % ganancia', async () => {
  const ui = await openForm();

  ui.mode.value = 'MANUAL';
  await ui.mode.dispatch('change');

  assert.equal(ui.cost.parentElement.hidden, false);
  assert.equal(ui.cost.required, false);
  assert.equal(ui.profit.parentElement.hidden, true);
  assert.equal(ui.price.parentElement.hidden, false);
  assert.equal(ui.price.readOnly, false);
  assert.equal(ui.price.required, true);
});

test('MANUAL sin costo crea el producto con costPriceCents null y profitPercentage null', async () => {
  const ui = await openForm();

  controlFor('Nombre', ui.form).value = 'Espuma de afeitar';
  controlFor('Código de barras', ui.form).value = 'GIL-1';
  controlFor('Categoría', ui.form).value = CATEGORY.id;
  ui.cost.value = '';
  ui.mode.value = 'MANUAL';
  await ui.mode.dispatch('change');
  ui.price.value = '13000';
  await ui.price.dispatch('input');

  await ui.form.dispatch('submit');
  await settle();

  const payload = productPayload(ui.calls, 'POST');
  assert.ok(payload, 'No se envió POST /api/products');
  assert.equal(payload.pricingMode, 'MANUAL');
  assert.equal(payload.salePriceCents, 1300000);
  assert.equal(payload.costPriceCents, null);
  assert.equal(payload.profitPercentage, null);
  assert.equal(formError(ui.form).textContent, '');
});

test('El formulario de edición respeta la modalidad guardada y sus valores', async () => {
  const ui = await openForm({ product: EDIT_PRODUCT, listItems: [EDIT_PRODUCT] });

  assert.equal(ui.mode.value, 'MANUAL');
  assert.equal(ui.mode.querySelectorAll('option').length, 2);
  assert.equal(ui.mode.querySelectorAll('option').some((option) => option.value === ''), false);
  assert.equal(ui.profit.parentElement.hidden, true);
  assert.equal(ui.price.readOnly, false);
  assert.equal(ui.price.value, '2000.00');
  assert.equal(ui.cost.value, '5000.00');

  controlFor('Nombre', ui.form).value = EDIT_PRODUCT.name;
  controlFor('Código de barras', ui.form).value = EDIT_PRODUCT.barcode;
  controlFor('Categoría', ui.form).value = CATEGORY.id;
  await ui.form.dispatch('submit');
  await settle();

  const payload = ui.calls.find((call) => call.method === 'PATCH')?.body;
  assert.ok(payload, 'No se envió PATCH /api/products/:id');
  assert.equal(payload.pricingMode, 'MANUAL');
  assert.equal(payload.expectedVersion, 3);
  assert.equal(payload.salePriceCents, 200000);
  assert.equal(payload.profitPercentage, null);
});

test('Alternar modalidades conserva el precio manual y no mezcla campos inválidos', async () => {
  const ui = await openForm();

  ui.mode.value = 'MANUAL';
  await ui.mode.dispatch('change');
  ui.cost.value = '9000';
  await ui.cost.dispatch('input');
  ui.price.value = '15000';
  await ui.price.dispatch('input');

  ui.mode.value = 'CALCULATED';
  await ui.mode.dispatch('change');
  ui.profit.value = '30';
  await ui.profit.dispatch('input');
  assert.equal(ui.price.value, '11700.00');

  ui.mode.value = 'MANUAL';
  await ui.mode.dispatch('change');
  assert.equal(ui.price.value, '15000');
  assert.equal(ui.cost.value, '9000');
  assert.equal(ui.profit.value, '30');
  assert.equal(ui.profit.parentElement.hidden, true);
});

test('CALCULATED envía centavos enteros y porcentaje numérico, sin salePriceCents', async () => {
  const ui = await openForm();

  controlFor('Nombre', ui.form).value = 'Aceite';
  controlFor('Código de barras', ui.form).value = 'ACEITE-1';
  controlFor('Categoría', ui.form).value = CATEGORY.id;
  ui.cost.value = '10000';
  await ui.cost.dispatch('input');
  ui.profit.value = '30';
  await ui.profit.dispatch('input');

  await ui.form.dispatch('submit');
  await settle();

  const payload = productPayload(ui.calls, 'POST');
  assert.ok(payload, 'No se envió POST /api/products');
  assert.equal(payload.pricingMode, 'CALCULATED');
  assert.equal(payload.costPriceCents, 1000000);
  assert.equal(payload.profitPercentage, 30);
  assert.equal(Object.hasOwn(payload, 'salePriceCents'), false);
});

test('ADR-037: el formulario permite crear y editar sin código y envía null', async () => {
  const created = await openForm();
  controlFor('Nombre', created.form).value = 'Banana';
  controlFor('Código de barras', created.form).value = '';
  controlFor('Categoría', created.form).value = CATEGORY.id;
  created.cost.value = '1000';
  await created.cost.dispatch('input');
  created.profit.value = '20';
  await created.profit.dispatch('input');

  await created.form.dispatch('submit');
  await settle();
  const payload = productPayload(created.calls, 'POST');
  assert.ok(payload, 'No se envió POST /api/products');
  assert.equal(payload.barcode, null);
  assert.equal(formError(created.form).textContent, '');

  const edited = await openForm({
    product: { ...EDIT_PRODUCT, barcode: null },
    listItems: [{ ...EDIT_PRODUCT, barcode: null }]
  });
  assert.equal(controlFor('Código de barras', edited.form).value, '');
  controlFor('Nombre', edited.form).value = 'Banana madura';
  await edited.form.dispatch('submit');
  await settle();
  const patch = edited.calls.find((call) => call.method === 'PATCH')?.body;
  assert.ok(patch, 'No se envió PATCH /api/products/:id');
  assert.equal(patch.barcode, null);
  assert.equal(patch.name, 'Banana madura');
});

test('CALCULATED rechaza porcentajes con más de dos decimales con mensaje claro', async () => {
  const ui = await openForm();

  controlFor('Nombre', ui.form).value = 'Aceite';
  controlFor('Código de barras', ui.form).value = 'ACEITE-2';
  controlFor('Categoría', ui.form).value = CATEGORY.id;
  ui.cost.value = '10000';
  await ui.cost.dispatch('input');
  ui.profit.value = '30.001';
  await ui.profit.dispatch('input');

  await ui.form.dispatch('submit');
  await settle();

  assert.equal(productPayload(ui.calls, 'POST'), undefined);
  assert.match(formError(ui.form).textContent, /% ganancia entre 0 y 1000 con hasta dos decimales/);
});

test('La precisión del frontend coincide con el motor del backend en casos límite', () => {
  for (const [costText, percentage] of [
    ['10000', 30],
    ['10', 0.29],
    ['0.01', 50],
    ['0.01', 0],
    ['333', 33.33],
    ['10000', 1000],
    ['9999999.99', 0]
  ]) {
    const costCents = pesosToCentsExact(costText);
    const centiseconds = percentageToCentiseconds(String(percentage));
    const shown = calculateDisplayedPriceCents(costText, String(percentage));
    const backend = calculatePriceFromPercentage(costCents, percentage, []);

    assert.equal(shown, backend, `${costText} @ ${percentage}%`);
    assert.equal(shown, backendCalculateSalePriceCents(costCents, centiseconds));
  }

  assert.equal(pesosToCentsExact(''), null);
  assert.equal(pesosToCentsExact('10.005'), null);
  assert.equal(percentageToCentiseconds('30.001'), null);
  assert.equal(percentageToCentiseconds('1000.01'), null);
  assert.equal(calculateSalePriceCents(1, 100001), null);
});
