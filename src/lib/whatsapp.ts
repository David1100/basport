/**
 * WhatsApp order links — pure string logic plus one server-env read, so the
 * link building itself is trivially unit-testable.
 *
 * wa.me deep links are the ONLY authorized external navigation in Basport:
 * the user-requested order channel (eBay outbound links stay at absolute
 * zero). The format is https://wa.me/<digits>?text=<url-encoded message>,
 * where <digits> is the phone number with country code and no other
 * characters — every separator the operator types (spaces, dashes, +, parens)
 * is stripped, and an empty result means the store is unconfigured: the
 * callers must then render NO button at all, never a dead link.
 *
 * The pre-filled order message is neutral professional es-CO; optional lines
 * (size / color / price) are appended only when the caller actually has the
 * value, and blank values count as absent. The price arrives ALREADY
 * FORMATTED from the caller ("$84.223" on the COP path, "USD 24.00" on the
 * USD fallback), so the message always carries the same figure the page
 * shows and the customer quotes the right number.
 */

export interface WhatsAppOrderProduct {
  title: string;
  size?: string;
  color?: string;
  /**
   * The price the customer must quote. It arrives ALREADY FORMATTED by the
   * caller: "USD 24.00" on the USD path, "$84.223" on the COP path. The
   * builder never formats and never reads the environment — it only prints
   * the string it is given, so the order message always carries the same
   * figure the page shows.
   */
  price?: string;
}

/**
 * WHATSAPP_NUMBER from the server environment (non-PUBLIC_: it must never
 * reach client JS). Trimmed; missing/blank → ''.
 */
export function getWhatsAppNumber(raw?: string): string {
  const env = import.meta.env as { WHATSAPP_NUMBER?: string };
  const value = raw ?? env.WHATSAPP_NUMBER ?? '';
  return value.trim();
}

/**
 * Build the wa.me order link for a product. Returns null when the stripped
 * number is empty — the signal callers use to hide the order button.
 */
export function buildWhatsAppLink(
  rawNumber: string,
  product: WhatsAppOrderProduct,
): string | null {
  const digits = (rawNumber ?? '').replace(/\D+/g, '');
  if (!digits) return null;

  const lines = ['Hola Basport 👋 Quiero pedir este producto:'];
  if (product.title.trim()) lines.push(product.title.trim());
  if (product.size?.trim()) lines.push(`Talla: ${product.size.trim()}`);
  if (product.color?.trim()) lines.push(`Color: ${product.color.trim()}`);
  if (product.price?.trim()) lines.push(`Precio: ${product.price.trim()}`);
  lines.push('Visto en la tienda Basport.');

  return `https://wa.me/${digits}?text=${encodeURIComponent(lines.join('\n'))}`;
}
