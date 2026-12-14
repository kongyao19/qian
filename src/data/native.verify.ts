import assert from "node:assert/strict";
import { invoke } from "@tauri-apps/api/core";
import { getStore } from "./store";
import { setupPassword, initializeAppLock, unlockApp, changePassword, hasAppPassword, continueWithoutPassword } from "./auth";
import { serializeBackup } from "./backup";
import { accountActivity, balancesByAccount, investmentSummary, reportingTransactions, valuationChange } from "./calculations";

assert.equal(await initializeAppLock(), false);
await setupPassword("native test password");
const store = await getStore(); // Executes the real desktop schema/migrations and native snapshot writes.
const cash = await store.createAccount({ name: "Private cash", type: "liquid", color: "#166534", openingBalance: 100000 });
const fund = await store.createAccount({ name: "Fund", type: "investment", color: "#166534", openingBalance: 0 });
const input = { kind: "transfer" as const, amount: 20000, accountId: cash.id, destinationAccountId: fund.id, category: null, date: "2026-09-01", description: null, effectiveAt: null };
await store.createTransaction(input);
await store.createValuation({ accountId: fund.id, value: 25000, date: "2026-09-02", note: null });
await store.createTransaction({ ...input, amount: 10000, accountId: fund.id, destinationAccountId: cash.id, date: "2026-09-03" });
const original = await store.getSnapshot();
assert.equal(investmentSummary(original, fund).actual, 5000);
assert.equal(balancesByAccount(original)[cash.id], 90000);
await invoke("test_reopen");
await assert.rejects(() => store.getSnapshot(), /locked/);
await assert.rejects(() => unlockApp("wrong"), { message: "Incorrect password." });
await unlockApp("native test password");
assert.deepEqual(await store.getSnapshot(), original);

const protectedBackup = await serializeBackup(original, "backup password");
await store.createAccount({ name: "Temporary", type: "liquid", color: "#166534", openingBalance: 1 });
await assert.rejects(() => store.restoreBackupFile(protectedBackup, "wrong", "native test password"));
await assert.rejects(() => store.restoreBackupFile(protectedBackup, "backup password"));
await assert.rejects(() => store.restoreBackupFile(protectedBackup, "backup password", "wrong"), { message: "Incorrect password." });
assert.equal((await store.getSnapshot()).accounts.length, 3);
await store.restoreBackupFile(protectedBackup, "backup password", "native test password");
await invoke("test_reopen");
await assert.rejects(() => unlockApp("native test password"));
await unlockApp("backup password");
assert.deepEqual(await store.getSnapshot(), original);
await changePassword("backup password", "changed password");
await invoke("test_reopen");
await assert.rejects(() => unlockApp("backup password"));
await unlockApp("changed password");

const plainBackup = await serializeBackup(original, null);
await invoke("check_export", { payload: plainBackup });
await assert.rejects(() => invoke("database_read", { dataset: "sqlite_master" }));
for (const field of ["destinationAmount", "rate", "date", "systemManaged"]) {
  const invalid = JSON.parse(plainBackup);
  const transfer = invalid.data.transactions[0];
  if (field === "date") transfer.date = "2026-02-30";
  else delete transfer[field];
  if (field === "rate") transfer.myrAmount = null;
  const payload = JSON.stringify(invalid);
  await assert.rejects(() => store.restoreBackupFile(payload, null, "changed password"));
  await assert.rejects(() => invoke("database_save", { payload }));
  await assert.rejects(() => invoke("check_export", { payload }));
}
await invoke("test_reopen");
await unlockApp("changed password");
await assert.rejects(() => store.restoreBackupFile(plainBackup));
assert.deepEqual(await store.getSnapshot(), original);
await store.restoreBackupFile(plainBackup, null, "changed password");
await invoke("test_reopen");
assert.equal(await hasAppPassword(), false);
await continueWithoutPassword();
assert.deepEqual(await store.getSnapshot(), original);
await setupPassword("reset password");
await assert.rejects(() => store.reset("wrong"));
assert.deepEqual(await store.getSnapshot(), original);
await store.reset("reset password");
await invoke("test_reopen");
assert.equal(await hasAppPassword(), false);
await continueWithoutPassword();
assert.equal((await store.getSnapshot()).accounts.length, 0);
await store.configureTng({ cardName: "Family card", baseline: { reportedBalance: 1000, effectiveAt: "2026-09-01" } });
const family = (await store.getSnapshot()).categories.find((item) => item.name === "Family usage")!;
await store.updateCategory(family.id, { name: "Household", kind: "expense" });
await store.setCategoryArchived(family.id, true);
await invoke("test_reopen");
await continueWithoutPassword();
const renamed = await store.getSnapshot();
assert.equal(renamed.settings.familyUsageCategoryId, family.id);
assert.equal(renamed.categories.find((item) => item.id === family.id)?.hidden, true);
await store.createTngCheckpoint(renamed.tngCards[0].id, { reportedBalance: 800, effectiveAt: "2026-09-02" });
assert.equal((await store.getSnapshot()).transactions.find((item) => item.systemManaged)?.category, "Household");
const familyBackup = await serializeBackup(await store.getSnapshot(), null);
await store.restoreBackupFile(familyBackup);
assert.equal((await store.getSnapshot()).settings.familyUsageCategoryId, family.id);
const investmentCash = await store.createAccount({ name: "Investment cash", type: "liquid", color: "#166534", openingBalance: 0 });
const profitFund = await store.createAccount({ name: "Profit fund", type: "investment", color: "#166534", openingBalance: 1000 });
await store.createValuation({ accountId: profitFund.id, value: 1200, date: "2026-09-01", note: null });
await store.createTransaction({ ...input, accountId: profitFund.id, destinationAccountId: investmentCash.id, amount: 1200, date: "2026-09-02" });
const lossFund = await store.createAccount({ name: "Loss fund", type: "investment", color: "#166534", openingBalance: 1000 });
await store.createValuation({ accountId: lossFund.id, value: 0, date: "2026-09-01", note: null });
const investmentCategories = (await store.getSnapshot()).categories.filter((item) => ["Investment", "Investment loss"].includes(item.name));
assert.equal(investmentCategories.length, 2);
for (const category of investmentCategories) {
  await store.updateCategory(category.id, { kind: category.kind, name: `Managed ${category.name}` });
  await store.setCategoryArchived(category.id, true);
}
const managed = await store.getSnapshot();
await invoke("test_reopen"); await continueWithoutPassword();
assert.deepEqual(await store.getSnapshot(), managed, "desktop stores investment category links and archive state");
await store.restoreBackupFile(await serializeBackup(managed, null));
assert.deepEqual(reportingTransactions(await store.getSnapshot()), reportingTransactions(managed), "desktop backup restore retains managed investment categories");
const broker = await store.createAccount({
  name: "Broker", type: "investment", color: "#166534", openingBalance: 3000,
  investmentHoldings: [{ id: "equity", name: "Equity", openingBalance: 2000 }, { id: "bonds", name: "Bonds", openingBalance: 1000 }],
});
const equityValuation = await store.createValuation({ accountId: broker.id, investmentHoldingId: "equity", value: 2500, date: "2026-09-02", note: null });
const cashBeforeContribution = balancesByAccount(await store.getSnapshot())[investmentCash.id];
const contribution = {
  ...input, accountId: investmentCash.id, destinationAccountId: broker.id, investmentHoldingId: "bonds", amount: 500, date: "2026-09-03",
};
await store.createTransaction(contribution);
await store.createValuation({ accountId: broker.id, investmentHoldingId: "bonds", value: 1700, date: "2026-09-04", note: null });
await store.createTransaction({ ...contribution, accountId: broker.id, destinationAccountId: investmentCash.id, amount: 200, date: "2026-09-05" });
const editedBroker = await store.updateAccount(broker.id, {
  ...broker,
  openingBalance: 3750,
  currencyBalances: broker.currencyBalances.map((currency) => ({ ...currency, openingBalance: 3750 })),
  investmentHoldings: [...broker.investmentHoldings!, { id: "reserve", name: "Reserve", openingBalance: 750 }],
});
const withHoldings = await store.getSnapshot();
assert.deepEqual(investmentSummary(withHoldings, editedBroker).holdings.map(({ balance }) => balance), [2500, 1500, 750]);
assert.equal(balancesByAccount(withHoldings)[broker.id], 4750);
assert.equal(withHoldings.transactions.filter((item) => item.destinationAccountId === broker.id).length, 1, "adding an opening amount does not create a cash movement");
assert.equal(balancesByAccount(withHoldings)[investmentCash.id], cashBeforeContribution - 300);
await invoke("test_reopen"); await continueWithoutPassword();
assert.deepEqual(await store.getSnapshot(), withHoldings, "desktop persists holding names, contributions and valuations");
await store.restoreBackupFile(await serializeBackup(withHoldings, null));
assert.deepEqual(await store.getSnapshot(), withHoldings, "desktop backup restores holding details and account ledger");
await store.deleteInvestmentHolding(broker.id, "bonds");
const afterBondRemoval = await store.getSnapshot();
const remaining = afterBondRemoval.accounts.find((item) => item.id === broker.id)!;
assert.deepEqual(afterBondRemoval.transactions, withHoldings.transactions, "removal keeps the original transfers");
assert.deepEqual(afterBondRemoval.valuations, withHoldings.valuations);
assert.deepEqual(accountActivity(afterBondRemoval, broker.id).filter((item) => item.type === "valuation").map((item) => item.item.id), [equityValuation.id]);
assert.deepEqual(reportingTransactions(afterBondRemoval), reportingTransactions(withHoldings), "removal preserves realized gain and loss history");
assert.deepEqual(balancesByAccount(afterBondRemoval), { ...balancesByAccount(withHoldings), [broker.id]: 3250 });
assert.deepEqual(investmentSummary(afterBondRemoval, remaining).holdings.map(({ id }) => id), ["equity", "reserve"]);
assert.deepEqual(valuationChange(afterBondRemoval, remaining, equityValuation), valuationChange(withHoldings, editedBroker, equityValuation));
await assert.rejects(() => store.createTransaction(contribution), /choose a holding/i);
await assert.rejects(() => store.createValuation({ ...equityValuation, investmentHoldingId: "bonds" }), /choose a holding/i);
const laterValuation = await store.createValuation({ ...equityValuation, value: 2600, date: "2026-09-06" });
assert.deepEqual(valuationChange(await store.getSnapshot(), remaining, laterValuation), { previous: 3250, change: 100 });

await store.updateAccount(broker.id, {
  ...remaining,
  openingBalance: 750,
  currencyBalances: remaining.currencyBalances.map((currency) => ({ ...currency, openingBalance: 750 })),
  investmentHoldings: remaining.investmentHoldings!.filter((holding) => holding.id !== "equity"),
});
assert.ok((await store.getSnapshot()).valuations.some((item) => item.id === equityValuation.id), "removal through Edit details keeps former valuations");
await store.deleteInvestmentHolding(broker.id, "reserve");
const afterDeletion = await store.getSnapshot();
assert.equal(balancesByAccount(afterDeletion)[broker.id], 0);
assert.deepEqual(investmentSummary(afterDeletion, afterDeletion.accounts.find((item) => item.id === broker.id)!).holdings, []);
assert.deepEqual(afterDeletion.transactions, withHoldings.transactions);
assert.equal(balancesByAccount(afterDeletion)[investmentCash.id], cashBeforeContribution - 300);
await invoke("test_reopen"); await continueWithoutPassword();
assert.deepEqual(await store.getSnapshot(), afterDeletion, "desktop retains deleted holding state on reopen");
await store.restoreBackupFile(await serializeBackup(afterDeletion, null));
assert.deepEqual(await store.getSnapshot(), afterDeletion, "desktop backup retains removed holding history");
const newHolding = await store.createInvestmentHolding(broker.id, "New position");
assert.equal(newHolding.openingBalance, 0);
await assert.rejects(() => store.createInvestmentHolding(broker.id, "new position"), /unique name/);
const withNewHolding = await store.getSnapshot();
assert.deepEqual(withNewHolding.transactions, afterDeletion.transactions);
assert.deepEqual(withNewHolding.valuations, afterDeletion.valuations);
assert.deepEqual(balancesByAccount(withNewHolding), balancesByAccount(afterDeletion));
assert.deepEqual(investmentSummary(withNewHolding, withNewHolding.accounts.find((item) => item.id === broker.id)!).holdings.map(({ name }) => name), ["New position"]);
console.log("Native integration passed: real schema, encrypted persistence, investment withdrawals, reopening, password changes, backup restore, and reset.");
