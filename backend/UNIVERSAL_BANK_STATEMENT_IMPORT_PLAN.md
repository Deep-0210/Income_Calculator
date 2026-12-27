# Universal bank statement import

Implementation handoff for Income Calculator. Read this document with the current repository and the original [bank statement import specification](BANK_STATEMENT_IMPORT_PLAN.md).

For the current checkout, verification results, and next implementation prompt, start with the [PDF import handoff note](BANK_STATEMENT_IMPORT_HANDOFF.md).

The initial OCR implementation uses Tesseract.js and its English language model from the app origin. The import screen provides local source-page inspection, rotation and higher-resolution retries, explicit exclusions, and scanned-value review. In the import API, scanned row identifiers use `p<page>-o<y>-<x>`, with position measured in the original PDF on a 0–10,000 scale. The API accepts existing text row IDs and flags nearby scanned positions for duplicate review.

Manual recovery is available during page review. A user marks a visible transaction, enters its details and optional running balance, and checks the page after completing recovery. Manual rows use `p<page>-m<y>-<x>` in the same original PDF coordinates as OCR rows. The review recalculates available balances and totals after recovery or editing, and links matching saved rows to the regular transaction editor.

Custom table regions and headers can now be marked during review. The selection applies to one page and feeds its cropped text or OCR tokens into the existing column mapper. The user may mark other pages independently or restore automatic extraction. Region geometry and header labels stay in the active browser draft.

Remaining work includes reusable mappings, redacted bank-layout coverage, and multi-currency accounting.

## 1. Goal and delivery order

Give statements from different banks a path through automatic extraction, guided column mapping, or assisted review. A user should be able to select an account and a PDF, unlock it with the PDF password if required, review what was extracted, and save the selected transactions in bulk. Show exactly which pages and rows still need attention.

Implement in this order.

1. Add local OCR for scanned pages and PDFs that mix scans with selectable text. Keep this release in INR.
2. Extend review so the user can recover unreadable rows, exclude pages deliberately, and verify reconciliation.
3. Save reusable column mappings and test coverage with representative, redacted statement layouts.
4. Add a separate multi-currency release for worldwide coverage. Complete the data and dashboard changes before accepting foreign-currency PDFs.

Use the phrase **scanned and text-based INR statements** when describing the first release. Measure coverage against the PDFs users can download directly from their banks. The workflow for unfamiliar layouts is guided mapping or assisted review of the original PDF. When a scan is too faint or incomplete to review, ask for a clearer copy or a text-based PDF from the bank. Coverage claims should follow the tested PDF fixture matrix.

## 2. Starting point and workspace handoff

The project uses React, Vite, PDF.js, Express, Joi, and Mongoose. The entry point is **Dashboard → Transactions → Import statement** at `/dashboard/import`. The previous work may be present only in the working tree on `dev`. Pass the actual checkout with its local changes to the next implementer, ideally on a reviewed feature branch. A fresh checkout of the remote branch can be behind the implementation described here.

| Area | Current behavior and files |
| --- | --- |
| PDF loading | `front-end/src/Service/PdfStatement.ts` reads up to 10 MiB and 100 pages in the browser using a same-origin PDF.js worker. It accepts a supplied PDF password and hashes the original bytes for duplicate checking. |
| Layouts | `front-end/src/Service/StatementParsers/index.ts` selects the HDFC-style parser, the split-header INR savings parser, or the generic fallback. `GenericStatementLayout.ts` and `GenericStatementDates.ts` handle column detection and date order. |
| Mapping and review | `front-end/src/Components/StatementImport.tsx`, `StatementColumnMapping.tsx`, and `StatementImportReview.tsx` support local column samples, review, editing, selection, and confirmation. Sessions, import history, and retries are already integrated. |
| API | `backend/Routes/Route.ts`, `Controller/StatementImport.ts`, and `Validation/ValidateStatementImport.ts` expose authenticated preview, confirm, history, status, and retry routes under `/api/v1/transactions/imports`. The POST preview and confirm endpoints accept up to 1,000 rows and 3 MiB of JSON. |
| Persistence | `backend/Service/StatementImport.ts`, `Models/StatementImport.ts`, `Models/StatementImportLock.ts`, and `Models/Amount.ts` already implement scoped duplicate detection, idempotent confirmation, an account lease, and resumable bulk saves. |
| Test baseline | `front-end/test/fixtures` contains synthetic text, protected, generic-column, and 100-row PDFs. `front-end/src/Service/StatementParsers.test.ts`, `GenericStatement.test.ts`, `App.test.tsx`, and `backend/test/mongo.integration.cjs` cover current behavior. Use these as the regression baseline. |

Before changing code, check `git status`, run the existing suites, and confirm the browser route opens. Keep unrelated working changes and user data intact. Supply synthetic or explicitly authorized redacted PDFs for this handoff. Keep personal statements, passwords, environment files, and service credentials out of the handoff.

The [handoff note](BANK_STATEMENT_IMPORT_HANDOFF.md#verified-baseline) records the latest test counts and browser checks. Rerun the checks in the handed-off checkout.

## 3. Phase 1 — Local OCR and mixed PDFs

### Browser pipeline

1. Open the PDF through the existing PDF.js loading task. Read the original bytes and compute the document hash once. Reuse the same password prompt and support for an incorrect password. Keep the PDF bytes and password in browser memory for the active import only.
2. Extract native text and its coordinates page by page. Classify each page as a readable transaction page, a page that needs OCR, or a page with no transaction content visible. A selectable page number, decorative text, or account heading alone is insufficient evidence of a readable transaction table. Keep ambiguous pages visible as **Needs review**.
3. Render pages that need OCR to bounded canvases on demand. Add a lazy-loaded, browser-only OCR worker with bundled or same-origin language assets. Evaluate the engine on the synthetic scan fixtures before selecting it. Check dependency maintenance, licensing, actual asset size, mobile support, cancellation, and production CSP. Verify that network requests for the assets stay on the application origin.
4. Correct page rotation before recognition and offer a page-level **Rotate and retry** control. Use the PDF viewport transform to convert OCR pixel boxes into the same page coordinates as native text. Position and group words into lines and cells using the existing layout code where it fits. Preserve multiline descriptions, page order, and physical row location.
5. For a page with native and scanned content, compare candidates at the same page location. Keep one candidate per physical transaction. Prefer native text where it is complete and agrees with the page evidence. Keep conflicting date, amount, and direction values for review. Preserve two legitimate payments with the same date, description, and amount if they occupy distinct rows.
6. Feed OCR and mixed-page candidates through the existing parser and mapping workflow. Where the parser cannot map a table, let the user mark its transaction area, choose a header row, and match columns. Allow separate debit/credit columns, signed amounts, and amounts plus debit/credit indicators. Keep dates, currency, and direction pending when the source is ambiguous.
7. Release canvases after each page. Run one OCR page at a time initially. Start with a render budget of roughly 150 DPI and at most 8 megapixels per page, then tune against fixtures. Offer a higher-quality retry for a selected page with the same resource cap. Keep the original file and page limits, and bound OCR work separately with a per-page timeout, progress, cancellation, and retry. Load neither the OCR worker nor its models on the text-only path.
8. Close the PDF task and terminate active recognition on discard, sign-out, navigation away, or completion. Keep only the local draft needed to finish review. Ensure OCR errors and analytics contain no source text, images, account numbers, or passwords.

### Local data contracts

Adapt these types to the existing statement types. Keep the recognition fields browser-only.

```ts
type PageStatus =
    | 'reading-text' | 'needs-ocr' | 'recognizing' | 'read'
    | 'no-transactions' | 'needs-review' | 'failed' | 'excluded';

type ExtractionSource = 'native' | 'ocr';

interface PageToken {
    text: string;
    page: number;
    bounds: { x: number; y: number; width: number; height: number };
    source: ExtractionSource;
    confidence?: number;
}

interface ReviewIssue {
    page: number;
    sourceRowId?: string;
    field?: 'date' | 'amount' | 'direction' | 'currency' | 'description' | 'balance';
    code: string;
    message: string;
    blocksRow: boolean;
}
```

Use stable issue codes such as `PAGE_OCR_FAILED`, `AMOUNT_UNREADABLE`, `DIRECTION_AMBIGUOUS`, `CURRENCY_UNCONFIRMED`, and `BALANCE_MISMATCH`. OCR confidence is an aid to review. Validate the extracted value, consistency with the signed column, and reconciliation evidence before treating a row as ready.

## 4. Phase 2 — Review, reconciliation and safe replay

### Desired screens and behavior

| Stage | What the user should see or be able to do |
| --- | --- |
| Upload | Select an owned bank account and a PDF. Enter the PDF password if prompted. Show file name, limits, and local processing notice. |
| Read | Show per-page progress, such as **Reading text on page 1 of 3** and **Recognizing scan on page 2 of 3**. Offer **Cancel reading**. Mark each page as read, excluded, or in need of review. |
| Map | Show a local sample of the table and allow selecting its date, description, reference, debit/credit or signed amount, and balance columns. Confirm date order if ambiguous. Provide **Adjust columns** from review. |
| Review | Show selected totals and counts for extracted, ready, invalid, possible duplicates, and already imported rows. Show page numbers and highlight uncertain fields. Offer **Open source page** to see the local cropped area, **Edit row**, **Retry page**, and **Exclude page**. Allow a user to enter a missing row against a visible source area through the same validation path. |
| Confirm | Show the account, currency, selected count, income, expenses, net, and excluded rows/pages. Keep Cancel focused first. Send the confirmed selection once and retain its request ID for a connection retry. |
| Result | Show inserted, already imported, and unresolved counts. **View transactions** opens the existing dashboard for the account and relevant period. **Retry unfinished rows** resumes the original job. |

- Unclear date, amount, debit/credit direction, or currency keeps the row unselected and blocks that row until it is corrected. Tables with no running balances can continue after the user checks the extracted rows and acknowledges that reconciliation was unavailable. Keep a separate acknowledgment for intentional page exclusions or balance discrepancies. Show the affected page and exact difference where possible.
- During review, reconcile each available running balance against the previous one in chronological order. Check opening balance plus credits minus debits against closing balance and compare declared debit/credit totals separately when present. Use integer paise throughout the INR phase. Opening balances, closing balances, carried balances, and footer totals are statement metadata and must be excluded from transaction rows.
- Keep the current server-protected preview and confirmation as the authority for normalized field validation, account ownership, duplicate warnings, and retry behavior. Keep normalized rows and minimal source identities in the import API. Restrict persisted history to metadata and row data required by the existing history/retry contract.
- Protect navigation away from an unconfirmed review. After confirmation, use import history for recovery. Refreshing a pre-confirmation draft should require reopening the source file if its local browser state is gone.

### Source identity and duplicate handling

The current server hashes `[statementHash, sourceRowId]` and scopes its unique key by user and original import bank. Keep existing identifiers for the text-only parser paths. The same document opened with a new parser build or a different OCR language setting still has the same byte hash.

For OCR-only or manually added source rows, extend the server contract with a versioned physical locator. Use the original physical page and a vertical span normalized to a fixed 0–10,000 page coordinate scale. Include a column band or section only when separate tables can occupy the same vertical area. Derive identifiers from the original page geometry before correcting extracted fields. Keep the source locator after edits and exclusions. Mapped rows must keep the original locator when the user changes column choices.

Use a separate namespace for OCR locators, for example `p2-o7400`, and keep strict Joi validation for both old and new formats. Treat the example as a design choice to implement and regression-test. A row ordinal generated by a fresh OCR run can shift when a line is omitted, split, or recognized later.

When the same PDF was previously imported, compare nearby stored locators before issuing a new key. Show a same-page potential duplicate if scan rotation, cropping, or OCR segmentation moves the locator and there is matching transaction evidence. If one source location could correspond to multiple records, put the row in **Needs review**. Never silently skip a distinct payment or insert a second transaction for the same physical line. A corrected previously imported line should give the user a link to edit the existing transaction through the normal editor.

Verify backward compatibility with the current idempotency contract. A repeated confirmation with the same request ID returns its recorded outcome. Retrying a partial batch writes only unresolved rows. Editing a saved transaction's date, amount, or linked bank preserves its original import identity. Cross-file matches use the existing possible-duplicate review rather than exact-source suppression.

## 5. Phase 3 — Reusable mappings and measured coverage

- Save a mapping only after a user confirms it works on the selected statement. Scope it to the authenticated user and saved bank account, with a parser/version identifier and sanitized heading/layout signature. Store the selected field roles, date order, the amount convention, and optional balance/reference fields.
- Use semantic header roles and normalized column positions so a mapping can tolerate small shifts across pages. On re-use, show that the mapping was applied and reopen column matching if the expected fields, data types, currency, or reconciliation diverge. Offer a way to replace or delete a saved mapping.
- Persist structural settings only. Derive signatures from sanitized header roles and layout measurements. Keep actual statements, OCR words, row excerpts, account numbers, file names, and passwords out of saved mappings.
- Keep one fixture manifest per tested layout. Record synthetic fixture file, expected row count, page-to-row mapping, known date/direction/amount values, reconciliation totals, expected warning behavior, and tested versions. Add representative authorized redacted layout samples or synthetic equivalents. Use ordinary mock credentials and fixture-only PDF passwords.
- Report extraction completeness and accuracy separately. Compare exact expected dates, directions, and amounts, and count rows that required manual review. Measure false duplicates and additional records after replay. Claim support for layouts that pass the matrix and document known exceptions.

## 6. Phase 4 — Currency support as a separate release

The existing app stores amounts as numbers and its import contract is INR. Worldwide PDF support requires currency throughout the transaction model, import contract, summaries, and history, plus explicit handling of local date formats and decimal/grouping separators.

1. Confirm the currency assigned to legacy data before production migration. For an INR-only deployment, treat existing records as INR during reads, then backfill them in repeatable batches. Have a rollback plan and compare the before/after INR totals on a disposable copy first. Keep existing import IDs and digests compatible.
2. Give each saved account an explicit currency. Populate new transactions from that currency and validate it on the server. Unassigned manual transactions need their own currency selection or documented account default. Confirm the document currency against the account before import. Retain one ledger currency per submitted statement and account in the first currency release.
3. Use a versioned, server-validated currency allowlist and integer minor-unit amounts. Use the currency's supported exponent for parsing and display. Specify a single API representation for new amounts, preferably a base-10 minor-unit string for exact serialization. Keep the legacy INR amount shape readable during migration. Include currency in possible-duplicate comparisons and reconciliation.
4. Update transaction forms, filters, totals, import preview, confirmations, and history. Group financial summaries by currency. The all-accounts view should display, for example, **₹10,000.00 INR** and **US$150.00 USD** as separate balances. Exchange rates and cross-currency reporting can have their own later accounting specification.
5. Test bank-issued PDFs from the target regions, including day-first and month-first dates, examples such as `1,234.56` and `1.234,56`, invalid fractions, and currency mismatches. Verify historical import replay, interrupted migrations, and dashboard totals grouped by currency. Keep non-INR import behind the currency release until these checks pass.

## 7. Golden fixture and exact expected output

Generate a new synthetic three-page INR statement using the data below. Page 1 is native text, page 2 is image-only, and page 3 has a selectable heading with one scanned transaction table. Render fixture data into images where needed. The three variants are a fully scanned password-protected copy, a failed-page copy, and a mixed copy with a selectable Refund line over the same scanned Refund row to test overlapping extraction. Use fixture-only passwords.

| Page | Date | Description | Direction | Amount | Running balance |
| --- | --- | --- | --- | ---: | ---: |
| 1 | 2026-12-01 | Customer payment | Credit | 2,500.00 | 12,500.00 |
| 1 | 2026-12-02 | Fuel purchase | Debit | 450.50 | 12,049.50 |
| 2 | 2026-12-02 | Fuel purchase | Debit | 450.50 | 11,599.00 |
| 2 | 2026-12-03 | Consulting fee | Credit | 1,200.00 | 12,799.00 |
| 2 | 2026-12-04 | Bank charges | Debit | 99.00 | 12,700.00 |
| 3 | 2026-12-05 | Refund | Credit | 300.00 | 13,000.00 |

Expected statement facts are six transactions, three credits totaling ₹4,000.00, and three debits totaling ₹1,000.00. Opening balance ₹10,000.00 plus net movement ₹3,000.00 yields closing balance ₹13,000.00. Both fuel purchases are separate source rows. Scan/native overlap on page 3 still produces one Refund row.

Seed a manual ₹99.00 **Bank charges** debit on December 4 in the same saved account. The first preview should select five ready rows and leave one possible duplicate unchecked. Deselect Refund and confirm four rows. The confirmation shows income ₹3,700.00, expenses ₹901.00, net ₹2,799.00. The resulting dashboard account and date filter shows five records including the seed, with ₹3,700.00 income, ₹1,000.00 expenses, and ₹2,700.00 net.

Open the same PDF again. The system should recognize four saved source rows, leave the manual charge as a possible duplicate, and offer Refund as the only ready row. Confirm Refund. The final dashboard shows six entries, ₹4,000.00 income, ₹1,000.00 expenses, and ₹3,000.00 net. A subsequent repeat adds zero unless the user deliberately confirms the manual-charge overlap.

For the failed-page fixture, page 2 must appear as **Needs review** and the user must resolve it, retry it, or explicitly exclude it before confirmation. With page 2 excluded and pages 1 and 3 selected, the confirmation reports three selected transactions, ₹2,800.00 income, ₹450.50 expenses, ₹2,349.50 net, and one excluded page. Use an empty test account for this variant to keep the expected counts independent of the manual charge seed.

## 8. File-by-file implementation checklist

| Location | Planned work |
| --- | --- |
| `front-end/src/Service/PdfStatement.ts` | Preserve local unlock and hashing, classify and retain page state, expose bounded rendering, support cancellation. |
| New `front-end/src/Service/StatementOcr.ts` | Select and integrate the OCR worker, language assets, coordinate conversion, progress, retry, and disposal. |
| `front-end/src/Service/StatementParsers/` | Normalize native and OCR regions, merge overlaps, keep stable source locations, extend table detection and reconciliation. |
| `front-end/src/Components/Types/StatementImport.ts` | Extend local page/issue states and versioned API source locator contracts. Keep OCR tokens out of API types. |
| `front-end/src/Components/StatementImport.tsx`, `StatementColumnMapping.tsx`, `StatementImportReview.tsx`, `StatementImport.css` | Add page progress, source review, retry, explicit exclusions, remapping, keyboard focus, and responsive behavior. |
| `front-end/src/Service/StatementImport.ts` | Explicitly build normalized request payloads. Preserve limits, status polling, and retry IDs. |
| `front-end/vercel.json` and Vite config | Test same-origin worker/model assets under the actual production CSP. Keep OCR assets lazy and pin the selected dependency. |
| `backend/Validation/ValidateStatementImport.ts`, `Service/StatementImport.ts`, `Models/StatementImport.ts`, `Models/Amount.ts` | Validate new source locator metadata, preserve legacy IDs, add compatibility and possible duplicate behavior, and keep existing confirmation/recovery logic. |
| New user-scoped mappings API/model, if persisting mappings | Add validated, sanitized mapping CRUD and ownership tests. Wire it into the current bank/account selection and mapping screen. |
| `front-end/test/fixtures`, parser and UI tests, `backend/test/mongo.integration.cjs` | Add the golden hybrid fixture, expected normalized data, parser/mapping tests, and real MongoDB persistence checks. |
| `README.md` | Document exact supported inputs, local OCR/privacy, how to regenerate fixtures, and remaining layout limits. |

## 9. Release gates

| Test | Required result |
| --- | --- |
| Existing text-based PDF, protected or unprotected | Expected rows match the current fixtures and OCR assets stay unloaded. |
| Image-only secured PDF | A wrong password shows the existing message. The correct password unlocks the file for recognition. |
| Mixed pages, one rotated page, and a page with text only in the header | Each page is classified and processed correctly. Retrying rotation works and produces the same physical row identities. |
| Duplicate source evidence and identical legitimate transactions | The same physical row appears once. Distinct identical payments remain independently selectable. |
| Unknown or inconsistent date, direction, currency, or running balance | The UI surfaces the issue and preserves user edits. Only corrected or explicitly eligible rows can proceed. |
| Failed recognition, cancel, or timeout | Page status and retry are visible. Cancel or sign-out releases workers. No transaction is written before confirmation. |
| Same file imported after OCR settings change or after a row is rescued | Previously saved rows retain their identity or surface an explicit potential match. No silent duplicate or false exact skip. |
| Account ownership, concurrent confirmation, failed response, partial writes and retry | Existing access control and idempotency tests pass. The final amounts and row count match the submitted selection. |
| 100 transactions, dark and light mode, 320/390/768 px and desktop | Progress and mapping remain usable. Review, keyboard focus, and confirmation work without page overflow. |
| Browser network and storage inspection | Preview/confirm traffic contains only allowed normalized fields and source metadata. PDF bytes, images, password, OCR text, and full account numbers remain local. |
| Production build | OCR assets load under the configured CSP, with cancellation verified on the actual production bundle. |

Run `npm.cmd test` and `npm.cmd run build` from both `backend` and `front-end`. Run `npm.cmd run test:integration` from `backend` with local `mongod`. Run Playwright against an isolated database using synthetic statements. Verify Upload → OCR → Map → Review → Confirm → Dashboard → History → Retry, along with replay. Record which real redacted formats were tested and which remain unverified.

## 10. Prompt to pass to the next implementer

Use the [current handoff and copyable prompt](BANK_STATEMENT_IMPORT_HANDOFF.md#copyable-prompt-for-the-next-ai). The next implementation is Phase 3, starting with reusable mappings for each saved bank.
