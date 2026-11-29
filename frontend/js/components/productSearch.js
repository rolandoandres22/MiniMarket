import { el } from '../core/dom.js';
import { errorMessage } from '../core/api.js';
import { number } from '../core/format.js';
import { button } from './ui.js';
import { productService } from '../services/productService.js';

const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_LIMIT = 20;
const BARCODE_PATTERN = /^[A-Z0-9_-]{1,64}$/;

function normalizeBarcode(value) {
  return String(value ?? '').trim().normalize('NFKC').toUpperCase();
}

function isBarcodeLike(value) {
  return BARCODE_PATTERN.test(value);
}

function asPage(data) {
  return {
    items: Array.isArray(data?.items) ? data.items : [],
    page: Number(data?.page) || 1,
    totalPages: Number(data?.totalPages) || 0
  };
}

/**
 * Buscador de productos para Stock. Un solo campo consulta nombre, código
 * exacto y prefijo de código en paralelo; cada fuente conserve su propia
 * paginación y «Cargar más» pide solo las páginas que faltan (13/ADR-039).
 */
export function createProductSearch({
  onSelect,
  onClear,
  placeholder = 'Buscar por nombre o código de barras'
} = {}) {
  const input = el('input', {
    class: 'input product-search__input',
    type: 'search',
    placeholder,
    autocomplete: 'off'
  });
  const results = el('div', { class: 'product-search__results' });
  const moreArea = el('div', { class: 'product-search__more' });
  const view = el('div', { class: 'product-search' }, input, results, moreArea);

  let searchId = 0;
  let timer = null;
  let selected = null;
  let sources = [];
  let collected = [];
  let loadingMore = false;

  function renderMessage(text, tone = 'muted') {
    results.replaceChildren(el('p', { class: `product-search__${tone}`, text }));
    moreArea.replaceChildren();
  }

  function collect() {
    const seen = new Set();
    const items = [];
    for (const source of sources) {
      for (const product of source.items) {
        if (!product || product.id === undefined || product.id === null) continue;
        if (seen.has(product.id)) continue;
        seen.add(product.id);
        items.push(product);
      }
    }
    return items;
  }

  function choose(product) {
    selected = product;
    renderResults();
    onSelect?.(product);
  }

  function renderResults() {
    results.replaceChildren(
      ...collected.map((product) =>
        el(
          'button',
          {
            class: `product-search__result${selected?.id === product.id ? ' is-selected' : ''}`,
            type: 'button',
            onClick: () => choose(product)
          },
          el('span', { class: 'product-search__name', text: product.name }),
          el('small', { class: 'product-search__code', text: product.barcode || 'Sin código' }),
          el('span', { class: 'product-search__stock', text: `Stock: ${number(product.stock)}` })
        )
      )
    );

    const pending = sources.some((source) => source.page < source.totalPages);
    moreArea.replaceChildren(
      pending
        ? button('Cargar más', {
            variant: 'secondary',
            disabled: loadingMore,
            onClick: loadMore
          })
        : null
    );
  }

  function buildSources(term) {
    const code = normalizeBarcode(term);
    const barcodeLike = isBarcodeLike(code);
    const built = [];

    // La coincidencia exacta va primero y sus 400/404 no son un error de búsqueda.
    if (barcodeLike) {
      built.push({
        key: 'exact',
        single: true,
        page: 1,
        totalPages: 1,
        items: [],
        fetchPage: async () => {
          try {
            const product = await productService.getByBarcode(code);
            return { items: product ? [product] : [], totalPages: 1 };
          } catch (error) {
            if (error?.status === 400 || error?.status === 404) {
              return { items: [], totalPages: 1 };
            }
            throw error;
          }
        }
      });
    }

    built.push({
      key: 'name',
      single: false,
      page: 1,
      totalPages: 0,
      items: [],
      fetchPage: (page) => productService.search({ q: term, page, limit: SEARCH_LIMIT })
    });

    if (barcodeLike) {
      built.push({
        key: 'barcode',
        single: false,
        page: 1,
        totalPages: 0,
        items: [],
        fetchPage: (page) => productService.searchByBarcode({ barcode: code, page, limit: SEARCH_LIMIT })
      });
    }

    return built;
  }

  async function loadPage(source, page, id) {
    const data = asPage(await source.fetchPage(page));
    if (id !== searchId) return;
    if (source.single) {
      source.items = data.items;
      source.totalPages = data.items.length > 0 ? 1 : 0;
      return;
    }
    source.items.push(...data.items);
    source.page = data.page || page;
    source.totalPages = data.totalPages;
  }

  async function runSearch(term, id) {
    sources = buildSources(term);
    collected = [];
    renderMessage('Buscando...');

    const settled = await Promise.allSettled(sources.map((source) => loadPage(source, 1, id)));
    if (id !== searchId) return;

    const failure = settled.find((result) => result.status === 'rejected');
    if (failure) {
      sources = [];
      collected = [];
      renderMessage(errorMessage(failure.reason), 'error');
      return;
    }

    collected = collect();
    if (collected.length === 0) {
      renderMessage('No se encontraron productos.');
      return;
    }
    renderResults();
  }

  async function loadMore() {
    if (loadingMore) return;
    const pending = sources.filter((source) => !source.single && source.page < source.totalPages);
    if (pending.length === 0) return;

    const id = searchId;
    loadingMore = true;
    moreArea.replaceChildren();
    const settled = await Promise.allSettled(
      pending.map((source) => loadPage(source, source.page + 1, id))
    );
    loadingMore = false;
    if (id !== searchId) return;

    const failure = settled.find((result) => result.status === 'rejected');
    if (failure) {
      sources = [];
      collected = [];
      renderMessage(errorMessage(failure.reason), 'error');
      return;
    }

    collected = collect();
    renderResults();
  }

  input.addEventListener('input', () => {
    const id = ++searchId;
    selected = null;
    onClear?.();
    clearTimeout(timer);

    const term = String(input.value ?? '').trim();
    if (!term) {
      sources = [];
      collected = [];
      renderMessage('Buscá por nombre o código de barras.');
      return;
    }

    renderMessage('Buscando...');
    timer = setTimeout(() => {
      runSearch(term, id);
    }, SEARCH_DEBOUNCE_MS);
  });

  renderMessage('Buscá por nombre o código de barras.');

  return {
    view,
    input,
    results,
    get selected() {
      return selected;
    },
    clear() {
      ++searchId;
      clearTimeout(timer);
      selected = null;
      sources = [];
      collected = [];
      input.value = '';
      renderMessage('Buscá por nombre o código de barras.');
    }
  };
}
