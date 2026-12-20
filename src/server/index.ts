import { buildKinatikServer } from './app.js';

const port = Number(process.env.PORT || 4180);
const host = process.env.HOST || '127.0.0.1';

const { app } = await buildKinatikServer({ logger: false });
await app.listen({ port, host });
console.log(`Kinatik daemon listening at http://${host}:${port}`);
