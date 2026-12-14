import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// GitHub Pages: https://skotm.github.io/MeteoQuake-Weather/
export default defineConfig({
  base: "/MeteoQuake-Weather/",
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      workbox: {
        // 地図チャンクは初回表示まで落とさない（軽量化前提）。
        globIgnores: ["**/MapTab-*.js", "**/MapTab-*.css"],
        maximumFileSizeToCacheInBytes: 1024 * 1024,
      },
      manifest: {
        name: "MeteoQuake-Weather",
        short_name: "MQW",
        description: "気象専門アプリ MeteoQuake-Weather",
        lang: "ja",
        display: "standalone",
        background_color: "#0b1220",
        theme_color: "#0b1220",
        icons: [{ src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
      },
    }),
  ],
  build: {
    // 地図エンジン等の大きなチャンクは遅延読み込み前提。警告ではなく
    // scripts/check-bundle.mjs の予算チェックで管理する。
    chunkSizeWarningLimit: 1200,
  },
});
