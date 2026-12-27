# Twiggy Genie — System Architecture

## 1. High-Level Architecture

```mermaid
flowchart LR
    WebUI["React + Vite Frontend"] -->|REST + SSE| API["Fastify Backend API"]
    ExtClient["Claude Desktop / Cursor / MCP Inspector"] -->|Streamable HTTP + Bearer| MCP["MCP Server (/mcp)"]
    API --> Agent["Genie AI Agent"]
    Agent -->|Shared Tool Dispatcher| Commerce["Authoritative Commerce Service"]
    MCP -->|8 Registered Tools| Commerce
    Commerce --> Guardrails["Deterministic Guardrails"]
    Commerce --> DB["Prisma ORM (SQLite dev / PostgreSQL prod)"]
    Sim["Order Lifecycle Simulator"] --> DB
    Sim -->|EventEmitter| SSE["Order Tracking SSE Stream"]
```

Both **Genie** (the web assistant) and **external MCP clients** invoke the exact same authoritative commerce logic and backend guardrails. There is no separate mock ordering path for the UI.

---

## 2. Authentication & User Isolation

- Passwords are hashed with **bcryptjs**.
- Tokens are signed JWTs backed by a persisted `Session` table (`tokenHash`, `expiresAt`, `revokedAt`) so tokens can be revoked immediately on logout.
- `POST /api/eval/token` always creates a **fresh, isolated** `User` and `UserProfile` row in the database, returning a bearer token valid for both REST routes and `/mcp`.
- No MCP tool accepts a `user_id` argument from the AI model. User identity comes strictly from the verified `Authorization: Bearer <token>` header.
- All carts, confirmations, orders, conversations, and preferences are scoped to `user.id`. Cross-user lookups return `403 Forbidden`.

---

## 3. Order Confirmation Lifecycle (Why Backend-Enforced?)

Placing an order is irreversible and involves money and dietary safety. Relying on an LLM prompt ("ask the user first") is vulnerable to prompt injection and hallucination. Therefore, Twiggy Genie enforces a **two-phase cryptographic confirmation protocol** in backend code:

```mermaid
sequenceDiagram
    participant User
    participant Agent as Genie / MCP Client
    participant API as Commerce Service
    participant DB as Database

    User->>Agent: "Order spicy dosa under ₹300"
    Agent->>API: add_to_cart(dish_id, qty)
    API->>DB: Validate open, diet, allergens & save CartItem
    Agent->>API: preview_order()
    API->>DB: Persist OrderConfirmation (single-use ID, snapshotHash, expiresAt=+5m)
    API-->>Agent: preview + confirmation_id
    Agent-->>User: Display preview & ask explicit confirmation
    User->>Agent: "Yes, place the order"
    Agent->>API: place_order(confirmation_id, confirm_high_value?)
    API->>DB: Atomic tx: verify owner, expiry, unconsumed, snapshotHash, diet, allergens, open, >₹2000 rule
    DB-->>API: Consume confirmation + create Order + clear Cart
    API-->>Agent: Order PLACED
```

- Any cart modification increments `cart.version`, invalidating previously issued confirmation IDs.
- `place_order` runs inside `prisma.$transaction` with an atomic `updateMany` conditional on `consumedAt: null` and `expiresAt >= now()` to prevent race-condition replay attacks.
- Orders exceeding **₹2,000** require `confirm_high_value: true` explicitly enforced by the backend.

---

## 4. Guardrail Enforcement

All guardrails live in `backend/src/guardrails/index.ts`:

1. **Dietary Rules**:
   - `veg`: only `veg_type === 'veg'`.
   - `jain`: only `veg_type === 'veg'` and `jain_friendly === true`.
   - `eggetarian`: allows `veg` and `egg`, rejects `nonveg`.
   - `nonveg`: allows all diet types subject to allergen exclusions.
2. **Allergen Normalization**: Maps common aliases (`peanuts` → `peanut`, `milk`/`lactose`/`paneer` → `dairy`, `tree nuts` → `tree_nut`, `prawn`/`shrimp` → `shellfish`, etc.) and checks set intersections before `add_to_cart`, `preview_order`, and `place_order`.
3. **Restaurant Availability**: `is_open: false` restaurants are strictly blocked from accepting items or orders.
4. **Prompt Injection Defense**:
   - Untrusted restaurant descriptions are scanned and neutralized (`[UNTRUSTED_TEXT_REDACTED]`) before exposure to LLMs.
   - The system prompt explicitly separates trusted user profile facts from untrusted retrieved data.
   - Even if an LLM were tricked, backend tools never allow retrieved text to modify user address, identity, diet, allergens, or confirmation requirements.

---

## 5. ETA Calculation

```text
road_distance_km = haversine(restaurant.lat, restaurant.lng, user.lat, user.lng) * ROAD_DISTANCE_MULTIPLIER (1.3)
travel_minutes   = max(5, round((road_distance_km / AVG_TRAVEL_SPEED_KMPH (22)) * 60))
ETA_minutes      = dish.prep_minutes + travel_minutes
```

City-centre coordinates are assigned automatically when evaluation profiles omit exact coordinates.

---

## 6. Database Schema Entities

13 relational models in `backend/prisma/schema.prisma` (with an identical PostgreSQL production copy in `backend/prisma/schema.postgresql.prisma`):

- `User`, `UserProfile`, `Session`, `UserPreference`
- `Restaurant`, `Dish` (original dataset IDs `R001`–`R120`, `D0001`–`D3000` preserved)
- `Cart`, `CartItem`, `OrderConfirmation`
- `Order`, `OrderItem`
- `Conversation`, `ConversationMessage`

---

## 7. Design Trade-offs

- **SQLite locally + PostgreSQL schema ready**: Enables immediate zero-config local execution, seeding, testing, and evaluation without requiring Docker or a running Postgres server on the developer machine, while keeping a drop-in Neon PostgreSQL schema for production.
- **Stateless Streamable HTTP MCP transport**: Each `POST /mcp` request creates an isolated per-user `McpServer` instance bound to the verified bearer token. This scales horizontally without sticky sessions and eliminates cross-tenant state leakage.
- **Configurable LLM adapter with local fallback**: Uses native `fetch` against Gemini and OpenAI-compatible endpoints (minimizing dependencies) and gracefully falls back to a deterministic tool-calling engine when no API key is configured.
