import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { MongoClient } from 'mongodb';
import { createClient } from 'redis';
import { createApp } from './app.js';

test('API produits avec MongoDB et Redis', async t => {
  const name = 'test_' + randomUUID();
  const mongo = new MongoClient(process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017', {
    serverSelectionTimeoutMS: 5000
  });
  const redis = createClient({
    url: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    socket: { reconnectStrategy: false }
  });
  redis.on('error', err => console.error(err.message));
  const db = mongo.db(name);
  const collection = db.collection('products');
  let server;
  t.after(async () => {
    server?.close();
    if (redis.isReady) await redis.del(name + ':products:version');
    if (redis.isOpen) redis.destroy();
    if (server) await db.dropDatabase();
    await mongo.close();
  });

  await mongo.connect();
  await redis.connect();
  const catalog = [{ id: 3 }, { id: 1, title: 'Stylo' }, { id: 2 }];
  const app = await createApp({ collection, redis, loadProducts: async () => catalog });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  async function request(path, method = 'GET', status = 200) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + path, { method });
    assert.equal(res.status, status);
    const data = await res.json();
    if (path.startsWith('/products')) {
      assert.ok(Number.isFinite(data.duration) && data.duration >= 0);
      assert.ok(['HIT', 'MISS'].includes(data.cache));
    }
    return data;
  }

  await t.test('un import invalide la page vide déjà en cache', async () => {
    assert.deepEqual((await request('/products')).products, []);
    assert.equal((await request('/products')).cache, 'HIT');
    assert.deepEqual(await request('/seed/products', 'POST'), { total: 3, inserted: 3, existing: 0 });
    const page = await request('/products');
    assert.equal(page.cache, 'MISS');
    assert.equal(page.total, 3);
    assert.equal(page.limit, 10);
    assert.equal(page.skip, 0);
    assert.deepEqual(page.products.map(p => p.id), [1, 2, 3]);
  });

  await t.test('un second import préserve les données existantes', async () => {
    await collection.updateOne({ id: 1 }, { $set: { title: 'Titre local' } });
    assert.deepEqual(await request('/seed/products'), { total: 3, inserted: 0, existing: 3 });
    assert.equal(await collection.countDocuments(), 3);
    assert.equal((await collection.findOne({ id: 1 })).title, 'Titre local');
  });

  await t.test('chaque URL a son cache et une durée propre à la requête', async () => {
    const url = '/products?limit=1&skip=1';
    const first = await request(url);
    assert.equal(first.cache, 'MISS');
    assert.deepEqual(first.products, [{ id: 2 }]);
    const key = name + ':products:' + await redis.get(name + ':products:version') + ':' + url;
    const value = JSON.parse(await redis.get(key));
    assert.ok(!('duration' in value) && !('cache' in value));
    assert.ok(await redis.ttl(key) > 0);
    const second = await request(url);
    assert.equal(second.cache, 'HIT');
    assert.deepEqual(second.products, first.products);
    const other = await request('/products?limit=1&skip=3');
    assert.equal(other.cache, 'MISS');
    assert.deepEqual(other.products, []);
  });

  await t.test('les paramètres invalides donnent une erreur 400', async () => {
    for (const query of ['limit=0', 'skip=-1', 'limit=2.5', 'skip=a', 'limit=1&limit=2']) {
      const response = await request('/products?' + query, 'GET', 400);
      assert.ok(response.error);
    }
  });
});
