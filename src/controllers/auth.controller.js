import {
  validateLogin,
  validateProfileUpdate,
  validatePasswordChange
} from '../validators/user.validator.js';

const SESSION_COOKIE = 'minimarket_session';
const CSRF_COOKIE = 'XSRF-TOKEN';
const COOKIE_MAX_AGE = 8 * 60 * 60 * 1000;

/**
 * Define los atributos de las cookies de sesión y CSRF según el entorno.
 * La de sesión queda HTTPOnly y restringida a `/api`; la de CSRF queda legible
 * por el cliente para que pueda devolver su valor al hacer mutaciones.
 * @param {string} nodeEnv entorno de ejecución; en producción activa `secure`.
 * @param {string} csrfCookieDomain dominio opcional de la cookie CSRF.
 * @returns {{ session: Object, csrf: Object }} opciones listas para escribir las cookies.
 */
function cookieOptions({ nodeEnv, csrfCookieDomain }) {
  const secure = nodeEnv === 'production';

  return {
    session: {
      httpOnly: true,
      path: '/api',
      sameSite: 'lax',
      secure,
      maxAge: COOKIE_MAX_AGE
    },
    csrf: {
      httpOnly: false,
      path: '/',
      sameSite: 'lax',
      secure,
      maxAge: COOKIE_MAX_AGE,
      ...(csrfCookieDomain ? { domain: csrfCookieDomain } : {})
    }
  };
}

/**
 * Prepara las opciones para borrar una cookie conservando sus demás atributos.
 * @param {number} maxAge tiempo de vida que se omite al limpiar la cookie.
 * @param {Object} options atributos restantes, como `path` o `sameSite`.
 * @returns {Object} opciones sin `maxAge`, aptas para `clearCookie`.
 */
function clearingOptions({ maxAge, ...options }) {
  return options;
}

/**
 * Construye el controlador de autenticación a partir del servicio y la configuración de cookies.
 * Traduce ingreso, salida, perfil y cambio de contraseña en respuestas JSON,
 * combinando las opciones por defecto con los ajustes recibidos.
 * @param {Object} authService servicio que valida credenciales y administra sesiones.
 * @param {string} [nodeEnv='development'] entorno que decide el atributo `secure`.
 * @param {string} [csrfCookieDomain=''] dominio opcional para la cookie CSRF.
 * @param {Object} [overrides] reemplazos de las opciones de cookies por defecto.
 * @returns {{ login: Function, logout: Function, me: Function, updateMe: Function, changePassword: Function }} manejadores para las rutas de autenticación.
 */
export function createAuthController({
  authService,
  nodeEnv = 'development',
  csrfCookieDomain = '',
  cookieOptions: overrides = {}
}) {
  const defaults = cookieOptions({ nodeEnv, csrfCookieDomain });
  const cookies = {
    session: { ...defaults.session, ...overrides.session },
    csrf: { ...defaults.csrf, ...overrides.csrf }
  };

  /**
   * Valida las credenciales del cuerpo, inicia la sesión y responde con el usuario.
   * Escribe la cookie de sesión y la cookie CSRF junto con el JSON del usuario.
   * @param {Object} req request con las credenciales en `req.body`.
   * @param {Object} res response donde se envían las cookies y el usuario.
   * @returns {Promise<void>} respuesta 200 con los datos del usuario autenticado.
   */
  async function login(req, res) {
    // IMPORTANTE: la sesión va en cookie HTTPOnly y el token CSRF en `XSRF-TOKEN`, legible por JS.
    // El middleware pide devolverlo en `X-CSRF-Token`: SameSite no basta si el navegador
    // adjunta la cookie de sesión automáticamente en las mutaciones.
    const input = validateLogin(req.body);
    const result = await authService.login(input);

    res.cookie(SESSION_COOKIE, result.token, cookies.session);
    res.cookie(CSRF_COOKIE, result.csrfToken, cookies.csrf);
    res.status(200).json(result.user);
  }

  /**
   * Cierra la sesión del JWT recibido y elimina las cookies de autenticación.
   * @param {Object} req request con el `jti` de la sesión en `req.auth`.
   * @param {Object} res response donde se limpian ambas cookies.
   * @returns {Promise<void>} respuesta 200 con un mensaje de sesión cerrada.
   */
  async function logout(req, res) {
    // IMPORTANTE: el servicio revoca la sesión por su `jti`, no solo se borra la cookie.
    // Sin esa revocación, un token copiado seguiría siendo válido hasta su vencimiento.
    await authService.logout(req.auth.jti);

    res.clearCookie(SESSION_COOKIE, clearingOptions(cookies.session));
    res.clearCookie(CSRF_COOKIE, clearingOptions(cookies.csrf));
    res.status(200).json({ message: 'Sesión cerrada' });
  }

  /**
   * Devuelve el perfil del usuario autenticado consultado por su identificador.
   * @param {Object} req request con `req.user.id`.
   * @param {Object} res response que recibe el perfil.
   * @returns {Promise<void>} respuesta 200 con los datos del perfil.
   */
  async function me(req, res) {
    const user = await authService.getProfile(req.user.id);
    res.status(200).json(user);
  }

  /**
   * Valida los cambios enviados para el perfil y actualiza al usuario autenticado.
   * @param {Object} req request con el parche en `req.body` y `req.user.id`.
   * @param {Object} res response con el perfil ya actualizado.
   * @returns {Promise<void>} respuesta 200 con el usuario resultante.
   */
  async function updateMe(req, res) {
    const changes = validateProfileUpdate(req.body);
    const user = await authService.updateProfile(req.user.id, changes);
    res.status(200).json(user);
  }

  /**
   * Cambia la contraseña del usuario autenticado y descarta sus cookies de acceso.
   * @param {Object} req request con la contraseña actual y la nueva en `req.body`.
   * @param {Object} res response donde se limpian las cookies de sesión y CSRF.
   * @returns {Promise<void>} respuesta 200 con un mensaje que pide iniciar sesión nuevamente.
   */
  async function changePassword(req, res) {
    const input = validatePasswordChange(req.body);
    await authService.changePassword(req.user.id, input);

    res.clearCookie(SESSION_COOKIE, clearingOptions(cookies.session));
    res.clearCookie(CSRF_COOKIE, clearingOptions(cookies.csrf));
    res.status(200).json({ message: 'Contraseña actualizada; inicie sesión nuevamente' });
  }

  return { login, logout, me, updateMe, changePassword };
}
