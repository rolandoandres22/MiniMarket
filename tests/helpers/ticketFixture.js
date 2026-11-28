export const PDF_SELLER_ID = '507f1f77bcf86cd799439011';
export const PDF_PRODUCT_ID = '507f1f77bcf86cd799439012';

export function makeTicketItem(name, quantity, unitPriceCents, extra = {}) {
  return {
    productId: PDF_PRODUCT_ID,
    name,
    barcode: 'SKU-1',
    quantity,
    unitPriceCents,
    subtotalCents: quantity * unitPriceCents,
    ...extra
  };
}

/**
 * Venta válida según las reglas monetarias de 06. `items` y `discount` se
 * pueden reemplazar; el total se deriva de ellos salvo override explícito.
 */
export function makeTicketSale({ items, discount, totalCents, ...overrides } = {}) {
  const chosenItems = items ?? [makeTicketItem('Pan integral', 2, 1250)];
  // Con renglones propios se usa descuento cero salvo que la prueba lo fije;
  // así la fixture nunca produce un total histórico incoherente.
  const chosenDiscount = discount ?? {
    type: 'fixed',
    value: items ? 0 : 250,
    amountCents: items ? 0 : 250
  };
  const subtotal = chosenItems.reduce((sum, item) => sum + item.subtotalCents, 0);

  return {
    id: '507f1f77bcf86cd799439099',
    saleNumber: 'S-000000000001',
    sellerId: PDF_SELLER_ID,
    items: chosenItems,
    discount: chosenDiscount,
    totalCents: totalCents ?? subtotal - chosenDiscount.amountCents,
    paymentMethod: 'cash',
    status: 'confirmed',
    createdAt: '2026-11-20T10:15:30.000Z',
    businessSnapshot: {
      name: 'MiniMarket Ñandú',
      address: 'Av. Libertador 1234',
      phone: '381-4567890',
      footer: '¡Gracias por su compra!'
    },
    ...overrides
  };
}
