# API de produits avec Express, MongoDB et Redis

Cette API importe le catalogue [DummyJSON](https://dummyjson.com/products?limit=0) dans MongoDB. Chaque page demandée sur `/products` est conservée dans Redis pendant **60 secondes**.

## Démarrage local

Utiliser Node.js 22.11 ou supérieur, npm et Docker Compose. Si MongoDB et Redis fonctionnent déjà en local sur leurs ports habituels, ignorer la commande Docker.

```sh
git clone https://github.com/Hamzaaxx/express-products-mongodb-redis.git
cd express-products-mongodb-redis
npm ci
docker compose up -d --wait
npm start
```

Le serveur écoute sur [127.0.0.1:3000](http://127.0.0.1:3000/products). Pour personnaliser les connexions, copier [.env.example](.env.example) dans `.env` et adapter `MONGODB_URI`, `REDIS_URL` ou `PORT`. Indiquer le nom de la base dans l’URI MongoDB.

## Vérifier le cache

Dans un second terminal, importer les produits puis demander deux fois la même page en moins d’une minute.

```sh
curl -X POST http://127.0.0.1:3000/seed/products
curl "http://127.0.0.1:3000/products?limit=2&skip=5"
curl "http://127.0.0.1:3000/products?limit=2&skip=5"
```

Sur une base neuve, la première lecture indique `"cache": "MISS"` et la suivante `"cache": "HIT"`. Changer `skip` pour consulter une autre page.

### `POST /seed/products`

L’API demande tous les produits à DummyJSON avec `limit=0`. Un index unique sur `id` et des opérations `upsert` avec `$setOnInsert` empêchent les doublons et préservent les valeurs existantes. Un nouvel ajout invalide toutes les pages du catalogue. Si DummyJSON est indisponible ou renvoie un catalogue incomplet, la route répond avec le statut HTTP 502.

La route accepte aussi [GET /seed/products](http://127.0.0.1:3000/seed/products) pour un essai depuis le navigateur. Cette requête écrit dans MongoDB.

Exemple de second import sans changement du catalogue

```json
{ "total": 194, "inserted": 0, "existing": 194 }
```

### `GET /products?limit=10&skip=0`

Les produits sont triés par `id` croissant. Les paramètres sont facultatifs. Une valeur invalide ou répétée entraîne une réponse HTTP 400.

| Paramètre | Par défaut | Rôle |
| --- | ---: | --- |
| `limit` | 10 | Nombre maximal de produits à retourner, entier supérieur ou égal à 1 |
| `skip` | 0 | Nombre de produits à ignorer, entier positif ou nul |

Exemple de réponse abrégée pour `/products?limit=1&skip=0`

```json
{
  "products": [{ "id": 1, "title": "Essence Mascara Lash Princess" }],
  "total": 194,
  "limit": 1,
  "skip": 0,
  "cache": "MISS",
  "duration": 4.127
}
```

- `total` compte tous les produits de la collection, avant pagination.
- `cache` vaut `HIT` pour une lecture Redis et `MISS` pour une lecture MongoDB. En cas d’indisponibilité de Redis, l’API consulte MongoDB. Les erreurs de validation sont signalées par `MISS` et ne sont jamais mises en cache.
- `duration` mesure en millisecondes le temps de traitement côté serveur avant envoi. L’API recalcule cette valeur à chaque requête.

La clé Redis contient le nom de la base, la version du catalogue et l’URL complète de la requête, paramètres inclus. L’ordre des paramètres compte. Seules les données de la page sont stockées dans Redis.

## Tests d’intégration

Après le démarrage de MongoDB et Redis, exécuter `npm test`. Les tests utilisent une base temporaire et un petit catalogue local pour vérifier la pagination, les imports répétés, l’invalidation, les lectures Redis et les erreurs de paramètres. Ils ne dépendent pas de la disponibilité de DummyJSON.

Pour arrêter les services Docker tout en conservant les données MongoDB, utiliser `docker compose down`.
