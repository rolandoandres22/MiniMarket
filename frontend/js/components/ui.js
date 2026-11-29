import { el } from '../core/dom.js';

export function button(label, options = {}) {
  const { onClick, variant = 'primary', type = 'button', disabled = false, ...rest } = options;
  return el(
    'button',
    {
      class: `btn btn--${variant}`,
      type,
      disabled,
      onClick,
      ...rest
    },
    label
  );
}

export function badge(text, tone = 'neutral') {
  return el('span', { class: `badge badge--${tone}`, text });
}

export function card(...children) {
  return el('div', { class: 'card' }, ...children);
}

function assertActionsArray(actions, component) {
  if (!Array.isArray(actions)) {
    throw new TypeError(`${component}: "actions" debe ser un arreglo de nodos`);
  }
}

export function section(title, subtitle, actions = []) {
  assertActionsArray(actions, 'section');
  const header = el(
    'header',
    { class: 'section__header' },
    el('div', {}, el('h2', { text: title }), subtitle ? el('p', { text: subtitle }) : null),
    el('div', { class: 'section__actions' }, ...actions)
  );
  return el('section', { class: 'section' }, header, ...Array.from(arguments).slice(3));
}

export function statCard(label, value, hint = '') {
  return card(
    el('p', { class: 'stat__label', text: label }),
    el('p', { class: 'stat__value', text: value }),
    hint ? el('p', { class: 'stat__hint', text: hint }) : null
  );
}

export function emptyState(message = 'No hay resultados para mostrar') {
  return el('div', { class: 'state state--empty', text: message });
}

export function field(labelText, control, hint = '') {
  return el(
    'label',
    { class: 'field' },
    el('span', { class: 'field__label', text: labelText }),
    control,
    hint ? el('small', { class: 'field__hint', text: hint }) : null
  );
}

export function selectInput(options, selected = '', attrs = {}) {
  const select = el('select', { class: 'input', ...attrs });
  select.append(el('option', { value: '' }, attrs.placeholder ?? 'Seleccionar...'));
  for (const option of options) {
    select.append(
      el(
        'option',
        { value: option.value, selected: String(option.value) === String(selected) },
        option.label
      )
    );
  }
  return select;
}

export function table(columns, rows, emptyMessage = 'No hay registros') {
  const head = el('thead', {}, el('tr', {}, ...columns.map((column) => el('th', { text: column.label }))));
  const body = el('tbody');

  if (rows.length === 0) {
    const colspan = Math.max(1, columns.length);
    body.append(el('tr', {}, el('td', { colspan, class: 'table__empty', text: emptyMessage })));
  } else {
    for (const row of rows) {
      body.append(
        el('tr', {}, ...columns.map((column) => el('td', {}, column.render(row) ?? '—')))
      );
    }
  }

  return el('div', { class: 'table__wrapper' }, el('table', { class: 'table' }, head, body));
}

export function pagination(state, onChange) {
  const { page = 1, totalPages = 1, total = 0 } = state ?? {};
  const wrapper = el('div', { class: 'pagination' });
  wrapper.append(
    button('Anterior', {
      variant: 'ghost',
      disabled: page <= 1,
      onClick: () => onChange(page - 1)
    }),
    el('span', {
      class: 'pagination__info',
      text: `Página ${page} de ${Math.max(1, totalPages)} · ${total} registros`
    }),
    button('Siguiente', {
      variant: 'ghost',
      disabled: page >= totalPages,
      onClick: () => onChange(page + 1)
    })
  );
  return wrapper;
}

/**
 * Modal accesible y sin HTML dinámico. Devuelve un `close()` que puede usarse
 * desde cualquier acción.
 */
export function modal({ title, content, actions = [], size = 'medium' }) {
  assertActionsArray(actions, 'modal');
  const overlay = el('div', { class: 'modal__overlay' });
  const dialog = el(
    'div',
    { class: `modal modal--${size}`, role: 'dialog', attrs: { 'aria-modal': 'true' } },
    el(
      'header',
      { class: 'modal__header' },
      el('h2', { text: title }),
      button('×', { variant: 'icon', attrs: { 'aria-label': 'Cerrar' } })
    ),
    el('div', { class: 'modal__body' }, content),
    el('footer', { class: 'modal__footer' }, ...actions)
  );

  function close() {
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
  }

  function onKeyDown(event) {
    if (event.key === 'Escape') close();
  }

  dialog.querySelector('.modal__header button').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  document.addEventListener('keydown', onKeyDown);
  overlay.append(dialog);
  document.body.append(overlay);

  return { overlay, dialog, close };
}

export function confirmDialog({ title = 'Confirmar', message = '', confirmLabel = 'Confirmar', destructive = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      instance.close();
      resolve(value);
    };

    const instance = modal({
      title,
      content: el('p', { text: message }),
      actions: [
        button('Cancelar', { variant: 'ghost', onClick: () => finish(false) }),
        button(confirmLabel, {
          variant: destructive ? 'danger' : 'primary',
          onClick: () => finish(true)
        })
      ]
    });
  });
}

/** Barra horizontal simple: datos reales, sin librerías de gráficos. */
export function barList(items, valueGetter, labelGetter, formatter = String) {
  const max = Math.max(1, ...items.map((item) => Number(valueGetter(item)) || 0));
  return el(
    'div',
    { class: 'bars' },
    ...items.map((item) => {
      const value = Number(valueGetter(item)) || 0;
      return el(
        'div',
        { class: 'bars__row' },
        el('span', { class: 'bars__label', text: labelGetter(item) }),
        el(
          'div',
          { class: 'bars__track' },
          el('div', { class: 'bars__fill', style: { width: `${(value / max) * 100}%` } })
        ),
        el('span', { class: 'bars__value', text: formatter(value, item) })
      );
    })
  );
}
