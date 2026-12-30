import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

const CHUNK_NAME_MAP: Record<string, string> = {
  RoselleShell: "journal-theme-roselle",
  SefirahShell: "journal-theme-sefirah",
  QuillNotebookShell: "journal-theme-quill",
  NighthawkShell: "journal-theme-nighthawk",
  HallOfEchoesShell: "wiki-theme-echoes",
  WhiteTowerShell: "wiki-theme-tower",
  ChanisGateShell: "wiki-theme-chanis",
  BacklundScriptoriumShell: "wiki-theme-scriptorium",
  MindIslandShell: "wiki-theme-mindisland",
  WikiGraphView: "wiki-graph",
  JournalMarkdownPreviewImpl: "journal-markdown-preview",
  markdownMathPlugins: "journal-markdown-math",
  markdownHighlightPlugins: "journal-markdown-highlight",
  messengerArt: "chat-messenger-art",
  LibrarianChatDrawer: "chat-drawer",
};

const ASSET_PREFIX_MAP: Array<[string, string]> = [
  ["RoselleShell", "journal-theme-roselle"],
  ["theme-roselle", "journal-theme-roselle"],
  ["SefirahShell", "journal-theme-sefirah"],
  ["theme-sefirah", "journal-theme-sefirah"],
  ["QuillNotebookShell", "journal-theme-quill"],
  ["theme-quill", "journal-theme-quill"],
  ["NighthawkShell", "journal-theme-nighthawk"],
  ["theme-nighthawk", "journal-theme-nighthawk"],
  ["HallOfEchoesShell", "wiki-theme-echoes"],
  ["wiki-theme-echoes", "wiki-theme-echoes"],
  ["WhiteTowerShell", "wiki-theme-tower"],
  ["wiki-theme-tower", "wiki-theme-tower"],
  ["ChanisGateShell", "wiki-theme-chanis"],
  ["wiki-theme-chanis", "wiki-theme-chanis"],
  ["BacklundScriptoriumShell", "wiki-theme-scriptorium"],
  ["wiki-theme-scriptorium", "wiki-theme-scriptorium"],
  ["MindIslandShell", "wiki-theme-mindisland"],
  ["wiki-theme-mindisland", "wiki-theme-mindisland"],
  ["WikiGraphView", "wiki-graph"],
  ["JournalMarkdownPreviewImpl", "journal-markdown-preview"],
  ["markdownMathPlugins", "journal-markdown-math"],
  ["markdownHighlightPlugins", "journal-markdown-highlight"],
  ["messengerArt", "chat-messenger-art"],
  ["LibrarianChatDrawer", "chat-drawer"],
  ["chat-messenger", "chat-drawer"],
];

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
          "**/wiki-theme-*.{js,css}",
          "**/wiki-graph-*.{js,css}",
          "**/journal-markdown-preview-*.{js,css}",
          "**/journal-markdown-core-*.{js,css}",
          "**/journal-markdown-math-*.{js,css}",
          "**/journal-markdown-highlight-*.{js,css}",
          "**/KaTeX_*.{woff,woff2,ttf}",
          "**/chat-messenger-art-*.{js,css}",
          "**/chat-drawer-*.{js,css}",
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
                maxEntries: 8,
              },
            },
          },
          {
            urlPattern: /\/assets\/wiki-theme-.*\.(?:js|css)$/,
            handler: "CacheFirst",
            options: {
              cacheName: "endeavor-wiki-themes",
              expiration: {
                maxEntries: 10,
              },
            },
          },
          {
            urlPattern: /\/assets\/wiki-graph-.*\.(?:js|css)$/,
            handler: "CacheFirst",
            options: {
              cacheName: "endeavor-wiki-graph",
              expiration: {
                maxEntries: 4,
              },
            },
          },
          {
            urlPattern:
              /\/assets\/journal-markdown-(?:preview|core|math|highlight)-.*\.(?:js|css)$/,
            handler: "CacheFirst",
            options: {
              cacheName: "endeavor-journal-markdown",
              expiration: {
                maxEntries: 12,
              },
            },
          },
          {
            urlPattern: /\/assets\/KaTeX_.*\.(?:woff,woff2,ttf)$/,
            handler: "CacheFirst",
            options: {
              cacheName: "endeavor-katex-fonts",
              expiration: {
                maxEntries: 30,
              },
            },
          },
          {
            urlPattern: /\/assets\/chat-(?:messenger-art|drawer)-.*\.(?:js|css)$/,
            handler: "CacheFirst",
            options: {
              cacheName: "endeavor-chat-assets",
              expiration: {
                maxEntries: 10,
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
          const mapped = CHUNK_NAME_MAP[chunkInfo.name];
          if (mapped) {
            return `assets/${mapped}-[hash].js`;
          }
          if (
            !chunkInfo.isEntry &&
            chunkInfo.moduleIds.some((id) =>
              /[\\/]node_modules[\\/](?:react-markdown|remark-gfm|remark-wiki-link)[\\/]/.test(
                id
              )
            )
          ) {
            return "assets/journal-markdown-core-[hash].js";
          }
          return "assets/[name]-[hash].js";
        },
        assetFileNames(assetInfo) {
          const name = assetInfo.names?.[0] ?? "";
          for (const [prefix, mapped] of ASSET_PREFIX_MAP) {
            if (name.startsWith(prefix)) {
              return `assets/${mapped}-[hash][extname]`;
            }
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
