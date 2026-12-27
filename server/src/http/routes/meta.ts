import { Router } from 'express';
import { config, llmConfigured } from '../../config.js';
import { allergenLabel, KNOWN_ALLERGENS } from '../../lib/allergens.js';
import { billFor } from '../../lib/pricing.js';
import { MENU, SHOWCASE } from '../../lib/reference.js';
import { tools, toolNames } from '../../mcp/tools.js';
import type { Services } from '../../services/index.js';
import { DIETS, type DirectoryEntry, type Meta, type ShowcaseExample } from '../../types.js';

const WALL_SIZE = 12;

export function metaRoutes({ catalogue, store }: Services): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, store: store.driver, ...catalogue.size });
  });

  /** Everything the web app would otherwise have to hardcode. */
  router.get('/meta', (_req, res) => {
    res.json({
      cities: catalogue.cities,
      cuisines: catalogue.cuisines,
      cuisines_by_city: Object.fromEntries(catalogue.cities.map((city) => [city, catalogue.cuisinesIn(city)])),
      allergens: KNOWN_ALLERGENS.map((id) => ({ id, label: allergenLabel(id) })),
      diets: DIETS,
      ...catalogue.size,
      delivery_fee: config.DELIVERY_FEE,
      tax_rate: config.TAX_RATE,
      high_value_threshold: config.HIGH_VALUE_THRESHOLD,
      default_budget: config.DEFAULT_BUDGET,
      max_item_quantity: config.MAX_ITEM_QUANTITY,
      order_stage_ms: config.ORDER_STAGE_INTERVAL_MS,
      delivery_code_length: config.DELIVERY_CODE_LENGTH,
      price_steps: MENU.price_steps,
      minute_steps: MENU.minute_steps,
      chat_starters: MENU.chat_starters,
      demo_enabled: config.DEMO_ENABLED,
      assistant: llmConfigured
        ? { engine: 'llm', model: config.LLM_MODEL ?? null }
        : { engine: 'planner', model: null },
      tools: toolNames.map((name) => ({ name, title: tools[name].title, description: tools[name].description })),
    } satisfies Meta);
  });

  /** Landing page examples, answered by the same search the assistants use. */
  router.get('/showcase', (_req, res) => {
    const examples = SHOWCASE.flatMap(({ says, diet, allergens, filters, ...example }): ShowcaseExample[] => {
      const city = catalogue.resolveCity(example.city);
      if (!city) return [];
      const eater = { diet, allergens, city, ...catalogue.centreOf(city) };
      const { restaurants, blocked } = catalogue.search(eater, { ...filters, limit: 1, dishes_per_restaurant: 1 });
      const dish = restaurants[0]?.top_dishes[0];
      if (!dish) return [];
      const quantity = filters.quantity ?? 1;
      const { total } = billFor(dish.price * quantity);
      return [{ says, diet, allergens, city, dish, quantity, blocked, total }];
    });
    const wall = [...Map.groupBy(catalogue.listRestaurants(), ({ cuisine }) => cuisine).values()]
      .flatMap((places) => places.toSorted((a, b) => b.rating - a.rating).slice(0, 2))
      .slice(0, WALL_SIZE)
      .map(({ name, cuisine }) => ({ name, cuisine }));
    res.json({ examples, wall });
  });

  router.get('/directory', (_req, res) => {
    const restaurants = catalogue.listRestaurants().map(({ id, name, city, cuisine }) => ({ id, name, city, cuisine }));
    res.json({ restaurants } satisfies { restaurants: DirectoryEntry[] });
  });
  return router;
}
