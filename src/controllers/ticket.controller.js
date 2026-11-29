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

const silentLogger = {
  /**
   * Descarta el evento sin escribirlo en ningún destino, como logger por defecto.
   * @returns {void} No devuelve nada.
   */
  error() {}
};

/**
 * Registra la categoría del fallo sin exponer mensajes ni datos del snapshot
 * y construye el error genérico que verá el middleware global.
 * @param {string} category Categoría acotada obtenida del error original.
 * @param {string} requestId Identificador de la request para correlacionar el log.
 * @param {object} logger Registro estructurado inyectado.
 * @returns {HttpError} Error 500 con mensaje genérico.
 */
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

/**
 * Clasifica un fallo de generación en una categoría acotada, sin propagar
 * mensajes de librerías al cliente.
 * @param {Error} error Error original lanzado al armar el ticket.
 * @returns {string} Categoría estable que se registra en el log.
 */
function failureCategory(error) {
  if (error?.name === 'TicketDataIntegrityError') return 'ticket_data_integrity';
  if (error?.name === 'TicketLayoutError') return 'ticket_layout';
  if (error?.status === 400) return 'ticket_projection_invalid';
  if (Number.isInteger(error?.status) && error.status >= 500) return 'ticket_generation_failed';
  return 'ticket_render_unexpected';
}

/**
 * Convierte la salida del renderizador en un Buffer y comprueba que tenga
 * la cabecera de un PDF antes de enviarlo.
 * @param {Buffer|Uint8Array} bytes Bytes devueltos por el renderizador.
 * @returns {Buffer} Buffer validado con cabecera `%PDF-`.
 * @throws {TypeError} Si la salida no es un buffer ni parece un PDF.
 */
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

/**
 * Construye el nombre de descarga a partir del número de venta, o usa un nombre
 * seguro por defecto si el valor no es apto para una cabecera HTTP.
 * @param {string} saleNumber Número de venta incluido en el ticket.
 * @returns {string} Nombre de archivo terminado en `.pdf`.
 */
function safeFilename(saleNumber) {
  return typeof saleNumber === 'string' && SAFE_FILENAME_PATTERN.test(saleNumber)
    ? `${saleNumber}.pdf`
    : FALLBACK_FILENAME;
}

/**
 * Construye el manejador HTTP que devuelve el ticket de una venta como PDF.
 * Lee la venta con el servicio de consulta, arma contenido y layout, renderiza
 * el buffer y fija las cabeceras antes de enviar la respuesta.
 * @param {object} saleQueryService Servicio de consulta de ventas; requiere `getById`.
 * @param {object} [geometry] Geometría del ticket; por defecto `DEFAULT_TICKET_GEOMETRY`.
 * @param {Function} [render] Renderizador; por defecto `renderPdf`.
 * @param {object} [logger] Registro estructurado; por defecto uno silencioso.
 * @returns {object} Manejador `getTicket` listo para registrar en la ruta.
 * @throws {TypeError} Si falta `saleQueryService.getById` o `render` no es función.
 */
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

  // IMPORTANTE: la propiedad del vendedor se comprueba en el servicio de consulta
  // al pasar userId y role de la sesión; el controlador no filtra por la URL ni
  // relee la venta. Por eso sus 401/403/404 llegan sin modificaciones.
  /**
   * Valida el id de la ruta, obtiene la venta autorizada y responde con el PDF
   * en línea y estado 200; cualquier fallo posterior se convierte en 500 genérico.
   * @param {object} req Request HTTP con `params.id`, `user.id`, `user.role` e `id`.
   * @param {object} res Response HTTP; fija `Content-Type`, `Content-Disposition` y envía el PDF.
   * @returns {Promise<void>} Promesa resuelta al enviar el buffer del ticket.
   * @throws {Error} Si `params.id` no es un ObjectId válido.
   * @throws {HttpError} Si falla la composición o el render del ticket.
   */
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
