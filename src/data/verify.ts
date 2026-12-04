import { verifyInvestments } from "./investments.verify";
import { accountDialogType, defaultCashAccountId, selectableCategories, standardTransactionAccounts, transactionCategoryOnOpen } from "../components/forms";
import { expenseCollectionSummary, filterTransactions, transactionTotals } from "../components/views";
import { categoryPercentage, spendingChartColors, stableCategoryColor } from "../components/spending-donut";
import { applyMoneyKey, parseMoneyPaste } from "../components/ui";
import { parseMoney } from "../lib/utils";
import { createBackup, parseBackup } from "./backup";
import { changePassword, initializeAppLock, requireUnlocked, setupPassword, unlockApp } from "./auth";
import { accountBalance, balancesByAccount, investmentMoneyIn, monthTotals } from "./calculations";
import { defaultCurrencies, toMyr } from "./currency";
import { BrowserStore } from "./store";
import { analyzeTng } from "./tng";
import { BACKUP_VERSION, type Account, type FinanceTransaction, type Snapshot, type Valuation } from "./types";
import { validateTransaction } from "./validation";

let checks = 0;
function equal(actual: unknown, expected: unknown, label: string) {
  checks += 1;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${label}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
}
function ok(value: unknown, label: string) { checks += 1; if (!value) throw new Error(`${label}: expected a truthy value`); }
function throws(work: () => void, phrase: string, label: string) {
  checks += 1;
  try { work(); } catch (error) { if (error instanceof Error && error.message.includes(phrase)) return; throw new Error(`${label}: wrong error ${String(error)}`); }
  throw new Error(`${label}: expected an error`);
}
async function rejects(work: () => Promise<unknown>, phrase: string, label: string) {
  checks += 1;
  try { await work(); } catch (error) { if (error instanceof Error && error.message.includes(phrase)) return; throw new Error(`${label}: wrong error ${String(error)}`); }
  throw new Error(`${label}: expected a rejection`);
}

equal(parseMoney("12.34"), 1234, "money uses minor units");
equal(categoryPercentage(25, 100), 25, "category percentage uses total net spending");
equal(categoryPercentage(25, 0), 0, "category percentage is safe for a zero total");
equal(stableCategoryColor("category-food"), stableCategoryColor("category-food"), "category colors remain stable");
equal(parseMoney("1.234"), null, "money rejects excess precision");
let typed = "";
typed = applyMoneyKey(typed, "1"); equal(typed, "0.01", "first digit enters cents");
typed = applyMoneyKey(typed, "2"); equal(typed, "0.12", "second digit shifts cents");
typed = applyMoneyKey(typed, "3"); equal(typed, "1.23", "third digit shifts into ringgit");
equal(applyMoneyKey("1.23", "Backspace"), "0.12", "backspace shifts right");
equal(applyMoneyKey("1.23", "7", true), "0.07", "selection is replaced");
equal(applyMoneyKey("1.23", "Delete"), "", "delete clears");
equal(parseMoneyPaste("12.34"), "12.34", "valid paste is exact");
equal(parseMoneyPaste("12.345"), null, "paste rejects excess precision");
equal(parseMoneyPaste("12x34"), null, "paste rejects malformed amount");
equal(accountDialogType(null, "investment"), "investment", "investment location defaults new account type");
equal(accountDialogType(null, "liquid"), "liquid", "general location defaults new account to liquid cash");
equal(transactionCategoryOnOpen(null), "", "new transaction starts without a category selection");

const createdAt = "2026-01-01T00:00:00.000Z";
const liquid = (id: string, openingBalance: number): Account => ({ id, name: id, type: "liquid", openingBalance, color: "#166534", currencyCode: "MYR", currentRate: 100, rateUpdatedAt: createdAt, currencyBalances: [{ currencyCode: "MYR", openingBalance, currentRate: 100, rateUpdatedAt: createdAt }], createdAt, updatedAt: createdAt });
const transaction = (input: Partial<FinanceTransaction> & Pick<FinanceTransaction, "id" | "kind" | "amount" | "accountId" | "date">): FinanceTransaction => ({
  rate: 100, myrAmount: input.amount, destinationAmount: input.kind === "transfer" ? input.amount : null, destinationMyrAmount: input.kind === "transfer" ? input.amount : null, currencyCode: "MYR", destinationCurrencyCode: input.kind === "transfer" ? "MYR" : null,
  destinationAccountId: null, category: input.kind === "transfer" ? null : "Food", effectiveAt: null, description: null,
  systemManaged: false, tngCheckpointId: null, intervalStart: null, intervalEnd: null, createdAt, updatedAt: createdAt, ...input,
});
const a = liquid("a", 100_00); const b = liquid("b", 20_00);
const ledger = [
  transaction({ id: "income", kind: "income", amount: 50_00, accountId: "a", date: "2026-01-02", category: "Salary" }),
  transaction({ id: "expense", kind: "expense", amount: 12_34, accountId: "a", date: "2026-01-03" }),
  transaction({ id: "transfer", kind: "transfer", amount: 25_00, accountId: "a", destinationAccountId: "b", date: "2026-01-04" }),
];
const snapshot: Snapshot = {
  currencies: defaultCurrencies(createdAt), accounts: [a, b], transactions: ledger, expenseCollections: [], valuations: [], tngCards: [], tngCheckpoints: [],
  categories: [{ id: "food", name: "Food", kind: "expense", hidden: false, createdAt }, { id: "salary", name: "Salary", kind: "income", hidden: false, createdAt }],
  settings: { currency: "MYR", lastAccountId: "a" },
};
equal(balancesByAccount(snapshot), { a: 112_66, b: 45_00 }, "transfer affects both accounts once");
equal(monthTotals(snapshot, "2026-01").expenses, 12_34, "transfers stay out of spending");
const filteredLedger = filterTransactions(ledger.map((item, index) => ({ ...item, description: ["Payday", "Lunch cafe", "Move savings"][index] })), { mode: "all", from: "2026-01-01", to: "2026-01-31", accountIds: ["a"], categories: ["Food"], query: "lunch", kind: "expense" });
equal(filteredLedger.map((item) => item.id), ["expense"], "combined transaction filters narrow date, account, category, type and description");
equal(filterTransactions([{ ...ledger[1], category: null }], { mode: "expense", from: "", to: "", accountIds: [], categories: ["Uncategorised"], query: "", kind: "all" }).map((item) => item.id), ["expense"], "uncategorised dashboard links apply the matching expense filter");
const multiLedger = [...ledger,
  transaction({ id: "travel", kind: "expense", amount: 2000, accountId: "b", category: "Travel", date: "2026-01-05" }),
  transaction({ id: "gift", kind: "income", amount: 3000, accountId: "b", category: "Gift", date: "2026-01-06" }),
  transaction({ id: "unselected", kind: "expense", amount: 4000, accountId: "c", category: "Food", date: "2026-01-07" }),
];
const multiFilters = { mode: "all" as const, from: "", to: "", accountIds: ["a", "b"], categories: ["Food", "Travel"], query: "", kind: "all" as const };
equal(filterTransactions(multiLedger, multiFilters).map((item) => item.id), ["travel", "expense"], "multiple accounts and categories match any selection within each group and both groups together");
equal(transactionTotals(filterTransactions(multiLedger, multiFilters)).expense, 3234, "multi-selection totals include matching expenses once");
equal(filterTransactions(multiLedger, { ...multiFilters, accountIds: ["b"] }).map((item) => item.id), ["travel"], "removing an account narrows the result");
equal(filterTransactions(multiLedger, { ...multiFilters, mode: "income", categories: ["Salary", "Gift"] }).map((item) => item.id), ["gift", "income"], "income supports multiple accounts and categories");
equal(filterTransactions(multiLedger, { ...multiFilters, mode: "expense" }).map((item) => item.id), ["travel", "expense"], "expense supports multiple accounts and categories");
equal(filterTransactions(multiLedger, { ...multiFilters, accountIds: ["b", "c"], categories: [], kind: "transfer" }).map((item) => item.id), ["transfer"], "account filter matches incoming transfers without duplication");
equal(filterTransactions(multiLedger, { ...multiFilters, accountIds: [], categories: [] }).length, multiLedger.length, "clearing all selections restores all transactions");
equal(transactionTotals(ledger), { income: 50_00, expense: 12_34, transfer: 25_00 }, "transaction totals keep income, expenses and transfers separate");
equal(accountBalance(a, [{ ...ledger[1], amount: 4_00 }], []), 96_00, "editing replaces the prior effect");
const investment: Account = { ...liquid("fund", 100_00), type: "investment" };
equal(accountDialogType(investment, "liquid"), "investment", "editing preserves the saved account type");
const valuation: Valuation = { id: "v", accountId: "fund", value: 140_00, date: "2026-03-10", note: null, createdAt: "2026-03-10T10:00:00.000Z" };
equal(accountBalance(investment, [transaction({ id: "after", kind: "expense", amount: 5_00, accountId: "fund", date: "2026-03-11" })], [valuation]), 135_00, "valuation remains absolute");
const investmentSnapshot: Snapshot = { ...snapshot, accounts: [a, investment], transactions: [
  transaction({ id: "invest", kind: "transfer", amount: 25_00, accountId: "a", destinationAccountId: "fund", date: "2026-03-01" }),
  transaction({ id: "withdraw", kind: "transfer", amount: 5_00, accountId: "fund", destinationAccountId: "a", date: "2026-03-02" }),
] };
equal(investmentMoneyIn(investmentSnapshot, "fund"), 120_00, "investment money invested tracks opening capital plus net cash transfers");
equal(monthTotals(investmentSnapshot, "2026-03").expenses, 0, "investment movements do not count as spending");
equal(standardTransactionAccounts(investmentSnapshot).map((item) => item.id), ["a"], "cash transaction choices exclude investments");
equal(standardTransactionAccounts({ ...investmentSnapshot, tngCards: [{ id: "tng", accountId: "a", createdAt, updatedAt: createdAt }] }).map((item) => item.id), ["a"], "TNG accounts remain available in normal transaction choices");
equal(standardTransactionAccounts({ ...snapshot, accounts: [{ ...a, deletedAt: "2026-01-05T00:00:00.000Z" }, b] }, ledger[0]).map((item) => item.id), ["b"], "deleted accounts stay out of edit-transaction choices");
equal(defaultCashAccountId([{ ...a, name: "TNG eWallet" }, b], "expense"), "a", "cash transactions default to TNG eWallet");
equal(defaultCashAccountId([a, b], "expense"), "", "cash transactions stay empty when TNG eWallet is absent");
equal(defaultCashAccountId([{ ...a, name: "TNG eWallet" }, b], "transfer"), "", "transfers do not default the source account");
throws(() => validateTransaction({ kind: "expense", amount: 0, accountId: "a", destinationAccountId: null, category: "Food", date: "2026-01-01", effectiveAt: null, description: null }, new Set(["a"])), "greater than zero", "zero amount validation");

const saved = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { value: {
  getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value), removeItem: (key: string) => saved.delete(key),
}, configurable: true });
await setupPassword("1");
equal(await initializeAppLock(), true, "reopening detects the configured password and relocks the app");
await rejects(requireUnlocked, "locked", "financial data boundary rejects access while locked");
await rejects(() => unlockApp("wrong-password"), "Incorrect", "incorrect password is rejected");
await unlockApp("1");
await changePassword("1", "2");
await initializeAppLock();
await rejects(() => unlockApp("1"), "Incorrect", "old password stops working after a change");
await unlockApp("2");
const store = new BrowserStore(); await store.initialize();
let state = await store.getSnapshot();
equal(state.categories.filter((item) => item.kind === "expense" && !item.hidden).map((item) => item.name), ["Breakfast", "Lunch", "Dinner", "Badminton"], "all default expense categories are available");
equal(selectableCategories([...state.categories].reverse(), "expense").map((item) => item.name), ["Breakfast", "Lunch", "Dinner", "Badminton"], "expense picker keeps the intended category order");
await store.createCategory({ name: "Food", kind: "expense" });
const wallet = await store.createAccount({ name: "E-wallet", type: "liquid", openingBalance: 500_00, color: "#166534" });
await rejects(() => store.createValuation({ accountId: wallet.id, value: 500_00, date: "2026-09-04", note: null }), "only for investments", "liquid cash cannot receive new valuation updates");
const fund = await store.createAccount({ name: "Index fund", type: "investment", openingBalance: 10_00, color: "#1d4ed8" });
await rejects(() => store.createTransaction({ kind: "expense", amount: 1_00, accountId: fund.id, destinationAccountId: null, category: "Food", date: "2026-09-04", effectiveAt: null, description: null }), "Invest or Withdraw", "investment accounts reject cash spending categories");
await store.configureTng({ cardName: "Family TNG Card", baseline: { reportedBalance: 100_00, effectiveAt: "2026-09-04T10:00:00" } });
state = await store.getSnapshot(); const firstCard = state.tngCards[0]; const cardId = firstCard.accountId;
equal(state.accounts.find((item) => item.id === cardId)?.name, "Family TNG Card", "TNG setup creates its own named card ledger");
const editableTngAccount = state.accounts.find((item) => item.id === cardId)!;
await store.updateAccount(cardId, { name: "Family travel card", type: "liquid", openingBalance: editableTngAccount.openingBalance, color: "#5b21b6" });
equal((await store.getSnapshot()).accounts.find((item) => item.id === cardId)?.color, "#5b21b6", "TNG card name and color remain editable");
await rejects(() => store.updateAccount(cardId, { ...editableTngAccount, openingBalance: editableTngAccount.openingBalance + 1 }), "checkpoints", "TNG opening balance corrections stay checkpoint-managed");
await store.createTransaction({ kind: "transfer", amount: 20_00, accountId: wallet.id, destinationAccountId: cardId, category: null, date: "2026-09-04", effectiveAt: "2026-09-04T11:00:00", description: "Reload" });
await store.createTransaction({ kind: "expense", amount: 15_00, accountId: cardId, destinationAccountId: null, category: "Food", date: "2026-09-04", effectiveAt: "2026-09-04T12:00:00", description: "My lunch" });
const firstCheckpoint = await store.createTngCheckpoint(firstCard.id, { reportedBalance: 60_00, effectiveAt: "2026-09-04T13:00:00" });
state = await store.getSnapshot();
equal(state.transactions.filter((item) => item.systemManaged).map((item) => item.amount), [45_00], "reload is an inflow and inferred family usage is exact");
equal(monthTotals(state, "2026-09").expenses, 60_00, "reload is excluded while personal and family spending are included");
equal(balancesByAccount(state)[cardId], 60_00, "card calculated balance reaches reported balance");
equal(Object.values(balancesByAccount(state)).reduce((sum, value) => sum + value, 0), 550_00, "reload does not double count dashboard assets");
const datedExpense = await store.createTransaction({ kind: "expense", amount: 1_00, accountId: wallet.id, destinationAccountId: null, category: "Food", date: "2026-09-05", effectiveAt: null, description: "Date only" });
equal(datedExpense.effectiveAt, null, "ordinary transactions persist with a date and no time");

const backdated = await store.createTransaction({ kind: "expense", amount: 5_00, accountId: cardId, destinationAccountId: null, category: "Food", date: "2026-09-04", effectiveAt: "2026-09-04T12:30:00", description: "Backdated personal" });
state = await store.getSnapshot();
equal(state.transactions.filter((item) => item.systemManaged).map((item) => item.amount), [45_00], "same-day expense entered later follows the existing checkpoint");
equal(state.transactions.filter((item) => item.tngCheckpointId === firstCheckpoint.id).length, 1, "recalculation never duplicates generated expense");

const secondCheckpoint = await store.createTngCheckpoint(firstCard.id, { reportedBalance: 50_00, effectiveAt: "2026-09-04T14:00:00" });
state = await store.getSnapshot();
equal(state.transactions.filter((item) => item.systemManaged).length, 2, "same-day repeated checkpoint creates one expense per interval");
equal(analyzeTng(state).map((item) => item.familySpending), [45_00, 5_00], "same-day boundaries follow entry order");
const ambiguousState = structuredClone(state);
ambiguousState.transactions.find((item) => item.id === backdated.id)!.effectiveAt = null;
equal(analyzeTng(ambiguousState).map((item) => item.familySpending), analyzeTng(state).map((item) => item.familySpending), "legacy movement times do not affect date-only reconciliation");
await store.updateTngCheckpoint(secondCheckpoint.id, { reportedBalance: 52_00, effectiveAt: "2026-09-04T14:00:00" });
equal(analyzeTng(await store.getSnapshot())[1].familySpending, 3_00, "checkpoint correction updates the affected interval");
await store.updateTngCheckpoint(secondCheckpoint.id, { reportedBalance: 50_00, effectiveAt: "2026-09-04T14:00:00" });
await store.deleteTngCheckpoint(firstCheckpoint.id);
state = await store.getSnapshot();
equal(state.transactions.filter((item) => item.systemManaged).length, 1, "checkpoint deletion removes obsolete generated expense");
equal(analyzeTng(state)[0].familySpending, 50_00, "checkpoint deletion recomputes the joined interval");

await store.updateTransaction(backdated.id, { kind: "expense", amount: 200_00, accountId: cardId, destinationAccountId: null, category: "Food", date: "2026-09-04", effectiveAt: "2026-09-04T12:30:00", description: "Corrected personal expense" });
state = await store.getSnapshot();
equal(analyzeTng(state)[0].familySpending < 0, true, "backdated correction reconciles an inferred family reload");
equal(state.transactions.filter((item) => item.systemManaged && item.kind === "income").length, 1, "negative inferred spending credits the card once");
const familyReloadCheckpoint = await store.createTngCheckpoint(firstCard.id, { reportedBalance: 200_00, effectiveAt: "2026-09-04T15:00:00" });
equal(balancesByAccount(await store.getSnapshot())[cardId], 200_00, "higher checkpoint credits a family reload");
await store.deleteTngCheckpoint(familyReloadCheckpoint.id);

await store.configureTng({ cardName: "Second TNG Card", baseline: { reportedBalance: 30_00, effectiveAt: "2026-09-04T10:00:00" } });
state = await store.getSnapshot(); const secondCard = state.tngCards[1];
await store.createTngCheckpoint(secondCard.id, { reportedBalance: 25_00, effectiveAt: "2026-09-04T14:00:00" });
state = await store.getSnapshot();
equal(state.tngCards.length, 2, "multiple TNG cards are stored independently");
equal(analyzeTng(state).filter((item) => item.checkpoint.cardId === secondCard.id)[0].familySpending, 5_00, "second card reconciles independently at the same checkpoint time");
ok(state.accounts.some((item) => item.id === secondCard.accountId && item.type === "liquid"), "each TNG card remains manageable as liquid cash");

await rejects(() => store.createCategory({ name: " food ", kind: "expense" }), "already exists", "categories prevent case-insensitive duplicates");
for (const kind of ["expense", "income"] as const) {
  const other = await store.createCategory({ name: "Other", kind });
  await store.updateCategory(other.id, { name: "Others", kind });
  const reopened = new BrowserStore(); await reopened.initialize();
  const category = (await reopened.getSnapshot()).categories.find((item) => item.id === other.id);
  equal(category?.name, "Others", `${kind} generic category survives rename and restart`);
  equal(category?.hidden, false, `${kind} generic category remains selectable`);
  await store.setCategoryArchived(other.id, true);
  equal((await store.getSnapshot()).categories.find((item) => item.id === other.id)?.hidden, true, "generic category respects manual archive");
  await store.setCategoryArchived(other.id, false);
  await store.deleteCategory(other.id);
}
const dining = await store.createCategory({ name: "  Dining out  ", kind: "expense" });
equal(dining.name, "Dining out", "inline category creation trims names");
const diningTransaction = await store.createTransaction({ kind: "expense", amount: 12_00, accountId: wallet.id, destinationAccountId: null, category: dining.name, date: "2026-09-04", effectiveAt: null, description: "Dinner out" });
await store.updateCategory(dining.id, { name: "Restaurants", kind: "expense" });
state = await store.getSnapshot();
equal(state.transactions.find((item) => item.id === diningTransaction.id)?.category, "Restaurants", "category rename by stable ID preserves historical references");
await store.setCategoryArchived(dining.id, true); state = await store.getSnapshot();
equal(selectableCategories(state.categories, "expense").some((item) => item.id === dining.id), false, "archived categories are hidden from new transaction choices");
await store.setCategoryArchived(dining.id, false); state = await store.getSnapshot();
equal(selectableCategories(state.categories, "expense").some((item) => item.id === dining.id), true, "archived categories can be restored");
const unused = await store.createCategory({ name: "Temporary", kind: "income" }); await store.deleteCategory(unused.id);
equal((await store.getSnapshot()).categories.some((item) => item.id === unused.id), false, "unused categories can be removed");
const family = (await store.getSnapshot()).categories.find((item) => item.name === "Family usage")!;
equal(family.hidden, false, "system-managed Family usage category remains unarchived");
await store.updateCategory(family.id, { name: "Shared spending", kind: "expense" });
await store.setCategoryArchived(family.id, true);
state = await store.getSnapshot();
ok(state.transactions.filter((item) => item.systemManaged).every((item) => item.category === "Shared spending"), "renamed family category survives reconciliation");
equal(state.categories.find((item) => item.id === family.id)?.hidden, true, "family category can be archived");
const restarted = new BrowserStore(); await restarted.initialize();
state = await restarted.getSnapshot();
equal(state.categories.find((item) => item.id === family.id)?.name, "Shared spending", "family rename persists after restart");
equal(state.categories.find((item) => item.id === family.id)?.hidden, true, "family archive persists after restart");
ok(state.categories.some((item) => item.name === "Restaurants"), "renamed category persists after restart");
ok(state.tngCards.length === 2 && state.tngCheckpoints.length === 4, "multiple TNG cards and checkpoints persist after restart");

equal(parseBackup(JSON.stringify(createBackup(state))).data, state, "version 6 backup round-trip includes all data");
const oldCardAccount = state.accounts.find((item) => item.id === secondCard.accountId)!;
const version2 = {
  format: "qian-backup", version: 2, exportedAt: createdAt,
  data: {
    accounts: [oldCardAccount],
    transactions: state.transactions.filter((item) => item.accountId === secondCard.accountId).map((item) => item.systemManaged ? { ...item, category: "Family usage" } : item),
    valuations: [], categories: state.categories,
    tngCard: { accountId: secondCard.accountId, createdAt: secondCard.createdAt, updatedAt: secondCard.updatedAt },
    tngCheckpoints: state.tngCheckpoints.filter((item) => item.cardId === secondCard.id).map(({ cardId: _cardId, ...item }) => item),
    settings: { currency: "MYR", lastAccountId: null },
  },
};
const migratedCardBackup = parseBackup(JSON.stringify(version2));
equal(migratedCardBackup.data.tngCards.length, 1, "single-card version 2 backup migrates to multi-card storage");
ok(migratedCardBackup.data.tngCheckpoints.every((item) => item.cardId === migratedCardBackup.data.tngCards[0].id), "migrated checkpoints remain attached to their card");
const restoreTarget = new BrowserStore(); await restoreTarget.initialize();
await restoreTarget.restore(createBackup(state));
equal(await restoreTarget.getSnapshot(), state, "complete restore retains categories and TNG reconciliation data");
const legacy = { format: "qianlai-backup", version: 1, exportedAt: createdAt, data: { accounts: [a], transactions: [transaction({ id: "old", kind: "expense", amount: 100, accountId: "a", date: "2026-01-01", category: "Others" })].map(({ effectiveAt: _e, systemManaged: _s, tngCheckpointId: _t, intervalStart: _i, intervalEnd: _n, ...item }) => item), valuations: [], settings: { currency: "MYR", lastAccountId: null } } };
const migrated = parseBackup(JSON.stringify(legacy));
equal(migrated.version, BACKUP_VERSION, "version 1 backup migrates non-destructively");
equal(migrated.data.categories.find((item) => item.name === "Others")?.hidden, false, "historical generic category remains selectable");
ok(!migrated.data.categories.some((item) => item.name === "Other"), "unused generic category is not seeded");
const version3WithOther = { ...createBackup(state), version: 3, data: { ...state, accounts: state.accounts.map((item, index) => index === 0 ? { ...item, type: "other" } : item) } };
equal(parseBackup(JSON.stringify(version3WithOther)).data.accounts[0].type, "investment", "version 3 other assets migrate into investments");
equal(migrated.data.accounts[0].currencyCode, "MYR", "legacy accounts migrate to MYR");
equal(migrated.data.transactions[0].myrAmount, migrated.data.transactions[0].amount, "legacy transaction values remain unchanged in MYR");

const collectionStore = new BrowserStore(); await collectionStore.initialize();
await collectionStore.restore(createBackup({
  currencies: defaultCurrencies(createdAt), accounts: [a, b], transactions: [], expenseCollections: [], valuations: [], tngCards: [], tngCheckpoints: [],
  categories: [{ id: "food", name: "Food", kind: "expense", hidden: false, createdAt }],
  settings: { currency: "MYR", lastAccountId: null },
}));
const sharedExpense = await collectionStore.createTransaction({ kind: "expense", amount: 90_00, accountId: "a", destinationAccountId: null, category: "Food", date: "2026-01-10", effectiveAt: null, description: "Dinner", collections: [
  { personName: "Alex", amount: 30_00, collected: true, receivingAccountId: "a", collectedDate: "2026-01-12" },
  { personName: "Ben", amount: 20_00, collected: false, receivingAccountId: null, collectedDate: null },
] });
let collectionState = await collectionStore.getSnapshot();
equal(expenseCollectionSummary(sharedExpense, collectionState.expenseCollections), { rows: collectionState.expenseCollections, collected: 30_00, outstanding: 20_00, net: 60_00 }, "multiple collection rows calculate collected, outstanding and net expense");
const collectionRestart = new BrowserStore(); await collectionRestart.initialize();
equal((await collectionRestart.getSnapshot()).expenseCollections, collectionState.expenseCollections, "collection rows persist after restarting the store");
equal(balancesByAccount(collectionState), { a: 40_00, b: 20_00 }, "only checked collections credit the receiving account once");
equal(monthTotals(collectionState, "2026-01").expenses, 60_00, "same-month reimbursement reduces spending without becoming income");
const originalRows = collectionState.expenseCollections;
await collectionStore.updateTransaction(sharedExpense.id, { kind: "expense", amount: 90_00, accountId: "a", destinationAccountId: null, category: "Food", date: "2026-01-10", effectiveAt: null, description: "Dinner", collections: originalRows });
await collectionStore.updateTransaction(sharedExpense.id, { kind: "expense", amount: 90_00, accountId: "a", destinationAccountId: null, category: "Food", date: "2026-01-10", effectiveAt: null, description: "Dinner", collections: originalRows });
collectionState = await collectionStore.getSnapshot();
equal(collectionState.expenseCollections.length, 2, "repeated saves never duplicate collection credits");
equal(balancesByAccount(collectionState).a, 40_00, "repeated saves keep the account credit exact");
const alex = collectionState.expenseCollections.find((item) => item.personName === "Alex")!;
const ben = collectionState.expenseCollections.find((item) => item.personName === "Ben")!;
await collectionStore.updateTransaction(sharedExpense.id, { kind: "expense", amount: 90_00, accountId: "a", destinationAccountId: null, category: "Food", date: "2026-01-10", effectiveAt: null, description: "Dinner", collections: [alex, { ...ben, collected: true, receivingAccountId: "b", collectedDate: "2026-02-02" }] });
collectionState = await collectionStore.getSnapshot();
equal(balancesByAccount(collectionState), { a: 40_00, b: 40_00 }, "collection can credit a different receiving account exactly once");
equal(expenseCollectionSummary(sharedExpense, collectionState.expenseCollections).net, 40_00, "checking the remaining row updates displayed net expense");
equal(monthTotals(collectionState, "2026-01").expenses, 40_00, "later collection reduces the original expense month");
equal(monthTotals(collectionState, "2026-02"), { income: 0, expenses: 0, reimbursements: 0, net: 0, spendingByCategory: [] }, "later collection is not deducted twice across reporting months");
equal(transactionTotals([sharedExpense], collectionState.expenseCollections).expense, 40_00, "expense-list totals use current net expense");
equal(monthTotals(collectionState, "2026-01").spendingByCategory, [{ category: "Food", amount: 40_00 }], "category chart uses net expense after later collection");
const legacyCollectionBackup = { ...createBackup(collectionState), version: 6 };
equal(monthTotals(parseBackup(JSON.stringify(legacyCollectionBackup)).data, "2026-01").expenses, 40_00, "older collection backup recalculates net expense after migration");
const collectionBackup = createBackup(collectionState); const collectionRestore = new BrowserStore(); await collectionRestore.initialize(); await collectionRestore.restore(collectionBackup);
equal((await collectionRestore.getSnapshot()).expenseCollections, collectionState.expenseCollections, "backup and restore preserve every collection row");
await rejects(() => collectionStore.updateTransaction(sharedExpense.id, { kind: "income", amount: 90_00, accountId: "a", destinationAccountId: null, category: "Food", date: "2026-01-10", effectiveAt: null, description: "Dinner", collections: collectionState.expenseCollections }), "changing the transaction type", "expense type cannot change while collections exist");
await rejects(() => collectionStore.updateTransaction(sharedExpense.id, { kind: "expense", amount: 40_00, accountId: "a", destinationAccountId: null, category: "Food", date: "2026-01-10", effectiveAt: null, description: "Dinner", collections: collectionState.expenseCollections }), "cannot exceed", "collection total cannot exceed the original expense");
await collectionStore.updateTransaction(sharedExpense.id, { kind: "expense", amount: 90_00, accountId: "a", destinationAccountId: null, category: "Food", date: "2026-01-10", effectiveAt: null, description: "Dinner", collections: [{ ...alex, amount: 25_00, receivedAmount: 25_00 }, { ...ben, collected: true, receivingAccountId: "b", collectedDate: "2026-02-02" }] });
equal(balancesByAccount(await collectionStore.getSnapshot()), { a: 35_00, b: 40_00 }, "editing a checked amount updates its existing credit");
collectionState = await collectionStore.getSnapshot(); const editedAlex = collectionState.expenseCollections.find((item) => item.personName === "Alex")!; const collectedBen = collectionState.expenseCollections.find((item) => item.personName === "Ben")!;
await collectionStore.updateTransaction(sharedExpense.id, { kind: "expense", amount: 90_00, accountId: "a", destinationAccountId: null, category: "Food", date: "2026-01-10", effectiveAt: null, description: "Dinner", collections: [{ ...editedAlex, collected: false, receivingAccountId: null, collectedDate: null }, collectedBen] });
equal(balancesByAccount(await collectionStore.getSnapshot()), { a: 10_00, b: 40_00 }, "unchecking reverses the linked collection credit");
await collectionStore.updateTransaction(sharedExpense.id, { kind: "expense", amount: 90_00, accountId: "a", destinationAccountId: null, category: "Food", date: "2026-01-10", effectiveAt: null, description: "Dinner", collections: [] });
equal(balancesByAccount(await collectionStore.getSnapshot()), { a: 10_00, b: 20_00 }, "removing checked rows reverses their linked credits");
await collectionStore.deleteTransaction(sharedExpense.id);
equal(balancesByAccount(await collectionStore.getSnapshot()), { a: 100_00, b: 20_00 }, "deleting the expense reverses its payment and linked collections");

const currencyStore = new BrowserStore(); await currencyStore.initialize();
await currencyStore.restore(createBackup(snapshot));
const usd = await currencyStore.createAccount({ name: "USD wallet", type: "liquid", openingBalance: 100_00, color: "#1d4ed8", currencyCode: "USD", currentRate: 435 });
let currencyState = await currencyStore.getSnapshot();
equal(toMyr(currencyState.accounts.find((item) => item.id === usd.id)!.openingBalance, 435), 435_00, "foreign opening balance converts to MYR sen");
const foreignIncome = await currencyStore.createTransaction({ kind: "income", amount: 10_00, rate: 430, accountId: usd.id, destinationAccountId: null, category: "Salary", date: "2026-01-20", effectiveAt: null, description: "Foreign income" });
equal(foreignIncome.myrAmount, 43_00, "foreign income stores its MYR rate snapshot");
const historicalBeforeRateChange = monthTotals(await currencyStore.getSnapshot(), "2026-01").income;
await currencyStore.updateAccountRate(usd.id, 500);
currencyState = await currencyStore.getSnapshot();
equal(monthTotals(currencyState, "2026-01").income, historicalBeforeRateChange, "current rate changes do not rewrite historical reports");
equal(toMyr(balancesByAccount(currencyState)[usd.id], currencyState.accounts.find((item) => item.id === usd.id)!.currentRate), 550_00, "current MYR balance uses the latest account rate");
await rejects(() => currencyStore.createTransaction({ kind: "transfer", amount: 10_00, rate: 500, destinationAmount: 48_00, accountId: usd.id, destinationAccountId: "a", category: null, date: "2026-01-21", effectiveAt: null, description: "Exchange" }), "currency available on the destination account", "cross-currency transfers are rejected");
const custom = await currencyStore.createCurrency({ code: "nzd", name: " New Zealand Dollar ", symbol: " NZ$ " });
equal([custom.code, custom.name, custom.symbol], ["NZD", "New Zealand Dollar", "NZ$"], "custom currency values are normalized");
await currencyStore.setCurrencyArchived("NZD", true);
equal((await currencyStore.getSnapshot()).currencies.find((item) => item.code === "NZD")?.archived, true, "custom currency can be archived");
await currencyStore.deleteCurrency("SGD");
ok(!(await currencyStore.getSnapshot()).currencies.some((item) => item.code === "SGD"), "unused built-in currency can be removed");
await rejects(() => currencyStore.deleteCurrency("MYR"), "protected reporting currency", "MYR cannot be removed");
await rejects(() => currencyStore.deleteCurrency("USD"), "used by an account", "a currency in use cannot be removed");
equal(toMyr(1, 435), 4, "MYR conversion uses consistent nearest-sen rounding");
const currencyRestart = new BrowserStore(); await currencyRestart.initialize();
equal((await currencyRestart.getSnapshot()).accounts.find((item) => item.id === usd.id)?.currentRate, 500, "currency rates persist across restart");
const currencyRestore = new BrowserStore(); await currencyRestore.initialize(); await currencyRestore.restore(createBackup(await currencyStore.getSnapshot()));
equal((await currencyRestore.getSnapshot()).transactions.find((item) => item.id === foreignIncome.id)?.rate, 430, "backup restore preserves transaction rate snapshots");
await currencyStore.deleteAccount(usd.id);
currencyState = await currencyStore.getSnapshot();
ok(!!currencyState.accounts.find((item) => item.id === usd.id)?.deletedAt, "deleting an account removes it from active use");
ok(!currencyState.transactions.some((item) => item.id === foreignIncome.id), "deleting an account removes its income and expense history");
const deletionStore = new BrowserStore(); await deletionStore.initialize(); await deletionStore.restore(createBackup(snapshot));
const sourceBalanceBeforeDeletion = balancesByAccount(await deletionStore.getSnapshot())[a.id];
await deletionStore.deleteAccount(b.id);
const deletionState = await deletionStore.getSnapshot();
equal(balancesByAccount(deletionState)[a.id], sourceBalanceBeforeDeletion, "deleting a transfer destination does not refund the source account");
ok(deletionState.transactions.some((item) => item.id === "transfer"), "account deletion preserves linked transfers");

await verifyInvestments();

console.log(`Qian verification passed: ${checks} focused checks.`);

const chartItems = Array.from({ length: 16 }, (_, index) => ({ category: `Category ${index}`, amount: 100, transactionCount: 1, colorKey: `cat_${index}` }));
equal(new Set(spendingChartColors(chartItems.slice(0, 15)).values()).size, 15, "first fifteen pie slices have distinct colours");
equal(new Set(spendingChartColors(chartItems).values()).size, 15, "pie palette only repeats after fifteen categories");
