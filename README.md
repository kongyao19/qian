# Qian

Qian is a private, offline personal-finance desktop app for Windows. It tracks liquid cash, investments, income, expenses, transfers, and manual investment valuations without an account or network connection.

## What is included

- Dashboard with total assets, spendable cash, investment cost and current value, monthly cash flow, category spending, and recent activity
- Local password setup and launch-time unlock using a salted Argon2 password hash
- User-created financial accounts with opening balances and complete activity histories
- Dedicated Income, Expenses, and Transactions histories with combined filters and separate totals
- Expense, income, and atomic transfer entry with edit/delete support
- Optional per-expense collection checklists with linked reimbursements, outstanding flags, and receiving-account tracking
- Multiple shared TNG cards with independent reported-balance checkpoints, reload transfers, personal expenses, and inferred family usage
- Searchable expense and income categories with inline creation plus dashboard-based rename, archive, restore, and removal
- Accessible account color presets used on account cards and account indicators
- Absolute valuation updates for investments, kept out of income and expenses
- Fixed MYR reporting with native-currency accounts, manually entered rates, and integer-sen historical conversion snapshots
- Built-in MYR, SGD, USD, CNY, EUR, and GBP definitions plus archivable custom currencies
- Complete, versioned JSON backup export and validated, transactional restore, including expense collections
- Locally bundled Manrope font, Lucide icons, and application icons

The desktop database is created at `data/qian.db`. The path is intentionally anchored to this repository at compile time, so no live financial data is written to an app-data or cloud folder. `data/` is ignored by Git.

App password protection is optional and recommended. Without a password, every launch offers setup or Continue without password. With a password, every launch requires sign-in; skipping cannot bypass it. Settings supports adding, changing, or removing protection, with the current password required for changes or removal. Configuration lives at `data/auth.json` as a salted Argon2 hash, never a plaintext password. The app-access lock is not database encryption.

## Prerequisites (Windows)

1. Install [Node.js](https://nodejs.org/) 20 or newer.
2. Install Rust with `winget install Rustlang.Rustup`, then open a new terminal and run `rustup default stable-msvc`.
3. Install Visual Studio Build Tools 2022 with the **Desktop development with C++** workload and a Windows 10/11 SDK. One command is:

   ```powershell
   winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
   ```

WebView2 is included with current Windows releases.

## Develop

```powershell
npm install
npm run tauri dev
```

`npm run dev` opens a browser-only preview. It uses browser local storage strictly as a preview fallback; packaged and Tauri development builds always use SQLite.

## Verify and build

```powershell
npm test
npm run build
npm run tauri build
```

- `npm test` runs deterministic calculation, validation, backup, and create → expense → reopen persistence checks.
- `npm run build` type-checks and creates the offline frontend bundle.
- `npm run tauri build` creates the Windows NSIS installer under `src-tauri/target/release/bundle/nsis/`.

For source-only development verification, run `npm test`, `npm run build`, and `cargo check` from `src-tauri/`; packaging is not required.

## Backup and restore

Open **Backup** in the sidebar.

- **Export backup** saves a `.json` file containing every currency, account rate, transaction conversion snapshot, valuation, category, TNG card, balance checkpoint, and setting. With app protection enabled, the backup is encrypted with the current password. Without protection, export goes straight to Save As and produces a readable, password-free file. The file picker labels this type `.qian`; the actual extension remains `.json`. Account counts exclude deleted accounts; only deleted records required by historical references are retained in the file.
- **Choose backup file** validates its format, IDs, references, amount rules, account rules, and currency before showing a replacement confirmation.
- Restore replaces the database in one transaction. If validation or saving fails, existing data remains intact.
- Protected backups require their export-time password and adopt it as the app password on restore. Password-free backups skip the password prompt and remove app protection on restore. Both require confirmation before replacing current data. Changing or removing app protection does not change existing backups.

Keep backup files somewhere separate from this repository if they need to survive loss of the project folder. Anyone with a password-free backup can read its financial data. Keep protected backups’ export-time passwords safe too.

## Architecture

- `src/data/` — money rules, validation, backup format, and data-store implementations
- `src/components/` — reusable shadcn-style primitives, forms, and views
- `src-tauri/` — Tauri shell, official SQL/dialog plugins, and repository-local database path

Stable UUID-based record IDs and the `DataStore` boundary keep persistence independent from React components, leaving room for future migration without introducing an online sync system now.

## TNG Card workflow

Open **TNG Card**, enter a card name, and record the actual balance and time you checked it. Qian creates a liquid-cash ledger for the card automatically, shows it under Liquid cash for normal management, and includes its balance once in dashboard totals. Use **Add card** to track more cards; each card reconciles independently.

- **Reload card** records an atomic transfer from an e-wallet into the card's own ledger. It changes both balances and does not count as spending.
- **Add my expense** records a normal categorized card expense at its effective usage time.
- **Update balance** adds the next checkpoint. Qian compares the prior reported balance plus recorded inflows, less recorded outflows, with the new balance. A positive difference becomes one system-managed **Family usage** expense for that interval.

No family use is inferred before the baseline or after the latest checkpoint. If a correction makes an interval impossible, or an old date-only transaction could sit on either side of a same-day checkpoint, the interval is shown as unresolved and no generated expense is presented for it.

Ordinary liquid-cash transactions use a date only. TNG reloads and personal card expenses also ask for the movement time because that determines which reported-balance interval they belong to.

## Investment workflow

Investment accounts combine the opening amount you already put in with later **Invest** and **Withdraw** transfers. These movements transfer money to or from liquid cash and do not count as income or spending. Use **Update value** for the latest market value; the dashboard shows money invested, current value, and unrealized gain or loss. Existing Other asset accounts are migrated into Investments without deleting their history.
