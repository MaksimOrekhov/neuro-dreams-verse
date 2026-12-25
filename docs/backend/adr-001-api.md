# ADR 001 · Local API boundary

Accepted for NDV-026. The first client is the existing mobile-first Vue gallery. The public GitHub Pages build remains self-contained. No production service, login or publication endpoint is enabled here.

## Decision and ownership

One NestJS process composes modules in `server/src/application.ts`. Each module exports its application services or typed ports explicitly. Dependencies point from controllers to application services to domain rules. Infrastructure implements ports and owns PostgreSQL or filesystem details. Do not import another module's repositories, mutable state, database models or HTTP controllers.

| Boundary | Owns | Permitted dependencies |
| --- | --- | --- |
| HTTP | Request IDs, transport limits, validation, public errors and access logs | Express, NestJS and Zod |
| Operations | Liveness, storage probes and pool shutdown | Bootstrap configuration and storage adapter |
| Public API | Versioned public controllers and allowlisted response schemas | HTTP conventions and public application interfaces |
| [Catalog API](catalog-api.md), #42 | Works, releases, membership, ordering and published revision | Storage ports and Media read interface |
| Media, planned in #41 | Immutable objects, hashes, versions and reference checks | Object storage and persistence adapters |
| [Identity](identity.md), optional #44 | Local viewer accounts and revocable sessions | Independent of catalog and author authority |
| [Library](library.md), optional #45 | Saved references and operation receipts | Library uses verified identity and catalog IDs |
| Publishing, planned in #47 | Author commands and atomic visibility | Explicit Catalog, Media and Identity interfaces |

Keep the public module safe to instantiate offline for contract generation. Move storage wiring into a shared infrastructure module when there is a second database consumer. Avoid a pool per controller. The composition root supplies configuration. Domain logic has no dependency on HTTP, Vue or environment variables.

The application service that owns a command opens one transaction and passes a scoped unit of work to participating repositories. Controllers never issue SQL. Today only the bootstrap command writes data, under a transaction-level lock. Future publication will verify immutable objects before a short transaction exposes references. Failed commits leave unreferenced objects for scheduled cleanup. Keep network calls outside transactions. Library updates will write the mutation, revision and retry receipt atomically.

## HTTP surface

- GET /health/live returns 200 with status alive while the process can respond. No storage dependency.
- GET /health/ready returns 200 with status ready after a PostgreSQL query confirms bootstrap version 1 and the media directory has read and traversal access (read-only API mount). It returns 503 during an outage and recovers on the next successful probe. [NDV-027](database.md) also requires exact migration hashes and readable catalog relations. Only the migration service receives owner credentials.
- [GET and HEAD /media/v1/{name}](media-storage.md) are the binary operations in the same generated contract. Only published versions are accessible.
- GET /api/v1/capabilities returns version v1 and maxJsonBytes. It accepts no query fields. This describes the local HTTP API, independently of the Studio CLI protocol.
- Added optional fields may stay in v1. Breaking changes require a new version and an explicit client migration. Do not expose private operations in PublicApiModule.

The Vite proxy preserves the browser origin. Open the numeric loopback URL from the [runbook](README.md). Every method except GET, HEAD and OPTIONS requires an exact Origin matching http://127.0.0.1 and the configured NDV_WEB_PORT, default 5173. Missing, null and foreign origins fail closed. Origin checking does not establish identity. Session authentication and CSRF controls belong to #44. Native development must use the same configured web port in the API and browser.

Requests with a body use application/json, at most 65,536 bytes, uncompressed. Safe methods reject bodies. Apply StrictInput with z.strictObject to each input boundary. Reject unknown keys and implicit coercion. Any future binary upload needs a separate streaming policy. Use explicit Nest injection tokens and parameter pipes so development via tsx works without inferred decorator metadata.

The server issues its own UUID in X-Request-Id. Logs contain only that ID, method, status and elapsed milliseconds. Never log URLs with query strings, cookies, credentials, bodies or raw driver exceptions. The response exposes at most 20 field issues. A dollar sign identifies a document-level error.

```json
{
  "code": "INVALID_REQUEST",
  "requestId": "4cf06679-38aa-4ac8-86b7-6387952e24b7",
  "fields": [{ "field": "$", "code": "unrecognized_keys" }],
  "retryable": false
}
```

| Status | Code | Client action |
| --- | --- | --- |
| 400 | INVALID_REQUEST | Correct malformed JSON, body or fields |
| 401 | UNAUTHENTICATED | Obtain a valid session |
| 403 | FORBIDDEN | Check origin and permission |
| 404 | NOT_FOUND | Check URL or refresh the catalog |
| 409 | CONFLICT | Reload the revision and reconcile |
| 413 | PAYLOAD_TOO_LARGE | Reduce the payload |
| 415 | UNSUPPORTED_MEDIA_TYPE | Send uncompressed JSON |
| 429 | RATE_LIMITED | Back off and respect Retry-After when supplied |
| 500 | INTERNAL_ERROR | Keep the request ID for diagnosis |
| 503 | UNAVAILABLE | Wait for readiness and retry with bounded backoff |

Only 429 and 503 signal retryability. Retry writes only with documented idempotency protection. These are shared conventions. Accounts, business conflicts and rate-limit policy are future features.

## Lifecycle and verification

Boot validates database settings, port ranges, bind address and absolute media root. In Compose, listen inside the isolated network. In the native loop the default is 127.0.0.1. On SIGINT or SIGTERM Nest closes its HTTP listener, drains accepted requests and then releases the PostgreSQL pool in onApplicationShutdown. A forced process kill cannot guarantee completion.

Server dependency install scripts are disabled in server/.npmrc, CI and the server Docker build. From server/ after npm ci, run npm run contract:generate to build and regenerate [OpenAPI](../../server/openapi.json) and [Vue client types](../../app/src/generated/api.d.ts). Only explicitly registered public, identity and library operation schemas participate. No Swagger UI or private specification endpoint is mounted. Commit both outputs with route changes. Type-only imports such as `import type { operations } from './generated/api'` keep the NestJS runtime out of Vue.

Use npm run lint, npm run format:check, npm run typecheck, npm test and npm run build independently. npm run contract:check rebuilds and compares both files without credentials. For npm run test:integration use a disposable PostgreSQL 17 database, the ndv_test owner environment from [database.md](database.md), a writable temporary media directory and npm run migrate first. The suite creates and drops isolated schemas and random fixture databases with dedicated roles. It never mutates the active bootstrap marker. Test controllers exist only in the integration harness. npm run check runs all checks against this prepared environment. The Linux backend workflow provisions its own service database and temporary media directory.

Rollback by reverting the API change and its generated artifacts together. This milestone adds no database migration. The existing Compose marker and static gallery remain compatible.
