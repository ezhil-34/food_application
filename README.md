# Twiggy Genie

Order food from any AI assistant, over MCP. Built for the India AI Open, AI Engineer (Build).

![Twiggy's home page, with restaurants drawn as matchbox labels](docs/landing.png)

![Genie suggests a spicy dish under ₹400 and shows the bill before ordering](docs/chat.png)

Twiggy has three parts, and they all go through the same ordering code:

- **An MCP server** at `/mcp`. Claude Code, Cursor or any client that can send a bearer token can search, fill a cart, preview, order, track and cancel.
- **Genie**, a chat assistant in the web app. It is itself an MCP client and uses the same tools as everyone else.
- **A web app** with menus, a live order ticket, group orders by link, and a kitchen screen for restaurants.

If Claude changes your cart, the ticket in your open browser tab updates.

| Menu, filtered to what you can eat | Kitchen screen |
|---|---|
| ![Restaurants in Bengaluru drawn as matchbox labels](docs/menu.png) | ![Orders to cook and messages from diners](docs/kitchen.png) |

## Run it

You need Node 22.13 or newer. No database or API key is required.

```bash
npm run setup
npm run build
npm start
```

Open <http://localhost:3001> and press **Try it now**. The 120 restaurants and 3,000 dishes load on first start.

For development, run `npm run dev:server` and `npm run dev:web` in two terminals, then open <http://localhost:5173>.

With Docker:

```bash
docker build -t twiggy .
docker run -p 3001:3001 -v twiggy:/data twiggy
```

## Get a test token

One request creates a new user and returns their token. Every field is optional.

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

```json
{ "token": "twg_...", "expires_at": "...", "user": { "id": "U_...", "diet": "veg", "allergens": ["peanut"] } }
```

`diet` is `veg`, `jain`, `eggetarian` or `nonveg`. The token works for both `/mcp` and `/api`, and lasts 7 days.

## Connect an assistant

Use a test token, or sign in and create one on the **Connect** page, which also writes the setup for you. Tokens made there open `/mcp` only and can be revoked.

Claude Code:

```bash
claude mcp add --transport http twiggy http://localhost:3001/mcp --header "Authorization: Bearer twg_..."
```

Cursor (`.cursor/mcp.json`):

```json
{ "mcpServers": { "twiggy": { "url": "http://localhost:3001/mcp", "headers": { "Authorization": "Bearer twg_..." } } } }
```

MCP Inspector:

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3001/mcp --transport http \
  --header "Authorization: Bearer twg_..." --method tools/list
```

### Tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Finds open restaurants and their matching dishes. If nothing fits, it says what was blocked and which limit was too tight |
| `get_menu` | One restaurant's menu, without the dishes this user can't eat |
| `add_to_cart` | Adds a dish. Refuses anything against the user's diet or allergies |
| `update_cart_item` | Changes a quantity. Zero removes the dish |
| `view_cart` | Items, delivery, tax, total and arrival time |
| `preview_order` | Final bill and a `confirmation_id`, valid for 5 minutes |
| `place_order` | Needs that `confirmation_id`. Above ₹2,000 it also needs `confirm_high_value` |
| `track_order` | Status and history |
| `cancel_order` | Works until the rider leaves |
| `order_history` | Past orders and the dish ordered most often |

Every tool has a typed input schema and a typed output schema.

## What Genie can do

- Understands a taste, budget, time limit, cuisine or dish, in English, Hinglish or Hindi script
- Asks one question when a request is too vague, and otherwise acts
- Edits the order in conversation: "make it two", "swap it for something less spicy", "the second one"
- Shows the bill and waits for a yes, and asks twice above ₹2,000
- Remembers an allergy mentioned in chat, and knows your usual order
- Shows each tool call it made, and follows the order live inside the chat
- Listens and reads replies aloud, in browsers that support speech
- Suggests dishes for the time of day and the weather in your city
- Takes group orders: friends open a link and add dishes without an account

### Using a language model

Out of the box Genie runs on a built-in planner: rules, not a model. It costs nothing and gives the same answer every time. To use a model, set three values in `server/.env` for any OpenAI-compatible endpoint with tool calling:

```bash
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_API_KEY=...
LLM_MODEL=...
```

The safety rules are the same either way, because they are in the ordering code. If the model fails, the planner answers instead.

## Evals

```bash
npm run evals                                  # starts its own server, in memory
npm run evals -- --url https://your-app.com    # tests a running one
npm run evals -- --save                        # also rewrites the table below
```

The suite runs the 40 intents that came with the contest, 20 multi-turn conversations, and 30 fresh requests in everyday wording. It checks results against the raw dataset with its own code, so a bug in the server's safety rules can't hide itself.

<!-- evals:start -->
Engine: built-in planner

| Metric | Contest intents | Our conversations | Fresh requests |
|---|---|---|---|
| Task success | 40 of 40 | 20 of 20 | 30 of 30 |
| Constraint violations | 0 | 0 | 0 |
| Tool calls per conversation | 2.8 | 4.7 | 2.9 |
| Latency per message, median | 29 ms | 26 ms | 20 ms |
| Latency per message, 95th percentile | 122 ms | 49 ms | 43 ms |
| Tokens per conversation | 0 | 0 | 0 |
| Cost per conversation | $0 | $0 | $0 |
<!-- evals:end -->

**Expect about 26 of 30 on wording Genie hasn't seen, not 100%.** That was its score the first time it met the fresh requests. We then fixed the four misses, so the table shows today's result, not a prediction.

| | Contest intents | Fresh requests |
|---|---|---|
| First scorer, which was too lenient | 39 of 40 | |
| Same agent, stricter scorer | 24 of 40 | |
| After fixing search | 40 of 40 | 17 of 30 |
| After fixing how messages are read, first run | 40 of 40 | 26 of 30 |

No run broke a safety rule. [ARCHITECTURE.md](ARCHITECTURE.md#two-eval-failures-and-what-changed) explains what went wrong.

Two more things to know:

- These scores are for the built-in planner. **Genie has not been scored with a real language model yet.** That code is only tested against a scripted stand-in.
- Latency is measured on one machine, with no network or model in the way.

## Tests

```bash
npm test            # guardrails, ordering, HTTP, MCP, Genie, storage
npm run typecheck
```

Tests always use an in-memory database, whatever is in `server/.env`. `npm --prefix server run test:firestore` checks the Firestore driver against a real project, in temporary collections that it deletes afterwards.

## Settings

Every setting is optional and listed in [server/.env.example](server/.env.example). The ones that matter most:

| Setting | Default | Purpose |
|---|---|---|
| `DATA_STORE` | `auto` | Firestore if credentials are set, otherwise a local SQLite file |
| `TRUST_PROXY` | `0` | Set to `1` behind Render, Railway or Fly, so rate limits see real addresses |
| `HIGH_VALUE_THRESHOLD` | `2000` | Orders above this are confirmed twice |
| `ORDER_STAGE_INTERVAL_MS` | `20000` | How long a simulated order stays in each stage |
| `ENFORCE_DELIVERY_RADIUS` | `false` | Refuse far-away restaurants instead of warning about them |
| `PARTNER_INVITE_SECRET` | none | Turns on restaurant sign-up |

Restaurants sign up with an invite code for their own kitchen: `npm --prefix server run partner:invite -- R001`.

## Deploy

[render.yaml](render.yaml) is a Render blueprint for the Docker image. Any host that runs a container works. The image runs in production mode, which needs HTTPS everywhere except on `localhost`. Run **one instance**: live updates and the order simulator are held in memory. Free hosts usually wipe the disk on each deploy, so use Firestore there if you want to keep data.

## Limits

- Payments, riders and kitchens are simulated.
- `/mcp` signs in with a bearer token. Clients that only support OAuth can't connect yet.
- The dataset lists eight allergens. For any other, such as mustard, Genie says the menu has no information rather than guessing.
- A group order goes through the host's account, so dishes that break the host's own diet are left out, and the host is told which.
- Test and demo accounts are not cleaned up automatically.

## Layout

```
server/src/services   ordering rules: catalogue, cart, orders, groups
server/src/lib        diet and allergy checks, text screening, pricing
server/src/mcp        the MCP server and its tools
server/src/agent      Genie: consent, planner, model
server/src/store      SQLite and Firestore
server/tests          test suites
web/src               React app
evals                 eval runner, scorer and scenarios
twiggy_genie_v1       contest dataset
```

[ARCHITECTURE.md](ARCHITECTURE.md) explains why it is built this way.
