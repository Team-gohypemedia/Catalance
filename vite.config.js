import path from "path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import pageSeo from "./scripts/vite-plugin-page-seo.js"

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), pageSeo()], // round 8 (W2): per-route index.html
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    sourcemap: true,
  },
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:5000",
        changeOrigin: true,
      },
    },
  },
})
