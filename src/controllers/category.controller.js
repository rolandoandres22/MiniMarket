import {
  validateCreateCategory,
  validateUpdateCategory,
  validateCategoryStatus
} from '../validators/category.validator.js';
import { validateCatalogListing } from '../validators/listing.validator.js';

export function createCategoryController({ categoryService }) {
  async function create(req, res) {
    const data = validateCreateCategory(req.body);
    res.status(201).json(await categoryService.create(data));
  }

  async function list(req, res) {
    const options = validateCatalogListing(req.query);
    res.status(200).json(await categoryService.list(options));
  }

  async function getById(req, res) {
    res.status(200).json(await categoryService.getById(req.params.id));
  }

  async function update(req, res) {
    const changes = validateUpdateCategory(req.body);
    res.status(200).json(await categoryService.update(req.params.id, changes));
  }

  async function setStatus(req, res) {
    const { isActive } = validateCategoryStatus(req.body);
    res.status(200).json(await categoryService.setStatus(req.params.id, isActive));
  }

  return { create, list, getById, update, setStatus };
}
