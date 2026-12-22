# Twiggy Genie 🍽️

> **Order food from any AI assistant, over MCP.**  
> Full-stack food delivery platform built for the **India AI Open — AI Engineer (Build)** challenge: a Twiggy Commerce API, a remote Streamable HTTP **MCP server**, and **Genie**, Twiggy's own streaming React AI ordering assistant — all sharing hard, code-level safety guardrails.

---

## Features Implemented

| Requirement | Status | Details |
|---|---|---|
| **M1 Auth & Profile** | ✅ | Scrypt-hashed auth, CSPRNG bearer tokens, per-user isolation, diet (`veg`/`jain`/`eggetarian`/`nonveg`), allergens, city, address & budget. |
| **M2 Commerce API** | ✅ | 120 restaurants & 3,000 dishes across 6 cities seeded into SQLite (`node:sqlite`). ETA = `prep_minutes + distance travel time`. Closed restaurants cannot take orders. Order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`). |
| **M3 MCP Server** | ✅ | Streamable HTTP at `/mcp`, authenticated per user with Bearer token, 8 typed Zod-validated tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`). |
| **M4 Genie Agent** | ✅ | Multi-turn ordering ("make it two", "swap for something less spicy"), asks a clarifying question on ambiguous input, always previews cart & waits for explicit `"yes"` before placing an order. |
| **M5 Code Guardrails** | ✅ | Enforced in code (not just prompts): blocks allergens & diet violations, rejects closed restaurants, requires single-use `confirmation_id` from `preview_order`, requires `confirm_high_value: true` above ₹2,000, sanitizes & ignores prompt injections in restaurant descriptions. |
| **M6 Evals** | ✅ | End-to-end eval script covering all 40 intents in `dataset/twiggy_genie_v1/intents.json`. |
| **G1 Streaming + Tool Trace** | ✅ | SSE streaming chat replies with collapsible MCP tool-call trace cards. |
| **G2 Preference Memory** | ✅ | `"Order my usual"` orders from the user's past order history. |
| **G3 Live Order Tracking** | ✅ | Real-time SSE updates pushed from `/api/orders/stream` into the live order tracker UI. |
| **Bonus** | ✅ | Voice ordering (Web Speech API speech-to-text & TTS replies), Hinglish phrase handling (`ek aur`, `kam teekha`, `haan`, `kuch accha`), time-of-day meal greetings. |

---

## Quick Start

```bash
# 1. Install dependencies
npm --prefix server install
npm --prefix web install

# 2. Seed SQLite database (120 restaurants, 3,000 dishes + demo account)
npm --prefix server run seed

# 3. Build backend & React frontend
npm run build

# 4. Run the server (serves API, /mcp, and built React app on port 3001)
npm run start
```

For local development with hot reload:
```bash
npm run dev:server   # Backend + MCP on http://localhost:3001
npm run dev:web      # React + Vite on http://localhost:5173
```

**Demo Account:** `demo@twiggy.in` / `twiggy123` (Bengaluru · Vegetarian · No Peanut · ₹500 budget · 1 past order for "your usual").

---

## Getting a Test Bearer Token (`POST /api/eval/token`)

Automated tests and external MCP clients can mint an isolated user profile & bearer token in one call:

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response:
```json
{
  "token": "twg_...",
  "user": {
    "id": "U_EVAL_...",
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500,
    "address": "12th Main, Indiranagar, Bengaluru"
  }
}
```

---

## Connecting an MCP Client (Claude Desktop / Cursor / MCP Inspector)

Use the Streamable HTTP endpoint `http://localhost:3001/mcp` with the Bearer token:

```json
{
  "mcpServers": {
    "twiggy": {
      "type": "http",
      "url": "http://localhost:3001/mcp",
      "headers": {
        "Authorization": "Bearer twg_YOUR_TOKEN_HERE"
      }
    }
  }
}
```

You can also mint tokens and copy this config interactively in the **MCP Connect** tab inside the web app.

---

## Running Tests & Evals

```bash
# Guardrail & contract checks (diet, allergen, closed restaurant, injection, confirmation_id, >₹2000)
npm run test

# End-to-end 40-intent eval suite
npm run evals
```

### Latest Eval Results (`evals/run_evals.ts`)

| Metric | Value |
|---|---|
| Total intents evaluated | **40** (requirement: ≥ 25) |
| Task success | **40 / 40 (100.0%)** |
| Constraint violations (diet/allergen) | **0** |
| Avg tool calls per intent | **2.40** |
| Avg latency per intent | **15.1 ms** |
| Estimated LLM cost | **$0.0000** (deterministic local tool-planner) |

---

## Repository Structure

```
Twiggy/
├── server/          # Express + node:sqlite + @modelcontextprotocol/sdk + Genie agent
│   └── src/
│       ├── db/      # Schema & seed script (R001–R120, D0001–D3000)
│       ├── lib/     # auth, geo (ETA), guardrails (diet/allergen/injection/high-value)
│       ├── services/# commerce service (single source of truth) & orderSimulator
│       ├── mcp/     # Streamable HTTP MCP server (/mcp)
│       ├── agent/   # Genie multi-turn tool-calling agent
│       └── tests/   # Automated guardrail & contract tests
├── web/             # React 19 + Vite + TypeScript + Tailwind CSS
├── evals/           # End-to-end 40-intent evaluation harness
└── dataset/         # Provided twiggy_genie_v1 dataset
```
