import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
export default defineConfig({
  envDir: resolve(import.meta.dirname, "../.."),
  plugins: [react(), tailwindcss()],
});
