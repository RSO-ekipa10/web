import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The realm's redirect addresses and payments' return pages name port 5173, so it must not drift to a free one.
const DEV_PORT = 5173;
const PREVIEW_PORT = 4173;

// Same origin as in the cluster: the API and the mock checkout page go through a local gateway.
// The sign-in itself goes straight to the issuer in public/config.json.
const gatewayUrl = process.env["GATEWAY_URL"] ?? "http://localhost:8000";
const throughGateway = Object.fromEntries(["/v1", "/checkout"].map((prefix) => [prefix, gatewayUrl]));

export default defineConfig({
  plugins: [react()],
  build: { target: "es2023", sourcemap: false },
  server: { port: DEV_PORT, strictPort: true, proxy: throughGateway },
  preview: { port: PREVIEW_PORT, strictPort: true, proxy: throughGateway },
});
