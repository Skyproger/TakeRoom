import { buildTestApp, closeTestApps } from './helpers.js';

const app = await buildTestApp();
await app.listen(4318, '127.0.0.1');

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    void closeTestApps().catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
  });
}
