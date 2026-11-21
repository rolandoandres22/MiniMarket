const errorResponse = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message', 'details'],
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        details: {
          type: 'array',
          items: { type: 'object' },
          default: []
        }
      }
    }
  }
};

const errorContent = (code, message) => ({
  'application/json': {
    schema: { $ref: '#/components/schemas/ErrorResponse' },
    example: { error: { code, message, details: [] } }
  }
});

const sessionSecurity = [{ sessionCookie: [] }];
const sessionAndCsrfSecurity = [{ sessionCookie: [] }, { csrfToken: [] }];

const setCookieHeader = {
  'Set-Cookie': { $ref: '#/components/headers/SetCookie' }
};

const userParams = {
  id: {
    name: 'id',
    in: 'path',
    required: true,
    description: 'ObjectId del usuario',
    schema: { type: 'string', example: '507f1f77bcf86cd799439011' }
  }
};

const pageParams = [
  {
    name: 'page',
    in: 'query',
    required: false,
    description: 'Página a partir de 1',
    schema: { type: 'integer', minimum: 1, default: 1 }
  },
  {
    name: 'limit',
    in: 'query',
    required: false,
    description: 'Cantidad por página, entre 1 y 100',
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 }
  }
];

const httpResponses = {
  200: { $ref: '#/components/responses/Ok' },
  201: { $ref: '#/components/responses/Created' },
  400: { $ref: '#/components/responses/BadRequest' },
  401: { $ref: '#/components/responses/Unauthorized' },
  403: { $ref: '#/components/responses/Forbidden' },
  404: { $ref: '#/components/responses/NotFound' },
  409: { $ref: '#/components/responses/Conflict' },
  429: { $ref: '#/components/responses/RateLimited' },
  500: { $ref: '#/components/responses/InternalError' }
};

function responses(...codes) {
  return Object.fromEntries(codes.map((code) => [code, httpResponses[code]]));
}

function jsonBody(schemaRef, example) {
  return {
    required: true,
    content: {
      'application/json': {
        schema: { $ref: `#/components/schemas/${schemaRef}` },
        example
      }
    }
  };
}

const errorContentDetailed = (code, message, details) => ({
  'application/json': {
    schema: { $ref: '#/components/schemas/ErrorResponse' },
    example: { error: { code, message, details } }
  }
});

const catalogIdParam = (entity) => ({
  name: 'id',
  in: 'path',
  required: true,
  description: `ObjectId de ${entity}`,
  schema: { type: 'string', example: '507f1f77bcf86cd799439011' }
});

const isActiveFilterParam = {
  name: 'isActive',
  in: 'query',
  required: false,
  description: 'Filtra por estado activo',
  schema: { type: 'boolean' }
};

const qParam = {
  name: 'q',
  in: 'query',
  required: false,
  description: 'Búsqueda parcial e insensible a mayúsculas, de hasta 100 caracteres',
  schema: { type: 'string', maxLength: 100, example: 'lact' }
};

const catalogListParams = [...pageParams, isActiveFilterParam, qParam];

const catalogOk = (schemaRef, description) => ({
  description,
  content: { 'application/json': { schema: { $ref: `#/components/schemas/${schemaRef}` } } }
});

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'MiniMarket API',
    version: '1.0.0',
    description:
      'API REST para la gestión y ventas de una sucursal de minimercado. ' +
      'Módulo 01: base HTTP, seguridad, salud y documentación. ' +
      'Módulo 02: autenticación con JWT en cookie HTTPOnly, sesiones revocables, ' +
      'roles, perfil propio y gestión administrativa de empleados. ' +
      'Módulo 03: catálogos de categorías y proveedores con baja lógica, ' +
      'unicidad y listados paginados.\n\n' +
      '## Autenticación y CSRF\n' +
      'El login emite `minimarket_session` (HTTPOnly, `Path=/api`, `SameSite=Lax`, ' +
      '`Secure` en producción, 8 h) y `XSRF-TOKEN` (legible por JavaScript, ' +
      '`Path=/`, `SameSite=Lax`, 8 h). El futuro frontend debe leer `XSRF-TOKEN` ' +
      'con `document.cookie` y reenviarlo exactamente igual en `X-CSRF-Token` ' +
      'en toda mutación autenticada. El token CSRF está firmado y vinculado al ' +
      '`jti` de la sesión; no contiene ni expone ese identificador. Login está ' +
      'exento porque todavía no hay sesión autenticada. CORS mantiene ' +
      '`credentials: true` y autoriza `X-CSRF-Token`, pero no da acceso al jar ' +
      'de cookies de otro host. Para frontend en subdominios configurar ' +
      '`CSRF_COOKIE_DOMAIN=.example.com`; dominios registrables distintos ' +
      'requieren un ADR nuevo.'
  },
  servers: [{ url: 'http://localhost:3000', description: 'Desarrollo local' }],
  tags: [
    { name: 'Sistema', description: 'Estado y disponibilidad del servicio' },
    { name: 'Autenticación', description: 'Login, logout, perfil y contraseña propia' },
    { name: 'Usuarios', description: 'Gestión administrativa de empleados (solo admin)' },
    { name: 'Categorías', description: 'Catálogo de categorías (admin y seller)' },
    { name: 'Proveedores', description: 'Catálogo de proveedores (admin y seller)' }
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
    },
    '/api/auth/login': {
      post: {
        tags: ['Autenticación'],
        summary: 'Iniciar sesión',
        description:
          'Público y exento de CSRF. Establece las dos cookies de sesión y devuelve solo el usuario público. ' +
          'Credenciales inválidas, usuario inexistente y usuario desactivado comparten el mismo 401 genérico.',
        operationId: 'login',
        security: [],
        requestBody: jsonBody('LoginRequest', {
          email: 'admin@minimarket.local',
          password: 'administrador123'
        }),
        responses: {
          ...responses(200, 400, 401, 429, 500),
          200: {
            description: 'Sesión iniciada',
            headers: setCookieHeader,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      }
    },
    '/api/auth/logout': {
      post: {
        tags: ['Autenticación'],
        summary: 'Cerrar sesión',
        description: 'Revoca el `jti` actual y expira ambas cookies. Requiere CSRF.',
        operationId: 'logout',
        security: sessionAndCsrfSecurity,
        responses: {
          ...responses(200, 401, 403, 429, 500),
          200: {
            description: 'Sesión cerrada',
            headers: setCookieHeader,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { message: { type: 'string', example: 'Sesión cerrada' } }
                }
              }
            }
          }
        }
      }
    },
    '/api/auth/me': {
      get: {
        tags: ['Autenticación'],
        summary: 'Perfil propio',
        description: 'Devuelve la representación pública del usuario autenticado.',
        operationId: 'getMe',
        security: sessionSecurity,
        responses: {
          ...responses(200, 401, 429, 500),
          200: {
            description: 'Perfil del usuario',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      },
      patch: {
        tags: ['Autenticación'],
        summary: 'Editar perfil propio',
        description:
          'Solo acepta `firstName` y `lastName`. Requiere CSRF. ' +
          '`role`, `isActive` y `email` se rechazan con 400.',
        operationId: 'patchMe',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('ProfileUpdateRequest', {
          firstName: 'Ana',
          lastName: 'Pérez'
        }),
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: {
            description: 'Perfil actualizado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      }
    },
    '/api/auth/change-password': {
      patch: {
        tags: ['Autenticación'],
        summary: 'Cambiar contraseña propia',
        description:
          'Verifica la contraseña actual, actualiza el hash y revoca todas las sesiones del usuario, ' +
          'incluida la actual. Requiere CSRF y expira las cookies.',
        operationId: 'changePassword',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('ChangePasswordRequest', {
          currentPassword: 'administrador123',
          newPassword: 'nuevaClave123'
        }),
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: {
            description: 'Contraseña actualizada; debe iniciar sesión nuevamente',
            headers: setCookieHeader,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    message: {
                      type: 'string',
                      example: 'Contraseña actualizada; inicie sesión nuevamente'
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    '/api/users': {
      post: {
        tags: ['Usuarios'],
        summary: 'Crear empleado',
        description:
          'Solo `admin`. No existe registro público. Requiere CSRF. ' +
          'El email se normaliza a minúsculas; duplicados devuelven 409.',
        operationId: 'createUser',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('CreateUserRequest', {
          firstName: 'Carlos',
          lastName: 'López',
          email: 'carlos@minimarket.local',
          password: 'empleado123',
          role: 'seller',
          isActive: true
        }),
        responses: {
          ...responses(201, 400, 401, 403, 409, 429, 500),
          201: {
            description: 'Empleado creado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      },
      get: {
        tags: ['Usuarios'],
        summary: 'Listar empleados',
        description: 'Solo `admin`. Devuelve metadatos de paginación.',
        operationId: 'listUsers',
        security: sessionSecurity,
        parameters: pageParams,
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: {
            description: 'Página de usuarios',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserList' } }
            }
          }
        }
      }
    },
    '/api/users/{id}': {
      parameters: [userParams.id],
      get: {
        tags: ['Usuarios'],
        summary: 'Detalle de empleado',
        description: 'Solo `admin`.',
        operationId: 'getUser',
        security: sessionSecurity,
        responses: {
          ...responses(200, 401, 403, 404, 429, 500),
          200: {
            description: 'Usuario encontrado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      },
      patch: {
        tags: ['Usuarios'],
        summary: 'Editar empleado',
        description:
          'Solo `admin`. Requiere CSRF. Cambiar `role` revoca todas sus sesiones. ' +
          'Degradar o desactivar al último administrador activo devuelve 409.',
        operationId: 'updateUser',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('UpdateUserRequest', {
          firstName: 'Carlos',
          role: 'admin'
        }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: {
            description: 'Usuario actualizado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      }
    },
    '/api/users/{id}/password': {
      parameters: [userParams.id],
      patch: {
        tags: ['Usuarios'],
        summary: 'Restablecer contraseña de empleado',
        description:
          'Solo `admin`. Requiere CSRF. Revoca todas las sesiones del usuario. ' +
          'La nueva contraseña nunca se devuelve en la respuesta.',
        operationId: 'resetUserPassword',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('ResetPasswordRequest', { newPassword: 'nuevaClave123' }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 429, 500),
          200: {
            description: 'Contraseña restablecida',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      }
    },
    '/api/users/{id}/status': {
      parameters: [userParams.id],
      patch: {
        tags: ['Usuarios'],
        summary: 'Activar o desactivar empleado',
        description:
          'Solo `admin`. Requiere CSRF. Desactivar revoca todas sus sesiones. ' +
          'Desactivar al último administrador activo devuelve 409.',
        operationId: 'setUserStatus',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('StatusRequest', { isActive: false }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: {
            description: 'Estado actualizado',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UserPublic' } }
            }
          }
        }
      }
    },
    '/api/categories': {
      get: {
        tags: ['Categorías'],
        summary: 'Listar categorías',
        description:
          'Requiere sesión válida de admin o seller; GET no exige CSRF. ' +
          'Orden estable: `createdAt` descendente con desempate por `_id`.',
        operationId: 'listCategories',
        security: sessionSecurity,
        parameters: catalogListParams,
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: catalogOk('CategoryList', 'Página de categorías')
        }
      },
      post: {
        tags: ['Categorías'],
        summary: 'Crear categoría',
        description:
          'Requiere CSRF. `nameNormalized` se deriva en el servidor y no se devuelve. ' +
          'El nombre normalizado es único aun entre categorías inactivas.',
        operationId: 'createCategory',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('CreateCategoryRequest', {
          name: 'Bebidas',
          description: 'Bebidas frías y calientes'
        }),
        responses: {
          ...responses(201, 400, 401, 403, 409, 429, 500),
          201: catalogOk('Category', 'Categoría creada'),
          409: {
            description: 'Nombre normalizado duplicado (409 CONFLICT)',
            content: errorContentDetailed('CONFLICT', 'Ya existe una categoría con ese nombre', [
              { field: 'name', message: 'El nombre ya está registrado' }
            ])
          }
        }
      }
    },
    '/api/categories/{id}': {
      parameters: [catalogIdParam('categoría')],
      get: {
        tags: ['Categorías'],
        summary: 'Detalle de categoría',
        description: 'Requiere sesión válida de admin o seller.',
        operationId: 'getCategory',
        security: sessionSecurity,
        responses: {
          ...responses(200, 400, 401, 403, 404, 429, 500),
          200: catalogOk('Category', 'Categoría encontrada')
        }
      },
      patch: {
        tags: ['Categorías'],
        summary: 'Editar categoría',
        description:
          'Requiere CSRF. Acepta solo `name` y `description`. ' +
          'Enviar `isActive` responde 400; el estado solo cambia por `/status`.',
        operationId: 'updateCategory',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('UpdateCategoryRequest', { name: 'Bebidas frías' }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: catalogOk('Category', 'Categoría actualizada'),
          400: {
            description: 'Campo no editable, por ejemplo `isActive` (400 VALIDATION_ERROR)',
            content: errorContentDetailed(
              'VALIDATION_ERROR',
              'Datos inválidos',
              [{ field: 'isActive', message: 'El estado solo se cambia mediante PATCH /api/categories/:id/status' }]
            )
          }
        }
      }
    },
    '/api/categories/{id}/status': {
      parameters: [catalogIdParam('categoría')],
      patch: {
        tags: ['Categorías'],
        summary: 'Activar o desactivar categoría',
        description:
          'Requiere CSRF. Única ruta que modifica `isActive`. ' +
          'La desactivación consulta el puerto inyectable de productos activos: ' +
          'con productos activos responde 409; sin adaptador real también responde 409 (fail-closed). ' +
          'Sin borrado físico, cascadas ni reasignaciones.',
        operationId: 'setCategoryStatus',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('StatusRequest', { isActive: false }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: catalogOk('Category', 'Estado actualizado'),
          409: {
            description: 'No se puede desactivar (409 CONFLICT)',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                examples: {
                  activeProducts: {
                    value: {
                      error: {
                        code: 'CONFLICT',
                        message: 'La categoría tiene productos activos',
                        details: [
                          {
                            field: 'isActive',
                            message: 'No se puede desactivar una categoría con productos activos'
                          }
                        ]
                      }
                    }
                  },
                  verificationUnavailable: {
                    value: {
                      error: {
                        code: 'CONFLICT',
                        message: 'Verificación de productos activos no disponible',
                        details: [
                          {
                            field: 'isActive',
                            message: 'Verificación de productos activos no disponible'
                          }
                        ]
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    '/api/suppliers': {
      get: {
        tags: ['Proveedores'],
        summary: 'Listar proveedores',
        description:
          'Requiere sesión válida de admin o seller; GET no exige CSRF. ' +
          '`q` busca sobre `businessName` y CUIT normalizado.',
        operationId: 'listSuppliers',
        security: sessionSecurity,
        parameters: catalogListParams,
        responses: {
          ...responses(200, 400, 401, 403, 429, 500),
          200: catalogOk('SupplierList', 'Página de proveedores')
        }
      },
      post: {
        tags: ['Proveedores'],
        summary: 'Crear proveedor',
        description:
          'Requiere CSRF. CUIT opcional con o sin guiones; se persisten solo 11 dígitos válidos. ' +
          'El CUIT informado es único; ausente, `null` y `""` comparten el mismo estado de ausencia.',
        operationId: 'createSupplier',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('CreateSupplierRequest', {
          businessName: 'Distribuidora Norte',
          cuit: '20-12345678-6',
          phone: '3815551234',
          email: 'ventas@distribuidora.local'
        }),
        responses: {
          ...responses(201, 400, 401, 403, 409, 429, 500),
          201: catalogOk('Supplier', 'Proveedor creado'),
          409: {
            description: 'CUIT duplicado (409 CONFLICT)',
            content: errorContentDetailed('CONFLICT', 'Ya existe un proveedor con ese CUIT', [
              { field: 'cuit', message: 'El CUIT ya está registrado' }
            ])
          }
        }
      }
    },
    '/api/suppliers/{id}': {
      parameters: [catalogIdParam('proveedor')],
      get: {
        tags: ['Proveedores'],
        summary: 'Detalle de proveedor',
        description: 'Requiere sesión válida de admin o seller.',
        operationId: 'getSupplier',
        security: sessionSecurity,
        responses: {
          ...responses(200, 400, 401, 403, 404, 429, 500),
          200: catalogOk('Supplier', 'Proveedor encontrado')
        }
      },
      patch: {
        tags: ['Proveedores'],
        summary: 'Editar proveedor',
        description:
          'Requiere CSRF. No acepta `isActive`: ese campo solo cambia por `/status`. ' +
          'No se exige unicidad de razón social, email ni teléfono.',
        operationId: 'updateSupplier',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('UpdateSupplierRequest', { phone: '3815559999' }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: catalogOk('Supplier', 'Proveedor actualizado'),
          400: {
            description: 'Campo no editable, por ejemplo `isActive` (400 VALIDATION_ERROR)',
            content: errorContentDetailed(
              'VALIDATION_ERROR',
              'Datos inválidos',
              [{ field: 'isActive', message: 'El estado solo se cambia mediante PATCH /api/suppliers/:id/status' }]
            )
          }
        }
      }
    },
    '/api/suppliers/{id}/status': {
      parameters: [catalogIdParam('proveedor')],
      patch: {
        tags: ['Proveedores'],
        summary: 'Activar o desactivar proveedor',
        description:
          'Requiere CSRF. Única ruta que modifica `isActive`. ' +
          'Un proveedor inactivo puede seguir referenciado: no hay borrado, cascadas ni reasignación automática.',
        operationId: 'setSupplierStatus',
        security: sessionAndCsrfSecurity,
        requestBody: jsonBody('StatusRequest', { isActive: false }),
        responses: {
          ...responses(200, 400, 401, 403, 404, 409, 429, 500),
          200: catalogOk('Supplier', 'Estado actualizado')
        }
      }
    }
  },
  components: {
    securitySchemes: {
      sessionCookie: {
        type: 'apiKey',
        in: 'cookie',
        name: 'minimarket_session',
        description: 'JWT HS256 firmado, HTTPOnly, vigente 8 horas.'
      },
      csrfToken: {
        type: 'apiKey',
        in: 'header',
        name: 'X-CSRF-Token',
        description:
          'Debe repetir exactamente el valor de la cookie `XSRF-TOKEN`. ' +
          'Se exige en POST y PATCH autenticados, salvo login.'
      }
    },
    headers: {
      SetCookie: {
        description:
          'Cookies emitidas por login o expiradas por logout/cambio de contraseña. ' +
          'La sesión es HTTPOnly con `Path=/api`; el token CSRF es legible con `Path=/`.',
        schema: { type: 'string' },
        example:
          'minimarket_session=eyJhbGciOiJIUzI1NiJ9...; Max-Age=28800; Path=/api; HttpOnly; SameSite=Lax'
      },
      RetryAfter: {
        description: 'Segundos restantes antes de reintentar',
        schema: { type: 'integer' },
        example: 900
      }
    },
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
      },
      UserPublic: {
        type: 'object',
        description:
          'Representación pública. Nunca incluye `passwordHash`, `__v`, JWT, `jti` ni datos de sesión.',
        required: ['id', 'firstName', 'lastName', 'email', 'role', 'isActive', 'createdAt', 'updatedAt'],
        properties: {
          id: { type: 'string', example: '507f1f77bcf86cd799439011' },
          firstName: { type: 'string', example: 'Ana' },
          lastName: { type: 'string', example: 'Pérez' },
          email: { type: 'string', format: 'email', example: 'ana@minimarket.local' },
          role: { type: 'string', enum: ['admin', 'seller'] },
          isActive: { type: 'boolean', example: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      UserList: {
        type: 'object',
        required: ['items', 'page', 'limit', 'total', 'totalPages'],
        properties: {
          items: {
            type: 'array',
            items: { $ref: '#/components/schemas/UserPublic' }
          },
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 20 },
          total: { type: 'integer', example: 42 },
          totalPages: { type: 'integer', example: 3 }
        }
      },
      Session: {
        type: 'object',
        description:
          'Contrato interno de la colección de sesiones. El `jti` se persiste y se usa para la firma, ' +
          'pero nunca se expone en respuestas ni en el token CSRF.',
        properties: {
          id: { type: 'string' },
          userId: { type: 'string' },
          expiresAt: { type: 'string', format: 'date-time' },
          revokedAt: { type: 'string', format: 'date-time', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', example: 'admin@minimarket.local' },
          password: { type: 'string', format: 'password', example: 'administrador123' }
        }
      },
      ProfileUpdateRequest: {
        type: 'object',
        minProperties: 1,
        properties: {
          firstName: { type: 'string', minLength: 1, maxLength: 50 },
          lastName: { type: 'string', minLength: 1, maxLength: 50 }
        }
      },
      CreateUserRequest: {
        type: 'object',
        required: ['firstName', 'lastName', 'email', 'password'],
        properties: {
          firstName: { type: 'string', minLength: 1, maxLength: 50 },
          lastName: { type: 'string', minLength: 1, maxLength: 50 },
          email: { type: 'string', format: 'email' },
          password: {
            type: 'string',
            format: 'password',
            description: '8 a 72 bytes, con al menos una letra y un dígito'
          },
          role: { type: 'string', enum: ['admin', 'seller'], default: 'seller' },
          isActive: { type: 'boolean', default: true }
        }
      },
      UpdateUserRequest: {
        type: 'object',
        minProperties: 1,
        description: 'No acepta `password`; use la ruta `/password`.',
        properties: {
          firstName: { type: 'string', minLength: 1, maxLength: 50 },
          lastName: { type: 'string', minLength: 1, maxLength: 50 },
          email: { type: 'string', format: 'email' },
          role: { type: 'string', enum: ['admin', 'seller'] },
          isActive: { type: 'boolean' }
        }
      },
      ChangePasswordRequest: {
        type: 'object',
        required: ['currentPassword', 'newPassword'],
        properties: {
          currentPassword: { type: 'string', format: 'password' },
          newPassword: {
            type: 'string',
            format: 'password',
            description: '8 a 72 bytes, con al menos una letra y un dígito'
          }
        }
      },
      ResetPasswordRequest: {
        type: 'object',
        required: ['newPassword'],
        properties: {
          newPassword: {
            type: 'string',
            format: 'password',
            description: '8 a 72 bytes, con al menos una letra y un dígito'
          }
        }
      },
      Category: {
        type: 'object',
        description: '`nameNormalized` es interno y nunca se devuelve.',
        required: ['id', 'name', 'isActive', 'createdAt', 'updatedAt'],
        properties: {
          id: { type: 'string', example: '507f1f77bcf86cd799439011' },
          name: { type: 'string', minLength: 1, maxLength: 100, example: 'Bebidas' },
          description: { type: 'string', maxLength: 500, example: 'Bebidas frías y calientes' },
          isActive: { type: 'boolean', example: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      CategoryList: {
        type: 'object',
        required: ['items', 'page', 'limit', 'total', 'totalPages'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/Category' } },
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 20 },
          total: { type: 'integer', example: 42 },
          totalPages: { type: 'integer', example: 3 }
        }
      },
      CreateCategoryRequest: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 100, example: 'Bebidas' },
          description: { type: 'string', maxLength: 500 },
          isActive: { type: 'boolean', default: true }
        }
      },
      UpdateCategoryRequest: {
        type: 'object',
        minProperties: 1,
        description: 'No acepta `isActive`; use `/status`.',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 100 },
          description: { type: 'string', maxLength: 500 }
        }
      },
      Supplier: {
        type: 'object',
        required: ['id', 'businessName', 'isActive', 'createdAt', 'updatedAt'],
        properties: {
          id: { type: 'string', example: '507f1f77bcf86cd799439011' },
          businessName: { type: 'string', minLength: 1, maxLength: 150, example: 'Distribuidora Norte' },
          cuit: { type: 'string', description: '11 dígitos sin guiones; ausente si no se informó', example: '20123456786' },
          phone: { type: 'string', maxLength: 30, example: '3815551234' },
          email: { type: 'string', format: 'email', example: 'ventas@distribuidora.local' },
          address: { type: 'string', maxLength: 200 },
          notes: { type: 'string', maxLength: 1000 },
          isActive: { type: 'boolean', example: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      SupplierList: {
        type: 'object',
        required: ['items', 'page', 'limit', 'total', 'totalPages'],
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/Supplier' } },
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 20 },
          total: { type: 'integer', example: 42 },
          totalPages: { type: 'integer', example: 3 }
        }
      },
      CreateSupplierRequest: {
        type: 'object',
        required: ['businessName'],
        properties: {
          businessName: { type: 'string', minLength: 1, maxLength: 150 },
          cuit: { type: 'string', description: '11 dígitos, con o sin guiones' },
          phone: { type: 'string', minLength: 1, maxLength: 30 },
          email: { type: 'string', format: 'email', maxLength: 254 },
          address: { type: 'string', minLength: 1, maxLength: 200 },
          notes: { type: 'string', maxLength: 1000 },
          isActive: { type: 'boolean', default: true }
        }
      },
      UpdateSupplierRequest: {
        type: 'object',
        minProperties: 1,
        description: 'No acepta `isActive`; use `/status`.',
        properties: {
          businessName: { type: 'string', minLength: 1, maxLength: 150 },
          cuit: {
            type: 'string',
            nullable: true,
            description: 'Enviar null o cadena vacía para dejar el proveedor sin CUIT'
          },
          phone: { type: 'string', minLength: 1, maxLength: 30 },
          email: { type: 'string', format: 'email', maxLength: 254 },
          address: { type: 'string', minLength: 1, maxLength: 200 },
          notes: { type: 'string', maxLength: 1000 }
        }
      },
      StatusRequest: {
        type: 'object',
        required: ['isActive'],
        properties: { isActive: { type: 'boolean' } }
      }
    },
    responses: {
      Ok: { description: 'Operación exitosa' },
      Created: { description: 'Recurso creado' },
      BadRequest: {
        description: 'Entrada inválida (400 VALIDATION_ERROR)',
        content: errorContent('VALIDATION_ERROR', 'Datos de entrada inválidos')
      },
      Unauthorized: {
        description: 'No autenticado o credenciales inválidas (401 UNAUTHORIZED)',
        content: errorContent('UNAUTHORIZED', 'No autenticado')
      },
      Forbidden: {
        description: 'Permisos insuficientes o CSRF inválido (403 FORBIDDEN)',
        content: errorContent('FORBIDDEN', 'No tiene permisos para realizar esta operación')
      },
      NotFound: {
        description: 'Recurso no encontrado (404 NOT_FOUND)',
        content: errorContent('NOT_FOUND', 'Recurso no encontrado')
      },
      Conflict: {
        description:
          'Conflicto: email duplicado, último administrador, nombre de categoría o CUIT duplicados, ' +
          'o verificación de productos no disponible (409 CONFLICT)',
        content: errorContent('CONFLICT', 'Conflicto con el estado actual del recurso')
      },
      RateLimited: {
        description: 'Límite de solicitudes excedido (429 RATE_LIMITED)',
        headers: { 'Retry-After': { $ref: '#/components/headers/RetryAfter' } },
        content: errorContent('RATE_LIMITED', 'Demasiadas solicitudes')
      },
      InternalError: {
        description: 'Error interno del servidor (500 INTERNAL_ERROR)',
        content: errorContent('INTERNAL_ERROR', 'Error interno del servidor')
      }
    }
  }
};
