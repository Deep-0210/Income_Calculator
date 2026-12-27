# Income Calculator PDF import handoff

Start with **reusable bank statement column mappings**. The current checkout already supports browser OCR, manual recovery of missing rows, and manual table-area and header selection. The [universal import plan](UNIVERSAL_BANK_STATEMENT_IMPORT_PLAN.md) has the original phase details and fixture expectations. Use this note as the current status and starting point.

## Checkout to hand over

- Branch `dev` is at `797bc04` and matches the recorded `origin/dev` tip. The OCR, manual recovery, and table-selection implementation is in the **uncommitted working tree**, including new source files and synthetic PDFs. A fresh clone at `797bc04` lacks those changes.
- Pass the current checkout, including tracked modifications and untracked source files and fixtures, or commit the feature changes first if you want to share a branch. Include the package lockfile. Keep `.env` files, real statements, statement passwords, production credentials, and temporary QA data out of the transfer.
- The app uses React/Vite and PDF.js in `front-end`, and Express, TypeScript, Joi, and Mongoose in `backend`. The usual local ports are 3004 and 3010. The entry point is **Dashboard → Transactions → Import statement** at `/dashboard/import`. Use a disposable MongoDB database and synthetic accounts for testing.
- The app already has cookie-backed sessions, OTP registration, verified email changes, password reset, saved-bank management, dashboard filters, and transaction editing. The import flow builds on those features.

## Implemented

| Area | Current behavior |
| --- | --- |
| Input and OCR | Accepts text-based, scanned, mixed, and password-protected INR PDFs up to 10 MiB and 100 pages. PDF.js unlocks the file locally. English Tesseract OCR runs one bounded page at a time and loads its worker and model from the app origin when required. Text-only imports use the PDF text layer. |
| Page review | Shows extraction progress, cancellation, page status, source preview and zoom, higher-resolution retry, rotation, and explicit exclusion. Selectable text overlapping a scanned row is merged by position. |
| Manual recovery | Open a source page, mark the date on a missing transaction, enter the row and optional running balance, then review it with extracted rows. A page requiring manual recovery needs acknowledgment or exclusion before saving. A source match can open the saved transaction in the regular editor. |
| Column mapping | Automatic recognition covers HDFC-style, split-header INR savings, and a generic fallback. On an unfamiliar page, **Mark table area** lets the user choose two corners, select a printed header or numbered columns, and map the fields. A marked mapping applies to one page. Users can mark additional pages independently or restore automatic extraction. Marks live in the active browser draft. |
| Validation and save | The review checks amounts, directions, dates, duplicates, and available running balances and statement totals. The server validates the normalized selection and account ownership. Confirmation is idempotent. Import history supports retrying unfinished writes after interruptions. |

### Contracts to preserve

- PDF bytes, passwords, page images, raw OCR output, and marked table samples remain in the browser. The current preview and confirm endpoints receive normalized transaction fields and minimal source identifiers. The limit is 1,000 rows and 3 MiB of JSON per preview or confirmation.
- Import endpoints under `/api/v1/transactions/imports` include `POST /preview`, `POST` and `GET` on the collection, `GET /:importId`, and `POST /:importId/retry`. Saved transactions can be loaded from the user-scoped `GET /api/v1/transactions/:id` endpoint.
- Exact identity comes from the original PDF byte hash and the source row ID, scoped to the user and original import bank. Keep legacy text IDs `p<page>-r<row>`, position-based IDs `p<page>-o<y>-<x>`, and manually recovered IDs `p<page>-m<y>-<x>`. The position coordinates use the original PDF on a 0–10,000 scale. Preserve IDs through remapping, corrections, rotation retries, and reimports where the source row can be matched.
- A reimport recognizes saved rows; nearby source positions can require duplicate review. Two identical transactions on separate lines remain distinct. A recovered row overlapping a saved source line is protected against a second insert. Keep source identity and confirmation request digests compatible with existing jobs.
- The current import contract is INR. Reconciliation operates in integer paise, and the existing transaction storage and response amounts use numbers. Extend both the accounting model and the UI before accepting foreign-currency statements.

### Where to start in the code

| File or area | Role |
| --- | --- |
| [`front-end/src/Service/PdfStatement.ts`](../front-end/src/Service/PdfStatement.ts) | PDF session, OCR and page state, local table headers and marked drafts. |
| [`GenericStatementLayout.ts`](../front-end/src/Service/StatementParsers/GenericStatementLayout.ts) and [`GenericStatement.ts`](../front-end/src/Service/StatementParsers/GenericStatement.ts) | Existing `ColumnMapping` roles, date order, amount modes, layout and sample detection, marked-region parsing. Build saved mapping support on these contracts. |
| [`StatementImport.tsx`](../front-end/src/Components/StatementImport.tsx), [`StatementColumnMapping.tsx`](../front-end/src/Components/StatementColumnMapping.tsx), and [`MarkTableDialog.tsx`](../front-end/src/Components/StatementImport/MarkTableDialog.tsx) | Bank selection, per-page mapping state, mapping UI, and PDF area and header selection. |
| [`StatementReview.ts`](../front-end/src/Service/StatementReview.ts) and [`StatementImportReview.tsx`](../front-end/src/Components/StatementImportReview.tsx) | Replace one page’s rows, combine recovered rows, reconcile amounts, and confirm the selection. |
| [`backend/Routes/Route.ts`](Routes/Route.ts), [`ValidateStatementImport.ts`](Validation/ValidateStatementImport.ts), and [`Service/StatementImport.ts`](Service/StatementImport.ts) | Authenticated API, normalized validation, confirmation, and retry. The `Service/StatementImport/` modules handle preview, source matching, leases, processing, and presentation. |

## Verified baseline

The last implementation check passed **54 automated tests** (36 frontend, 10 backend unit, and 8 real MongoDB integration tests) and both builds. Playwright used a disposable local database and synthetic fixtures. The production frontend build was served locally under the configured CSP for the browser checks.

| Fixture or scenario | Expected result |
| --- | --- |
| `statement-scan-mixed.pdf` | Six rows, ₹4,000 income, ₹1,000 expenses, and ₹3,000 net. Both Fuel purchase rows remain; the native/scan overlap creates one Refund. Selection and replay were verified with a seeded debit. |
| Protected, rotated, and unreadable scan fixtures | Wrong password is rejected; the fixture password opens the PDF. Rotation and retry recover the rotated page. An unresolved page blocks confirmation until handled. Excluding the unreadable page yields three rows with a ₹2,349.50 net. |
| `statement-scan-100.pdf` | 100 recognized rows with ₹5,000 income and ₹1,000 expenses. Verified at a 390 px viewport in light mode. |
| `statement-manual-recovery.pdf` | Five initially extracted rows. Recover a ₹1,200 credit to reach six rows and ₹3,000 net. A shifted mark on the same line links to the saved transaction and the count stays six. |
| `statement-marked-table.pdf` | Mark the intended table beside another table and use numbered columns on the headerless page. Four saved rows yield ₹1,350.50 income, ₹100.50 expenses, and ₹1,250 net. Replay recognizes all four; restoring automatic extraction on page 2 leaves page 1’s mapping in place. A marked OCR page in the mixed fixture kept its mapping after a successful retry. |

The PDFs and generators are in [`front-end/test/fixtures`](../front-end/test/fixtures). The [README](../README.md#bank-statement-import) has regeneration commands and the fixture-only password. Browser checks also covered cancellation, local asset loading, and normalized API payloads. The tested matrix is primarily synthetic; expand it before making bank-wide or worldwide coverage claims.

```powershell
# In backend
npm.cmd test
npm.cmd run test:integration
npm.cmd run build

# In front-end
npm.cmd test
npm.cmd run build
```

The integration suite uses a local `mongod` executable and a temporary database. Recheck the same browser flow against an isolated backend after changing layout or source-identity behavior.

## Next implementation — reusable mappings per saved bank

1. **Save a mapping after it succeeds.** After a completed import, offer **Save mapping for this bank** for a layout the user explicitly confirmed. Use the existing `ColumnMapping` field roles, numeric date order, and separate debit/credit, signed, or amount-plus-indicator mode. Include optional reference and running balance roles. Keep the active PDF draft local while preparing the structural mapping.
2. **Persist only structure.** Use a versioned record scoped to the authenticated user, saved bank account, and layout signature. Derive the signature from semantic column roles and normalized layout measurements. Store structural column anchors, the approved field assignments, and a parser/schema version. Validate supported enum values, bounds, role combinations, and duplicate field assignments on the server. Keep raw labels, file names, statement hashes, row examples, account numbers, and passwords out of the saved mapping record.
3. **Apply saved mappings conservatively.** When opening a new PDF for the same saved bank, look up compatible mappings and check the observed structure, date and amount types, currency, and available reconciliation evidence. Allow small layout shifts. Show when a mapping was applied and let the user adjust it. If the candidate is ambiguous or does not fit, reopen column matching. Continue through the normal duplicate preview and explicit confirmation.
4. **Manage mappings and test account isolation.** Let the user replace or remove a saved mapping. Define how mappings are cleaned up when a bank is deleted. Verify that another user or bank cannot read, apply, change, or delete the mapping. Test both a second PDF with the same layout and slight shifts, and incompatible PDFs that should return to guided mapping. Confirm that repeated imports retain exact identities and that no PDF content or credentials are added to mapping requests or persistence.

### Later phases

- **Coverage:** Build a fixture manifest for authorized redacted layouts or synthetic equivalents. Include different bank layouts, scan qualities and rotations, language needs, date orders, and amount conventions. Track row completeness, exact date/direction/amount accuracy, manual corrections, false duplicates, and replay inserts separately. English is the current OCR language.
- **Multi-currency:** Confirm the currency of legacy records with the owner, then plan a repeatable backfill and rollback on a disposable database. Add explicit account and transaction currency, validate statement/account currency agreement, represent amounts in integer minor units, and group dashboard and import totals by currency. Preserve historical INR imports and scope this as a separate release. See [Phase 4](UNIVERSAL_BANK_STATEMENT_IMPORT_PLAN.md#6-phase-4--currency-support-as-a-separate-release) for the migration and test gates.
- **Workflow:** Keep this PDF-first, including text and image-based statements. Use column mapping and assisted review to cover unfamiliar PDFs.

## Copyable prompt for the next AI

> Work from the supplied Income Calculator checkout and read `backend/BANK_STATEMENT_IMPORT_HANDOFF.md`. Start with reusable column mappings scoped to the signed-in user and saved bank. The local OCR, source-page review, manual recovery, and marked table/header selection already exist in the working tree. Preserve those flows, existing import identities and retry behavior, and the browser-only handling of statement content and passwords. Implement save, apply, replace, and delete for structural mappings, and verify ownership and fallback when a layout changes. Run the existing frontend, backend, and MongoDB integration suites, both builds, and an isolated Playwright flow. Report verified coverage and leave multi-currency for its separate phase.
