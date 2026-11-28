/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const API = process.env.CIVICVERSE_API ?? "http://127.0.0.1:8103";
// VITE_BASE_PATH=/~user/app/ builds the app for a path prefix (see src/lib/basePath.ts). `vite preview` then serves
// it under that prefix, so the proxy has to accept the API under the prefix too.
const BASE = process.env.VITE_BASE_PATH || "/";
const PREFIX = BASE.replace(/\/$/, "");
const previewProxy = Object.fromEntries(
  ["/api", "/healthz", "/readyz"].flatMap((p) => [
    [p, { target: API }],
    ...(PREFIX ? [[PREFIX + p, { target: API, rewrite: (path: string) => path.slice(PREFIX.length) }]] : []),
  ]),
);

// Content-Security-Policy for the web app. MapLibre needs blob: workers and (optionally) OpenFreeMap tiles,
// sprites and glyphs; React/MapLibre set inline styles. Dev mode additionally needs Vite's inline
// React-refresh preamble and the HMR websocket, so only the dev policy allows inline scripts.
const TILES = "https://tiles.openfreemap.org";
function csp(dev: boolean) {
  return [
    "default-src 'self'",
    `script-src 'self'${dev ? " 'unsafe-inline'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${TILES}`,
    "font-src 'self' data:",
    `connect-src 'self' ${TILES}${dev ? " ws: wss:" : ""}`,
    "worker-src 'self' blob:",
    "child-src blob:",
    "frame-src 'self'",
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Same-origin framing only: the Live demo view shows the app twice side by side in iframes.
    "frame-ancestors 'self'",
  ].join("; ");
}
const securityHeaders = (dev: boolean) => ({
  "Content-Security-Policy": csp(dev),
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN",
  "Permissions-Policy": "camera=(), geolocation=(self), microphone=(self)",
});

export default defineConfig({
  base: BASE,
  plugins: [react(), tailwindcss()],
  server: {
    port: 5175,
    strictPort: true,
    headers: securityHeaders(true),
    proxy: {
      "/api": { target: API, changeOrigin: false },
      "/healthz": { target: API },
      "/readyz": { target: API },
    },
  },
  // The container image serves the production build with `vite preview`. Any Host is accepted there because the
  // public hostname is not known at build time; the API still checks Origin against PUBLIC_APP_ORIGIN.
  preview: {
    port: 5175,
    strictPort: true,
    allowedHosts: true,
    headers: securityHeaders(false),
    proxy: previewProxy,
  },
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: { output: { manualChunks: { maplibre: ["maplibre-gl"] } } },
  },
  test: { environment: "jsdom", globals: true, setupFiles: ["./src/test/setup.ts"], include: ["src/**/*.test.{ts,tsx}"] },
});
