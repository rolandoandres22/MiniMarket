import { validateIdempotencyKey } from '../validators/inventory.validator.js';
import { validateSaleListing } from '../validators/saleListing.validator.js';
import { validateSellerDashboard } from '../validators/sellerDashboard.validator.js';
import {
  validateSaleCancellationRequest,
  validateSalePreviewRequest,
  validateSaleRequest
} from '../validators/sale.validator.js';
import { fieldError, validationError } from '../utils/httpError.js';

/**
 * Construye los manejadores HTTP de ventas con los servicios inyectados.
 * Incluye preview, confirmación, consulta, cancelación, listado y panel del
 * vendedor; cada manejador valida la request y responde con un JSON del servicio.
 * @param {object} salePreviewService Servicio que simula la venta sin persistirla.
 * @param {object} saleConfirmationService Servicio que confirma la venta.
 * @param {object} saleCancellationService Servicio de consulta y cancelación de ventas.
 * @param {object} saleListingService Servicio del listado paginado.
 * @param {object} sellerDashboardService Servicio del panel del vendedor.
 * @returns {object} Manejadores listos para registrar en las rutas.
 */
export function createSaleController({
  salePreviewService,
  saleConfirmationService,
  saleCancellationService,
  saleListingService,
  sellerDashboardService
} = {}) {
  /**
   * Valida filtros y paginación de la query, obtiene el listado según la sesión
   * y lo responde con estado 200.
   * @param {object} req Request HTTP con `query` y `user` de la sesión.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el listado en JSON.
   */
  async function list(req, res) {
    const options = validateSaleListing(req.query);
    // ADR-038: el alcance depende solo de la sesión, nunca de la query.
    const viewer = { id: req.user?.id, role: req.user?.role };
    res.status(200).json(await saleListingService.list({ ...options, viewer }));
  }

  /**
   * Rechaza cualquier filtro de query y responde con el panel del vendedor
   * identificado por la sesión, con estado 200.
   * @param {object} req Request HTTP con `query` y `user.id`.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el panel en JSON.
   */
  async function mine(req, res) {
    // ADR-038: primero se rechaza cualquier query; la identidad llega de req.user.
    validateSellerDashboard(req.query);
    const result = await sellerDashboardService.mine({ userId: req.user?.id });
    res.status(200).json(result);
  }

  /**
   * Valida el body de una venta, calcula una simulación sin persistirla
   * y responde con el preview y estado 200.
   * @param {object} req Request HTTP con `body` y `user.id`.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el preview en JSON.
   */
  async function preview(req, res) {
    const data = validateSalePreviewRequest(req.body);
    const result = await salePreviewService.preview({ ...data, userId: req.user.id });
    res.status(200).json(result);
  }

  // IMPORTANTE: la confirmación exige `Idempotency-Key` además de `revisionToken`.
  // La clave viaja al servicio para que reintentar la misma venta no duplique
  // movimientos de stock; el código de respuesta lo decide el servicio.
  /**
   * Valida la cabecera de idempotencia, el body y el `revisionToken`; confirma
   * la venta y responde con el estado y el cuerpo que indicó el servicio.
   * @param {object} req Request HTTP con `Idempotency-Key`, `body` y `user.id`.
   * @param {object} res Response HTTP; se completa con `res.status(result.status).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar la respuesta del servicio.
   * @throws {Error} Si el body no incluye `revisionToken`.
   */
  async function confirm(req, res) {
    const idempotencyKey = validateIdempotencyKey(req.get('Idempotency-Key'));
    const data = validateSaleRequest(req.body);
    if (!data.revisionToken) {
      throw validationError([fieldError('revisionToken', 'El revisionToken es obligatorio')]);
    }
    const result = await saleConfirmationService.confirm({
      dto: data,
      idempotencyKey,
      userId: req.user.id
    });
    res.status(result.status).json(result.body);
  }

  /**
   * Pide al servicio el detalle de la venta de la ruta aplicando permisos de la
   * sesión y responde con la venta y estado 200.
   * @param {object} req Request HTTP con `params.id`, `user.id` y `user.role`.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar la venta en JSON.
   */
  async function getById(req, res) {
    const sale = await saleCancellationService.getById({
      saleId: req.params.id,
      userId: req.user.id,
      role: req.user.role
    });
    res.status(200).json(sale);
  }

  // IMPORTANTE: la cancelación envía `req.id` como requestId de auditoría y el
  // servicio verifica permisos con userId/role. La reversión de stock ocurre en
  // el servicio, dentro de la operación atómica, no en este controlador.
  /**
   * Valida el motivo del body, cancela la venta de la ruta y responde con la
   * venta cancelada y estado 200.
   * @param {object} req Request HTTP con `params.id`, `body`, `user`, `id` y `role`.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar la venta cancelada.
   */
  async function cancel(req, res) {
    const { reason } = validateSaleCancellationRequest(req.body);
    const sale = await saleCancellationService.cancel({
      saleId: req.params.id,
      reason,
      userId: req.user.id,
      role: req.user.role,
      requestId: req.id
    });
    res.status(200).json(sale);
  }

  return { list, mine, preview, confirm, getById, cancel };
}
