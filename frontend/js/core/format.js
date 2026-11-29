const currency = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const integer = new Intl.NumberFormat('es-AR');

// `es-AR` por defecto usa reloj de 12 h sin AM/PM: la medianoche se ve como
// 12:xx. Se fija el reloj de 24 h y la zona del negocio para que la fecha de
// una venta sea inequívoca en cualquier dispositivo.
const dateTimeFormatter = new Intl.DateTimeFormat('es-AR', {
  timeZone: 'America/Argentina/Buenos_Aires',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

/** La API trabaja con centavos enteros; la UI muestra pesos argentinos. */
export function money(cents) {
  const value = Number.isFinite(Number(cents)) ? Number(cents) : 0;
  return currency.format(value / 100);
}

export function number(value) {
  const numeric = Number.isFinite(Number(value)) ? Number(value) : 0;
  return integer.format(numeric);
}

export function dateTime(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : dateTimeFormatter.format(parsed);
}

export function date(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleDateString('es-AR');
}

export function pesosToCents(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round(amount * 100);
}

const STATUS_LABELS = {
  confirmed: 'Confirmada',
  cancelled: 'Cancelada',
  draft: 'Borrador',
  pending: 'Pendiente',
  received: 'Recibida',
  sale: 'Entrada por venta',
  entry: 'Entrada',
  adjustment: 'Ajuste',
  saleCancellation: 'Cancelación de venta',
  purchaseOrderReceipt: 'Recepción de pedido',
  admin: 'Administrador',
  seller: 'Vendedor'
};

export function label(value) {
  return STATUS_LABELS[value] ?? String(value ?? '—');
}
