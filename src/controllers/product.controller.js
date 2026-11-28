import {
  validateProductListing,
  validateProductSearch
} from '../validators/productListing.validator.js';

export function createProductController({ productService }) {
  async function create(req, res) {
    res.status(201).json(await productService.create(req.body));
  }

  async function list(req, res) {
    const options = validateProductListing(req.query);
    res.status(200).json(await productService.list(options));
  }

  async function search(req, res) {
    const options = validateProductSearch(req.query);
    res.status(200).json(await productService.search(options));
  }

  async function getByBarcode(req, res) {
    res.status(200).json(await productService.getByBarcode(req.params.code));
  }

  async function getById(req, res) {
    res.status(200).json(await productService.getById(req.params.id));
  }

  async function update(req, res) {
    res.status(200).json(await productService.update(req.params.id, req.body));
  }

  async function setStatus(req, res) {
    res.status(200).json(await productService.setStatus(req.params.id, req.body));
  }

  return { create, list, search, getByBarcode, getById, update, setStatus };
}
