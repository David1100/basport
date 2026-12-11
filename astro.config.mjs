// @ts-check
import { defineConfig } from 'astro/config';
import vercel from '@astrojs/vercel';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

// Vercel adapter (deployed with `vercel --prod`): pages marked with
// `export const prerender = false` render on demand as serverless
// functions; every other page is prerendered. Version pinned to the 9.x
// line — the last major that peer-depends on astro ^5 (10+ needs astro 6/7).
export default defineConfig({
  output: 'static',
  adapter: vercel(),
  integrations: [
    react(),
    // Basport ships ZERO client-side React: shadcn/ui primitives render
    // server-side inside .astro templates and no page uses a client:
    // hydration directive. @astrojs/react nevertheless adds its hydration
    // renderer entrypoint (@astrojs/react-renderer/client.js — ~224 kB with
    // React inside) to the client build input on every build. This hook
    // drops that dead entrypoint so the client bundle stays ClientRouter-
    // only. NOTE: if a client: directive is ever introduced, remove this
    // hook — hydration needs that entrypoint back.
    {
      name: 'drop-react-client-renderer-entry',
      hooks: {
        'astro:build:setup': ({ vite, target }) => {
          if (target !== 'client') return;
          const input = vite?.build?.rollupOptions?.input;
          if (Array.isArray(input)) {
            vite.build.rollupOptions.input = input.filter(
              (entry) =>
                !String(entry).startsWith('@astrojs/react-renderer/') &&
                !String(entry).startsWith('@astrojs/react/'),
            );
          }
        },
      },
    },
  ],

  vite: {
    plugins: [tailwindcss()],
  },
});
