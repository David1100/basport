import { describe, expect, it } from 'vitest';
import {
  addCartItem,
  cartCount,
  cartSubtotalCop,
  parseCart,
  parseCopLabel,
  removeCartItem,
  setCartItemQuantity,
  type CartItem,
} from '../src/lib/cart';

const product: Omit<CartItem, 'quantity'> = {
  id: 'v1|1|0',
  title: 'Adidas Samba',
  price: '$519.743',
  size: 'US 9.5',
  colorway: 'Core Black / Cloud White',
};

describe('addCartItem', () => {
  it('adds a new variation as its own line', () => {
    expect(addCartItem([], product)).toEqual([{ ...product, quantity: 1 }]);
  });

  it('increments the quantity when the same variation is added again', () => {
    const once = addCartItem([], product);
    expect(addCartItem(once, product)).toEqual([{ ...product, quantity: 2 }]);
  });

  it('keeps different variations as different lines', () => {
    const other = { ...product, id: 'v1|1|1', size: 'US 10' };
    const cart = addCartItem(addCartItem([], product), other);
    expect(cart).toHaveLength(2);
    expect(cartCount(cart)).toBe(2);
  });
});

describe('parseCart', () => {
  it('parses a stored snapshot', () => {
    const raw = JSON.stringify([{ ...product, quantity: 2 }]);
    expect(parseCart(raw)).toEqual([{ ...product, quantity: 2 }]);
  });

  it('returns an empty cart for missing or corrupt data', () => {
    expect(parseCart(null)).toEqual([]);
    expect(parseCart('')).toEqual([]);
    expect(parseCart('not json')).toEqual([]);
    expect(parseCart('{"id":"x"}')).toEqual([]);
  });

  it('drops malformed lines and clamps quantities', () => {
    const raw = JSON.stringify([
      { nope: true },
      { ...product, quantity: 0 },
      { ...product, id: 'v1|2|0', quantity: 2.9 },
    ]);
    const parsed = parseCart(raw);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.quantity).toBe(1);
    expect(parsed[1]?.quantity).toBe(2);
  });
});

describe('cart quantities and totals', () => {
  const withCop: CartItem = { ...product, unitPriceCop: 519743, quantity: 1 };

  it('removes a line and sets quantities', () => {
    expect(removeCartItem([withCop], withCop.id)).toEqual([]);
    expect(setCartItemQuantity([withCop], withCop.id, 3)[0]?.quantity).toBe(3);
    expect(setCartItemQuantity([withCop], withCop.id, 0)).toEqual([]);
  });

  it('reads a formatted COP label', () => {
    expect(parseCopLabel('$519.743')).toBe(519743);
    expect(parseCopLabel('$42.32')).toBeNull();
  });

  it('sums the subtotal in COP', () => {
    expect(cartSubtotalCop([withCop, { ...withCop, id: 'v1|2|0', quantity: 2 }])).toBe(
      519743 * 3,
    );
    expect(cartSubtotalCop([{ ...product, price: '$42.32', quantity: 1 }])).toBeNull();
  });
});
