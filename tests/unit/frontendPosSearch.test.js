import assert from 'node:assert/strict';
import test from 'node:test';

/**
 * DOM mínimo para ejecutar el POS con node:test, sin dependencias nuevas.
 * Implementa solo lo que usan `el()`, `ui.js` y `pos.js`.
 */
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
    this.value = '';
    this.type = '';
    this.checked = false;
    this.disabled = false;
    this.placeholder = '';
    this.autocomplete = '';
    this.min = '';
    this.step = '';
    this.name = '';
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

  removeChild(child) {
    this.children = this.children.filter((item) => item !== child);
    child.parentNode = null;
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

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  get isConnected() {
    return true;
  }

  remove() {
    this.parentNode?.removeChild(this);
  }

  focus() {
    document.activeElement = this;
  }

  matches(selector) {
    return selector.startsWith('.')
      ? this.className.split(/\s+/).includes(selector.slice(1))
      : this.tagName === selector.toUpperCase();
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
  activeElement: null,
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

const { render: renderPos } = await import('../../frontend/js/pages/pos.js');

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function notFound() {
  return json({ error: { code: 'NOT_FOUND', message: 'Producto no encontrado', details: [] } }, 404);
}

function emptyList() {
  return { items: [], total: 0, page: 1, limit: 20, totalPages: 0 };
}

function product(id, name, barcode, overrides = {}) {
  return {
    id,
    name,
    barcode,
    categoryId: 'category-1',
    pricingMode: 'MANUAL',
    salePriceCents: 1500,
    stock: 5,
    minStock: 1,
    isActive: true,
    ...overrides
  };
}

function stubApi(handlers = {}) {
  const calls = [];
  const search = handlers.search ?? (() => emptyList());
  const list = handlers.list ?? (() => emptyList());
  const barcode = handlers.barcode ?? (() => notFound());
  const preview = handlers.preview ?? (() => ({
    subtotalCents: 3000,
    discount: { amountCents: 0 },
    totalCents: 3000,
    items: [],
    revisionToken: 'revision-de-prueba'
  }));
  const confirm = handlers.confirm ?? (() => ({ id: 'sale-1', saleNumber: 'V-0001' }));
  const ticket = handlers.ticket ?? (() => json({
    error: { code: 'NOT_FOUND', message: 'Ticket no disponible en la prueba', details: [] }
  }, 404));

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input), 'http://frontend.local');
    const pathname = url.pathname.replace(/^\/api/, '');
    calls.push({
      pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      init
    });

    let handler;
    if (pathname === '/products/search') handler = search;
    else if (pathname === '/products') handler = list;
    else if (pathname.startsWith('/products/barcode/')) {
      handler = () => barcode(decodeURIComponent(pathname.slice('/products/barcode/'.length)));
    } else if (pathname === '/sales/preview') handler = preview;
    else if (pathname === '/sales') handler = confirm;
    else if (pathname.startsWith('/sales/') && pathname.endsWith('/ticket')) handler = ticket;
    else {
      throw new Error(`Ruta inesperada en el stub del POS: ${pathname}`);
    }

    const result = await handler(url, calls.at(-1));
    return result instanceof Response ? result : json(result);
  };

  return calls;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function dispatch(node, type, props = {}) {
  const event = {
    type,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...props
  };
  for (const handler of node.listeners[type] ?? []) handler(event);
  return event;
}

function searchInput(view) {
  return view.querySelectorAll('input')[0];
}

function resultsArea(view) {
  return view.querySelectorAll('.pos__results')[0];
}

function resultNodes(view) {
  return resultsArea(view).querySelectorAll('.pos__result');
}

function buttonByLabel(view, label) {
  return view.querySelectorAll('button').find((node) => node.textContent === label);
}

function clearButton(view) {
  return buttonByLabel(view, 'Limpiar');
}

function discountTypeSelect(view) {
  return view.querySelectorAll('select')[0];
}

function discountValueInput(view) {
  return view.querySelectorAll('input')[1];
}

function paymentMethodSelect(view) {
  return view.querySelectorAll('select')[1];
}

function acceptNegativeInput(view) {
  return view.querySelectorAll('input')[2];
}

function cartSnapshot(view) {
  return view.querySelectorAll('.pos__line').map((line) => ({
    text: line.textContent,
    quantity: line.querySelector('.pos__quantity').textContent
  }));
}

function conditionsSnapshot(view) {
  return {
    discountType: discountTypeSelect(view).value,
    discountValue: discountValueInput(view).value,
    paymentMethod: paymentMethodSelect(view).value,
    acceptNegative: acceptNegativeInput(view).checked
  };
}

function configureConditions(view, { discountType, discountValue, paymentMethod } = {}) {
  if (discountType !== undefined) {
    discountTypeSelect(view).value = discountType;
    dispatch(discountTypeSelect(view), 'change');
  }
  if (discountValue !== undefined) {
    discountValueInput(view).value = discountValue;
    dispatch(discountValueInput(view), 'input');
  }
  if (paymentMethod !== undefined) {
    paymentMethodSelect(view).value = paymentMethod;
    dispatch(paymentMethodSelect(view), 'change');
  }
}

async function addFromSearch(view, input, term) {
  await type(input, term);
  const add = resultNodes(view)[0]?.querySelectorAll('button').find((node) => node.textContent === 'Agregar');
  assert.ok(add, `No se encontró «Agregar» para "${term}"`);
  dispatch(add, 'click');
}

async function incrementLine(view, index, times = 1) {
  for (let step = 0; step < times; step += 1) {
    const line = view.querySelectorAll('.pos__line')[index];
    const plus = line.querySelectorAll('button').find((node) => node.textContent === '+');
    assert.ok(plus, `No se encontró «+» en la línea ${index}`);
    dispatch(plus, 'click');
  }
}

async function mount(handlers = {}) {
  document.activeElement = null;
  const calls = stubApi(handlers);
  const view = renderPos();
  await wait(20);
  calls.length = 0;
  return { view, input: searchInput(view), calls };
}

async function type(input, value) {
  input.value = value;
  dispatch(input, 'input');
  await wait(340);
}

test('el input usa el placeholder exacto y la búsqueda por nombre filtra inactivos', async () => {
  const { view, input, calls } = await mount({
    search: () => ({
      items: [
        product('a-1', 'Leche entera', 'LECHE-1'),
        product('a-2', 'Leche vencida', 'LECHE-2', { isActive: false })
      ]
    })
  });

  assert.equal(input.placeholder, 'Buscar por nombre o código de barras');

  await type(input, 'leche');

  const rendered = resultsArea(view).textContent;
  assert.match(rendered, /Leche entera/);
  assert.doesNotMatch(rendered, /Leche vencida/);
  assert.equal(resultNodes(view).length, 1);
  assert.deepEqual(
    calls.map((call) => call.pathname).sort(),
    ['/products', '/products/barcode/LECHE', '/products/search']
  );
  const nameCall = calls.find((call) => call.pathname === '/products/search');
  assert.deepEqual(nameCall.query, { q: 'leche', isActive: 'true', limit: '20' });
});

test('ADR-037: el POS muestra "Sin código" y agrega por id aunque no haya barcode', async () => {
  const { view, input, calls } = await mount({
    search: () => ({ items: [product('a-1', 'Banana', null)] })
  });

  await type(input, 'Banana');

  assert.equal(resultNodes(view).length, 1);
  assert.match(resultNodes(view)[0].textContent, /Banana/);
  assert.match(resultNodes(view)[0].textContent, /Sin código/);
  assert.doesNotMatch(resultNodes(view)[0].textContent, /null/);
  // El POS prueba primero coincidencia exacta de código (ADR-030) y luego
  // busqueda por nombre; el producto sin código debe llegar por esta última.
  assert.equal(calls.some((call) => call.pathname === '/products/search'), true);

  const add = resultNodes(view)[0].querySelectorAll('button').find((button) => button.textContent === 'Agregar');
  await dispatch(add, 'click');
  assert.match(view.textContent, /Banana/);
});

test('el código completo encuentra el producto aunque el nombre no coincida', async () => {
  const { view, input, calls } = await mount({
    search: () => emptyList(),
    barcode: () => product('b-1', 'Producto sin nombre buscable', 'BAR-123'),
    list: () => ({
      items: [
        product('b-1', 'Producto sin nombre buscable', 'BAR-123'),
        product('b-2', 'Código inactivo', 'BAR-123-OLD', { isActive: false })
      ]
    })
  });

  await type(input, 'bar-123');

  const rendered = resultsArea(view).textContent;
  assert.match(rendered, /Producto sin nombre buscable/);
  assert.doesNotMatch(rendered, /Código inactivo/);
  assert.equal(resultNodes(view).length, 1);
  assert.ok(calls.some((call) => call.pathname === '/products/barcode/BAR-123'));
  assert.ok(calls.some((call) => call.pathname === '/products/search'));
});

test('un código parcial muestra coincidencias activas y Enter no agrega nada', async () => {
  const { view, input } = await mount({
    search: () => emptyList(),
    barcode: () => notFound(),
    list: () => ({
      items: [
        product('c-1', 'Caja chica', 'BAR-1'),
        product('c-2', 'Caja grande', 'BAR-2'),
        product('c-3', 'Caja dada de baja', 'BAR-3', { isActive: false })
      ]
    })
  });

  await type(input, 'BAR');

  assert.equal(resultNodes(view).length, 2);
  const rendered = resultsArea(view).textContent;
  assert.match(rendered, /Caja chica/);
  assert.match(rendered, /Caja grande/);
  assert.doesNotMatch(rendered, /Caja dada de baja/);

  const event = dispatch(input, 'keydown', { key: 'Enter' });
  await wait(20);

  assert.equal(event.defaultPrevented, true);
  assert.equal(view.querySelectorAll('.pos__line').length, 0);
  assert.match(resultsArea(view).textContent, /No se encontraron productos para "BAR"/);
});

test('sin coincidencias muestra un mensaje claro', async () => {
  const { view, input } = await mount({
    search: () => emptyList(),
    barcode: () => notFound(),
    list: () => emptyList()
  });

  await type(input, 'ZZZ');

  assert.equal(resultNodes(view).length, 0);
  assert.match(resultsArea(view).textContent, /No se encontraron productos para "ZZZ"/);
});

test('Enter con coincidencia exacta agrega una sola vez aunque el evento se repita', async () => {
  const { view, input } = await mount({
    search: () => emptyList(),
    barcode: () => product('d-1', 'Producto escaneado', 'ENTER-1'),
    list: () => emptyList()
  });

  input.value = 'enter-1';
  dispatch(input, 'input');

  const first = dispatch(input, 'keydown', { key: 'Enter' });
  await wait(20);

  assert.equal(first.defaultPrevented, true);
  assert.equal(view.querySelectorAll('.pos__line').length, 1);
  assert.equal(view.querySelectorAll('.pos__quantity')[0].textContent, '1');
  assert.match(resultsArea(view).textContent, /Producto escaneado/);

  dispatch(input, 'keydown', { key: 'Enter', repeat: true });
  dispatch(input, 'keydown', { key: 'Enter' });
  await wait(20);

  assert.equal(view.querySelectorAll('.pos__line').length, 1);
  assert.equal(view.querySelectorAll('.pos__quantity')[0].textContent, '1');
});

test('el debounce evita una consulta por tecla', async () => {
  const { input, calls } = await mount();

  for (const value of ['a', 'ab', 'abc']) {
    input.value = value;
    dispatch(input, 'input');
    await wait(20);
  }
  await wait(340);

  assert.equal(calls.filter((call) => call.pathname === '/products/search').length, 1);
  assert.deepEqual(
    calls.find((call) => call.pathname === '/products/search').query,
    { q: 'abc', isActive: 'true', limit: '20' }
  );
});

test('una respuesta vieja no sobrescribe los resultados de una búsqueda más reciente', async () => {
  let resolveFirst;
  const firstSearch = new Promise((resolve) => { resolveFirst = resolve; });
  let searchCalls = 0;
  const { view, input } = await mount({
    search: () => {
      searchCalls += 1;
      if (searchCalls === 1) return firstSearch;
      return { items: [product('e-2', 'Producto reciente', 'RECIENTE-2')] };
    },
    barcode: () => notFound(),
    list: () => emptyList()
  });

  input.value = 'anterior';
  dispatch(input, 'input');
  await wait(340);
  assert.equal(searchCalls, 1);

  input.value = 'reciente';
  dispatch(input, 'input');
  await wait(340);
  assert.equal(searchCalls, 2);
  assert.match(resultsArea(view).textContent, /Producto reciente/);

  resolveFirst({ items: [product('e-1', 'Producto anterior', 'ANTERIOR-1')] });
  await wait(20);

  assert.match(resultsArea(view).textContent, /Producto reciente/);
  assert.doesNotMatch(resultsArea(view).textContent, /Producto anterior/);
});

test('la acción del buscador se llama «Limpiar» y conserva el estilo ghost', async () => {
  const { view } = await mount();
  const action = clearButton(view);

  assert.ok(action);
  assert.equal(action.textContent, 'Limpiar');
  assert.match(action.className, /(^|\s)btn--ghost(\s|$)/);
  assert.equal(view.querySelectorAll('button').some((node) => node.textContent === 'Recargar'), false);
});

test('«Limpiar» arranca deshabilitado, se habilita al escribir y se deshabilita al limpiar', async () => {
  const { view, input } = await mount();
  const action = clearButton(view);

  assert.equal(action.disabled, true);
  await type(input, 'Leche entera');
  assert.equal(action.disabled, false);

  dispatch(action, 'click');
  assert.equal(action.disabled, true);
  assert.equal(input.value, '');
});

test('«Limpiar» vacía el campo, retira resultados, devuelve el foco y no consulta de nuevo', async () => {
  const { view, input, calls } = await mount({
    search: (url) => ({
      items: url.searchParams.get('q') === 'Leche entera'
        ? [product('clean-1', 'Leche entera', 'L-1')]
        : []
    })
  });

  await type(input, 'Leche entera');
  assert.equal(resultNodes(view).length, 1);

  document.activeElement = document.body;
  const callsBefore = calls.length;
  dispatch(clearButton(view), 'click');

  assert.equal(input.value, '');
  assert.equal(resultNodes(view).length, 0);
  assert.equal(resultsArea(view).textContent, '');
  assert.equal(document.activeElement, input);
  assert.equal(calls.length, callsBefore);

  await wait(340);
  assert.equal(calls.length, callsBefore);
});

test('una respuesta anterior resuelta después de «Limpiar» no dibuja resultados', async () => {
  let resolveFirst;
  const pending = new Promise((resolve) => { resolveFirst = resolve; });
  let searchCalls = 0;
  const { view, input } = await mount({
    search: () => {
      searchCalls += 1;
      return searchCalls === 1
        ? pending
        : { items: [product('recent-1', 'Producto reciente', 'REC-1')] };
    },
    barcode: () => notFound(),
    list: () => emptyList()
  });

  input.value = 'anterior';
  dispatch(input, 'input');
  await wait(340);
  assert.equal(searchCalls, 1);

  dispatch(clearButton(view), 'click');
  resolveFirst({ items: [product('old-1', 'Producto anterior', 'OLD-1')] });
  await wait(20);

  assert.equal(resultNodes(view).length, 0);
  assert.equal(resultsArea(view).textContent, '');
  assert.equal(input.value, '');
});

test('el mismo código puede escanearse de nuevo con Enter justo después de limpiar', async () => {
  const { view, input } = await mount({
    search: () => emptyList(),
    barcode: () => product('scan-1', 'Producto escaneado', 'SCAN-1'),
    list: () => emptyList()
  });

  input.value = 'scan-1';
  dispatch(input, 'input');
  dispatch(input, 'keydown', { key: 'Enter' });
  await wait(20);

  assert.equal(view.querySelectorAll('.pos__line').length, 1);
  assert.equal(view.querySelectorAll('.pos__quantity')[0].textContent, '1');

  dispatch(clearButton(view), 'click');
  input.value = 'scan-1';
  dispatch(input, 'keydown', { key: 'Enter' });
  await wait(20);

  assert.equal(view.querySelectorAll('.pos__line').length, 1);
  assert.equal(view.querySelectorAll('.pos__quantity')[0].textContent, '2');
});

test('«Limpiar» conserva líneas, cantidades, precios, descuento y medio de pago', async () => {
  const { view, input } = await mount({
    search: (url) => ({
      items: url.searchParams.get('q') === 'Aceite 1L'
        ? [product('cart-1', 'Aceite 1L', 'ACE-1', { salePriceCents: 1350 })]
        : [product('cart-2', 'Azucar 1kg', 'AZU-1', { salePriceCents: 890, stock: 8 })]
    })
  });

  await addFromSearch(view, input, 'Aceite 1L');
  await addFromSearch(view, input, 'Azucar 1kg');
  await incrementLine(view, 0, 2);
  configureConditions(view, { discountType: 'fixed', discountValue: '2.50', paymentMethod: 'credit' });

  const cartBefore = cartSnapshot(view);
  const conditionsBefore = conditionsSnapshot(view);
  assert.equal(cartBefore.length, 2);

  dispatch(clearButton(view), 'click');

  assert.deepEqual(cartSnapshot(view), cartBefore);
  assert.deepEqual(conditionsSnapshot(view), conditionsBefore);
  assert.equal(resultNodes(view).length, 0);
});

test('previsualización y confirmación posteriores a «Limpiar» envían el mismo carrito, descuento y medio', async () => {
  const { view, input, calls } = await mount({
    search: (url) => ({
      items: url.searchParams.get('q') === 'Aceite 1L'
        ? [product('sale-1', 'Aceite 1L', 'ACE-1', { salePriceCents: 1350 })]
        : [product('sale-2', 'Azucar 1kg', 'AZU-1', { salePriceCents: 890, stock: 8 })]
    }),
    preview: () => ({
      subtotalCents: 3590,
      discount: { amountCents: 250 },
      totalCents: 3340,
      items: [
        { name: 'Aceite 1L', quantity: 2, subtotalCents: 2700 },
        { name: 'Azucar 1kg', quantity: 1, subtotalCents: 890 }
      ],
      revisionToken: 'revision-de-prueba'
    }),
    confirm: () => ({ id: 'venta-9', saleNumber: 'V-0009' }),
    ticket: () => json({
      error: { code: 'NOT_FOUND', message: 'Ticket no disponible en la prueba', details: [] }
    }, 404)
  });

  await addFromSearch(view, input, 'Aceite 1L');
  await incrementLine(view, 0, 1);
  await addFromSearch(view, input, 'Azucar 1kg');
  configureConditions(view, { discountType: 'fixed', discountValue: '2.50', paymentMethod: 'debit' });

  dispatch(clearButton(view), 'click');
  assert.equal(resultNodes(view).length, 0);

  dispatch(buttonByLabel(view, 'Previsualizar venta'), 'click');
  await wait(20);

  const expectedPayload = {
    items: [
      { productId: 'sale-1', quantity: 2 },
      { productId: 'sale-2', quantity: 1 }
    ],
    discount: { type: 'fixed', value: 250 },
    paymentMethod: 'debit'
  };
  const previewCall = calls.find((call) => call.pathname === '/sales/preview');
  assert.ok(previewCall);
  assert.equal(previewCall.init.method, 'POST');
  assert.deepEqual(JSON.parse(previewCall.init.body), expectedPayload);
  assert.equal(buttonByLabel(view, 'Confirmar venta').disabled, false);

  dispatch(buttonByLabel(view, 'Confirmar venta'), 'click');
  await wait(30);

  const confirmCall = calls.find((call) => call.pathname === '/sales');
  assert.ok(confirmCall);
  assert.deepEqual(JSON.parse(confirmCall.init.body), {
    ...expectedPayload,
    revisionToken: 'revision-de-prueba'
  });
  assert.match(confirmCall.init.headers['Idempotency-Key'], /^sale:/);
  assert.ok(calls.some((call) => call.pathname === '/sales/venta-9/ticket'));
  assert.equal(view.querySelectorAll('.pos__line').length, 0);
});
