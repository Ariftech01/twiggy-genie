# Security Audit Summary — Twiggy Genie

| # | Security Control | Enforcement Location | Status |
|---|---|---|---|
| 1 | No secrets in frontend bundle | `frontend/src/services/api.ts` (only `VITE_API_URL`) | **PASS** |
| 2 | `.env` and `*.db` excluded from Git | `.gitignore` | **PASS** |
| 3 | Unauthenticated MCP requests rejected | `backend/src/mcp/server.ts` (`401`) | **PASS** |
| 4 | Cross-user cart isolation | `backend/src/commerce/index.ts` (`userId` from token) | **PASS** |
| 5 | Cross-user order access rejected | `commerce.trackOrder` / `cancelOrder` (`403`) | **PASS** |
| 6 | Cross-user confirmation reuse rejected | `commerce.placeOrder` (`403`) | **PASS** |
| 7 | Confirmation replay rejected | Atomic `updateMany(consumedAt: null)` + `@unique` (`409`) | **PASS** |
| 8 | Expired confirmation rejected | `expiresAt < now()` (`410`) | **PASS** |
| 9 | Duplicate order under concurrency prevented | `prisma.$transaction` + `P2002`/`P2034` → `409` (Test #11) | **PASS** |
| 10 | Price manipulation blocked | Prices always queried from DB inside `commerce/` | **PASS** |
| 11 | Quantity limits enforced | Zod + `addToCart` (`1..50`) | **PASS** |
| 12 | Diet bypass blocked (`veg`, `jain`, `eggetarian`) | `guardrails.checkDietCompliance` (Test #1, #2) | **PASS** |
| 13 | Allergen bypass blocked (incl. aliases) | `guardrails.checkAllergenCompliance` (Test #3, #4) | **PASS** |
| 14 | High-value (`> ₹2,000`) confirmation enforced | Backend `HIGH_VALUE_CONFIRMATION_REQUIRED` + agent re-prompt (Test #5, #15) | **PASS** |
| 15 | Prompt injection neutralized & isolated | `sanitizeUntrustedText` + trusted/untrusted prompt split (Test #6–7, #17) | **PASS** |
| 16 | Unauthorized cancellation rejected | `commerce.cancelOrder` ownership + state machine | **PASS** |
| 17 | Revoked session tokens rejected | DB-backed `Session.revokedAt` (Test #14) | **PASS** |
| 18 | Error sanitization in production | Fastify `setErrorHandler` hides 500 details when `NODE_ENV=production` | **PASS** |
| 19 | Production CORS configurable | `CORS_ORIGIN` env var (no hardcoded `*` in prod) | **PASS** |
| 20 | External HTTPS & live MCP Inspector check | Pending production deployment | **BLOCKED** |
