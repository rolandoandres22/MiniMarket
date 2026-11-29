import { el } from '../core/dom.js';
import { notify, notifyError } from '../core/notifications.js';
import { button, modal } from './ui.js';
import { salesService } from '../services/salesService.js';

/**
 * Después de confirmar una venta se ofrecen tres opciones. La elección no
 * modifica la venta: solo decide qué hacer con el PDF ya generado.
 */
export async function showTicketDialog(saleId, saleNumber = 'ticket') {
  let response;
  try {
    response = await salesService.ticket(saleId);
  } catch (error) {
    notifyError(error);
    return;
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  let instance;

  function close(revoke = true) {
    instance?.close();
    if (revoke) setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function printTicket() {
    // La ventana se abre dentro del handler del clic para evitar el bloqueo
    // de popups; el navegador exhibe el PDF y ofrece su diálogo de impresión.
    const target = window.open('', '_blank');
    if (!target) {
      notify('El navegador bloqueó la ventana. Permití ventanas emergentes e intentá de nuevo.', 'warning');
      return;
    }
    target.addEventListener('load', () => {
      try {
        target.focus();
        target.print();
      } catch {
        notify('El PDF se abrió en otra pestaña; usá Imprimir del navegador.', 'info');
      }
    }, { once: true });
    target.location.href = url;
  }

  function downloadTicket() {
    const link = el('a', { href: url, download: `ticket-${saleNumber}.pdf` });
    document.body.append(link);
    link.click();
    link.remove();
  }

  instance = modal({
    title: '¿Qué querés hacer con el ticket?',
    content: el(
      'div',
      {},
      el('p', { text: `Venta ${saleNumber} registrada correctamente.` }),
      el('p', { class: 'muted', text: 'Elegí una opción. La venta no se modifica ni se cancela.' })
    ),
    actions: [
      button('Imprimir', { variant: 'primary', onClick: printTicket }),
      button('Descargar PDF', { variant: 'secondary', onClick: downloadTicket }),
      button('No imprimir', { variant: 'ghost', onClick: () => close() })
    ]
  });
}
