import { createApi } from "./api";

// The browser's `api` reaches Trust through next.config.ts's /api/* rewrite.
// Server-side there is no rewrite to lean on, so the origin has to be spelled
// out — and note the difference in *when* it is read: the rewrite is resolved
// at build time, this at runtime. On the VPS that means the systemd unit has
// to carry API_ORIGIN, because the build's baked-in value never reaches here.
//
// The API is unauthenticated and bound to localhost. The gate in front of it
// is web/src/proxy.ts; anything calling this is already past it. Server-only,
// by the same convention as mail.ts — never import this from a component.
export const serverApi = createApi(
  process.env.API_ORIGIN ?? "http://127.0.0.1:3000",
);
