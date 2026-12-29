import { defineConfig } from "vite";

// Relative paths let the built site run from any folder, including GitHub Pages.
export default defineConfig({ base: "./", build: { target: "es2022", chunkSizeWarningLimit: 800 } });
