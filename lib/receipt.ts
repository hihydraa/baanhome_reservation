import type { Prisma } from "@prisma/client";

/** Anything with a paymentEntry.count — the app client (extended), a transaction client, etc. */
type ClientWithEntries = {
  paymentEntry: { count(args: { where: Prisma.PaymentEntryWhereInput }): PromiseLike<number> };
};

/** Sequential per-day receipt number, e.g. RC260917-001 — shared across all bookings so the
 *  sequence matches what's printed on physical receipts. Not perfectly race-safe under heavy
 *  concurrency, but this is a small internal tool with at most a handful of staff at once;
 *  the caller retries once on a unique-constraint collision. */
export async function generateReceiptNumber(client: ClientWithEntries, paidAt: Date): Promise<string> {
  const dayStr = `${String(paidAt.getUTCFullYear()).slice(2)}${String(paidAt.getUTCMonth() + 1).padStart(
    2,
    "0"
  )}${String(paidAt.getUTCDate()).padStart(2, "0")}`;
  const dayStart = new Date(Date.UTC(paidAt.getUTCFullYear(), paidAt.getUTCMonth(), paidAt.getUTCDate()));
  const dayEnd = new Date(dayStart);
  dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

  const count = await client.paymentEntry.count({ where: { paidAt: { gte: dayStart, lt: dayEnd } } });
  return `RC${dayStr}-${String(count + 1).padStart(3, "0")}`;
}

/** True for a Prisma unique-constraint violation (P2002) — used to detect a raced receipt number. */
export function isReceiptNumberCollision(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code: string }).code === "P2002";
}

/**
 * Runs `run` with a freshly generated receipt number, retrying once if two concurrent requests
 * raced to the same number (P2002 on receiptNumber). Pass `hasDeposit: false` when there's no
 * deposit to record — `run` gets `null` and is tried once, since nothing unique is being inserted.
 */
export async function withReceiptRetry<T>(
  client: ClientWithEntries,
  paidAt: Date,
  hasDeposit: boolean,
  run: (receiptNumber: string | null) => Promise<T>
): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const receiptNumber = hasDeposit ? await generateReceiptNumber(client, paidAt) : null;
    try {
      return await run(receiptNumber);
    } catch (err) {
      if (hasDeposit && isReceiptNumberCollision(err) && attempt === 0) continue;
      throw err;
    }
  }
  // Unreachable — the loop above always returns or throws.
  throw new Error("withReceiptRetry: exhausted retries unexpectedly");
}
