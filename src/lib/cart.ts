/**
 * Client-side cart — pure helpers around a localStorage snapshot.
 *
 * There is no server cart yet: the shopper's selections live in the browser
 * (localStorage) until an order channel (WhatsApp) is wired to them. The
 * helpers here stay pure and defensive so a corrupted or hand-edited
 * snapshot can never break the page.
 */

export interface CartItem {
  id: string;
  title: string;
  /** The exact price label shown on the page (COP when a rate is available). */
  price: string;
  /** The numeric unit price in COP, when it could be computed at add time. */
  unitPriceCop?: number;
  size?: string;
  colorway?: string;
  imageUrl?: string;
  quantity: number;
}

export const CART_STORAGE_KEY = 'basport-cart-v1';
export const CART_CHANGED_EVENT = 'basport:cart-changed';

function asCartItem(value: unknown): CartItem | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  if (!id || !title) return null;

  const quantity =
    typeof record.quantity === 'number' && Number.isFinite(record.quantity)
      ? Math.max(1, Math.floor(record.quantity))
      : 1;

  const unitPriceCop =
    typeof record.unitPriceCop === 'number' &&
    Number.isFinite(record.unitPriceCop) &&
    record.unitPriceCop >= 0
      ? Math.round(record.unitPriceCop)
      : undefined;

  return {
    id,
    title,
    price: typeof record.price === 'string' ? record.price : '',
    ...(unitPriceCop !== undefined ? { unitPriceCop } : {}),
    ...(typeof record.size === 'string' && record.size.trim()
      ? { size: record.size.trim() }
      : {}),
    ...(typeof record.colorway === 'string' && record.colorway.trim()
      ? { colorway: record.colorway.trim() }
      : {}),
    ...(typeof record.imageUrl === 'string' && record.imageUrl.trim()
      ? { imageUrl: record.imageUrl.trim() }
      : {}),
    quantity,
  };
}

/** Parse a stored cart snapshot defensively; invalid data becomes an empty cart. */
export function parseCart(raw: string | null | undefined): CartItem[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(asCartItem)
      .filter((item): item is CartItem => item !== null);
  } catch {
    return [];
  }
}

/** Total number of units in the cart. */
export function cartCount(items: readonly CartItem[]): number {
  return items.reduce((total, item) => total + item.quantity, 0);
}

/**
 * Add one unit of a product to the cart. The same variation (exact item id)
 * increments its quantity instead of duplicating the line.
 */
export function addCartItem(
  items: readonly CartItem[],
  product: Omit<CartItem, 'quantity'>,
): CartItem[] {
  const index = items.findIndex((item) => item.id === product.id);
  if (index < 0) return [...items, { ...product, quantity: 1 }];
  return items.map((item, i) =>
    i === index ? { ...product, quantity: item.quantity + 1 } : item,
  );
}

/** Remove one variation line from the cart. */
export function removeCartItem(items: readonly CartItem[], id: string): CartItem[] {
  return items.filter((item) => item.id !== id);
}

/** Set a line's quantity; a quantity below 1 removes the line. */
export function setCartItemQuantity(
  items: readonly CartItem[],
  id: string,
  quantity: number,
): CartItem[] {
  if (!Number.isFinite(quantity) || Math.floor(quantity) < 1) {
    return removeCartItem(items, id);
  }
  const next = Math.floor(quantity);
  return items.map((item) => (item.id === id ? { ...item, quantity: next } : item));
}

/**
 * Read a COP amount back out of a displayed label ("$566.652").
 *
 * es-CO labels use "." as the thousands separator, so this only accepts the
 * COP shape. A USD-looking label ("$42.32") returns null instead of being
 * silently summed as pesos.
 */
export function parseCopLabel(label: string | null | undefined): number | null {
  if (typeof label !== 'string') return null;
  const text = label.replace(/[\s\u00a0$]/g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(text)) {
    const value = Number(text.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(value) ? value : null;
  }
  if (/^\d+(,\d+)?$/.test(text)) {
    const value = Number(text.replace(',', '.'));
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

/** The unit price in COP of a line: the stored amount, else its label. */
export function cartItemUnitPriceCop(item: CartItem): number | null {
  return item.unitPriceCop ?? parseCopLabel(item.price);
}

/**
 * The cart subtotal in COP, or null when any line has no usable COP price
 * (the page then shows the per-line labels without inventing a total).
 */
export function cartSubtotalCop(items: readonly CartItem[]): number | null {
  let total = 0;
  for (const item of items) {
    const unit = cartItemUnitPriceCop(item);
    if (unit === null) return null;
    total += unit * item.quantity;
  }
  return total;
}
