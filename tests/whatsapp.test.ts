import { describe, expect, it } from 'vitest';
import { buildWhatsAppLink, getWhatsAppNumber } from '../src/lib/whatsapp';

describe('buildWhatsAppLink', () => {
  it('strips every non-digit from the raw number (spaces, dashes, +, parens)', () => {
    const link = buildWhatsAppLink('+57 (300) 123-45 67', { title: 'Zapatillas' });
    expect(link).toContain('https://wa.me/573001234567?text=');
  });

  it('returns null when the stripped number is empty', () => {
    expect(buildWhatsAppLink('', { title: 'Producto' })).toBeNull();
    expect(buildWhatsAppLink('   ', { title: 'Producto' })).toBeNull();
    expect(buildWhatsAppLink('+()- ', { title: 'Producto' })).toBeNull();
  });

  it('builds a wa.me link with the URL-encoded es-CO message', () => {
    const link = buildWhatsAppLink('573001234567', { title: 'Nike Air Max 90' });
    expect(link).toMatch(/^https:\/\/wa\.me\/573001234567\?text=/);
    const message = decodeURIComponent(link!.split('?text=')[1]!);
    expect(message).toContain('Hola Basport 👋 Quiero pedir este producto:');
    expect(message).toContain('Nike Air Max 90');
    expect(message).toContain('Visto en la tienda Basport.');
  });

  it('joins header, title, every provided option and the closing line with newlines', () => {
    const link = buildWhatsAppLink('573001234567', {
      title: 'Adidas Samba OG',
      size: 'US 9.5',
      color: 'Core Black',
      price: '$84.223',
    });
    const message = decodeURIComponent(link!.split('?text=')[1]!);
    expect(message.split('\n')).toEqual([
      'Hola Basport 👋 Quiero pedir este producto:',
      'Adidas Samba OG',
      'Talla: US 9.5',
      'Color: Core Black',
      'Precio: $84.223',
      'Visto en la tienda Basport.',
    ]);
  });

  it('carries the COP price verbatim, without re-formatting or a USD label', () => {
    const link = buildWhatsAppLink('573001234567', {
      title: 'Nike Air Max 90',
      price: '$148.514',
    });
    const message = decodeURIComponent(link!.split('?text=')[1]!);
    expect(message).toContain('Precio: $148.514');
    expect(message).not.toContain('USD');
  });

  it('carries the USD price verbatim on the fallback path', () => {
    const link = buildWhatsAppLink('573001234567', {
      title: 'Nike Air Max 90',
      price: 'USD 42.32',
    });
    const message = decodeURIComponent(link!.split('?text=')[1]!);
    expect(message).toContain('Precio: USD 42.32');
  });

  it('omits every optional line when none is provided', () => {
    const link = buildWhatsAppLink('573001234567', { title: 'Converse Chuck 70' });
    const message = decodeURIComponent(link!.split('?text=')[1]!);
    expect(message.split('\n')).toEqual([
      'Hola Basport 👋 Quiero pedir este producto:',
      'Converse Chuck 70',
      'Visto en la tienda Basport.',
    ]);
  });

  it('keeps the provided optionals and omits only the absent ones', () => {
    const link = buildWhatsAppLink('573001234567', { title: 'Puma RS-X', size: 'US 10' });
    const message = decodeURIComponent(link!.split('?text=')[1]!);
    expect(message).toContain('Talla: US 10');
    expect(message).not.toContain('Color:');
    expect(message).not.toContain('Precio:');
  });

  it('treats blank optional values as absent', () => {
    const link = buildWhatsAppLink('573001234567', {
      title: 'Reebok Classic',
      size: '   ',
      color: '',
      price: '  ',
    });
    const message = decodeURIComponent(link!.split('?text=')[1]!);
    expect(message.split('\n')).toHaveLength(3);
  });
});

describe('getWhatsAppNumber', () => {
  it('trims the raw server value', () => {
    expect(getWhatsAppNumber(' +57 300 123 4567 ')).toBe('+57 300 123 4567');
  });

  it('collapses blank and absent values to an empty string (buttons stay hidden)', () => {
    expect(getWhatsAppNumber('   ')).toBe('');
    // The vitest run loads no WHATSAPP_NUMBER: the unconfigured store must
    // resolve to '' so every order button hides instead of dead-linking.
    expect(getWhatsAppNumber()).toBe('');
    expect(buildWhatsAppLink(getWhatsAppNumber(), { title: 'Producto' })).toBeNull();
  });
});
