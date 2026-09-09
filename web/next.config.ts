import type { NextConfig } from "next";

// The Trust-generated API has no CORS layer, so the browser cannot call it
// cross-origin. Proxying /api/* through Next keeps every request same-origin
// and means no backend change is needed.
//
// Rewrites are resolved when the app is built, not when it starts, so
// API_ORIGIN has to be set at build time — the deploy workflow passes the
// production API port. Locally the default matches ./dev.sh.
const apiOrigin = process.env.API_ORIGIN ?? "http://127.0.0.1:3000";

const nextConfig: NextConfig = {
  // Ships a self-contained server.js plus a minimal node_modules, which is
  // what the deploy rsyncs to /srv/client-manager/releases/<sha>.
  output: "standalone",

  rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiOrigin}/:path*`,
      },
    ];
  },
};

export default nextConfig;
