import {
  validateCreateSupplier,
  validateUpdateSupplier,
  validateSupplierStatus
} from '../validators/supplier.validator.js';
import { validateCatalogListing } from '../validators/listing.validator.js';

export function createSupplierController({ supplierService }) {
  async function create(req, res) {
    const data = validateCreateSupplier(req.body);
    res.status(201).json(await supplierService.create(data));
  }

  async function list(req, res) {
    const options = validateCatalogListing(req.query);
    res.status(200).json(await supplierService.list(options));
  }

  async function getById(req, res) {
    res.status(200).json(await supplierService.getById(req.params.id));
  }

  async function update(req, res) {
    const changes = validateUpdateSupplier(req.body);
    res.status(200).json(await supplierService.update(req.params.id, changes));
  }

  async function setStatus(req, res) {
    const { isActive } = validateSupplierStatus(req.body);
    res.status(200).json(await supplierService.setStatus(req.params.id, isActive));
  }

  return { create, list, getById, update, setStatus };
}
