const errorResponse = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message', 'details'],
      properties: {
        code: { type: 'string', example: 'NOT_FOUND' },
        message: { type: 'string', example: 'Recurso no encontrado' },
        details: {
          type: 'array',
          items: { type: 'object' },
          default: []
        }
      }
    }
  }
};

const errorContent = {
  'application/json': {
    schema: { $ref: '#/components/schemas/ErrorResponse' }
  }
};

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'MiniMarket API',
    version: '1.0.0',
    description:
      'API REST para la gestión y ventas de una sucursal de minimercado. ' +
      'Módulo 01: base HTTP, seguridad, salud y documentación. ' +
      'La autenticación se incorpora en el módulo 02.'
  },
  servers: [{ url: 'http://localhost:3000', description: 'Desarrollo local' }],
  tags: [
    {
      name: 'Sistema',
      description: 'Estado y disponibilidad del servicio'
    }
  ],
  paths: {
    '/api/health': {
      get: {
        tags: ['Sistema'],
        summary: 'Estado del servicio',
        description:
          'Chequeo de liveness. No requiere autenticación ni consulta a la base de datos.',
        operationId: 'getHealth',
        responses: {
          200: {
            description: 'Servicio operativo',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/HealthResponse' }
              }
            }
          },
          429: { $ref: '#/components/responses/RateLimited' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    }
  },
  components: {
    schemas: {
      ErrorResponse: errorResponse,
      HealthResponse: {
        type: 'object',
        required: ['status', 'uptime', 'timestamp', 'dbState'],
        properties: {
          status: { type: 'string', example: 'ok' },
          uptime: {
            type: 'number',
            description: 'Segundos de actividad del proceso',
            example: 12.34
          },
          timestamp: {
            type: 'string',
            format: 'date-time',
            example: '2026-11-20T12:00:00.000Z'
          },
          dbState: {
            type: 'string',
            enum: ['disconnected', 'connected', 'connecting', 'disconnecting', 'unknown'],
            example: 'connected'
          }
        }
      }
    },
    responses: {
      BadRequest: {
        description: 'Solicitud inválida',
        content: errorContent
      },
      NotFound: {
        description: 'Recurso no encontrado',
        content: errorContent
      },
      RateLimited: {
        description: 'Límite de solicitudes excedido',
        content: errorContent
      },
      InternalError: {
        description: 'Error interno del servidor',
        content: errorContent
      }
    }
  }
};
