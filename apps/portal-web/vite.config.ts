import react from "@vitejs/plugin-react";
import type { OutgoingHttpHeaders, OutgoingHttpHeader } from "node:http";

import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const strictResponsePrefixes = [
  "/auth",
  "/bff",
  "/api",
  "/signin-oidc",
  "/signout-callback-oidc",
  "/health",
  "/assets",
  "/src",
  "/@vite",
  "/@react-refresh",
  "/node_modules",
];

export function referrerPolicyForRequest(
  method = "GET",
  requestUrl = "/",
  contentType = "",
  status = 200,
) {
  if (method !== "GET" && method !== "HEAD") return "no-referrer";
  if (
    status < 200 ||
    status >= 300 ||
    contentType.split(";", 1)[0].trim() !== "text/html"
  )
    return "no-referrer";
  const path = new URL(requestUrl, "http://127.0.0.1").pathname;
  return strictResponsePrefixes.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  )
    ? "no-referrer"
    : "same-origin";
}

export function isCanonicalDevelopmentRequest(host = "", requestUrl = "") {
  return (
    host === "127.0.0.1:5173" &&
    requestUrl.startsWith("/") &&
    !requestUrl.startsWith("//")
  );
}

function responseSpecificReferrerPolicy(): Plugin {
  return {
    name: "aliss-response-specific-referrer-policy",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!isCanonicalDevelopmentRequest(request.headers.host, request.url)) {
          response.setHeader("Referrer-Policy", "no-referrer");
          response.setHeader("Cache-Control", "no-store");
          response.statusCode = 400;
          response.end();
          return;
        }
        const requestMethod = request.method;
        const requestUrl = request.url;
        const writeHead = response.writeHead;
        response.writeHead = function (
          statusCode: number,
          statusMessageOrHeaders?:
            string | OutgoingHttpHeaders | OutgoingHttpHeader[],
          headers?: OutgoingHttpHeaders | OutgoingHttpHeader[],
        ) {
          response.setHeader(
            "Referrer-Policy",
            referrerPolicyForRequest(
              requestMethod,
              requestUrl,
              String(response.getHeader("Content-Type") ?? ""),
              statusCode,
            ),
          );
          return Reflect.apply(
            writeHead,
            this,
            typeof statusMessageOrHeaders === "string"
              ? [statusCode, statusMessageOrHeaders, headers]
              : [statusCode, statusMessageOrHeaders],
          );
        };
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [responseSpecificReferrerPolicy(), react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    hmr: false,
    proxy: {
      "/auth": { target: "http://127.0.0.1:8080", changeOrigin: true },
      "/bff": { target: "http://127.0.0.1:8080", changeOrigin: true },
      "/api": { target: "http://127.0.0.1:8080", changeOrigin: true },
      "/signin-oidc": { target: "http://127.0.0.1:8080", changeOrigin: true },
      "/signout-callback-oidc": {
        target: "http://127.0.0.1:8080",
        changeOrigin: true,
      },
      "/health": { target: "http://127.0.0.1:8080", changeOrigin: true },
    },
    headers: {
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self' http://localhost:8080; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; media-src 'none'; manifest-src 'self'",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Permissions-Policy":
        "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
