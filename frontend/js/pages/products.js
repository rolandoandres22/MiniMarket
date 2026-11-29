import { el } from '../core/dom.js';
import { money, number, dateTime } from '../core/format.js';
import {
  calculateDisplayedPriceCents,
  calculateSalePriceCents,
  centsToPesosInput,
  pesosToCentsExact,
  percentageToCentiseconds
} from '../core/pricing.js';
import { errorMessage } from '../core/api.js';
import { notify, notifyError } from '../core/notifications.js';
import { badge, button, confirmDialog, emptyState, field, modal, pagination, section, selectInput, table } from '../components/ui.js';
import { productService } from '../services/productService.js';
import { categoryService } from '../services/categoryService.js';
import { supplierService } from '../services/supplierService.js';

const FILTER_OPTION_LIMIT = 100;

function optionsFrom(items, labelKey) {
  return items.map((item) => ({ value: item.id, label: item[labelKey] }));
}

/** Recorre todas las páginas de un listado de catálogo usado como opción de filtro. */
async function listAllFilterOptions(service) {
  const items = [];
  let page = 1;
  let totalPages = 1;

  do {
    const data = await service.list({ page, limit: FILTER_OPTION_LIMIT });
    const pageItems = Array.isArray(data?.items) ? data.items : [];
    items.push(...pageItems);
    const reportedPages = Number(data?.totalPages);
    totalPages = Number.isInteger(reportedPages) && reportedPages > 0 ? reportedPages : 1;
    page += 1;
  } while (page <= totalPages);

  return items;
}

/** Repuebla un select conservando su opción vacía y el valor seleccionado. */
function setFilterOptions(select, items, labelKey) {
  const emptyOption = select.querySelectorAll('option')[0];
  const selected = select.value;
  const options = optionsFrom(items, labelKey).map((option) =>
    el('option', {
      value: option.value,
      selected: String(option.value) === String(selected)
    }, option.label)
  );
  select.replaceChildren(emptyOption, ...options);
}

export function render() {
  const filters = {
    q: el('input', { class: 'input', type: 'search', placeholder: 'Buscar producto' }),
    categoryId: selectInput([], '', { placeholder: 'Todas las categorías' }),
    supplierId: selectInput([], '', { placeholder: 'Todos los proveedores' }),
    isActive: selectInput([
      { value: 'true', label: 'Activos' },
      { value: 'false', label: 'Inactivos' }
    ], '', { placeholder: 'Todos los estados' })
  };
  const listArea = el('div', { class: 'list-area' });
  const paging = el('div', {});
  let state = { page: 1, limit: 20, total: 0, totalPages: 1 };

  function currentParams() {
    return {
      page: state.page,
      limit: state.limit,
      q: filters.q.value.trim(),
      categoryId: filters.categoryId.value,
      supplierId: filters.supplierId.value,
      isActive: filters.isActive.value
    };
  }

  async function load() {
    listArea.replaceChildren(el('p', { class: 'muted', text: 'Cargando productos...' }));
    const params = currentParams();
    try {
      const data = params.q
        ? await productService.search(params)
        : await productService.list(params);
      state = { page: data.page, limit: data.limit, total: data.total, totalPages: data.totalPages };
      listArea.replaceChildren(
        data.items?.length
          ? table(
              [
                { label: 'Producto', render: (row) => el('div', {}, el('strong', { text: row.name }), el('small', { class: 'muted', text: row.barcode ?? 'Sin código' })) },
                { label: 'Precio', render: (row) => money(row.salePriceCents) },
                { label: 'Stock', render: (row) => number(row.stock) },
                { label: 'Mínimo', render: (row) => number(row.minStock) },
                { label: 'Estado', render: (row) => badge(row.isActive ? 'Activo' : 'Inactivo', row.isActive ? 'success' : 'warning') },
                { label: 'Versión', render: (row) => number(row.version) },
                {
                  label: 'Acciones',
                  render: (row) => el('div', { class: 'row-actions' },
                    button('Editar', { variant: 'ghost', onClick: () => openForm(row) }),
                    button(row.isActive ? 'Desactivar' : 'Activar', {
                      variant: 'link',
                      onClick: () => toggleStatus(row)
                    })
                  )
                }
              ],
              data.items
            )
          : emptyState('No hay productos que coincidan con los filtros')
      );
      paging.replaceChildren(pagination(state, (page) => { state.page = page; load(); }));
    } catch (error) {
      listArea.replaceChildren(emptyState(errorMessage(error)));
      notifyError(error);
    }
  }

  async function loadFilterOptions() {
    const [categories, suppliers] = await Promise.allSettled([
      listAllFilterOptions(categoryService),
      listAllFilterOptions(supplierService)
    ]);

    if (categories.status === 'fulfilled') {
      setFilterOptions(filters.categoryId, categories.value, 'name');
    } else {
      notifyError(categories.reason);
    }

    if (suppliers.status === 'fulfilled') {
      setFilterOptions(filters.supplierId, suppliers.value, 'businessName');
    } else {
      notifyError(suppliers.reason);
    }
  }

  async function toggleStatus(product) {
    const confirmed = await confirmDialog({
      title: product.isActive ? 'Desactivar producto' : 'Activar producto',
      message: `¿Cambiar el estado de ${product.name}?`,
      confirmLabel: product.isActive ? 'Desactivar' : 'Activar',
      destructive: product.isActive
    });
    if (!confirmed) return;
    try {
      await productService.setStatus(product.id, {
        expectedVersion: product.version,
        isActive: !product.isActive
      });
      notify('Estado actualizado', 'success');
      load();
    } catch (error) {
      notifyError(error);
    }
  }

  async function openForm(product = null) {
    let categories = [];
    let suppliers = [];
    try {
      const [categoryData, supplierData] = await Promise.all([
        categoryService.list({ isActive: true, limit: 100 }),
        supplierService.list({ isActive: true, limit: 100 })
      ]);
      categories = categoryData.items ?? [];
      suppliers = supplierData.items ?? [];
    } catch (error) {
      notifyError(error);
    }

    const name = el('input', { class: 'input', value: product?.name ?? '', maxLength: 150 });
    // ADR-037: código opcional; vacío se envía como null (no se inventa código).
    const barcode = el('input', {
      class: 'input',
      value: product?.barcode ?? '',
      maxLength: 64,
      placeholder: 'Opcional; dejar vacío para no cargar código'
    });
    const description = el('input', { class: 'input', value: product?.description ?? '', maxLength: 500 });
    const categoryId = selectInput(optionsFrom(categories, 'name'), product?.categoryId ?? '');
    const pricingMode = selectInput([
      { value: 'CALCULATED', label: 'Costo + % ganancia' },
      { value: 'MANUAL', label: 'Precio manual' }
    ], product?.pricingMode ?? 'CALCULATED');
    // `selectInput()` agrega un placeholder vacío por defecto; aquí siempre hay
    // una modalidad válida, así que se retira solo de este select.
    const placeholderOption = Array.from(pricingMode.querySelectorAll('option'))
      .find((option) => option.value === '');
    placeholderOption?.remove();
    const costPrice = el('input', {
      class: 'input', type: 'number', min: '0', step: '0.01',
      placeholder: 'Ej.: 10000',
      value: product?.costPriceCents != null ? centsToPesosInput(product.costPriceCents) : ''
    });
    const profit = el('input', {
      class: 'input', type: 'number', min: '0', max: '1000', step: '0.01',
      placeholder: 'Ej.: 30',
      value: product?.profitPercentage ?? ''
    });
    const salePrice = el('input', {
      class: 'input', type: 'number', min: '0', step: '0.01',
      placeholder: pricingMode.value === 'CALCULATED' ? 'Se calcula automáticamente' : 'Ej.: 13000',
      value: product?.salePriceCents != null ? centsToPesosInput(product.salePriceCents) : ''
    });
    const minStock = el('input', { class: 'input', type: 'number', min: '0', step: '1', value: product?.minStock ?? 0 });
    const initialStock = el('input', { class: 'input', type: 'number', min: '0', step: '1', value: 0 });
    const supplierId = selectInput(optionsFrom(suppliers, 'businessName'), product?.primarySupplier ?? '', {
      placeholder: 'Sin proveedor principal'
    });
    const submit = button(product ? 'Guardar cambios' : 'Crear producto', { type: 'submit' });
    const formError = el('p', { class: 'form-error' });

    // Se conserva el precio escrito en MANUAL al alternar modalidades.
    let manualPriceValue = salePrice.value;
    let currentMode = pricingMode.value;

    function updateCalculatedPrice() {
      if (pricingMode.value !== 'CALCULATED') return;
      const cents = calculateDisplayedPriceCents(costPrice.value, profit.value);
      salePrice.value = cents === null ? '' : centsToPesosInput(cents);
    }

    function syncMode() {
      const calculated = pricingMode.value === 'CALCULATED';
      costPrice.parentElement.hidden = false;
      costPrice.required = calculated;
      costPrice.placeholder = calculated ? 'Ej.: 10000' : 'Opcional, Ej.: 10000';

      profit.parentElement.hidden = !calculated;
      profit.required = calculated;

      salePrice.parentElement.hidden = false;
      salePrice.readOnly = calculated;
      salePrice.required = !calculated;
      salePrice.placeholder = calculated ? 'Se calcula automáticamente' : 'Ej.: 13000';

      if (calculated) updateCalculatedPrice();
      else salePrice.value = manualPriceValue;
    }

    function onChangeMode() {
      if (currentMode === 'MANUAL' && pricingMode.value === 'CALCULATED') {
        manualPriceValue = salePrice.value;
      }
      currentMode = pricingMode.value;
      syncMode();
    }

    costPrice.addEventListener('input', updateCalculatedPrice);
    profit.addEventListener('input', updateCalculatedPrice);
    pricingMode.addEventListener('change', onChangeMode);

    const form = el('form', { class: 'form-grid' },
      field('Nombre', name),
      field('Código de barras', barcode),
      field('Categoría', categoryId),
      field('Descripción', description),
      field('Modalidad de precio', pricingMode),
      field('Costo ($)', costPrice),
      field('% ganancia', profit, 'Entre 0 y 1000, con hasta dos decimales'),
      field('Precio de venta ($)', salePrice, 'Se calcula automáticamente'),
      field('Stock mínimo', minStock),
      product ? null : field('Stock inicial', initialStock),
      field('Proveedor principal', supplierId),
      formError,
      submit
    );

    const instance = modal({
      title: product ? `Editar ${product.name}` : 'Nuevo producto',
      content: form,
      actions: []
    });

    syncMode();

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      formError.textContent = '';

      if (!name.value.trim() || !categoryId.value) {
        formError.textContent = 'Nombre y categoría son obligatorios.';
        return;
      }

      const common = {
        name: name.value.trim(),
        barcode: barcode.value.trim() || null,
        categoryId: categoryId.value,
        description: description.value.trim(),
        minStock: Number(minStock.value)
      };

      if (supplierId.value) {
        common.suppliers = [supplierId.value];
        common.primarySupplier = supplierId.value;
      }

      const cost = pesosToCentsExact(costPrice.value);
      const centiseconds = percentageToCentiseconds(profit.value);

      let payload;
      if (pricingMode.value === 'CALCULATED') {
        if (cost === null || centiseconds === null) {
          formError.textContent = 'Ingresá un costo válido y un % ganancia entre 0 y 1000 con hasta dos decimales.';
          return;
        }
        if (calculateSalePriceCents(cost, centiseconds) === null) {
          formError.textContent = 'El precio calculado supera el límite permitido.';
          return;
        }
        // ADR-004: en CALCULATED el servidor calcula; no se envía salePriceCents.
        payload = {
          ...common,
          pricingMode: 'CALCULATED',
          costPriceCents: cost,
          profitPercentage: Number(profit.value)
        };
      } else {
        if (costPrice.value.trim() !== '' && cost === null) {
          formError.textContent = 'Revisá el costo del producto.';
          return;
        }
        const price = pesosToCentsExact(salePrice.value);
        if (price === null) {
          formError.textContent = 'Ingresá un precio de venta válido en pesos argentinos.';
          return;
        }
        // ADR-004: en MANUAL el porcentaje es null y el costo ausente es null, no cero.
        payload = {
          ...common,
          pricingMode: 'MANUAL',
          costPriceCents: cost,
          profitPercentage: null,
          salePriceCents: price
        };
      }

      if (product) {
        payload.expectedVersion = product.version;
      } else {
        payload.stock = Number(initialStock.value);
      }

      submit.disabled = true;
      try {
        if (product) await productService.update(product.id, payload);
        else await productService.create(payload);
        notify(product ? 'Producto actualizado' : 'Producto creado', 'success');
        instance.close();
        load();
      } catch (error) {
        formError.textContent = errorMessage(error);
        notifyError(error);
      } finally {
        submit.disabled = false;
      }
    });

  }

  for (const control of Object.values(filters)) {
    control.addEventListener('change', () => { state.page = 1; load(); });
    if (control.type === 'search') control.addEventListener('input', () => { state.page = 1; load(); });
  }

  const container = section(
    'Productos',
    'Alta, edición, búsqueda y estado del catálogo',
    [button('Nuevo producto', { onClick: () => openForm() })]
  );
  container.append(
    el('div', { class: 'filters' },
      field('Buscar', filters.q),
      field('Categoría', filters.categoryId),
      field('Proveedor', filters.supplierId),
      field('Estado', filters.isActive)
    ),
    listArea,
    paging
  );

  void loadFilterOptions();
  load();
  return container;
}
