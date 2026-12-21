<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Marquee

Local movie and TV web app (Next.js, React 19, TypeScript, Tailwind 4) over a Markdown
wiki the user owns, with a Claude chat expert. `jetson/` is a separate tree that runs the
app on a headless Jetson Nano ("wikigardener").

## Commands
- `npm run check`: typecheck, lint, unit tests, build, bundle budget. CI runs the same, then `npm run test:e2e`.
- One unit test: `npx vitest run tests/<name>.test.ts`.
- E2E needs `npm run build` first. It uses the mock engine and a throwaway copy of `tests/e2e/fixtures/vault` on port 3999, across iPhone 13, Pixel 5 and desktop profiles.
- Jetson: `python3 -m pytest jetson/tests -q`, plus the scripts in `jetson/ci/` (shellcheck, payload-smoke, py36-compat-check).
- `/check` runs these in CI order and stops at the first failure.

## Architecture
- `app/` pages and `app/api/*` routes. `components/` UI. `lib/` everything else.
- The vault is plain Markdown at `VAULT_PATH` (default `./vault`). Layout is defined in `lib/vault.ts`, paths in `lib/paths.ts`. Write vault files through `lib/atomicWrite.ts`.
- Chat engine is chosen in `lib/engine/index.ts`: `MARQUEE_ENGINE` forces `api`, `agent-sdk` or `mock`; otherwise `ANTHROPIC_API_KEY` picks `api`.
- A chat turn is a server-side background job (`lib/turns.ts`). It keeps running when the phone app is suspended, and the client reconnects from its last event. Only an explicit Stop aborts it.

## Constraints
- First-paint JS is gated by `npm run budget` (`scripts/check-bundle-budget.mjs`). Heavy libraries (force-graph, three.js) must stay lazy.
- Phone is the primary target. Check layout changes against the e2e viewport profiles.
- `jetson/` runs on Python 3.6.9 and GCC 7, as root, headless. Keep scripts idempotent and make optional steps degrade instead of aborting an update.
- Never edit `package-lock.json` or `.env*` by hand. A hook blocks it. Document new variables in `.env.example`.
- `jetson/wikigardener-payload/` is gitignored build output. Confirm before editing it.

## More context
`README.md` (users), `PLAN.md` (performance and mobile plan), `docs/DEVICE-CHECKLIST.md` (manual Safari pass), `jetson/README.md` and `jetson/QUICKSTART.md` (the Nano).
