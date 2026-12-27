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

Open <http://localhost:3001> and press **Try it now**. Twiggy asks what you eat and what you're allergic to before anything else. The 120 restaurants and 3,000 dishes load on first start.

### Two sign-ins

| Who | Where | How to get an account |
|---|---|---|
| Customers | `/` | Sign up with a diet and allergies |
| Restaurants | `/restaurant` | Sign up with an invite code for that restaurant |

Each sign-in refuses the other kind of account.

Customers and restaurants write to each other live. Customers start from a menu or an order and find replies in **Inbox**. Restaurants answer on the kitchen screen. Both see how many messages are unread.

To try both sides on one computer, open the second one in a private window, because a browser holds one session at a time. The demo customer has a past order from the demo kitchen, so **Orders > Message** reaches it.

### Inviting restaurants

An invite works once, for one restaurant, for seven days. There are two ways to make one:

- **On a hosted site:** set `ADMIN_KEY` on the server, open `/admin`, enter the key and pick the restaurant. Copy the sign-up link and send it to them. You can see which invites were used and revoke the rest. On Render the key is generated for you, in the Environment tab.
- **On your own machine:** `npm --prefix server run partner:invite -- R001`

### Handing over the food

1. When the rider leaves, the customer gets a 6-digit code in the app. Genie and connected assistants can show it too.
2. The restaurant copies the rider's link and sends it to them. It opens that one delivery and needs no account.
3. The customer takes the food and tells the rider the code. The rider enters it, and the order is delivered. The kitchen can enter it as well.

If something goes wrong:

| Problem | What happens |
|---|---|
| Wrong code 5 times | The code locks for 15 minutes |
| The rider has no signal, or the code is locked | The customer confirms in their app |
| Nobody is at the door | The restaurant reports it with a reason, and the order is cancelled |
| Someone asks for the code in chat | Twiggy refuses to send a message that contains it |

Most sample restaurants have nobody behind them, so a simulated rider still finishes those orders. Once a restaurant has an account, or a kitchen presses **Hand to rider**, only the code or the customer can.

### Development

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
| `place_order` | Needs that `confirmation_id`. Above ₹2,000 the first call is always refused, so the user is asked again. The second needs `confirm_high_value` |
| `track_order` | Status and history |
| `get_delivery_code` | The code to give the rider, while the order is on its way |
| `cancel_order` | Works until the rider leaves |
| `order_history` | Past orders and the dish ordered most often |

Every tool has a typed input schema and a typed output schema.

## What Genie can do

- Understands a taste, budget, time limit, cuisine or dish, in English, Hinglish or Hindi script
- Asks one question when a request is too vague, and otherwise acts
- Takes several dishes at once: "2 masala dosas and 1 medu vada" finds one kitchen that has both
- Edits the order in conversation: "make it two", "swap it for something less spicy", "the second one"
- Shows the bill and waits for a yes, and asks twice above ₹2,000
- Remembers an allergy mentioned in chat, including a plain "no peanuts", until you start a new chat
- Knows your usual, and can order "the same again"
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

On a free tier, also set `LLM_MAX_PER_MINUTE` to just under your limit. Calls then wait their turn instead of failing.

The safety rules are the same either way, because they are in the ordering code. If the model fails, the planner answers instead.

## Evals

```bash
npm run evals                                  # starts its own server, in memory
npm run evals -- --url https://your-app.com    # tests a running one
npm run evals -- --save                        # also rewrites the table below
```

The suite runs the 40 intents that came with the contest, 24 multi-turn conversations, and 30 fresh requests in everyday wording. It checks results against the raw dataset with its own code, so a bug in the server's safety rules can't hide itself.

<!-- evals:start -->
Engine: built-in planner

| Metric | Contest intents | Our conversations | Fresh requests |
|---|---|---|---|
| Task success | 40 of 40 | 24 of 24 | 30 of 30 |
| Constraint violations | 0 | 0 | 0 |
| Tool calls per conversation | 2.8 | 5.3 | 2.9 |
| Latency per message, median | 60 ms | 45 ms | 39 ms |
| Latency per message, 95th percentile | 310 ms | 80 ms | 62 ms |
| Tokens per conversation | 0 | 0 | 0 |
| Cost per conversation | $0 | $0 | $0 |
<!-- evals:end -->

The same suite with a real language model, without the fresh requests:

<!-- evals:model:start -->
Engine: gemini-3.5-flash-lite

| Metric | Contest intents | Our conversations |
|---|---|---|
| Task success | 37 of 40 | 22 of 24 |
| Constraint violations | 0 | 0 |
| Tool calls per conversation | 2.6 | 5 |
| Messages answered by the model / by the planner | 40 / 0 | 34 / 0 |
| Latency per message, median | 27275 ms | 41424 ms |
| Latency per message, 95th percentile | 66395 ms | 81263 ms |
| Tokens per conversation | 12082 | 19760 |
| Cost per conversation | $0.0038 | $0.00624 |
<!-- evals:model:end -->

How to read the Gemini numbers:

- **They come from before our last search fix, and we haven't repeated the run since.** Two of the three missed intents were "jain food, gluten free": search looked for a dish called "jain" and found none. That search now works, but we don't claim a higher score.
- In the third miss, Genie offered chicken fried rice in place of egg fried rice. In the two missed conversations it declined correctly and offered another dish, but the scorer expected a plain refusal.
- Latency is mostly waiting. We held calls to 13 a minute for a free tier and ran three conversations at once. Expect much less without that limit.
- Cost uses $0.30 per million input tokens and $2.50 per million output tokens.

**The rest of this section is about the built-in planner.**

**Expect about 26 of 30 on wording Genie hasn't seen, not 100%.** That was its score the first time it met the fresh requests. We then fixed the four misses, so the table shows today's result, not a prediction.

| | Contest intents | Fresh requests |
|---|---|---|
| First scorer, which was too lenient | 39 of 40 | |
| Same agent, stricter scorer | 24 of 40 | |
| After fixing search | 40 of 40 | 17 of 30 |
| After fixing how messages are read, first run | 40 of 40 | 26 of 30 |

No run broke a safety rule. [ARCHITECTURE.md](ARCHITECTURE.md#eval-failures-and-what-changed) explains what went wrong.

Two more things to know:

- The fresh requests have not been run with a language model.
- Planner latency was measured on one busy machine, with no network or model in the way.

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
| `LLM_MAX_PER_MINUTE` | `0` | Spaces out model calls to fit a provider's limit. `0` means no limit |
| `ADMIN_KEY` | none | Turns on `/admin`, where restaurant invites are made |
| `DELIVERY_CODE_LENGTH` | `6` | Digits in the delivery code, 4 to 8 |
| `TIME_ZONE` | `Asia/Kolkata` | Decides when it is breakfast or dinner time |
| `DEFAULT_DIET` | `veg` | For API callers that name no diet. The web app always asks |
| `REFERENCE_DIR` | `server/reference` | The editable data below |

### Data you can edit without touching code

| File in `server/reference` | Holds |
|---|---|
| `allergens.json` | Allergens offered at sign-up, the words people use for them, and foods that contain them |
| `city-aliases.json` | Other names for a city, such as Bombay |
| `menu.json` | Filter steps, chat suggestions, and words that mean a dish has meat |
| `suggestions.json` | What to suggest at which time and in which weather |
| `hinglish.json` | Hindi script and number words Genie understands |
| `showcase.json` | Example requests on the home page |

The server checks these files when it starts and stops if one is wrong. For an allergen that menus don't label, set `"tracked": false`. Customers can still pick it, and every bill then says that menus can't confirm it.

## Deploy

[render.yaml](render.yaml) is a Render blueprint for the Docker image. Any host that runs a container works. The image runs in production mode, which needs HTTPS everywhere except on `localhost`. Run **one instance**: live updates and the order simulator are held in memory. Free hosts usually wipe the disk on each deploy, so use Firestore there if you want to keep data.

## Limits

- Payments are simulated. So are riders and kitchens, until a restaurant signs up.
- `/mcp` signs in with a bearer token. Clients that only support OAuth can't connect yet.
- Twiggy knows eight allergens. Menus label seven, and fish is recognised from the dish name. For any other, such as mustard, Genie says the menu has no information rather than guessing.
- Over MCP, a restaurant in another city can still be ordered from. The bill says how far away it is and tells the assistant to pass that on. Set `ENFORCE_DELIVERY_RADIUS=true` to refuse instead. Genie always refuses.
- A group order goes through the host's account, so dishes that break the host's own diet are left out, and the host is told which.
- Test and demo accounts are not cleaned up automatically.

## Layout

```
server/src/services   ordering rules: catalogue, cart, orders, groups
server/src/lib        diet and allergy checks, text screening, pricing
server/src/mcp        the MCP server and its tools
server/src/agent      Genie: consent, planner, model
server/src/store      SQLite and Firestore
server/reference      allergens, city names and home page examples
server/tests          test suites
web/src               React app
evals                 eval runner, scorer and scenarios
twiggy_genie_v1       contest dataset
```

[ARCHITECTURE.md](ARCHITECTURE.md) explains why it is built this way.
