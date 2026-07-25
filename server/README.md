# Garage Admin Otis control plane

This directory is the migrated Node-only Garage control-plane boundary. It keeps
PM2, Windows filesystem/process access, loopback health probes, and the Fedora
admin bridge out of Vinext edge route handlers.

The current consolidation slice is read-only. It provides unified service
inventory, health checks, and bounded logs only. No restart, repair, approval,
execution, or other state-changing route is mounted.

`garage-admin-v2` remains the live Garage Admin runtime while this boundary is
validated for parity. Moving traffic or changing PM2 ownership requires a
separate, explicitly approved cutover.

The retained runtime and the new listener have separate inventory identities and
port settings:

- `garage-admin-v2` uses `LEGACY_GARAGE_ADMIN_V2_PORT=3010`.
- `garage-admin-otis-control-plane` uses `GARAGE_CONTROL_PLANE_PORT=3011`.

These variables contain only non-secret loopback port configuration. Do not
rename the live `garage-admin-v2` PM2 process; it remains the rollback target.

ASOS is a future adapter seam. It is not a dependency and no ASOS code is copied
into this repository.

Postgres-backed memory enrichment and observation writes from Garage Admin V2
are intentionally outside this slice. The service inventory reports that source
as unavailable instead of opening a database boundary here.

## Local process

Run `npm run dev:server` from the repository root for watch mode, or
`npm run start:server` for a normal process. The control-plane binds to
`127.0.0.1:3011` by default. `GARAGE_CONTROL_PLANE_HOST` and
`GARAGE_CONTROL_PLANE_PORT` can override that listener explicitly.
`LEGACY_GARAGE_ADMIN_V2_PORT` independently configures the retained
`garage-admin-v2` inventory and rollback-service health port, default `3010`.

The Vinext same-origin bridge uses `GARAGE_API_BASE_URL` when configured and
defaults to `http://127.0.0.1:3011/` in development. A temporary development
rollback can be enabled only with
`GARAGE_API_ENABLE_DEVELOPMENT_ROLLBACK=true`; its target is configured with
`GARAGE_API_ROLLBACK_BASE_URL` and defaults to `http://127.0.0.1:3010/`.
Rollback is attempted only when the primary listener cannot be reached, not for
HTTP failures, redirects, or state-changing requests.

Live GAv2 parity checks are opt-in. With both read-only servers already running,
set `GARAGE_CONTROL_PLANE_PARITY_TESTS=true` and run `npm run test:server`.
These tests call only inventory, health, and bounded-log GET endpoints.

## Admin bridge configuration

The Node server loads repository-root `.env.local` and then `.env` with Node's
built-in environment loader. Existing operating-system variables retain highest
precedence, followed by `.env.local`, `.env`, and code defaults. Missing files
are allowed; malformed files fail startup without echoing their contents.

Configure the read-only Fedora/admin provider with:

- `ADMIN_BRIDGE_BASE_URL` — an HTTP(S) origin with no path, query, fragment, or embedded credentials.
- `ADMIN_BRIDGE_TOKEN` — optional server-only authentication token; never returned by health or diagnostics.
- `ADMIN_BRIDGE_TIMEOUT_MS` — request timeout, default `10000`.

There is no implicit local bridge. A loopback fallback is attempted only when
`ADMIN_BRIDGE_LOCAL_FALLBACK_ENABLED=true`; its URL is set with
`ADMIN_BRIDGE_LOCAL_FALLBACK_URL` and defaults to `http://127.0.0.1:4000`.
Fallback configuration is server-only and must remain disabled unless an
operator explicitly needs that local topology.

Run `npm run diagnose:bridge` from the repository root for a read-only
connectivity check. It calls only admin health and discovery GET endpoints and
prints sanitized endpoint, status, duration, discovery path, and error category.
It never prints tokens, headers, response bodies, URL credentials, paths, or
queries, and exits nonzero unless both health and discovery succeed.
