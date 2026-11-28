import {
  validateLowStockReportQuery,
  validateSalesReportQuery,
  validateTopProductsReportQuery
} from '../validators/report.validator.js';

/** Adaptador HTTP delgado: valida `req.query` y delega el cálculo al servicio. */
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

  async function getSalesReport(req, res) {
    const query = validateSalesReportQuery(req.query);
    const report = await reportSalesService.getSalesReport(query);
    res.json(report);
  }

  async function getTopProductsReport(req, res) {
    const query = validateTopProductsReportQuery(req.query);
    const report = await reportTopProductsService.getTopProductsReport(query);
    res.json(report);
  }

  async function getLowStockReport(req, res) {
    const query = validateLowStockReportQuery(req.query);
    const report = await reportLowStockService.getLowStockReport(query);
    res.json(report);
  }

  return { getSalesReport, getTopProductsReport, getLowStockReport };
}
