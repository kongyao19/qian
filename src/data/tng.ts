import { newId } from "../lib/utils";
import type { FinanceTransaction, Snapshot, TngCheckpoint } from "./types";
import { FAMILY_USAGE_CATEGORY } from "./types";

export function familyUsageCategory(snapshot: Snapshot): string {
  return snapshot.categories.find((item) => item.id === snapshot.settings.familyUsageCategoryId && item.kind === "expense")?.name ?? FAMILY_USAGE_CATEGORY;
}

export function isFamilyReload(transaction: FinanceTransaction): boolean {
  return transaction.systemManaged && transaction.kind === "income";
}

export function reportingKind(transaction: FinanceTransaction) {
  return isFamilyReload(transaction) ? "expense" : transaction.kind;
}

export interface TngInterval {
  checkpoint: TngCheckpoint;
  previous: TngCheckpoint;
  inflows: number;
  outflows: number;
  familySpending: number;
}

// Legacy effectiveAt values remain readable; only their calendar date is used.
export function checkpointOrder(checkpoint: TngCheckpoint): string {
  return entryOrder(checkpoint.effectiveAt, checkpoint.createdAt);
}

export function entryOrder(date: string, recordedAt: string): string {
  return `${date.slice(0, 10)}|${recordedAt}`;
}

function movement(transaction: FinanceTransaction, accountId: string): number {
  if (transaction.systemManaged) return 0;
  if (transaction.kind === "income" && transaction.accountId === accountId) return transaction.amount;
  if (transaction.kind === "expense" && transaction.accountId === accountId) return -transaction.amount;
  if (transaction.kind === "transfer") {
    if (transaction.destinationAccountId === accountId) return transaction.destinationAmount ?? transaction.amount;
    if (transaction.accountId === accountId) return -transaction.amount;
  }
  return 0;
}

function touchesCard(transaction: FinanceTransaction, accountId: string) {
  return transaction.accountId === accountId || transaction.destinationAccountId === accountId;
}

export function analyzeTng(snapshot: Snapshot): TngInterval[] {
  return snapshot.tngCards.flatMap((card) => analyzeTngCard(snapshot, card.id));
}

export function analyzeTngCard(snapshot: Snapshot, cardId: string): TngInterval[] {
  const card = snapshot.tngCards.find((item) => item.id === cardId);
  if (!card) return [];
  const accountId = card.accountId;
  const checkpoints = snapshot.tngCheckpoints.filter((item) => item.cardId === cardId).sort((a, b) =>
    checkpointOrder(a).localeCompare(checkpointOrder(b)),
  );
  const explicit = snapshot.transactions.filter((item) => touchesCard(item, accountId) && !item.systemManaged);
  // Preserve historical credits until explicitly corrected; new TNG collections are rejected on save.
  const reimbursements = snapshot.expenseCollections.filter((item) => item.collected && item.receivingAccountId === accountId && item.collectedDate);
  return checkpoints.slice(1).map((checkpoint, index) => {
    const previous = checkpoints[index];
    const intervalTransactions = explicit.filter((item) => {
      const at = entryOrder(item.date, item.createdAt);
      return at > checkpointOrder(previous) && at <= checkpointOrder(checkpoint);
    });
    let inflows = 0;
    let outflows = 0;
    for (const item of intervalTransactions) {
      const delta = movement(item, accountId);
      if (delta > 0) inflows += delta;
      else outflows += -delta;
    }
    for (const collection of reimbursements) {
      const at = entryOrder(collection.collectedDate!, collection.updatedAt);
      if (at > checkpointOrder(previous) && at <= checkpointOrder(checkpoint)) inflows += collection.receivedAmount ?? collection.amount;
    }
    const familySpending = previous.reportedBalance + inflows - outflows - checkpoint.reportedBalance;
    return {
      checkpoint,
      previous,
      inflows,
      outflows,
      familySpending,
    };
  });
}

export function reconcileTng(snapshot: Snapshot): Snapshot {
  if (!snapshot.tngCards.length) return snapshot;
  const priorGenerated = new Map(
    snapshot.transactions
      .filter((item) => item.systemManaged && item.tngCheckpointId)
      .map((item) => [item.tngCheckpointId!, item]),
  );
  const explicitTransactions = snapshot.transactions.filter((item) => !item.systemManaged);
  const generated: FinanceTransaction[] = analyzeTng({ ...snapshot, transactions: explicitTransactions })
    .filter((interval) => interval.familySpending !== 0)
    .map((interval) => {
      const existing = priorGenerated.get(interval.checkpoint.id);
      const accountId = snapshot.tngCards.find((item) => item.id === interval.checkpoint.cardId)!.accountId;
      const now = new Date().toISOString();
      const kind = interval.familySpending < 0 ? "income" as const : "expense" as const;
      const amount = Math.abs(interval.familySpending);
      const unchanged = existing && existing.kind === kind && existing.amount === amount && existing.accountId === accountId
        && existing.date === interval.checkpoint.effectiveAt.slice(0, 10) && existing.effectiveAt === null
        && existing.intervalStart === interval.previous.effectiveAt.slice(0, 10) && existing.intervalEnd === interval.checkpoint.effectiveAt.slice(0, 10);
      return {
        id: existing?.id || newId("txn"),
        kind,
        amount,
        rate: 100,
        myrAmount: amount,
        destinationAmount: null,
        destinationMyrAmount: null,
        currencyCode: "MYR",
        destinationCurrencyCode: null,
        accountId,
        destinationAccountId: null,
        category: familyUsageCategory(snapshot),
        date: interval.checkpoint.effectiveAt.slice(0, 10),
        effectiveAt: null,
        description: kind === "income" ? "Family reload · offsets inferred family spending" : "Inferred family spending",
        systemManaged: true,
        tngCheckpointId: interval.checkpoint.id,
        intervalStart: interval.previous.effectiveAt.slice(0, 10),
        intervalEnd: interval.checkpoint.effectiveAt.slice(0, 10),
        createdAt: interval.checkpoint.createdAt,
        updatedAt: unchanged ? existing.updatedAt : now,
      };
    });
  return { ...snapshot, transactions: [...explicitTransactions, ...generated] };
}
