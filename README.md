# QianLai

QianLai is a private, offline personal-finance desktop app for Windows. It tracks liquid cash, investments, other assets, income, expenses, transfers, and manual valuations without an account or network connection.

## What is included

- Dashboard with total assets, spendable cash, investments, other assets, monthly cash flow, category spending, and recent activity
- User-created financial accounts with opening balances and complete activity histories
- Expense, income, and atomic transfer entry with edit/delete support
- Absolute valuation updates for investments and other assets, kept out of income and expenses
- One configurable display currency; every amount is stored as integer minor units
- Complete, versioned JSON backup export and validated, transactional restore
- Locally bundled Manrope font, Lucide icons, and application icons

The desktop database is created at `data/qianlai.db`. The path is intentionally anchored to this repository at compile time, so no live financial data is written to an app-data or cloud folder. `data/` is ignored by Git.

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

## Backup and restore

Open **Backup** in the sidebar.

- **Export complete backup** saves a readable `.json` file containing every account, transaction, valuation, and setting.
- **Choose backup file** validates its format, IDs, references, amount rules, account rules, and currency before showing a replacement confirmation.
- Restore replaces the database in one transaction. If validation or saving fails, existing data remains intact.

Keep backup files somewhere separate from this repository if they need to survive loss of the project folder. Backups contain financial information and are not encrypted.

## Architecture

- `src/data/` — money rules, validation, backup format, and data-store implementations
- `src/components/` — reusable shadcn-style primitives, forms, and views
- `src-tauri/` — Tauri shell, official SQL/dialog plugins, and repository-local database path

Stable UUID-based record IDs and the `DataStore` boundary keep persistence independent from React components, leaving room for future migration without introducing an online sync system now.
