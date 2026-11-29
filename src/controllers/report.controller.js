import {
  validateLowStockReportQuery,
  validateSalesReportQuery,
  validateTopProductsReportQuery
} from '../validators/report.validator.js';

// IMPORTANTE: los tres manejadores son de solo lectura: validan filtros y delegan
// el cálculo sin escribir ventas, stock ni catálogo. No producen cambios, por eso
// no requieren cabecera de idempotencia.
/**
 * Construye los manejadores HTTP de informes con los servicios inyectados.
 * Cada uno valida la query y devuelve como JSON el resultado del servicio.
 * @param {object} reportSalesService Servicio del informe de ventas.
 * @param {object} reportTopProductsService Servicio del informe de productos más vendidos.
 * @param {object} reportLowStockService Servicio del informe de bajo stock.
 * @returns {object} Manejadores listos para registrar en las rutas.
 * @throws {TypeError} Si falta alguno de los tres servicios requeridos.
 */
export function createReportController({
  reportSalesService,
  reportTopProductsService,
  reportLowStockService
} = {}) {
  if (!reportSalesService || !reportTopProductsService || !reportLowStockService) {
    throw new TypeError(
      'createReportController requiere reportSalesService, reportTopProductsService y reportLowStockService'
    );
  }

  /**
   * Valida los filtros de la query, calcula el informe de ventas
   * y lo responde como JSON.
   * @param {object} req Request HTTP con `query` de filtros.
   * @param {object} res Response HTTP; se completa con `res.json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el informe en JSON.
   */
  async function getSalesReport(req, res) {
    const query = validateSalesReportQuery(req.query);
    const report = await reportSalesService.getSalesReport(query);
    res.json(report);
  }

  /**
   * Valida los filtros de la query, calcula el ranking de productos
   * y lo responde como JSON.
   * @param {object} req Request HTTP con `query` de filtros.
   * @param {object} res Response HTTP; se completa con `res.json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el informe en JSON.
   */
  async function getTopProductsReport(req, res) {
    const query = validateTopProductsReportQuery(req.query);
    const report = await reportTopProductsService.getTopProductsReport(query);
    res.json(report);
  }

  /**
   * Valida los filtros de la query, calcula el listado de productos con poco
   * stock y lo responde como JSON.
   * @param {object} req Request HTTP con `query` de filtros.
   * @param {object} res Response HTTP; se completa con `res.json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el informe en JSON.
   */
  async function getLowStockReport(req, res) {
    const query = validateLowStockReportQuery(req.query);
    const report = await reportLowStockService.getLowStockReport(query);
    res.json(report);
  }

  return { getSalesReport, getTopProductsReport, getLowStockReport };
}
