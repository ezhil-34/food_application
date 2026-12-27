// Loaded before any test file, so a developer's real .env can never reach a test.
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATA_STORE: 'sqlite',
  SQLITE_PATH: ':memory:',
  LLM_BASE_URL: '',
  LLM_API_KEY: '',
  LLM_MODEL: '',
  PARTNER_INVITE_SECRET: 'test-invite-secret',
  ADMIN_KEY: 'test-admin-key-0123456789',
  RATE_LIMIT_ENABLED: 'false',
  DELIVERY_FEE: '29',
  TAX_RATE: '0.05',
  HIGH_VALUE_THRESHOLD: '2000',
  DELIVERY_RADIUS_KM: '50',
  ORDER_STAGE_INTERVAL_MS: '20000',
  CONFIRMATION_TTL_MS: '300000',
});
