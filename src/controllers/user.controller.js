import {
  validateCreateUser,
  validateUpdateUser,
  validateStatusUpdate,
  validatePasswordReset,
  validatePagination
} from '../validators/user.validator.js';

/**
 * Construye los manejadores HTTP de usuarios con el servicio inyectado.
 * Cada manejador valida la request cuando corresponde y responde con el JSON
 * público que devuelve el servicio.
 * @param {object} userService Servicio que gestiona los usuarios.
 * @returns {object} Manejadores listos para registrar en las rutas.
 */
export function createUserController({ userService }) {
  /**
   * Valida el cuerpo, crea el usuario y responde con el usuario creado
   * y estado 201.
   * @param {object} req Request HTTP con `body`.
   * @param {object} res Response HTTP; se completa con `res.status(201).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el usuario creado.
   */
  async function create(req, res) {
    const data = validateCreateUser(req.body);
    const user = await userService.create(data);
    res.status(201).json(user);
  }

  /**
   * Valida paginación y filtros de la query, obtiene los usuarios
   * y los responde con estado 200.
   * @param {object} req Request HTTP con `query` de paginación.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el resultado en JSON.
   */
  async function list(req, res) {
    const pagination = validatePagination(req.query);
    const result = await userService.list(pagination);
    res.status(200).json(result);
  }

  /**
   * Obtiene el usuario indicado en la ruta y lo responde con estado 200.
   * @param {object} req Request HTTP con `params.id`.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el usuario en JSON.
   */
  async function getById(req, res) {
    const user = await userService.getById(req.params.id);
    res.status(200).json(user);
  }

  /**
   * Valida los cambios del body, actualiza el usuario de la ruta
   * y responde con el resultado y estado 200.
   * @param {object} req Request HTTP con `params.id` y `body`.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el usuario actualizado.
   */
  async function update(req, res) {
    const changes = validateUpdateUser(req.body);
    const user = await userService.update(req.params.id, changes);
    res.status(200).json(user);
  }

  /**
   * Valida la nueva contraseña del body, la aplica al usuario de la ruta
   * y responde con el usuario y estado 200.
   * @param {object} req Request HTTP con `params.id` y `body.newPassword`.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el usuario actualizado.
   */
  async function resetPassword(req, res) {
    const { newPassword } = validatePasswordReset(req.body);
    const user = await userService.resetPassword(req.params.id, newPassword);
    res.status(200).json(user);
  }

  // IMPORTANTE: desactivar al usuario revoca todas sus sesiones en el servicio,
  // dentro de la misma transacción. El controlador solo pasa `isActive` y no
  // gestiona tokens: ninguna sesión queda vigente tras la desactivación.
  /**
   * Valida el estado del body, activa o desactiva al usuario de la ruta
   * y responde con el usuario resultante y estado 200.
   * @param {object} req Request HTTP con `params.id` y `body.isActive`.
   * @param {object} res Response HTTP; se completa con `res.status(200).json`.
   * @returns {Promise<void>} Promesa resuelta al enviar el usuario actualizado.
   */
  async function setStatus(req, res) {
    const { isActive } = validateStatusUpdate(req.body);
    const user = await userService.setStatus(req.params.id, isActive);
    res.status(200).json(user);
  }

  return { create, list, getById, update, resetPassword, setStatus };
}
