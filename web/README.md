# Dashboard

Next.js frontend for the client_manager API. French UI, EUR, single user.

Run it from the repository root — `../dev.sh up` starts postgres, the API and
this dashboard together and prints the URLs. To run only this half against an
API that is already up:

```bash
pnpm install
pnpm dev            # http://localhost:3001
```

| Command | |
|---|---|
| `pnpm dev` | dev server on :3001 |
| `pnpm build` | production build (also type-checks) |
| `pnpm lint` | Biome |
| `pnpm check:logic` | assert the derived dashboard logic against a live API |

## Shape

| Path | |
|---|---|
| `src/app/` | one folder per screen; every page is a client component |
| `src/lib/api.ts` | the only module that knows the API's quirks |
| `src/lib/types.ts` | mirrors the entities in `../client_manager.tr` |
| `src/lib/format.ts` | epoch↔Date, fr-FR dates, EUR |
| `src/lib/derive.ts` | ordering, reminder buckets, clients à relancer |
| `src/lib/actions.ts` | writes that need more than one API call |
| `src/lib/hooks.ts` | SWR keys and cache invalidation |
| `src/components/ui/` | shadcn (`base-sera` style, Base UI primitives) |

Design tokens in `src/app/globals.css` are shared with
`skalable-web-centdeux`, with the marketing site's 18px body copy and
scroll animations dropped — this is a dense admin UI.

## Talking to the API

`next.config.ts` rewrites `/api/*` to `http://127.0.0.1:3000`. That is not a
convenience: the Trust-generated server sends no CORS headers, so the browser
can only reach it same-origin. Point it elsewhere with `API_ORIGIN`.
