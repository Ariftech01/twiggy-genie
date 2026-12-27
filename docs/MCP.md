# Twiggy Genie — MCP Server Reference

- **Endpoint**: `POST /mcp`
- **Transport**: Streamable HTTP (`@modelcontextprotocol/sdk`, stateless per-request server)
- **Authentication**: `Authorization: Bearer <token>` (JWT validated against DB-backed revocable `Session`)
- **Authorization invariant**: No tool accepts a caller-supplied `user_id`. All reads and mutations are strictly scoped to the authenticated user.

---

## Client Configuration (Claude Desktop / Cursor / MCP Inspector)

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

Generate a token for automated evaluation or testing:

```bash
curl -X POST https://YOUR-DOMAIN/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

---

## Registered Tools (Exact Names)

| Tool | Inputs | Purpose | Guardrails |
|---|---|---|---|
| `search_restaurants` | `city?`, `cuisine?`, `query?`, `min_rating?`, `max_price?`, `max_eta_minutes?`, `min_spice_level?`, `diet?`, `exclude_allergens?`, `only_open?`, `limit?` | Search restaurants respecting user profile | Sanitizes prompt-injected descriptions; computes Haversine ETA |
| `get_menu` | `restaurant_id`, `veg_type?`, `jain_only?`, `exclude_allergens?`, `min_spice_level?`, `max_spice_level?`, `max_price?`, `query?` | Retrieve dishes for a restaurant (e.g., `R001`) | Tags `allowed_for_user` & `restriction_reason`; sanitizes description |
| `add_to_cart` | `dish_id`, `quantity` (1–50), `replace_cart?` | Add a dish (e.g., `D0001`) to user's cart | Enforces `is_open`, diet, allergens, DB prices; bumps `cart.version` |
| `view_cart` | *(none)* | View user's cart with authoritative total & ETA | Scoped strictly to authenticated user |
| `preview_order` | *(none)* | Generate preview + single-use `confirmation_id` | Revalidates open/diet/allergens; binds SHA-256 snapshot; expires in 5 min |
| `place_order` | `confirmation_id`, `confirm_high_value?` | Place order atomically | Verifies owner, expiry, unconsumed, snapshot hash, open, diet, allergens, `> ₹2,000` rule; atomic `updateMany` inside `$transaction` |
| `track_order` | `order_id` | Get live lifecycle status & timestamps | Enforces order ownership |
| `cancel_order` | `order_id`, `reason?` | Cancel order if eligible | Only `PLACED` / `ACCEPTED` orders owned by user |
