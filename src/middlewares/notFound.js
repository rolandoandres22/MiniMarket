/**
 * Responde 404 con el sobre uniforme de error cuando ninguna ruta previa
 * coincidió con la solicitud. Actúa como cierre de la cadena de rutas.
 * @param {object} req Solicitud de Express (no se usa directamente).
 * @param {object} res Respuesta usada para emitir el 404.
 * @returns {void}
 */
export function notFound(req, res) {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'Recurso no encontrado',
      details: []
    }
  });
}
