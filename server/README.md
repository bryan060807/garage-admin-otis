# Garage Admin Otis control plane

This directory is the migrated Node-only Garage control-plane boundary. It keeps
PM2, Windows filesystem/process access, loopback health probes, and the Fedora
admin bridge out of Vinext edge route handlers.

The current slice keeps inventory, health checks, and bounded logs read-only and
adds a guarded `restart-service` proposal workflow: observe, propose, human
review, then approve or reject. Approval records authority for a future
workflow only. No restart, execution, verification, arbitrary command, script,
argument, file-path, or direct executor route is mounted.

Action proposal state is held behind an `ActionStore` interface. This release
uses the in-memory implementation only: proposals and audit events reset when
the control-plane process restarts. API responses and the dashboard label this
storage as volatile. No JSON file, SQLite, Postgres, GAv2 state, worker proposal,
or memory proposal is used.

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
into this repository. Proposal records include inactive ASOS-ready fields such
as `caseId`, `authoritySource`, `evidenceRefs`, `expectedVersion`,
`idempotencyKey`, and null external/execution/verification results. The server
does not contact ASOS.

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

## Guarded action routes

The only mounted action routes are:

- `GET /actions/proposals`
- `POST /actions/proposals`
- `GET /actions/proposals/:proposalId`
- `POST /actions/proposals/:proposalId/approve`
- `POST /actions/proposals/:proposalId/reject`

Every action POST requires JSON, a bounded body, and `X-AIBRY-AUTH`. The server
compares it with `GARAGE_API_AUTH_TOKEN` using a timing-safe digest comparison.
Missing server configuration fails closed with `503`; missing or invalid request
credentials return `401` or `403`. The token is never returned or logged.
Read-only service routes retain their existing behavior.

Operator identity is server-owned through `GARAGE_OPERATOR_ID` and
`GARAGE_OPERATOR_DISPLAY_NAME`; caller identity fields are rejected. Proposal
TTL is configured by `ACTION_PROPOSAL_TTL_MS`, defaults to `1800000` (30
minutes), and is clamped between one minute and 24 hours. The frontend proxies
only the exact allowlisted paths above, applies same-origin checks to mutations,
and never falls back to GAv2 for state-changing transport failures.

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
