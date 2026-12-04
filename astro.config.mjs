// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// Static output + the Node adapter: pages marked with `export const prerender =
// false` render on demand on the server; every other page is prerendered.
export default defineConfig({
  output: 'static',
  adapter: node({ mode: 'standalone' }),
});
