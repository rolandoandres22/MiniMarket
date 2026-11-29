import { el } from '../core/dom.js';
import { button } from '../components/ui.js';
import { navigate } from '../core/router.js';

export function render() {
  return el('div', { class: 'state state--empty' },
    el('h2', { text: 'Página no encontrada' }),
    el('p', { text: 'La ruta solicitada no existe en MiniMarket.' }),
    button('Volver al dashboard', { onClick: () => navigate('/dashboard') })
  );
}
