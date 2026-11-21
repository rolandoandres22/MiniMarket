import {
  validateLogin,
  validateProfileUpdate,
  validatePasswordChange
} from '../validators/user.validator.js';

const SESSION_COOKIE = 'minimarket_session';
const CSRF_COOKIE = 'XSRF-TOKEN';
const COOKIE_MAX_AGE = 8 * 60 * 60 * 1000;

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

function clearingOptions({ maxAge, ...options }) {
  return options;
}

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

  async function login(req, res) {
    const input = validateLogin(req.body);
    const result = await authService.login(input);

    res.cookie(SESSION_COOKIE, result.token, cookies.session);
    res.cookie(CSRF_COOKIE, result.csrfToken, cookies.csrf);
    res.status(200).json(result.user);
  }

  async function logout(req, res) {
    await authService.logout(req.auth.jti);

    res.clearCookie(SESSION_COOKIE, clearingOptions(cookies.session));
    res.clearCookie(CSRF_COOKIE, clearingOptions(cookies.csrf));
    res.status(200).json({ message: 'Sesión cerrada' });
  }

  async function me(req, res) {
    const user = await authService.getProfile(req.user.id);
    res.status(200).json(user);
  }

  async function updateMe(req, res) {
    const changes = validateProfileUpdate(req.body);
    const user = await authService.updateProfile(req.user.id, changes);
    res.status(200).json(user);
  }

  async function changePassword(req, res) {
    const input = validatePasswordChange(req.body);
    await authService.changePassword(req.user.id, input);

    res.clearCookie(SESSION_COOKIE, clearingOptions(cookies.session));
    res.clearCookie(CSRF_COOKIE, clearingOptions(cookies.csrf));
    res.status(200).json({ message: 'Contraseña actualizada; inicie sesión nuevamente' });
  }

  return { login, logout, me, updateMe, changePassword };
}
