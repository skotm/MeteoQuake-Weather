import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// GitHub Pages: https://skotm.github.io/MeteoQuake-Weather/
export default defineConfig({
  base: "/MeteoQuake-Weather/",
  plugins: [
    react(),
    VitePWA({
      // 更新は勝手に適用せず、アプリ内の案内から再読み込みしてもらう。
      registerType: "prompt",
      injectRegister: false,
      workbox: {
        // 地図チャンクと市区町村辞書は必要になるまで落とさない（軽量化前提）。
        // GIF書き出し用のgifencも書き出し時まで落とさない。
        globIgnores: ["**/MapTab-*.js", "**/MapTab-*.css", "**/municipalities.json", "**/gifenc-*.js"],
        maximumFileSizeToCacheInBytes: 1024 * 1024,
        cleanupOutdatedCaches: true,
      },
      manifest: {
        name: "MeteoQuake-Weather",
        short_name: "MQW",
        description: "気象専門アプリ MeteoQuake-Weather",
        lang: "ja",
        id: "./",
        start_url: "./",
        scope: "./",
        display: "standalone",
        background_color: "#0b1220",
        theme_color: "#0b1220",
        categories: ["weather", "utilities"],
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
        ],
        shortcuts: [
          { name: "ホーム", short_name: "ホーム", url: "./?tab=home", icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }] },
          { name: "地図", short_name: "地図", url: "./?tab=map", icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }] },
          { name: "モデル比較", short_name: "モデル比較", url: "./?tab=models", icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }] },
        ],
      },
    }),
  ],
  build: {
    // 地図エンジン等の大きなチャンクは遅延読み込み前提。警告ではなく
    // scripts/check-bundle.mjs の予算チェックで管理する。
    chunkSizeWarningLimit: 1200,
  },
});
