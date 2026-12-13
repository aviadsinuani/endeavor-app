import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      manifest: false,
      includeAssets: [
        "icon.svg",
        "manifest.json",
        "icons/apple-touch-icon-180.png",
        "icons/icon-192.png",
        "icons/icon-512.png",
        "icons/icon-512-maskable.png",
      ],
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
        globIgnores: [
          "**/journal-theme-*.{js,css}",
          "**/journal-markdown-preview-*.{js,css}",
          "**/KaTeX_*.{woff,woff2,ttf}",
        ],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/journal-theme-.*\.(?:js|css)$/,
            handler: "CacheFirst",
            options: {
              cacheName: "endeavor-journal-themes",
              expiration: {
                maxEntries: 4,
              },
            },
          },
          {
            urlPattern: /\/assets\/journal-markdown-preview-.*\.(?:js|css)$/,
            handler: "CacheFirst",
            options: {
              cacheName: "endeavor-journal-markdown",
              expiration: {
                maxEntries: 4,
              },
            },
          },
          {
            urlPattern: /\/assets\/KaTeX_.*\.(?:woff|woff2|ttf)$/,
            handler: "CacheFirst",
            options: {
              cacheName: "endeavor-katex-fonts",
              expiration: {
                maxEntries: 30,
              },
            },
          },
        ],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        chunkFileNames(chunkInfo) {
          const chunkMap: Record<string, string> = {
            RoselleShell: "journal-theme-roselle",
            SefirahShell: "journal-theme-sefirah",
            QuillNotebookShell: "journal-theme-quill",
            NighthawkShell: "journal-theme-nighthawk",
            JournalMarkdownPreviewImpl: "journal-markdown-preview",
          };
          const mapped = chunkMap[chunkInfo.name];
          return mapped ? `assets/${mapped}-[hash].js` : "assets/[name]-[hash].js";
        },
        assetFileNames(assetInfo) {
          const name = assetInfo.names?.[0] ?? "";
          if (name.startsWith("JournalMarkdownPreviewImpl")) {
            return "assets/journal-markdown-preview-[hash][extname]";
          }
          return "assets/[name]-[hash][extname]";
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
  },
});
