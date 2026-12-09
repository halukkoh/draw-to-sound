import { defineConfig } from "vite";

// SharedArrayBuffer (control queue between the vision worker and the
// AudioWorklet) requires a cross-origin isolated page.
// "credentialless" lets us still load the hand model from Google's CDN.
const isolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
};

export default defineConfig({
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
  worker: { format: "es" },
  build: {
    target: "es2022",
    rollupOptions: { input: { main: "index.html", lab: "lab.html" } },
  },
});
