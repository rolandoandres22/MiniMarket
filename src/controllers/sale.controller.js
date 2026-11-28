import { validateIdempotencyKey } from '../validators/inventory.validator.js';
import { validateSaleListing } from '../validators/saleListing.validator.js';
import {
  validateSaleCancellationRequest,
  validateSalePreviewRequest,
  validateSaleRequest
} from '../validators/sale.validator.js';
import { fieldError, validationError } from '../utils/httpError.js';

/**
 * Controlador de ventas. I3 expone el preview; I4 agrega la confirmación
 * transaccional con `Idempotency-Key`. I5 agregó detalle y cancelación; D32
 * agrega el listado paginado de solo lectura.
 */
export function createSaleController({
  salePreviewService,
  saleConfirmationService,
  saleCancellationService,
  saleListingService
} = {}) {
  async function list(req, res) {
    const options = validateSaleListing(req.query);
    res.status(200).json(await saleListingService.list(options));
  }

  async function preview(req, res) {
    const data = validateSalePreviewRequest(req.body);
    const result = await salePreviewService.preview({ ...data, userId: req.user.id });
    res.status(200).json(result);
  }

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

  async function getById(req, res) {
    const sale = await saleCancellationService.getById({
      saleId: req.params.id,
      userId: req.user.id,
      role: req.user.role
    });
    res.status(200).json(sale);
  }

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

  return { list, preview, confirm, getById, cancel };
}
