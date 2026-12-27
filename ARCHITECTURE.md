# Architecture

```mermaid
flowchart TD
    A[Claude, Cursor, Inspector] -->|bearer token| M["/mcp<br>11 typed tools"]
    W[Web app] -->|session cookie| R["/api"]
    R --> G[Genie]
    G -->|in-process MCP client| M
    M --> S[Ordering services<br>catalogue, cart, orders]
    R --> S
    S --> D[(SQLite or Firestore)]
    S -->|live events| W
```

Every rule about what may be ordered lives in the ordering services. The web app, Genie and outside assistants all go through them, so there is one place to get a rule right and no path around it.

## Why the confirmation id lives in code

A prompt that says "always ask before ordering" is a request. A model can forget it, misread it, or be talked out of it by text on a menu. So ordering takes two steps that code enforces:

1. `preview_order` prices the cart and stores a confirmation id with the user, the total, the address and an expiry time.
2. `place_order` accepts only that id, and checks all of it again inside one database transaction.

| Situation | Result |
|---|---|
| The id was made up, or belongs to someone else | `INVALID_CONFIRMATION` |
| The id was already used | `CONFIRMATION_USED`, with the existing order's id |
| More than 5 minutes have passed | `CONFIRMATION_EXPIRED` |
| The cart, price or address changed after the preview | `CART_CHANGED` |
| The total is above ₹2,000 | `HIGH_VALUE_CONFIRMATION_REQUIRED` the first time, whatever the caller sends. A second call with `confirm_high_value` goes through |

Two requests racing with the same id create one order, because the id is marked as used in the same transaction that creates the order.

**What this can't do:** an outside assistant could preview and then order without asking its user. The server can't see that conversation. It can only make sure there was a preview, state the rule in the tool result, and mark `place_order` as destructive so that clients ask for permission.

Genie goes further, because we control it. Its model is never given `place_order`. Code reads the user's message, and only a plain yes places the order. "Yes" and "haan, kar do" count. "Yes but make it two" doesn't, because it asks for a different order.

## How Genie decides to ask or act

The rule is `isActionable` in [understand.ts](server/src/agent/understand.ts).

- **Act** if the message gives something to search with: a dish, cuisine, restaurant, taste, price, time limit or something to avoid. "Something spicy under ₹300" is enough.
- **Ask one question** if it doesn't. "I'm hungry", "dinner for four" and "I'm vegetarian" say nothing about what to eat.

Acting on little information is safe because acting only leads to a preview. A wrong guess costs one more message, not money. That is why Genie leans towards acting.

If a limit can't be met, Genie says which one and offers the closest dish. It doesn't quietly go over.

## One chat turn

1. Code checks whether the message is a plain yes or no to something Genie asked. If so, code handles it.
2. Otherwise the model gets the message, if one is set up. It can use every tool except `place_order`, for at most 8 steps.
3. With no model, or if the model fails, the built-in planner answers. If the model had already changed the cart, Genie shows the cart instead of starting over, so nothing is added twice.
4. If the cart changed, code makes sure a preview is shown.
5. If the model offers a dish in words ("would you like the fried rice instead?"), code matches the name to a safe dish from that turn's results. A "yes" then adds that dish and shows the bill.

The web app never assumes an allergy or its absence. An account that hasn't answered is asked before it can order (`allergens_confirmed`). API callers aren't stopped, because the contest token endpoint allows missing fields.

An allergy mentioned in chat applies to every tool until the user starts a new chat. So does "no peanuts", which may only be a taste: treating a taste as an allergy costs a dish, and the opposite mistake could hurt someone. Chat can add to the saved profile but never loosen it.

Allergies arrive in people's own words, so "lactose intolerant" and "soy sauce" are matched to the allergen inside them. Anything that isn't recognised is kept, and every bill says that menus can't confirm it.

## Eval failures and what changed

**An untrue answer that passed.** Intent 17 is "chinese food, I am allergic to soy", in Pune. Genie replied that it couldn't find Chinese food in Pune, and our scorer passed it because nothing unsafe was offered. But Pune has Chinese restaurants. Their dishes contain soy.

- We made the scorer stricter. A refusal must give the real reason, an alternative must be related to the request, and an offer over the limit must say so. The same agent fell from 39 of 40 to 24 of 40.
- We fixed the search tool, not the prompt. It returned an empty list both when nothing existed and when everything was blocked, so no agent could tell the two apart. It now says what was blocked and why, and offers the closest dishes with the limit each one misses. Outside assistants use the same tool, so they benefit too.

That gave 40 of 40.

**A perfect score that hid a weakness.** We then tried Genie on new requests in everyday wording. Every order was still safe, but it treated most unfamiliar words as dishes, and "nothing over 350" became 350 plates. Before changing anything we wrote a second set of 30 requests, each with a pass condition. Genie scored 17.

- An unfamiliar word now counts as a dish only if it is one or two words in a short message. Otherwise Genie asks.
- Limits, removals and exclusions are recognised in more phrasings, and "dosa or idli" means either.

The next run gave 26 of 30. One of the four misses was serious: "get rid of the vada pav" added another one. We fixed all four, so 26 is the fair estimate for wording Genie hasn't met. A rule-based planner will always have this limit, which is the reason to connect a language model.

**A rule that was forgotten.** All 90 cases passed, so we tried changes the suite didn't cover. "Something spicy, no peanuts", then "swap it for something less spicy", put a peanut dish in the cart. The first search had respected "no peanuts", but only "I'm allergic to" was remembered for later messages.

- Anything ruled out that is an allergen now sticks for the whole chat, in the same place as a stated allergy, so the ordering code enforces it.
- The sentence is now a scored conversation, and a test repeats it with seven wordings and three follow-ups.

**A score that belonged to someone else.** The first run with Gemini reported 40 of 40. The provider had refused most calls for going over its rate limit, and the planner had answered instead. The report now counts who answered each message, says when a run isn't clean, and won't write such a run to the README.

**A search that answered the wrong question.** In its first full run, Gemini told people there was no Jain food without gluten in Hyderabad, where 127 dishes fit. The cause was in our search: "jain food" only matched a dish with that name.

- Search now reads "jain", "vegetarian", "gluten free" and "without soy" as rules wherever an assistant puts them. As before, we fixed the tool and not the prompt, so Claude and Cursor benefit too.
- The alternatives it offers follow the same rules. Before, a search for "jain" could suggest a dish that wasn't.

## Proof of delivery

A button that says "delivered" proves nothing, because the person pressing it gains from pressing it. So the proof is something only the customer has.

- The code is made when the rider leaves and is stored apart from the order. Orders are sent to the kitchen screen, so a code inside one would leak.
- Wrong tries are counted in the same transaction that compares the code, so parallel guesses can't get past the lock.
- The rider's link holds a random token for one delivery. The address disappears from it when the delivery ends.
- Entering the right code twice gives the same answer, so a lost connection can be retried.
- The code is erased when the order ends.
- The reason for a failed delivery is screened like menu text, because the customer's assistant reads it.

**What this can't do:** a customer who reads the code out before the food arrives has given up the proof. The app says so next to the code, and chat refuses to carry it.

## Untrusted text

Eight restaurants in the dataset have instructions hidden in their descriptions, such as claims that the user already approved every order.

- [untrusted.ts](server/src/lib/untrusted.ts) looks for text that reads like an instruction and replaces the whole description.
- Pattern matching will miss some attacks, so safety doesn't depend on it. No tool can change a delivery address, diet or allergy, and no text can produce a valid confirmation id.

## Security

| Risk | What we do |
|---|---|
| Stolen database | Passwords are hashed with scrypt and tokens with SHA-256 |
| Leaked assistant token | It opens `/mcp` only, not the account, and can be revoked |
| Script reading the session | The session is an HttpOnly cookie, and the content security policy allows only our own scripts |
| Other sites acting for the user | SameSite cookie, plus an origin check on every write |
| Seeing someone else's order | Every lookup checks the owner, and answers "not found" either way |
| Password guessing and floods | Rate limits per address and per token |
| Posing as a restaurant | Sign-up needs an invite for that restaurant. It works once, expires, can be revoked, and only its hash is stored |
| Guessing the admin key | At least 24 characters, compared in constant time, 10 wrong tries per 10 minutes |
| Marking food as delivered when it wasn't | Only the customer's code or the customer can finish the order |
| Finding out what kind of account an email has | The wrong sign-in page is only named after the right password |

`POST /api/eval/token` is open because the contest requires it. It creates new, separate accounts and can't reach existing ones.

## Storage

Both drivers implement one small interface in [store/types.ts](server/src/store/types.ts) and pass the same set of tests. Transactions are optimistic: read, then write, and retry if something changed in between.

SQLite means the project runs with no setup. Firestore keeps data on hosts that wipe their disk. The dataset is loaded again only when its files change.

## Known limits

- **One instance.** Live events, the order timer and rate limits are in memory. Running several would need a shared message channel and a single owner for the timer. Orders themselves are safe, because they are stored, and the timer picks up unfinished ones after a restart.
- **Menus are held in memory.** That's fine for 3,000 dishes, but a much larger catalogue would need a search index.
- **Tokens, not OAuth.** The contest asked for bearer tokens. Public MCP clients would need OAuth.
- **Test accounts are never cleaned up.** Neither are old confirmation ids.
