import { PrismaClient } from "@prisma/client";
import { generateTxRef, type TxPrefix } from "./julian-id";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  classroomLocks: Map<string, Promise<unknown>> | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

const classroomLocks =
  globalForPrisma.classroomLocks ?? new Map<string, Promise<unknown>>();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
  globalForPrisma.classroomLocks = classroomLocks;
}

/**
 * Serializes write operations per `classroomId` within the Node worker so concurrent
 * classroom submissions/approvals/EOD runs never collide on SQLite locks or sequence numbers.
 */
export async function withClassroomWriteLock<T>(
  classroomId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = classroomLocks.get(classroomId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate, () => gate);
  classroomLocks.set(classroomId, chained);

  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (classroomLocks.get(classroomId) === chained) {
      classroomLocks.delete(classroomId);
    }
  }
}

/**
 * Allocates the next collision-free T24 reference (`<PREFIX>-YYDDD-XXXXX`) inside a classroom.
 */
export async function allocateNextTxRef(
  client: Pick<PrismaClient, "transaction">,
  classroomId: string,
  prefix: TxPrefix,
  businessDate: string,
): Promise<string> {
  let seq = (await client.transaction.count({ where: { classroomId } })) + 1;
  let candidate = generateTxRef(prefix, businessDate, seq);
  while (
    await client.transaction.findUnique({
      where: { classroomId_txRef: { classroomId, txRef: candidate } },
      select: { id: true },
    })
  ) {
    seq += 1;
    candidate = generateTxRef(prefix, businessDate, seq);
  }
  return candidate;
}
