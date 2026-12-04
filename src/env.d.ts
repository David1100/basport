/// <reference types="astro/client" />

// Server-side eBay credentials. These are intentionally NOT PUBLIC_ vars:
// they are only ever read in .astro frontmatter / server modules.
interface ImportMetaEnv {
  readonly EBAY_CLIENT_ID?: string;
  readonly EBAY_CLIENT_SECRET?: string;
  readonly EBAY_MARKETPLACE_ID?: string;
  readonly EBAY_ENV?: string;
  /** Query the home catalog renders by default. Falls back to "sneakers". */
  readonly EBAY_DEFAULT_QUERY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
