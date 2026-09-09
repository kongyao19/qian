import { newId } from "../lib/utils";
import type { FinanceTransaction, Snapshot, TngCheckpoint } from "./types";
import { FAMILY_USAGE_CATEGORY } from "./types";

export type TngIntervalStatus = "reconciled" | "invalid" | "ambiguous";

export interface TngInterval {
  checkpoint: TngCheckpoint;
  previous: TngCheckpoint;
  inflows: number;
  outflows: number;
  familySpending: number;
  discrepancy: number;
  status: TngIntervalStatus;
  ambiguousTransactionIds: string[];
}

export function transactionEffectiveAt(transaction: FinanceTransaction): string {
  return transaction.effectiveAt || `${transaction.date}T12:00:00`;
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
    `${a.effectiveAt}|${a.createdAt}|${a.id}`.localeCompare(`${b.effectiveAt}|${b.createdAt}|${b.id}`),
  );
  const explicit = snapshot.transactions.filter((item) => touchesCard(item, accountId) && !item.systemManaged);
  const reimbursements = snapshot.expenseCollections.filter((item) => item.collected && item.receivingAccountId === accountId && item.collectedDate);
  return checkpoints.slice(1).map((checkpoint, index) => {
    const previous = checkpoints[index];
    const intervalTransactions = explicit.filter((item) => {
      const at = transactionEffectiveAt(item);
      return at > previous.effectiveAt && at <= checkpoint.effectiveAt;
    });
    const previousDate = previous.effectiveAt.slice(0, 10);
    const checkpointDate = checkpoint.effectiveAt.slice(0, 10);
    const boundaryDates = new Set([previousDate, checkpointDate]);
    const ambiguousTransactionIds = explicit
      .filter((item) => !item.effectiveAt && item.date >= previousDate && item.date <= checkpointDate && boundaryDates.has(item.date))
      .map((item) => item.id);
    let inflows = 0;
    let outflows = 0;
    for (const item of intervalTransactions) {
      const delta = movement(item, accountId);
      if (delta > 0) inflows += delta;
      else outflows += -delta;
    }
    for (const collection of reimbursements) {
      const at = `${collection.collectedDate}T12:00:00`;
      if (at > previous.effectiveAt && at <= checkpoint.effectiveAt) inflows += collection.receivedAmount ?? collection.amount;
    }
    const familySpending = previous.reportedBalance + inflows - outflows - checkpoint.reportedBalance;
    const status: TngIntervalStatus = ambiguousTransactionIds.length
      ? "ambiguous"
      : familySpending < 0
        ? "invalid"
        : "reconciled";
    return {
      checkpoint,
      previous,
      inflows,
      outflows,
      familySpending: Math.max(0, familySpending),
      discrepancy: familySpending < 0 ? -familySpending : 0,
      status,
      ambiguousTransactionIds,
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
    .filter((interval) => interval.status === "reconciled" && interval.familySpending > 0)
    .map((interval) => {
      const existing = priorGenerated.get(interval.checkpoint.id);
      const accountId = snapshot.tngCards.find((item) => item.id === interval.checkpoint.cardId)!.accountId;
      const now = new Date().toISOString();
      const unchanged = existing && existing.amount === interval.familySpending && existing.accountId === accountId
        && existing.date === interval.checkpoint.effectiveAt.slice(0, 10) && existing.effectiveAt === interval.checkpoint.effectiveAt
        && existing.intervalStart === interval.previous.effectiveAt && existing.intervalEnd === interval.checkpoint.effectiveAt;
      return {
        id: existing?.id || newId("txn"),
        kind: "expense",
        amount: interval.familySpending,
        rate: 100,
        myrAmount: interval.familySpending,
        destinationAmount: null,
        destinationMyrAmount: null,
        currencyCode: "MYR",
        destinationCurrencyCode: null,
        accountId,
        destinationAccountId: null,
        category: FAMILY_USAGE_CATEGORY,
        date: interval.checkpoint.effectiveAt.slice(0, 10),
        effectiveAt: interval.checkpoint.effectiveAt,
        description: "Inferred from reported TNG card balances",
        systemManaged: true,
        tngCheckpointId: interval.checkpoint.id,
        intervalStart: interval.previous.effectiveAt,
        intervalEnd: interval.checkpoint.effectiveAt,
        createdAt: existing?.createdAt || now,
        updatedAt: unchanged ? existing.updatedAt : now,
      };
    });
  return { ...snapshot, transactions: [...explicitTransactions, ...generated] };
}

export function assertNewCheckpointIsValid(snapshot: Snapshot, checkpointId: string) {
  const intervals = analyzeTng(snapshot).filter((item) => item.checkpoint.id === checkpointId || item.previous.id === checkpointId);
  const ambiguous = intervals.find((item) => item.status === "ambiguous");
  if (ambiguous) {
    throw new Error("A date-only card transaction falls on a checkpoint day. Edit it and choose whether its usage time was before or after this balance update.");
  }
  const invalid = intervals.find((item) => item.status === "invalid");
  if (invalid) {
    throw new Error(`This balance is ${(invalid.discrepancy / 100).toFixed(2)} higher than the recorded movements allow. Check the balance, reloads, refunds, and personal expenses.`);
  }
}
