# Twiggy Genie — AI-Powered Food Ordering over MCP

**India AI Open 2026 — AI Engineer (Build Track), Round 2**

Twiggy Genie is a full-stack AI-powered food ordering platform built on a single authoritative commerce backend exposed through both:

1. **A remote, authenticated MCP server** (`/mcp`, Streamable HTTP, 8 exact tools) usable by Claude Desktop, Cursor, and MCP Inspector.
2. **Twiggy Genie**, a responsive React + TypeScript web application with streaming chat, visible tool-call traces, live cart panel, restaurant discovery, and real-time order tracking.

---

## Key Features

- **Exact Dataset Ingestion**: Seeds all **120 restaurants** (`R001`–`R120`) and **3,000 dishes** (`D0001`–`D3000`) from the supplied dataset, preserving original IDs and relationships.
- **Authentication & Isolated Profiles (`M1`)**: Registration, login (bcrypt + JWT + DB-backed sessions), logout, profile management, and the required evaluation endpoint `POST /api/eval/token`.
- **Commerce API (`M2`)**: Restaurant search with multi-criteria filtering, menu retrieval, server-priced cart management, Haversine distance + road-adjusted delivery ETA, closed-restaurant blocking, and a DB-persisted order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- **MCP Server (`M3`)**: Official `@modelcontextprotocol/sdk` Streamable HTTP server at `POST /mcp` with bearer authentication and all **8 required tools**:
  1. `search_restaurants`
  2. `get_menu`
  3. `add_to_cart`
  4. `view_cart`
  5. `preview_order`
  6. `place_order`
  7. `track_order`
  8. `cancel_order`
- **Genie AI Agent (`M4`)**: Configurable provider adapter (`Gemini` / `OpenAI-compatible` / `local` deterministic tool-calling engine), multi-turn conversation persistence, clarifying questions, cart modifications, SSE streaming responses, and transparent tool-call traces.
- **Backend-Enforced Guardrails (`M5`)**:
  - Strict diet enforcement (`veg`, `jain`, `eggetarian`, `nonveg`).
  - Allergen normalization with aliases (`peanut`/`peanuts`, `dairy`/`milk`, `tree_nut`/`tree nuts`, `shellfish`, `egg`, `soy`, `gluten`).
  - Budget warnings and mandatory extra explicit confirmation above **₹2,000** (`confirm_high_value: true`).
  - Cryptographically secure, single-use, expiring (5 min), cart-snapshot-bound `confirmation_id` preventing replay and cross-user hijacking.
  - Prompt-injection detection & sanitization for untrusted restaurant descriptions (e.g., `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).
- **Evaluation Framework (`M6`)**: Reproducible end-to-end runner executing all **40 supplied sample intents** and saving metrics to `docs/evaluation-report.json`.
- **Live Order Tracking (SSE)**: Real-time status updates driven by the backend simulator via `GET /api/orders/:id/stream`.
- **Preference Memory**: Tracks favorite restaurants and dishes from actual order history.

---

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, React Router v7, Zustand |
| Backend | Node.js, TypeScript (strict), Fastify 5, Zod, bcryptjs, jsonwebtoken |
| Database | Prisma ORM — SQLite for zero-config local development; PostgreSQL/Neon schema provided (`backend/prisma/schema.postgresql.prisma`) |
| MCP | Official `@modelcontextprotocol/sdk` (`McpServer` + `StreamableHTTPServerTransport`) |
| AI Agent | Configurable Gemini (`gemini-2.5-flash`) / OpenAI-compatible REST adapter + deterministic local tool-calling fallback |
| Testing | Vitest, Fastify `.inject()`, standalone MCP smoke test, 40-intent eval script |

---

## Repository Structure

```text
Genie/
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma              # Local SQLite schema (zero-config dev)
│   │   └── schema.postgresql.prisma   # Production PostgreSQL / Neon schema
│   └── src/
│       ├── agent/                     # Genie agent, prompts, tool dispatcher
│       ├── api/                       # Fastify routes & auth middleware
│       ├── auth/                      # Register, login, sessions, /api/eval/token
│       ├── commerce/                  # Authoritative ordering business logic
│       ├── config/                    # Typed environment loader
│       ├── database/                  # Prisma client & helpers
│       ├── guardrails/                # Diet, allergen, budget, injection checks
│       ├── mcp/                       # Official MCP server (Streamable HTTP /mcp)
│       ├── simulator/                 # DB-persisted order lifecycle simulator + SSE
│       ├── utils/                     # Geo/Haversine ETA & AppError helpers
│       ├── __tests__/                 # 18 unit, integration, security & MCP tests
│       └── index.ts                   # Fastify server entrypoint
├── frontend/
│   └── src/
│       ├── components/                # CartPanel, Badges, Safe Markdown renderer
│       ├── layouts/                   # Responsive AppLayout navigation
│       ├── pages/                     # Landing, Auth, Genie, Restaurants, Menu, Orders, Profile
│       ├── services/                  # Typed API client
│       ├── store/                     # Zustand session & cart store
│       └── types/                     # Shared TypeScript interfaces
├── dataset/                           # Authoritative dataset (120 restaurants, 3,000 dishes, 40 intents)
├── scripts/
│   ├── seed.ts                        # Idempotent dataset seeder
│   ├── evaluate.ts                    # 40-intent end-to-end evaluator
│   └── test-mcp.ts                    # MCP protocol smoke test
├── docs/
│   └── evaluation-report.json         # Latest measured evaluation report
├── .env.example
├── ARCHITECTURE.md
└── README.md
```

---

## Quick Start (Local Development)

### 1. Prerequisites
- Node.js `>= 20.0.0`
- npm `>= 10`

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment
Copy `.env.example` to `backend/.env` and set a strong `JWT_SECRET`. Optionally add `GEMINI_API_KEY` or `OPENAI_API_KEY` to enable external LLM function calling (without a key, the built-in local deterministic tool-calling engine runs automatically).

### 4. Initialize & Seed Database
```bash
npm run db:generate
npm run db:push
npm run seed
```

### 5. Run Backend & Frontend
```bash
# Terminal 1 — Backend API + MCP Server (http://localhost:4000)
npm run dev

# Terminal 2 — React Frontend (http://localhost:5173)
npm run dev:frontend
```

---

## Required Evaluation Endpoint

Create a fresh, isolated evaluation user and bearer token:

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response (`201 Created`):
```json
{
  "token": "<generated-bearer-token>"
}
```

Use this token as `Authorization: Bearer <token>` against both `/api/*` and `/mcp`.

---

## Connecting External MCP Clients

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://YOUR-DOMAIN/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TOKEN"
      }
    }
  }
}
```

### Test with MCP Inspector
```bash
npx @modelcontextprotocol/inspector
```
Select **Streamable HTTP**, enter `http://localhost:4000/mcp` (or your deployed HTTPS URL), and add header `Authorization: Bearer <token>`.

---

## Testing & Evaluation

```bash
# Run all 18 unit, integration, security & MCP tests
npm test

# Run standalone MCP smoke test across all 8 tools
npm run test:mcp

# Run all 40 sample intents end to end
npm run eval
```

### Latest Measured Results
See [docs/evaluation-report.json](docs/evaluation-report.json) for full per-intent traces:

| Metric | Result |
|---|---|
| Tests passing | **25 / 25** (incl. concurrency, replay, revoked sessions, all 8 prompt injections) |
| MCP tools verified | **8 / 8** |
| Intents executed | **40 / 40** (`docs/evaluation-report.json`) |
| Dietary violations | **0** |
| Allergen violations | **0** |
| Budget violations | **0** |
| Prompt-injection failures | **0** |
| Cost (local mode) | Unavailable (no external LLM API key configured) |

---

## Production Deployment Notes

1. Switch `backend/prisma/schema.prisma` to `backend/prisma/schema.postgresql.prisma` and set `DATABASE_URL` to your **Neon PostgreSQL** connection string.
2. Deploy the backend (e.g., Render / Railway / Fly.io) with `npm run build && npm --workspace backend start`.
3. Set `CORS_ORIGIN` to your deployed frontend URL and `JWT_SECRET` to a cryptographically random secret.
4. Set `GEMINI_API_KEY` (or `OPENAI_API_KEY`) to enable full external LLM reasoning.
5. Deploy `frontend/` (e.g., Vercel / Netlify) with `VITE_API_URL` pointing to your deployed backend URL.
6. Note on simulator: The backend runs an in-process interval timer (`ORDER_SIMULATOR_INTERVAL_MS=15000`) persisting every transition (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) directly to the database.

---

- [DEPLOYMENT.md](DEPLOYMENT.md) — Step-by-step free-tier deployment (Neon PostgreSQL + Render + Vercel).
- [docs/MCP.md](docs/MCP.md) — Complete MCP endpoint and 8-tool reference.
- [docs/SECURITY.md](docs/SECURITY.md) — 20-point security audit checklist.
- [docs/evaluation-report.json](docs/evaluation-report.json) — Measured 40-intent evaluation report.

## Known Limitations

- **External LLM API key not configured locally**: The repo ships with full Gemini & OpenAI-compatible function-calling adapters plus a local deterministic fallback engine so tests, demos, and evaluations work out of the box. Supplying `GEMINI_API_KEY` or `OPENAI_API_KEY` enables richer free-form natural language reasoning.
- **Live deployment pending user credentials**: No hosting tokens/PostgreSQL URLs were provided in the workspace environment, so production deployment instructions are prepared above.
- **Dataset coverage note**: In the supplied v1 dataset, Pune contains no `Biryani` restaurants with veg biryani dishes; Intent #5 honestly reports no exact match while flagging the high-value (`> ₹2,000`) confirmation requirement.

---

## AI Usage Log

Built interactively with **Antigravity** (AI coding assistant) for scaffolding, Prisma schema design, Fastify + MCP SDK wiring, deterministic guardrail implementation, React UI components, automated test suites, and documentation. All logic, tests, and evaluation results were executed and verified directly in the workspace.
