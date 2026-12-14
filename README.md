# Qian

Qian is a private, offline personal-finance desktop app for Windows. It tracks liquid cash, investments, income, expenses, transfers, and manual investment valuations without an account or network connection.

## What is included

- Dashboard with total assets, spendable cash, investment cost and current value, monthly cash flow, category spending, and recent activity
- Optional app password, with Windows-protected encrypted local storage and Argon2 password-derived protection
- User-created financial accounts with opening balances and complete activity histories
- Dedicated Income, Expenses, and Transactions histories with combined filters and separate totals
- Expense, income, and atomic transfer entry with edit/delete support
- Optional per-expense collection checklists with linked reimbursements, outstanding flags, and receiving-account tracking
- Multiple shared TNG cards with independent reported-balance checkpoints, reload transfers, personal expenses, and inferred family usage
- Searchable expense and income categories with inline creation plus dashboard-based rename, archive, restore, and removal
- Accessible account color presets used on account cards and account indicators
- Absolute investment valuations, with realized gains/losses derived from investment activity
- Fixed MYR reporting with native-currency accounts, manually entered rates, and integer-sen historical conversion snapshots
- Built-in MYR, SGD, USD, CNY, EUR, and GBP definitions plus archivable custom currencies
- Complete, versioned JSON backup export and validated, transactional restore, including expense collections
- Locally bundled Manrope font, Lucide icons, and application icons

The installed desktop app stores `qian.vault` under `%LOCALAPPDATA%\com.qian.desktop`. SQLite operates in memory and the vault contains an encrypted database image. Debug builds use the `development` subfolder. A locally compiled release build uses the same vault as the installed app. Run release tests under a separate Windows profile with synthetic data.

App password protection is optional and recommended. Local data is encrypted using Windows DPAPI for the current Windows user. With an app password, an Argon2-derived secret is also required to decrypt it; the secret is held only during the unlocked session. Removing the app password keeps Windows protection. Data and protection changes are saved atomically, and a second app instance cannot open the same data folder.

## Local data security and migration

The vault is tied to your Windows account. Use exported JSON backups to move data to another computer or recover after reinstalling Windows; copying the vault alone is not a portable backup. Password-protected exports still use AES-256-GCM and their export-time password, independently of Windows protection.

On the first Tauri development launch, Qian imports an existing repository `data/qian.db` (or the earlier filename) into the encrypted development vault. Close older Qian processes first. After schema validation and verification of the encrypted saved copy, it removes the original plaintext database and legacy password configuration. An interrupted migration can resume; if the original changes, both copies are retained and Qian reports the conflict. Before switching to the installed app, export a backup from development and restore it in the installed app.

Use a long, unique password. Someone with a protected backup can try password guesses offline. Without an app password, processes running under your Windows account can decrypt the vault. Malware running while Qian is unlocked can read or change data. There is no password recovery service.

Reset and restore create a fresh database image. They cannot erase independent backups, previous file versions, paging files or disk remnants. Keep backups outside the project, in a private folder on an encrypted drive. A forced shutdown during a password-free export may leave a readable temporary file there. If Qian reports an external vault change, close it and check the saved files before continuing.

## Prerequisites (Windows)

1. Install a patched LTS release of [Node.js](https://nodejs.org/) such as 22 or 24.
2. Install Rust with `winget install Rustlang.Rustup`, then open a new terminal and run `rustup default stable-msvc`.
3. Install Visual Studio Build Tools 2022 with the **Desktop development with C++** workload and a Windows 10/11 SDK. One command is:

   ```powershell
   winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
   ```

WebView2 is included with current Windows releases.

## Develop

```powershell
npm ci
npm run tauri dev
```

`npm run dev` starts a browser-only preview. Use synthetic data only. The browser stores preview records in plaintext and has limited storage. Packaged and Tauri development builds use the encrypted SQLite vault.

## Verify and build

```powershell
npm test
npm run build
npm run tauri build
```

- `npm test` runs the source verification suites in isolated processes, including investment calculations, validation, authentication, backup/restore, collections, currencies, TNG, and save-failure/concurrency handling. It does not generate a test bundle or build the app.
- `npm run typecheck` checks TypeScript without building the app.
- `cargo test --lib` from `src-tauri/` tests native encryption, tampering, failed writes, locking, and migration on temporary databases.
- `npm run test:native` compiles a test-only bridge and exercises the real TypeScript store against native encrypted storage. Windows tests require the current user's profile for DPAPI; they do not touch real app data or produce an installer.
- `npm run build` type-checks and creates the offline frontend bundle.
- `npm run tauri build` creates the Windows NSIS installer under `src-tauri/target/release/bundle/nsis/`.

For development verification without a build, run `npm test` and `npm run typecheck` in the project root, and `cargo check` from `src-tauri/`.

The `*.verify.ts` files are regression tests, not runtime app code. Category names in test fixtures are sample data; the current new-account defaults are defined in `src/data/types.ts`. `.verify/` holds optional local UI diagnostics; generated output in `dist/` and TypeScript caches can be removed and recreated.

## Backup and restore

Open **Settings** in the sidebar.

The desktop app checks the export with the restore logic and builds a temporary in-memory database before offering Save As. A backup can contain up to 128 MiB of UTF-8 JSON. The encrypted file limit is 171 MiB to allow for authentication and base64 encoding. The resulting encrypted vault must fit its separate 128 MiB limit. Qian also bounds JSON nesting and item counts. Large operations need free memory and disk space. Older builds with a 25 MiB reader may require an upgrade to open larger files.

- **Export backup** saves a `.json` file containing every currency, account rate, transaction conversion snapshot, valuation, category, TNG card, balance checkpoint, and setting. With app protection enabled, the backup is encrypted with the current password. Without protection, export goes straight to Save As and produces a readable, password-free file. The file picker labels this type `.qian`; the actual extension remains `.json`. Account counts exclude deleted accounts; only deleted records required by historical references are retained in the file.
- **Choose backup file** validates its format, IDs, references, amount rules, account rules, and currency before showing a replacement confirmation.
- Restore replaces the vault and its password protection together after validation. If validation or saving fails, existing data remains intact.
- Protected backups require their export-time password and adopt it as the app password on restore. Password-free backups skip the password prompt and remove app protection on restore. Both require confirmation before replacing current data. Changing or removing app protection does not change existing backups.

Anyone with a password-free backup can read its financial data. Keep the passwords for older protected exports. Only import files you trust. A structurally valid backup can still contain incorrect amounts.

## Source and distribution

This is a portfolio project. All rights to the original source and artwork are reserved. No open-source licence is granted. Third-party components retain their own terms.

- Keep real data, screenshots, signing files and local diagnostics outside the checkout. Files in `public/` are copied into the app. Check the staged diff and file list before committing, including renamed backups that ignore rules may miss.
- The public Windows build has no signing identity. For a signed local build, set the Windows signing fields under `bundle.windows` in the ignored `src-tauri/tauri.windows.conf.json`. [Tauri merges the Windows override automatically](https://v2.tauri.app/reference/config/#platform-specific-configuration).
- Before distributing binaries, review the bundled dependencies in both lockfiles and include required notices and licence texts. These include Manrope (SIL OFL 1.1), Lucide (ISC with Feather attribution), React (MIT) and the applicable native dependency licences. The font and icon packages include notices in `node_modules/@fontsource-variable/manrope/LICENSE` and `node_modules/lucide-react/LICENSE`.

## Architecture

- `src/data/` — money rules, validation, backup format, and data-store implementations
- `src/components/` — reusable shadcn-style primitives, forms, and views
- `src-tauri/` — Tauri shell, native dialog plugin, and encrypted SQLite storage

Stable UUID-based record IDs and the `DataStore` boundary keep persistence independent from React components, leaving room for future migration without introducing an online sync system now.

## TNG Card workflow

Open **TNG Card**, enter a card name, and record the actual balance and date you checked it. Qian creates a liquid-cash ledger for the card automatically, shows it under Liquid cash for normal management, and includes its balance once in dashboard totals. Use **Add card** to track more cards; each card reconciles independently.

- **Reload card** records an atomic transfer from an e-wallet into the card's own ledger. It changes both balances and does not count as spending.
- **Add my expense** records a normal categorized card expense on its selected date.
- **Update balance** adds the next checkpoint. Qian compares the prior reported balance plus recorded inflows, less recorded outflows, with the new balance. A positive difference becomes one system-managed **Family usage** expense for that interval.

No family use is inferred before the baseline or after the latest checkpoint. If a correction makes an interval impossible, or an old date-only transaction could sit on either side of a same-day checkpoint, the interval is shown as unresolved and no generated expense is presented for it.

Transactions and checkpoints use dates. Saved order determines the sequence of entries on the same day.

## Investment workflow

Investment accounts combine their opening investment with later **Invest** and **Withdraw** movements. Withdrawals realize available gains as income first; the remainder is a principal transfer. When account value reaches zero, any remaining unrealized loss becomes an expense while money invested retains the realized-loss amount. Reports derive these entries from the original movement, so cash balances are affected only once. Use **Update value** for the latest market value. Investment summaries calculate gains/losses in account currency, then convert them at the current rate for MYR display. Existing Other asset accounts are migrated without deleting their history.
