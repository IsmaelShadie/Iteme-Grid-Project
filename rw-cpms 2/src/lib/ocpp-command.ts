import { randomUUID } from "node:crypto";
import Redis from "ioredis";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { redisKeys } from "@/lib/redis";

export async function requestOcppCommand(input: { chargePointId: string; action: "RemoteStartTransaction" | "RemoteStopTransaction"; payload: Record<string, unknown>; timeoutMs?: number }) {
  const id = randomUUID();
  const record = await prisma.ocppCommand.create({ data: { id, chargePointId: input.chargePointId, action: input.action, payload: input.payload as Prisma.InputJsonValue } });
  const publisher = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
  const subscriber = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
  const resultChannel = redisKeys.commandResult(id);
  try {
    await subscriber.subscribe(resultChannel);
    const result = await new Promise<{ ok: boolean; result?: Record<string, unknown>; error?: string }>(async (resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("OCPP command timed out waiting for charger")), input.timeoutMs ?? Number(process.env.OCPP_COMMAND_TIMEOUT_MS ?? 12000));
      subscriber.on("message", (channel, message) => {
        if (channel !== resultChannel) return;
        clearTimeout(timer);
        try { resolve(JSON.parse(message)); } catch { reject(new Error("Invalid OCPP command result")); }
      });
      try {
        await publisher.publish(redisKeys.commands, JSON.stringify({ id, chargePointId: input.chargePointId, action: input.action, payload: input.payload }));
      } catch (error) { clearTimeout(timer); reject(error); }
    });
    await prisma.ocppCommand.update({ where: { id }, data: { status: result.ok ? "ACCEPTED" : "FAILED", result: (result.result ?? { error: result.error }) as never, completedAt: new Date() } });
    if (!result.ok) throw new Error(result.error ?? "OCPP command failed");
    return result.result ?? {};
  } catch (error) {
    await prisma.ocppCommand.update({ where: { id }, data: { status: "FAILED", result: { error: error instanceof Error ? error.message : "OCPP command failed" }, completedAt: new Date() } }).catch(() => undefined);
    throw error;
  } finally {
    await Promise.all([publisher.quit().catch(() => undefined), subscriber.quit().catch(() => undefined)]);
  }
}
