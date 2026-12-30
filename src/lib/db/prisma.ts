import { PrismaClient, type Prisma } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export type TxClient = Prisma.TransactionClient;

/**
 * Interactive ACID transaction helper (replaces `mongoose.startSession()` + `withTransaction`).
 * Safe with Supabase Supavisor transaction pooler (:6543?pgbouncer=true) in Prisma 6.
 */
export async function withTx<T>(
  fn: (tx: TxClient) => Promise<T>,
  opts?: {
    maxWait?: number;
    timeout?: number;
    isolationLevel?: Prisma.TransactionIsolationLevel;
  },
): Promise<T> {
  return prisma.$transaction(fn, {
    maxWait: opts?.maxWait ?? 5_000,
    timeout: opts?.timeout ?? 15_000,
    isolationLevel: opts?.isolationLevel,
  });
}

/**
 * Acquires a row-level `FOR UPDATE` lock on a user's wallet inside an active transaction,
 * creating the wallet row first if absent. Prevents concurrent double-spend/reservation races.
 */
export async function lockOrCreateWallet(tx: TxClient, userId: string) {
  await tx.wallet.upsert({
    where: { userId },
    create: { userId },
    update: {},
  });

  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      user_id: string;
      balance_minor: bigint;
      owed_minor: bigint;
      reserve_minor: bigint | null;
      withdrawal_limit_minor: bigint | null;
      pending_withdrawal_minor: bigint;
      reserved_minor: bigint;
      total_credited_minor: bigint;
      total_debited_minor: bigint;
      status: "active" | "frozen";
    }>
  >`SELECT id, user_id, balance_minor, owed_minor, reserve_minor, withdrawal_limit_minor,
           pending_withdrawal_minor, reserved_minor, total_credited_minor, total_debited_minor, status
      FROM public.wallets
     WHERE user_id = ${userId}
       FOR UPDATE`;

  const row = rows[0];
  if (!row) throw new Error(`Failed to lock wallet for user ${userId}`);
  return row;
}
