import assert from "node:assert/strict";
import { accountBalance, accountActivity, investmentMoneyIn, investmentSource, investmentSummary, monthTotals, reportingTransactions, validateInvestmentHistory, valuationChange } from "./calculations";
import { defaultCurrencies, toMyr } from "./currency";
import { continueWithoutPassword } from "./auth";
import { createBackup, parseBackup } from "./backup";
import { accountInvestmentHoldings, EXISTING_HOLDING_ID } from "./investment-holdings";
import { BrowserStore } from "./store";
import type { Account, FinanceTransaction, Snapshot, TransactionInput, Valuation } from "./types";

const createdAt = "2026-01-01T00:00:00.000Z";
function scenario(opening = 100_000, code = "MYR", rate = 100): Snapshot {
  const account: Account = { id: "fund", name: "Fund", type: "investment", color: "#166534", openingBalance: opening,
    currencyCode: code, currentRate: rate, rateUpdatedAt: createdAt, createdAt, updatedAt: createdAt,
    currencyBalances: [{ currencyCode: code, openingBalance: opening, currentRate: rate, rateUpdatedAt: createdAt }] };
  return { currencies: defaultCurrencies(), accounts: [account, { ...account, id: "cash", name: "Cash", type: "liquid", openingBalance: 0,
    currencyBalances: [{ ...account.currencyBalances[0], openingBalance: 0 }] }], transactions: [], valuations: [], expenseCollections: [], categories: [], tngCards: [], tngCheckpoints: [], settings: { currency: "MYR", lastAccountId: null } };
}
function value(snapshot: Snapshot, amount: number, date = "2026-01-02"): Valuation {
  const item = { id: `value-${snapshot.valuations.length}`, accountId: "fund", value: amount, date, createdAt, note: null };
  snapshot.valuations.push(item); return item;
}
function movement(snapshot: Snapshot, amount: number, date = "2026-01-03", incoming = false): FinanceTransaction {
  const account = snapshot.accounts[0];
  const item: FinanceTransaction = { id: `move-${snapshot.transactions.length}`, kind: "transfer", amount, rate: account.currentRate,
    myrAmount: toMyr(amount, account.currentRate), destinationAmount: amount, destinationMyrAmount: toMyr(amount, account.currentRate),
    currencyCode: account.currencyCode, destinationCurrencyCode: account.currencyCode, accountId: incoming ? "cash" : "fund", destinationAccountId: incoming ? "fund" : "cash",
    category: null, description: null, date, createdAt, updatedAt: createdAt, effectiveAt: null, systemManaged: false, tngCheckpointId: null, intervalStart: null, intervalEnd: null };
  snapshot.transactions.push(item); return item;
}
function summary(snapshot: Snapshot) { return investmentSummary(snapshot, snapshot.accounts[0], true); }
function expectState(snapshot: Snapshot, expected: number[]) {
  const state = summary(snapshot);
  assert.deepEqual([state.balance, state.invested, state.actual, state.unrealized], expected);
  assert.equal(state.balance, accountBalance(snapshot.accounts[0], snapshot.transactions, snapshot.valuations));
}

export async function verifyInvestments() {
  const holdings = scenario();
  holdings.accounts[0].investmentHoldings = [
    { id: "equity", name: "Equity", openingBalance: 60_000 },
    { id: "bonds", name: "Bonds", openingBalance: 40_000 },
  ];
  const equityValue = value(holdings, 80_000);
  equityValue.investmentHoldingId = "equity";
  assert.deepEqual(valuationChange(holdings, holdings.accounts[0], equityValue), { previous: 100_000, change: 20_000 });
  value(holdings, 35_000).investmentHoldingId = "bonds";
  const bondWithdrawal = movement(holdings, 10_000);
  bondWithdrawal.investmentHoldingId = "bonds";
  expectState(holdings, [105_000, 90_000, 0, 15_000]);
  assert.deepEqual(summary(holdings).holdings.map(({ balance }) => balance), [80_000, 25_000]);
  assert.deepEqual(summary(holdings).withdrawals.get(bondWithdrawal.id)?.map(({ kind }) => kind), ["transfer"], "withdrawing from bonds does not realize equity gains");
  bondWithdrawal.amount = 36_000;
  assert.throws(() => validateInvestmentHistory(holdings), /exceeds the available value/);
  bondWithdrawal.amount = 10_000;
  expectState(parseBackup(JSON.stringify(createBackup(holdings))).data, [105_000, 90_000, 0, 15_000]);
  expectState(parseBackup(JSON.stringify({ ...createBackup(holdings), version: 10 })).data, [105_000, 90_000, 0, 15_000]);
  const invalidHoldingBackup = createBackup(holdings);
  invalidHoldingBackup.data.valuations[0].investmentHoldingId = "unknown";
  assert.throws(() => parseBackup(JSON.stringify(invalidHoldingBackup)), /choose a holding/i);

  const legacy = scenario();
  value(legacy, 120_000);
  movement(legacy, 10_000);
  const legacyBackup = parseBackup(JSON.stringify({ ...createBackup(legacy), version: 9 })).data;
  expectState(legacyBackup, [110_000, 100_000, 10_000, 10_000]);
  legacyBackup.accounts[0].investmentHoldings = [
    ...accountInvestmentHoldings(legacyBackup.accounts[0]),
    { id: "new", name: "New fund", openingBalance: 0 },
  ];
  expectState(legacyBackup, [110_000, 100_000, 10_000, 10_000]);
  assert.deepEqual(summary(legacyBackup).holdings.map(({ id, balance }) => [id, balance]), [[EXISTING_HOLDING_ID, 110_000], ["new", 0]]);

  const profit = scenario(); const firstValue = value(profit, 120_000);
  movement(profit, 10_000);
  expectState(profit, [110_000, 100_000, 10_000, 10_000]);
  const mixed = movement(profit, 20_000, "2026-01-04");
  expectState(profit, [90_000, 90_000, 20_000, 0]);
  assert.deepEqual(summary(profit).withdrawals.get(mixed.id)?.map((item) => [item.kind, item.amount]), [["income", 10_000], ["transfer", 10_000]]);
  const gainEntry = summary(profit).withdrawals.get(mixed.id)![0];
  assert.equal(gainEntry.category, "Investment");
  const splitNotes = () => summary(profit).withdrawals.get(mixed.id)!.map((item) => item.description);
  assert.deepEqual(splitNotes(), ["Investment gain", null], "only the gain gets a default description");
  assert.equal(mixed.description, null, "the default is not saved to the withdrawal");
  mixed.description = "Investment gain";
  assert.deepEqual(splitNotes(), ["Investment gain", null], "the old default no longer labels the principal transfer");
  assert.equal(mixed.description, "Investment gain", "legacy notes stay in the saved transaction");
  mixed.description = "Quarterly withdrawal";
  assert.deepEqual(splitNotes(), ["Quarterly withdrawal", "Quarterly withdrawal"], "custom withdrawal notes take precedence");
  mixed.description = null;
  assert.equal(monthTotals(profit, "2026-01").income, 20_000);
  assert.equal(monthTotals(profit, "2026-01").expenses, 0);
  assert.equal(accountBalance(profit.accounts[1], profit.transactions, []), 30_000, "cash credited exactly once");
  assert.equal(investmentMoneyIn(profit), 90_000);
  movement(profit, 90_000, "2026-01-05");
  expectState(profit, [0, 0, 20_000, 0]);
  assert.equal(summary(profit).losses.length, 0);
  assert.deepEqual(valuationChange(profit, profit.accounts[0], firstValue), { previous: 100_000, change: 20_000 });

  const loss = scenario(); value(loss, 80_000);
  movement(loss, 30_000);
  expectState(loss, [50_000, 70_000, 0, -20_000]);
  const exit = movement(loss, 50_000, "2026-01-04");
  expectState(loss, [0, 20_000, -20_000, 0]);
  assert.equal(summary(loss).losses.length, 1);
  assert.equal(summary(loss).losses[0].category, "Investment loss");
  assert.equal(summary(loss).losses[0].description, null);
  assert.equal(monthTotals(loss, "2026-01").expenses, 20_000);
  assert.equal(monthTotals(loss, "2026-01").income, 0);
  assert.equal(accountBalance(loss.accounts[1], loss.transactions, []), 80_000);
  assert.deepEqual(investmentSource(summary(loss).losses[0]), { kind: "transaction", id: exit.id, accountId: "fund" });
  assert.equal(accountActivity(loss, "fund").filter((event) => event.type === "transaction" && event.item.kind === "expense").length, 1);
  assert.equal(accountActivity(loss, "cash").filter((event) => event.type === "transaction" && event.item.kind === "expense").length, 0);
  value(loss, 0, "2026-01-05");
  assert.equal(summary(loss).losses.length, 1, "repeated zero does not repeat the loss");
  movement(loss, 50_000, "2026-01-06", true); movement(loss, 50_000, "2026-01-07");
  expectState(loss, [0, 20_000, -20_000, 0]);

  const worthless = scenario(); const zero = value(worthless, 0);
  expectState(worthless, [0, 100_000, -100_000, 0]);
  assert.equal(investmentSource(summary(worthless).losses[0])?.id, zero.id);
  assert.equal(monthTotals(worthless, "2026-01").expenses, 100_000);
  const reinvested = structuredClone(worthless);
  movement(reinvested, 50_000, "2026-01-03", true);
  value(reinvested, 60_000, "2026-01-04");
  const profitAfterLoss = movement(reinvested, 10_000, "2026-01-05");
  expectState(reinvested, [50_000, 150_000, -90_000, 0]);
  assert.equal(summary(reinvested).withdrawals.get(profitAfterLoss.id)?.[0].kind, "income", "prior actual loss does not consume new investment gains");
  movement(reinvested, 50_000, "2026-01-06");
  expectState(reinvested, [0, 100_000, -90_000, 0]);
  assert.equal(summary(reinvested).losses.length, 1, "returning new capital does not record an old loss again");
  movement(reinvested, 20_000, "2026-01-07", true);
  value(reinvested, 10_000, "2026-01-08");
  movement(reinvested, 10_000, "2026-01-09");
  expectState(reinvested, [0, 110_000, -100_000, 0]);
  assert.deepEqual(summary(reinvested).losses.map((item) => item.amount), [100_000, 10_000]);
  worthless.valuations = [];
  expectState(worthless, [100_000, 100_000, 0, 0]);

  const edited = scenario(); value(edited, 120_000); const withdrawal = movement(edited, 30_000);
  expectState(edited, [90_000, 90_000, 20_000, 0]);
  withdrawal.amount = 10_000; withdrawal.destinationAmount = 10_000; withdrawal.myrAmount = 10_000; withdrawal.destinationMyrAmount = 10_000;
  expectState(edited, [110_000, 100_000, 10_000, 10_000]);
  withdrawal.date = "2026-01-01";
  expectState(edited, [120_000, 90_000, 0, 30_000]);
  edited.transactions = [];
  expectState(edited, [120_000, 100_000, 0, 20_000]);
  movement(edited, 120_001);
  assert.throws(() => validateInvestmentHistory(edited), /exceeds the available value/);

  const foreign = scenario(3, "USD", 435); value(foreign, 5);
  const foreignMove = movement(foreign, 4);
  const parts = summary(foreign).withdrawals.get(foreignMove.id)!;
  assert.equal(parts.reduce((sum, item) => sum + item.amount, 0), foreignMove.amount);
  assert.equal(parts.reduce((sum, item) => sum + item.myrAmount!, 0), foreignMove.myrAmount);
  assert.equal(parts.reduce((sum, item) => sum + item.destinationMyrAmount!, 0), foreignMove.destinationMyrAmount);
  movement(foreign, 1, "2026-01-04");
  assert.equal(summary(foreign).investedMyr, 0, "full exit clears rounding remainder");
  const reversed = { ...foreign, transactions: [...foreign.transactions].reverse(), valuations: [...foreign.valuations].reverse() };
  assert.deepEqual(summary(reversed), summary(foreign), "storage order does not change the timeline");
  const sameTime = scenario(); value(sameTime, 110_000); const last = value(sameTime, 90_000);
  assert.deepEqual(valuationChange(sameTime, sameTime.accounts[0], last), { previous: 110_000, change: -20_000 });

  const currentRate = scenario(10_000, "USD", 450);
  currentRate.accounts[0].currentRate = 442;
  currentRate.accounts[0].currencyBalances[0].currentRate = 442;
  assert.equal(summary(currentRate).investedMyr, 44_200);
  assert.equal(summary(currentRate).unrealizedMyr, 0, "native break-even stays break-even after a rate update");
  value(currentRate, 12_000); movement(currentRate, 2_000);
  expectState(currentRate, [10_000, 10_000, 2_000, 0]);
  assert.equal(summary(currentRate).actualMyr, 8_840);
  currentRate.accounts[0].currentRate = 490;
  currentRate.accounts[0].currencyBalances[0].currentRate = 490;
  expectState(currentRate, [10_000, 10_000, 2_000, 0]);
  assert.equal(summary(currentRate).actualMyr, 9_800);
  assert.equal(monthTotals(currentRate, "2026-01").income, 9_800);
  const roundedGain = scenario(1, "USD", 150); value(roundedGain, 2);
  assert.equal(summary(roundedGain).unrealizedMyr, 2, "convert the native gain directly, avoiding subtraction of rounded MYR totals");

  // Across many complete/partial exits, actual + unrealized must equal all market changes.
  const history = scenario(); let marketChanges = 0; let seed = 17;
  for (let index = 0; index < 60; index++) {
    seed = (seed * 48271) % 2147483647;
    const state = summary(history); let event: FinanceTransaction | Valuation;
    if (index % 3 === 0) {
      const nextValue = seed % 150_000;
      marketChanges += nextValue - state.balance;
      event = value(history, nextValue, "2026-03-01");
    } else if (index % 3 === 1) event = movement(history, seed % 10_000 + 1, "2026-03-01", true);
    else event = movement(history, index % 2 ? state.balance : seed % state.balance + 1, "2026-03-01");
    event.createdAt = new Date(Date.parse(createdAt) + index).toISOString();
    const result = summary(history);
    assert.equal(result.actual + result.unrealized, marketChanges);
    assert.ok(result.invested >= 0 && result.investedMyr >= 0);
    assert.equal(result.balance, accountBalance(history.accounts[0], history.transactions, history.valuations));
  }

  const original = JSON.stringify(loss);
  reportingTransactions(loss); reportingTransactions(loss);
  assert.equal(JSON.stringify(loss), original, "reporting never changes the saved ledger");
  assert.deepEqual(reportingTransactions(parseBackup(JSON.stringify(createBackup(loss))).data), reportingTransactions(loss), "backup round trip reproduces the split entries");
  const beforeDeletion = reportingTransactions(loss);
  loss.accounts[0].deletedAt = "2026-02-01T00:00:00.000Z";
  assert.deepEqual(reportingTransactions(loss), beforeDeletion, "deleted investments retain their gain and loss history");
  loss.accounts[0].deletedAt = null;

  const saved = new Map<string, string>();
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, val: string) => saved.set(key, val), removeItem: (key: string) => saved.delete(key),
  } });
  try {
    await continueWithoutPassword();
    const store = new BrowserStore(); await store.initialize();
    const fund = await store.createAccount({ name: "Fund", type: "investment", color: "#166534", openingBalance: 100_000, currencyCode: "USD", currentRate: 450 });
    const cash = await store.createAccount({ name: "Cash", type: "liquid", color: "#166534", openingBalance: 0, currencyCode: "USD", currentRate: 450 });
    const mark = await store.createValuation({ accountId: fund.id, value: 120_000, date: "2026-02-01", note: null });
    await assert.rejects(() => store.updateAccount(fund.id, { ...fund, type: "liquid" }), /cannot change type/);
    const input: TransactionInput = { kind: "transfer", accountId: fund.id, destinationAccountId: cash.id, amount: 120_000, date: "2026-02-01", category: null, description: null, effectiveAt: null };
    const out = await store.createTransaction(input);
    assert.ok(out.createdAt > mark.createdAt, "valuation and movement recording order is monotonic");
    let snapshot = await store.getSnapshot();
    assert.equal(investmentSummary(snapshot, fund).actual, 20_000);
    const previousVersion = createBackup(snapshot);
    const priorCategory = previousVersion.data.categories.find((item) => item.kind === "income" && item.name === "Investment")!;
    priorCategory.name = "Investment gain";
    delete previousVersion.data.settings.investmentGainCategoryId;
    await store.restore(previousVersion);
    snapshot = await store.getSnapshot();
    assert.equal(snapshot.categories.find((item) => item.id === priorCategory.id)?.name, "Investment", "old default gain category migrates with its identity intact");
    const merged = structuredClone(previousVersion);
    merged.data.categories.push({ ...priorCategory, id: "existing_investment", name: "Investment" });
    await store.restore(merged);
    snapshot = await store.getSnapshot();
    assert.equal(snapshot.settings.investmentGainCategoryId, "existing_investment", "existing Investment category is reused");
    assert.equal(snapshot.categories.filter((item) => item.kind === "income" && item.name === "Investment").length, 1);
    const gain = snapshot.categories.find((item) => item.kind === "income" && item.name === "Investment")!;
    assert.ok(gain, "generated investment gains appear in managed categories");
    const legacy = createBackup(snapshot);
    legacy.data.categories = legacy.data.categories.filter((item) => item.id !== gain.id);
    delete legacy.data.settings.investmentGainCategoryId;
    saved.set("qian-browser-preview-v1", JSON.stringify(legacy));
    const migrated = new BrowserStore(); await migrated.initialize();
    assert.ok((await migrated.getSnapshot()).categories.some((item) => item.name === "Investment"), "existing investment history gains missing category records on reopen");
    await store.updateCategory(gain.id, { kind: "income", name: "Realized profit" });
    await store.setCategoryArchived(gain.id, true);
    snapshot = await store.getSnapshot();
    assert.ok(reportingTransactions(snapshot).some((item) => item.kind === "income" && item.category === "Realized profit"));
    assert.equal(snapshot.categories.find((item) => item.id === gain.id)?.hidden, true);
    assert.ok(!snapshot.categories.some((item) => item.name === "Investment"), "renaming does not recreate the default category");
    assert.equal(monthTotals(snapshot, "2026-02").income, 90_000, "category management preserves calculated gain");
    await assert.rejects(() => store.deleteCategory(gain.id), /used by transactions/);
    const gainBackup = createBackup(snapshot);
    await store.restore(gainBackup);
    assert.deepEqual(reportingTransactions(await store.getSnapshot()), reportingTransactions(snapshot), "gain rename and archive survive restore");
    const before = JSON.stringify(snapshot);
    await assert.rejects(() => store.createTransaction({ ...input, amount: 1 }), /exceeds the available value/);
    await assert.rejects(() => store.deleteValuation(mark.id), /exceeds the available value/);
    await assert.rejects(() => store.updateTransaction(out.id, { ...input, date: "2026-01-31" }), /exceeds the available value/);
    assert.equal(JSON.stringify(await store.getSnapshot()), before, "invalid edits leave stored data untouched");
    await store.updateTransaction(out.id, { ...input, amount: 80_000 });
    await store.deleteValuation(mark.id);
    const zeroValue = await store.createValuation({ accountId: fund.id, value: 0, date: "2026-02-02", note: null });
    snapshot = await store.getSnapshot();
    assert.equal(monthTotals(snapshot, "2026-02").expenses, 90_000);
    await store.updateAccountRate(fund.id, 500);
    snapshot = await store.getSnapshot();
    assert.equal(monthTotals(snapshot, "2026-02").expenses, 100_000, "investment loss uses the current conversion rate");
    assert.equal(investmentSummary(snapshot, snapshot.accounts.find((item) => item.id === fund.id)!).actualMyr, -100_000);
    const lossCategory = snapshot.categories.find((item) => item.kind === "expense" && item.name === "Investment loss")!;
    assert.ok(lossCategory, "generated investment losses appear in managed categories");
    await store.updateCategory(lossCategory.id, { kind: "expense", name: "Realized loss" });
    await store.setCategoryArchived(lossCategory.id, true);
    snapshot = await store.getSnapshot();
    assert.ok(reportingTransactions(snapshot).some((item) => item.kind === "expense" && item.category === "Realized loss"));
    assert.equal(snapshot.categories.find((item) => item.id === lossCategory.id)?.hidden, true);
    assert.ok(!snapshot.categories.some((item) => item.name === "Investment loss"));
    await assert.rejects(() => store.deleteCategory(lossCategory.id), /used by transactions/);
    await store.restore(createBackup(snapshot));
    assert.deepEqual(reportingTransactions(await store.getSnapshot()), reportingTransactions(snapshot), "loss rename and archive survive restore");
    const reopened = new BrowserStore(); await reopened.initialize();
    assert.deepEqual(reportingTransactions(await reopened.getSnapshot()), reportingTransactions(snapshot));
    await store.deleteValuation(zeroValue.id);
    await store.deleteTransaction(out.id);
    snapshot = await store.getSnapshot();
    assert.equal(investmentSummary(snapshot, snapshot.accounts[0]).invested, 100_000);
    assert.equal(monthTotals(snapshot, "2026-02").expenses, 0);

    await store.deleteCategory(gain.id);
    await store.deleteCategory(lossCategory.id);
    snapshot = await store.getSnapshot();
    assert.equal(snapshot.settings.investmentGainCategoryId, undefined);
    assert.equal(snapshot.settings.investmentLossCategoryId, undefined);
    assert.ok(!snapshot.categories.some((item) => item.id === gain.id || item.id === lossCategory.id), "investment categories can be deleted after all usage is removed");
    for (const finalValue of [120_000, 80_000, 0]) {
      const closing = await store.createAccount({ name: "Closing fund", type: "investment", color: "#166534", openingBalance: 100_000, currencyCode: "USD", currentRate: 450 });
      await store.createValuation({ accountId: closing.id, value: finalValue, date: "2026-03-01", note: null });
      if (finalValue) await store.createTransaction({ ...input, accountId: closing.id, amount: finalValue, date: "2026-03-02" });
      const before = await store.getSnapshot();
      const cashBefore = accountBalance(before.accounts.find((item) => item.id === cash.id)!, before.transactions, before.valuations);
      await store.deleteAccount(closing.id);
      const after = await store.getSnapshot();
      assert.equal(accountBalance(after.accounts.find((item) => item.id === cash.id)!, after.transactions, after.valuations), cashBefore, "deletion preserves withdrawn cash");
      assert.deepEqual(reportingTransactions(after), reportingTransactions(before), "deletion preserves both gain and loss entries");
      assert.deepEqual(monthTotals(after, "2026-03"), monthTotals(before, "2026-03"));
      assert.equal(investmentMoneyIn(after, closing.id), 0, "deleted investment is excluded from active totals");
      const restart = new BrowserStore(); await restart.initialize();
      assert.deepEqual(reportingTransactions(await restart.getSnapshot()), reportingTransactions(after));
      assert.deepEqual(reportingTransactions(parseBackup(JSON.stringify(createBackup(after))).data), reportingTransactions(after), "deleted investment history survives backup restoration");
    }
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
  console.log("Investment checks passed: profit-first splits, loss realization, reporting, rounding, history edits, currency rates, persistence and backups.");
}
