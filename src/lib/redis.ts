import Redis from "ioredis";

const globalForRedis = globalThis as unknown as { redis?: Redis };
export const redis = globalForRedis.redis ?? new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379", {
  lazyConnect: true,
  maxRetriesPerRequest: 2,
  retryStrategy: (attempt) => Math.min(attempt * 250, 3000),
});
if (process.env.NODE_ENV !== "production") globalForRedis.redis = redis;

export const redisKeys = {
  heartbeat: (chargerId: string) => `charger:${chargerId}:heartbeat`,
  status: (chargerId: string) => `charger:${chargerId}:status`,
  sessionLock: (chargerId: string, connectorId: number) => `lock:session:${chargerId}:${connectorId}`,
  startLock: (chargerId: string, connectorId: number) => `lock:start:${chargerId}:${connectorId}`,
  commands: "ocpp:commands",
  commandResult: (id: string) => `ocpp:result:${id}`,
};

export async function releaseOwnedLock(key: string, owner: string) {
  await redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, key, owner);
}
