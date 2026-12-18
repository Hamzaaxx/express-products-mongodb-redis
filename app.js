import express from 'express';
import { randomUUID } from 'node:crypto';

const catalogUrl = 'https://dummyjson.com/products?limit=0';
const cacheSeconds = 60;

async function downloadProducts() {
  const response = await fetch(catalogUrl, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('DummyJSON HTTP ' + response.status);

  const { products, total } = await response.json();
  if (!Array.isArray(products) || products.length !== total ||
      products.some(p => !Number.isSafeInteger(p?.id))) {
    throw new Error('Catalogue incomplet ou invalide');
  }
  return products;
}

function readInteger(value, fallback, min) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return n >= min && n <= 2147483647 ? n : null;
}

export async function createApp({ collection, redis, loadProducts = downloadProducts }) {
  await collection.createIndex({ id: 1 }, { unique: true });
  const prefix = collection.dbName + ':products:';
  const versionKey = prefix + 'version';
  const app = express();
  app.disable('etag');

  async function seed(req, res) {
    let products;
    try {
      products = await loadProducts();
    } catch {
      return res.status(502).json({ error: 'Catalogue DummyJSON indisponible ou incomplet.' });
    }

    const operations = products.map(product => ({
      updateOne: {
        filter: { id: product.id },
        update: { $setOnInsert: product },
        upsert: true
      }
    }));
    const inserted = operations.length
      ? (await collection.bulkWrite(operations, { ordered: false })).upsertedCount
      : 0;

    // Changer de version invalide toutes les pages, même les lectures en cours.
    if (inserted > 0) {
      await redis.set(versionKey, randomUUID()).catch(() => {
        console.warn('Redis indisponible. Les pages précédentes expireront après 60 s.');
      });
    }
    res.json({ total: products.length, inserted, existing: products.length - inserted });
  }

  app.route('/seed/products').head((req, res) => res.sendStatus(405)).post(seed).get(seed);

  app.use('/products', (req, res, next) => {
    const start = performance.now();
    res.set('Cache-Control', 'no-store');
    res.locals.reply = (data, cache = 'MISS') => res.json({
      ...data, cache, duration: Number((performance.now() - start).toFixed(3))
    });
    next();
  });

  app.get('/products', async (req, res) => {
    const limit = readInteger(req.query.limit, 10, 1);
    const skip = readInteger(req.query.skip, 0, 0);
    if (limit === null || skip === null) {
      res.status(400);
      return res.locals.reply({ error: 'Entiers attendus avec limit >= 1 et skip >= 0.' });
    }

    let key;
    try {
      const version = await redis.get(versionKey) ?? '0';
      key = prefix + version + ':' + req.originalUrl;
      const cached = await redis.get(key);
      if (cached !== null) return res.locals.reply(JSON.parse(cached), 'HIT');
    } catch {
      console.warn('Lecture Redis impossible, consultation de MongoDB.');
    }

    const [products, total] = await Promise.all([
      collection.find({}, { projection: { _id: 0 } }).sort({ id: 1 })
        .skip(skip).limit(limit).toArray(),
      collection.countDocuments()
    ]);
    const page = { products, total, limit, skip };
    if (key) {
      await redis.set(key, JSON.stringify(page), { EX: cacheSeconds })
        .catch(() => console.warn('Écriture Redis impossible.'));
    }
    res.locals.reply(page);
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    console.error(err.message);
    res.status(500);
    const body = { error: 'Erreur interne du serveur.' };
    if (res.locals.reply) return res.locals.reply(body);
    res.json(body);
  });
  return app;
}
