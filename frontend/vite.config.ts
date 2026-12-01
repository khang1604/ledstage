import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src")
    }
  },
  server: {
    port: 5174,
    strictPort: true,
    host: "localhost"
  },
  clearScreen: false,
  test: {
    environment: "jsdom",
    globals: false,
    include: ["src/__tests__/**/*.test.ts", "src/__tests__/**/*.test.tsx"]
  }
});
