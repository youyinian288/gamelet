import { createApiApp } from './app.js';

const app = createApiApp();

export default {
  fetch: app.fetch,
};
