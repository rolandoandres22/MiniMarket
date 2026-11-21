import {
  validateCreateUser,
  validateUpdateUser,
  validateStatusUpdate,
  validatePasswordReset,
  validatePagination
} from '../validators/user.validator.js';

export function createUserController({ userService }) {
  async function create(req, res) {
    const data = validateCreateUser(req.body);
    const user = await userService.create(data);
    res.status(201).json(user);
  }

  async function list(req, res) {
    const pagination = validatePagination(req.query);
    const result = await userService.list(pagination);
    res.status(200).json(result);
  }

  async function getById(req, res) {
    const user = await userService.getById(req.params.id);
    res.status(200).json(user);
  }

  async function update(req, res) {
    const changes = validateUpdateUser(req.body);
    const user = await userService.update(req.params.id, changes);
    res.status(200).json(user);
  }

  async function resetPassword(req, res) {
    const { newPassword } = validatePasswordReset(req.body);
    const user = await userService.resetPassword(req.params.id, newPassword);
    res.status(200).json(user);
  }

  async function setStatus(req, res) {
    const { isActive } = validateStatusUpdate(req.body);
    const user = await userService.setStatus(req.params.id, isActive);
    res.status(200).json(user);
  }

  return { create, list, getById, update, resetPassword, setStatus };
}
