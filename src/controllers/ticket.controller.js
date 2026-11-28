import { buildTicketContent } from '../utils/ticketContent.js';
import { DEFAULT_TICKET_GEOMETRY } from '../utils/ticketGeometry.js';
import { buildTicketLayout } from '../utils/ticketLayout.js';
import { renderPdf } from '../utils/ticketPdf.js';
import { HttpError, validationError } from '../utils/httpError.js';
import { validateObjectId } from '../validators/product.validator.js';

/**
 * Frontera HTTP del módulo 07 (I4). El controlador es deliberadamente delgado:
 * delega la lectura y autorización al servicio de consulta de 06 y solo arma
 * la respuesta binaria. Todo fallo posterior a la lectura se considera un
 * problema interno del ticket histórico y se convierte en 500 genérico, sin
 * campos, trazas ni mensajes de librería en la respuesta.
 */

const INTERNAL_MESSAGE = 'Error interno del servidor';
const SAFE_FILENAME_PATTERN = /^[A-Za-z0-9._-]+$/u;
const FALLBACK_FILENAME = 'ticket.pdf';

const silentLogger = { error() {} };

function safeInternalError(category, requestId, logger) {
  // Registro deliberadamente acotado: nunca message, details, stack ni valores
  // internos del snapshot. El middleware global solo ve este error genérico.
  logger.error(
    {
      event: 'ticket_generation_failed',
      requestId,
      reason: category,
      status: 500
    },
    'No se pudo generar el ticket'
  );
  return new HttpError(500, 'INTERNAL_ERROR', INTERNAL_MESSAGE);
}

function failureCategory(error) {
  if (error?.name === 'TicketDataIntegrityError') return 'ticket_data_integrity';
  if (error?.name === 'TicketLayoutError') return 'ticket_layout';
  if (error?.status === 400) return 'ticket_projection_invalid';
  if (Number.isInteger(error?.status) && error.status >= 500) return 'ticket_generation_failed';
  return 'ticket_render_unexpected';
}

function toPdfBuffer(bytes) {
  const buffer = Buffer.isBuffer(bytes)
    ? bytes
    : bytes instanceof Uint8Array
      ? Buffer.from(bytes)
      : null;
  if (!buffer || buffer.length < 5 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new TypeError('El generador no devolvió un PDF válido');
  }
  return buffer;
}

function safeFilename(saleNumber) {
  return typeof saleNumber === 'string' && SAFE_FILENAME_PATTERN.test(saleNumber)
    ? `${saleNumber}.pdf`
    : FALLBACK_FILENAME;
}

export function createTicketController({
  saleQueryService,
  geometry = DEFAULT_TICKET_GEOMETRY,
  render = renderPdf,
  logger = silentLogger
} = {}) {
  if (!saleQueryService || typeof saleQueryService.getById !== 'function') {
    throw new TypeError('createTicketController requiere saleQueryService.getById');
  }
  if (typeof render !== 'function') {
    throw new TypeError('createTicketController requiere una función render');
  }

  async function getTicket(req, res) {
    const details = [];
    validateObjectId(req.params.id, 'saleId', details);
    if (details.length > 0) {
      throw validationError(details);
    }

    // Lectura y autorización pertenecen a 06: sus 401/403/404 se propagan
    // intactos. No se consulta Sale dos veces ni se modifica su proyección.
    const sale = await saleQueryService.getById({
      saleId: req.params.id,
      userId: req.user.id,
      role: req.user.role
    });

    try {
      const content = buildTicketContent(sale);
      const layout = buildTicketLayout(content, geometry);
      // Se completa el buffer antes de fijar cabeceras: nunca hay PDF parcial.
      const pdf = toPdfBuffer(await render(layout));
      const filename = safeFilename(content.sale.saleNumber);

      res.status(200);
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Disposition', `inline; filename="${filename}"`);
      res.send(pdf);
    } catch (error) {
      throw safeInternalError(failureCategory(error), req.id, logger);
    }
  }

  return { getTicket };
}
