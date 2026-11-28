import test from 'node:test';
import assert from 'node:assert/strict';

import { createTicketController } from '../../src/controllers/ticket.controller.js';
import { HttpError } from '../../src/utils/httpError.js';
import { makeTicketItem, makeTicketSale } from '../helpers/ticketFixture.js';

const VALID_ID = '507f1f77bcf86cd799439099';
const PDF = Buffer.from('%PDF-1.4\n%MiniMarket API\n%%EOF');

function buildResponse() {
  return {
    statusCode: null,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(name, value) {
      this.headers[name.toLowerCase()] = value;
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    }
  };
}

function buildController({ sale, getById, render } = {}) {
  const calls = [];
  const logs = [];
  const saleQueryService = {
    async getById(args) {
      calls.push(args);
      if (getById) return getById(args);
      if (sale) return sale;
      throw new Error('La prueba debe definir sale o getById');
    }
  };
  const logger = {
    error(info, message) {
      logs.push({ info, message });
    }
  };
  const controller = createTicketController({
    saleQueryService,
    render: render ?? (async () => PDF),
    logger
  });
  const request = (overrides = {}) => ({
    id: 'req-ticket-1',
    params: { id: VALID_ID },
    user: { id: 'user-1', role: 'seller' },
    query: {},
    body: {},
    ...overrides
  });

  return { controller, calls, logs, request };
}

async function expectInternalError(promise, reason, logs) {
  const error = await promise.then(
    () => null,
    (thrown) => thrown
  );

  assert.ok(error, 'La solicitud debía fallar');
  assert.equal(error.status, 500);
  assert.equal(error.code, 'INTERNAL_ERROR');
  assert.equal(error.message, 'Error interno del servidor');
  assert.deepEqual(error.details, []);
  assert.doesNotMatch(error.message, /pdf|integridad|totalCents|glifo|✓/iu);

  assert.equal(logs.length, 1);
  const { info, message } = logs[0];
  assert.equal(message, 'No se pudo generar el ticket');
  assert.equal(info.event, 'ticket_generation_failed');
  assert.equal(info.reason, reason);
  assert.equal(info.status, 500);
  assert.equal(info.requestId, 'req-ticket-1');
  assert.deepEqual(Object.keys(info).sort(), ['event', 'reason', 'requestId', 'status']);
  return error;
}

test('un id inválido responde 400 VALIDATION_ERROR sin consultar la venta', async () => {
  const { controller, calls, logs } = buildController({ sale: makeTicketSale() });
  const response = buildResponse();

  const error = await controller.getTicket(
    { id: 'req-ticket-1', params: { id: 'no-es-object-id' }, user: { id: 'u', role: 'admin' } },
    response
  ).then(
    () => null,
    (thrown) => thrown
  );

  assert.ok(error);
  assert.equal(error.status, 400);
  assert.equal(error.code, 'VALIDATION_ERROR');
  assert.equal(error.details[0].field, 'saleId');
  assert.equal(calls.length, 0);
  assert.deepEqual(logs, []);
  assert.equal(response.statusCode, null);
});

test('401, 403 y 404 del servicio de consulta se propagan sin envolver', async () => {
  for (const [status, code] of [
    [401, 'UNAUTHORIZED'],
    [403, 'FORBIDDEN'],
    [404, 'NOT_FOUND']
  ]) {
    const original = new HttpError(status, code, 'Mensaje original');
    const { controller, request } = buildController({ getById: async () => { throw original; } });
    const received = await controller.getTicket(request(), buildResponse()).catch((error) => error);
    assert.equal(received, original, `${status} debe propagarse intacto`);
  }
});

test('la lectura se delega una sola vez con saleId, userId y role', async () => {
  const { controller, calls, request } = buildController({ sale: makeTicketSale() });

  await controller.getTicket(request(), buildResponse());

  assert.deepEqual(calls, [{ saleId: VALID_ID, userId: 'user-1', role: 'seller' }]);
});

test('body y query no alteran la lectura ni la generación', async () => {
  let renders = 0;
  const { controller, calls, request } = buildController({
    sale: makeTicketSale(),
    render: async () => {
      renders += 1;
      return PDF;
    }
  });

  await controller.getTicket(
    request({
      query: { geometry: 'a4', footer: 'otro' },
      body: { saleNumber: 'inyectado', totalCents: 1 }
    }),
    buildResponse()
  );

  assert.deepEqual(calls, [{ saleId: VALID_ID, userId: 'user-1', role: 'seller' }]);
  assert.equal(renders, 1);
});

test('el éxito devuelve 200 application/pdf inline y un filename seguro', async () => {
  const { controller, request } = buildController({
    sale: makeTicketSale({ saleNumber: 'S-000000000007' })
  });
  const response = buildResponse();

  await controller.getTicket(request(), response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['content-type'], 'application/pdf');
  assert.equal(response.headers['content-disposition'], 'inline; filename="S-000000000007.pdf"');
  assert.equal(response.body, PDF);
});

test('un saleNumber con caracteres inesperados usa el nombre ticket.pdf', async () => {
  const { controller, request } = buildController({
    sale: makeTicketSale({ saleNumber: '../config/secrets' })
  });
  const response = buildResponse();

  await controller.getTicket(request(), response);

  assert.equal(response.headers['content-disposition'], 'inline; filename="ticket.pdf"');
});

test('un campo histórico ausente se traduce a 500 genérico sin cabeceras parciales', async () => {
  const sale = makeTicketSale();
  delete sale.totalCents;
  const { controller, request, logs } = buildController({ sale });
  const response = buildResponse();

  await expectInternalError(
    controller.getTicket(request(), response),
    'ticket_projection_invalid',
    logs
  );

  assert.deepEqual(response.headers, {});
  assert.equal(response.body, null);
});

test('una inconsistencia monetaria histórica se traduce a 500 sin código interno', async () => {
  const { controller, request, logs } = buildController({
    sale: makeTicketSale({ totalCents: 999999 })
  });

  await expectInternalError(
    controller.getTicket(request(), buildResponse()),
    'ticket_data_integrity',
    logs
  );
});

test('un glifo no cubierto por WinAnsi se traduce a 500 sin mensaje de librería', async () => {
  const { controller, request, logs } = buildController({
    sale: makeTicketSale({ items: [makeTicketItem('Producto ✓', 1, 100)] })
  });

  await expectInternalError(
    controller.getTicket(request(), buildResponse()),
    'ticket_layout',
    logs
  );
});

test('un fallo inesperado del render se traduce a 500 sin PDF parcial', async () => {
  const { controller, request, logs } = buildController({
    sale: makeTicketSale(),
    render: async () => {
      throw new Error('pdf-lib: error interno con ruta /tmp/x');
    }
  });
  const response = buildResponse();

  await expectInternalError(controller.getTicket(request(), response), 'ticket_render_unexpected', logs);

  assert.deepEqual(response.headers, {});
  assert.equal(response.body, null);
});

test('bytes que no son PDF se rechazan con 500 antes de enviar cabeceras', async () => {
  const { controller, request, logs } = buildController({
    sale: makeTicketSale(),
    render: async () => Buffer.from('contenido que no es pdf')
  });
  const response = buildResponse();

  await expectInternalError(controller.getTicket(request(), response), 'ticket_render_unexpected', logs);

  assert.deepEqual(response.headers, {});
  assert.equal(response.body, null);
});
