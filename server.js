import { MongoClient } from 'mongodb';
import { createClient } from 'redis';
import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 3000);
const mongo = new MongoClient(process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/catalogue');
const redis = createClient({
  url: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
  disableOfflineQueue: true
});
redis.on('error', error => console.warn('Redis', error.message));

try {
  await mongo.connect();
  const collection = mongo.db().collection('products');
  const app = await createApp({ collection, redis });
  redis.connect().catch(error => console.error(error.message));
  const server = app.listen(port, '127.0.0.1', error => {
    if (error) {
      console.error(error.message);
      process.exitCode = 1;
      return closeConnections();
    }
    console.log('API disponible sur http://127.0.0.1:' + port);
  });

  async function closeConnections() {
    if (redis.isOpen) redis.destroy();
    await mongo.close();
  }

  process.once('SIGINT', () => server.close(closeConnections));
  process.once('SIGTERM', () => server.close(closeConnections));
} catch (error) {
  console.error(error.message);
  await mongo.close();
  process.exitCode = 1;
}
