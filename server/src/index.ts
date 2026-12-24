import { createApp } from './app.js';
import { config, llmConfigured } from './config.js';
import { createServices } from './services/index.js';
import { openStore } from './store/index.js';

const store = await openStore();
const services = await createServices(store);
await services.lifecycle.start();

const server = createApp(services).listen(config.PORT, () => {
  const { restaurants, dishes } = services.catalogue.size;
  console.log(`Twiggy is running at http://localhost:${config.PORT} (MCP at /mcp)`);
  console.log(`Store: ${store.driver}, ${restaurants} restaurants, ${dishes} dishes`);
  console.log(`Genie: ${llmConfigured ? config.LLM_MODEL : 'built-in planner (set LLM_* to use a model)'}`);
});

const shutDown = () => {
  services.lifecycle.stop();
  server.close(() => void store.close().then(() => process.exit(0)));
  server.closeAllConnections();
};
process.once('SIGINT', shutDown);
process.once('SIGTERM', shutDown);
