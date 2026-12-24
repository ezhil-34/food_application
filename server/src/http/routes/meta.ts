import { Router } from 'express';
import { config, llmConfigured } from '../../config.js';
import { allergenLabel, KNOWN_ALLERGENS } from '../../lib/allergens.js';
import { billFor } from '../../lib/pricing.js';
import { tools, toolNames } from '../../mcp/tools.js';
import type { SearchFilters } from '../../services/catalogue.js';
import type { Services } from '../../services/index.js';
import { DIETS, type Diet, type DirectoryEntry, type Meta, type ShowcaseExample } from '../../types.js';

const SHOWCASE: Array<{ says: string; diet: Diet; allergens: string[]; city: string; filters: SearchFilters }> = [
  {
    says: "Something spicy under ₹300, no peanuts, I'm vegetarian",
    diet: 'veg',
    allergens: ['peanut'],
    city: 'Bengaluru',
    filters: { min_spice: 3, max_total: 300 },
  },
  {
    says: 'Do logon ke liye chicken biryani bhej do',
    diet: 'nonveg',
    allergens: ['dairy'],
    city: 'Hyderabad',
    filters: { query: 'chicken biryani', quantity: 2 },
  },
  {
    says: 'कुछ मीठा मंगवाओ, बिना नट्स',
    diet: 'jain',
    allergens: ['peanut', 'tree_nut'],
    city: 'Pune',
    filters: { cuisine: 'Desserts' },
  },
];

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
      demo_enabled: config.DEMO_ENABLED,
      partner_signup_enabled: Boolean(config.PARTNER_INVITE_SECRET),
      assistant: llmConfigured
        ? { engine: 'llm', model: config.LLM_MODEL ?? null }
        : { engine: 'planner', model: null },
      tools: toolNames.map((name) => ({ name, title: tools[name].title, description: tools[name].description })),
    } satisfies Meta);
  });

  /** Landing page examples, answered by the same search the assistants use. */
  router.get('/showcase', (_req, res) => {
    const examples = SHOWCASE.flatMap(({ says, diet, allergens, city, filters }): ShowcaseExample[] => {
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
