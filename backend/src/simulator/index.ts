import { EventEmitter } from 'node:events';
import { prisma } from '../database/prisma.js';
import { env } from '../config/env.js';
import { formatOrder, type OrderStatus } from '../commerce/index.js';

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};

const TIMESTAMP_FIELD: Partial<Record<OrderStatus, string>> = {
  ACCEPTED: 'acceptedAt',
  PREPARING: 'preparingAt',
  OUT_FOR_DELIVERY: 'outForDeliveryAt',
  DELIVERED: 'deliveredAt',
};

let timer: NodeJS.Timeout | null = null;

/**
 * Advances active orders through the lifecycle using the configured interval.
 * All state transitions are persisted in the database (never frontend-only timers).
 */
export async function tickOrderSimulator(): Promise<number> {
  const cutoff = new Date(Date.now() - env.orderSimulatorIntervalMs);
  const activeOrders = await prisma.order.findMany({
    where: {
      status: { in: ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'] },
      updatedAt: { lte: cutoff },
    },
    take: 50,
  });

  let updatedCount = 0;
  for (const order of activeOrders) {
    const next = NEXT_STATUS[order.status as OrderStatus];
    if (!next) continue;
    const tsField = TIMESTAMP_FIELD[next];
    const data: Record<string, unknown> = { status: next };
    if (tsField) data[tsField] = new Date();

    const result = await prisma.order.updateMany({
      where: { id: order.id, status: order.status },
      data,
    });
    if (result.count === 1) {
      updatedCount++;
      const fresh = await prisma.order.findUnique({
        where: { id: order.id },
        include: { items: true, restaurant: true },
      });
      if (fresh) {
        orderEvents.emit(`order:${fresh.id}`, formatOrder(fresh));
        orderEvents.emit(`order:${fresh.orderNumber}`, formatOrder(fresh));
      }
    }
  }
  return updatedCount;
}

export function startOrderSimulator() {
  if (!env.orderSimulatorEnabled || timer) return;
  const pollMs = Math.max(2000, Math.min(env.orderSimulatorIntervalMs, 10000));
  timer = setInterval(() => {
    tickOrderSimulator().catch((err) => {
      console.error('[OrderSimulator] tick failed:', err);
    });
  }, pollMs);
  timer.unref();
}

export function stopOrderSimulator() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
