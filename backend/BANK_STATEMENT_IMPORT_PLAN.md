# Bank Statement Import — implementation specification

Planned feature. Use this document as the implementation contract for the existing Income Calculator application on branch `dev`.

## 0. Delivery contract

The completed feature must provide a working, authenticated PDF-to-transaction import from the dashboard. A user who normally records 100 transactions one by one should be able to select a statement, unlock and review it, and save those transactions in one confirmation. The final result must appear in the existing transaction list and financial summary, and imported transactions must remain editable and deletable through the existing controls.

Implement both frontend and backend portions of this specification. Use the existing React, TypeScript, Vite, Express, Joi, and Mongoose project structure. The selected architecture is local PDF extraction in the browser, server-side preview validation and duplicate detection, and a recoverable, idempotent bulk save into the current transaction collection.

The first supported format is a text-based INR bank statement, using HDFC as the initial target if a representative statement is available. A synthetic statement fixture is specified in section 3 so development and automated tests can begin immediately. Confirm the parser against representative, redacted HDFC statements before advertising HDFC compatibility. The second bank adapter can follow once the first format meets the acceptance criteria.

All labels, monetary examples, routes, states, and result counts in this document describe the desired behavior. Adjustments to styling may follow the existing dashboard design system. Any material deviation from the import contract should be documented and reviewed before implementation is considered complete.

## 1. Goal and initial scope

Allow an authenticated user to select a bank statement PDF, unlock it with its password, review the extracted transactions, and save hundreds of transactions in a single import. Imported entries must contribute to the existing income, expense, balance, bank, and date filters in the same way as manually entered transactions.

Start with one text-based bank statement format, such as HDFC, using redacted or synthetic samples from that bank. Support both protected and unprotected PDFs. Add further bank-specific formats after the initial parser is verified. Image-only statements require a separate OCR stage and should display a clear unsupported-format message in the first implementation.

The current application has no currency field. Start with INR statements and explicitly identify the statement currency before importing. Other currencies require a separate accounting decision.

## 2. User journey

1. Add an **Import bank statement** action to the transaction section of the dashboard.
2. Let the user select a saved bank/account and a statement PDF. Reuse the existing Add bank flow if the relevant bank/account is missing.
3. Request the PDF password when the file is encrypted. Provide a show/hide password control, a useful error for an incorrect password, and a retry option.
4. Extract transactions locally and show progress for multi-page statements.
5. Display a preview with date, description, bank, income/expense type, amount, and any duplicate or validation warnings. Allow editing, selecting, deselecting, and reviewing individual rows.
6. Show the number of extracted and selected transactions, total income, total expenses, and any reconciliation warnings. Highlight skipped or unreadable rows so the user can investigate them.
7. Ask the user to confirm the import. Send only the selected, structured transaction data to the backend.
8. Display a result with imported, previously imported, skipped, and failed counts. Refresh the dashboard and provide a retry option for unfinished rows.

If the user has multiple accounts at the same bank, use distinct saved account labels, such as `HDFC - account 1234` and `HDFC - business account 5678`. The current bank model identifies a saved bank/account through its `_id`; that identity must also scope duplicate detection. Show a masked account hint from the PDF when available to help the user check their selection.

### 2.1 Screen specification and desired output

Add an `Import statement` button beside the transaction heading in `front-end/src/Components/DataPrint.tsx`. It should contain an appropriate file/import icon and use the existing dashboard button styling. Clicking it navigates to the authenticated `/dashboard/import` route. An unauthenticated visit must redirect to login. Use the same wallet logo, profile identity, theme controls, typography, colors, spacing, and responsive layout as the dashboard. Reuse or extract the dashboard header as needed.

The import page has three named stages (`Upload`, `Review`, and `Result`) in a single workflow. Use the stage names to indicate progress. Provide a back-to-dashboard action and a persistent route to the user's recent import history from the import page. The page must remain usable in dark and light modes and at 320px, 390px, 768px, and desktop widths.

#### Upload stage — desktop

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Income Calculator                        [Profile] [Theme] [Sign out] │
├──────────────────────────────────────────────────────────────────────┤
│ ← Dashboard                                                         │
│ Import bank statement                           [Import history]     │
│ Upload  ●   Review  ○   Result  ○                                    │
│                                                                      │
│ Bank / account                              [Add bank]               │
│ [ HDFC - account 1234                                     ▾ ]        │
│                                                                      │
│ ┌──────────────────────────────────────────────────────────────────┐ │
│ │ Choose a PDF bank statement                                     │ │
│ │ Drag and drop a PDF here or [Browse files]                       │ │
│ │ Supported formats and file limits                              │ │
│ └──────────────────────────────────────────────────────────────────┘ │
│ Selected file   December-2026.pdf (245 KB)          [Remove file]    │
│ PDF password (if required)                                         │
│ [ •••••••••••••••••••••                              ] [Show]        │
│ Your statement and password are processed on this device.            │
│                                            [Cancel] [Read statement] │
└──────────────────────────────────────────────────────────────────────┘
```

Upload behavior must include the following details.

- The bank dropdown contains only saved bank/account entries belonging to the signed-in user. Its initial placeholder is `Select a bank / account`. The existing `No bank selected` option continues to belong to manual entry; an import requires an explicit account because it represents a bank statement. When a saved bank is added through the existing bank editor, select the new bank automatically.
- The file picker accepts one `.pdf` at a time, with a drag-and-drop target and a keyboard-accessible `Browse files` button. Display the file name and size, and allow replacement or removal. A maximum of 10 MiB and 100 pages is the initial limit.
- The password input is optional at first. If PDF.js reports that a password is required, focus the field, mark it as required, and display `This statement is password-protected. Enter its PDF password.` The show/hide button must have an accessible label. An incorrect password keeps the selected file available, focuses the password field, and displays `Incorrect PDF password. Please try again.`
- Enable `Read statement` when the account and PDF have been selected, and the password is populated if required. A successful unlock begins text extraction. During extraction, show `Reading page X of Y` and progress, disable repeated submission, and provide `Cancel reading`.
- If extraction is canceled, stop the worker and return to the upload stage. If parsing fails, display an inline message and let the user choose another file. The user can retry without re-entering the bank selection.
- If the statement format is unsupported, display `This bank statement format is not supported yet.` If pages contain images with no usable text, display `This appears to be a scanned statement. Choose a downloadable text-based PDF.` Unrecognized table columns or ambiguous debit/credit mappings require user review or a supported file.

#### Review stage — desktop

The numbers below use the six-transaction synthetic statement defined in section 3, after the user manually deselects the Refund row. The initial review selects five ready rows. A real statement may have one hundred or more rows.

```text
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│ Income Calculator                                               [Profile] [Theme]     │
├─────────────────────────────────────────────────────────────────────────────────────────┤
│ ← Dashboard      Import bank statement                          [Import history]        │
│ Upload  ✓   Review  ●   Result  ○                                                       │
│ HDFC - account 1234    Dec 1–5, 2026    INR      Account ending 1234                     │
│ Statement totals reconciled    6 transactions found                                    │
│                                                                                         │
│ [Selected 4 / 6]    [Income ₹3,700.00]    [Expense ₹901.00]    [Net ₹2,799.00]            │
│ [All ▼] [Search description or reference                         ]                      │
│ ┌───┬────────────┬──────────────────────────────┬─────────┬───────────┬─────────────────┐ │
│ │ ✓ │ Date       │ Description                  │ Type    │ Amount    │ Status          │ │
│ ├───┼────────────┼──────────────────────────────┼─────────┼───────────┼─────────────────┤ │
│ │ ✓ │ Dec 1      │ Customer payment Invoice1042 │ Income  │ +2,500.00 │ Ready           │ │
│ │ ✓ │ Dec 2      │ Fuel purchase                │ Expense │   −450.50 │ Ready           │ │
│ │ ✓ │ Dec 2      │ Fuel purchase                │ Expense │   −450.50 │ Ready           │ │
│ │ ✓ │ Dec 3      │ Consulting fee               │ Income  │ +1,200.00 │ Ready           │ │
│ │ ○ │ Dec 4      │ Bank charges                 │ Expense │    −99.00 │ Possible dup.   │ │
│ │ ○ │ Dec 5      │ Refund                       │ Income  │   +300.00 │ Ready           │ │
│ └───┴────────────┴──────────────────────────────┴─────────┴───────────┴─────────────────┘ │
│ Each row offers [Edit] and, when appropriate, [Review duplicate].                       │
│ 1 possible duplicate · 1 additional row deselected                                     │
│ [Back to upload] [Cancel]                                     [Import 4 transactions]   │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

Use the following review behavior.

- Show the bank, masked account hint, currency, and statement date range. Warn if the detected bank/account hint conflicts with the selected account. Display a separate `Statement totals reconciled` or `Review required` status based on the reconciliation checks in section 3. The summary cards represent selected transactions and update immediately when selection or amounts change.
- Table columns are select, transaction date, description, transaction type, amount, status, and actions. A reference number can be shown under the description or in the edit panel. Default sorting follows source order. Provide status filters (`All`, `Ready`, `Possible duplicates`, `Already imported`, `Invalid`) and a text search. Keep checkbox selection independent of display filtering and pagination. Show a page size of 25 with 25/50/100 options if the review needs paging.
- `Ready` rows are selected by default. `Already imported` rows are excluded and read-only for the current import. `Possible duplicate` rows are deselected until the user reviews the existing record and explicitly chooses `Keep both` or leaves the row excluded. `Invalid` rows remain deselected until corrected. Unreadable source rows appear in a separate `Rows needing review` list with page location and a short locally held source excerpt. They must be visibly accounted for.
- `Edit` opens an inline editor or small edit dialog containing transaction date, description, Income/Expense, positive amount, and optional reference. Provide `Save row` and `Cancel`. Reuse the existing manual transaction rules and styling. Preserve the source row ID and chosen bank. Re-run duplicate detection after changes; the user must see the updated status before confirmation.
- A select-all control selects only ready rows across all pages. Deselect-all removes every selection. Avoid selecting questionable rows through bulk selection. A user can intentionally deselect a valid transaction; this is reflected separately in the summary.
- Re-query preview after editable fields change and debounce repeated requests. Disable the confirmation button while preview is stale, loading, or selected rows have unresolved errors or duplicates. Validate all selected rows again when confirmation is requested.
- If an otherwise supported statement has missing rows or a balance mismatch, show the detected discrepancy and its cause when known. Offer review/correction and an explicit `I have reviewed the discrepancy` acknowledgment before permitting a deliberate partial selection. Ambiguous direction and invalid amounts remain blocked until corrected or excluded. If the currency cannot be detected, require a visible confirmation that the statement is INR. A statement explicitly denominated in another currency is unsupported in v1.
- The user must be able to correct or exclude a row without reopening the PDF. Do not create actual transaction records during preview. Raw source text, full account details, and the PDF password must remain local to the browser.

#### Confirmation dialog

Reuse the native, styled dialog approach from the existing transaction deletion confirmation. Provide clear keyboard focus, Escape/Cancel behavior, and the exact import totals before the final action.

```text
┌─────────────────────────────────────────┐
│ Confirm bank statement import           │
│ HDFC - account 1234                      │
│                                         │
│ Selected transactions                4  │
│ Income                        ₹3,700.00  │
│ Expenses                        ₹901.00  │
│ Net                            ₹2,799.00  │
│ Excluded from this import            2  │
│                                         │
│ [Cancel]               [Confirm import] │
└─────────────────────────────────────────┘
```

The dialog Cancel button returns to review with selections preserved. Confirm starts the batch exactly once, disables duplicate clicks, and shows `Importing transactions…` while waiting. Generate a UUID request ID when the user confirms, retain that ID for any retry, and preserve the reviewed input until the result is known. A failed or uncertain network response must offer status recovery and retry using the original request ID. The browser may retain only the request ID and returned import ID in session storage under `income-calculator-active-import` so a reload can resume status recovery. Clear these identifiers on completion or sign-out. If the confirmed request reached the backend, import history supplies its durable result and retry data. If the request never reached the backend and the original review has been lost, the user must reopen the statement.

#### Result stage — successful import

```text
┌───────────────────────────────────────────────────────────────┐
│ Import complete                                               │
│ HDFC - account 1234                                            │
│                                                               │
│ Imported                         4                            │
│ Already imported                 0                            │
│ Failed                           0                            │
│ Excluded before import           2                            │
│                                                               │
│ Income added             ₹3,700.00                            │
│ Expenses added             ₹901.00                            │
│ Net added                ₹2,799.00                            │
│                                                               │
│ [Import another statement]     [View transactions]            │
└───────────────────────────────────────────────────────────────┘
```

`View transactions` returns to `/dashboard`, refreshes the transaction list and totals, and applies the imported bank and statement date-range filters. If the statement spans more than one month, the custom range must include all imported dates. The user can reset these filters normally. `Import another statement` returns to Upload and resets the previous document, password, parser state, and preview, retaining the bank selection for convenience.

For a partial or interrupted batch, show `Import needs attention` with the counts of saved, already imported, failed, and unfinished transactions. Display which rows need attention and a `Retry unfinished rows` action. `Import history` shows recent imports with bank, submitted time, progress/result counts, and an action to open that result. The retry action uses stored, confirmed transaction rows and the original import identifier. A completed result stays available after page refresh.

#### Mobile and accessibility

- At widths below 768px, stack summary cards and show transaction rows as cards with status, selection, date, description, signed amount, and edit action. Keep the confirmation button visible in the workflow, using a bottom action bar if it leaves room for scrolling. Avoid horizontal page overflow.
- Use existing theme CSS variables and responsive spacing. Text and icons must communicate status in addition to color. Support keyboard file selection, row checkboxes and actions, accessible dialog focus, and an `aria-live` status for processing and import results.
- Display validation and network errors beside the relevant control or stage. Preserve the user's current selections and corrections when an API retry is possible. Before navigating away with an unconfirmed review, ask the user whether to discard the draft, with Cancel focused. After confirmation, let the user check import history if the network request is interrupted.

Example of the review state at mobile width:

```text
┌─────────────────────────────┐
│ ← Dashboard        [Theme]  │
│ Import bank statement       │
│ Upload ✓    Review ●        │
│ HDFC - account 1234         │
│ Dec 1–5, 2026 · INR         │
│                             │
│ Selected 4 of 6             │
│ Income     ₹3,700.00         │
│ Expense      ₹901.00        │
│ Net        ₹2,799.00         │
│                             │
│ [Status ▾] [Search        ] │
│ ┌─────────────────────────┐ │
│ │ ✓ Customer payment      │ │
│ │   Invoice 1042          │ │
│ │   Dec 1 · Income        │ │
│ │   +₹2,500.00    Ready   │ │
│ │                  [Edit] │ │
│ └─────────────────────────┘ │
│ ┌─────────────────────────┐ │
│ │ ○ Bank charges          │ │
│ │   Dec 4 · Expense       │ │
│ │   −₹99.00               │ │
│ │   Possible duplicate    │ │
│ │      [Review duplicate] │ │
│ └─────────────────────────┘ │
│ [ Previous ] 1 / 1 [ Next ] │
│ [Import 4 transactions    ] │
│ [Back]              [Cancel]│
└─────────────────────────────┘
```

Use appropriate focus management for each stage. On successful parsing, focus the Review heading. On failed field or row validation, focus the first actionable invalid field. On confirmation, focus Cancel. On completion, focus the result heading. Use the existing user conveniences established during QA, including keeping fresh forms free of false blur errors, inline validation, blocking duplicate submissions, and preserving entered data when a request fails.

## 3. Golden sample and exact expected financial output

Create a synthetic two-page, text-based statement fixture with the following layout and values. Label it `HDFC synthetic statement`, use account ending `1234`, INR, and statement period `01/12/2026 - 05/12/2026`. Generate one normal PDF and one password-protected copy with a fixture-only password such as `Statement-QA-123`. Preserve realistic text positions, blank debit/credit cells, repeated headers, and a multiline narration. Real HDFC compatibility must be verified with representative redacted samples because the actual layout may vary.

### Page 1

Opening balance ₹10,000.00

| Date | Narration | Reference | Withdrawal | Deposit | Running balance |
| --- | --- | --- | ---: | ---: | ---: |
| 01/12/2026 | Customer payment (continuation line `Invoice 1042`) | SYN-001 | | 2,500.00 | 12,500.00 |
| 02/12/2026 | Fuel purchase | | 450.50 | | 12,049.50 |
| 02/12/2026 | Fuel purchase | | 450.50 | | 11,599.00 |

### Page 2

Repeat the table headers on page 2.

| Date | Narration | Reference | Withdrawal | Deposit | Running balance |
| --- | --- | --- | ---: | ---: | ---: |
| 03/12/2026 | Consulting fee | SYN-004 | | 1,200.00 | 12,799.00 |
| 04/12/2026 | Bank charges | SYN-005 | 99.00 | | 12,700.00 |
| 05/12/2026 | Refund | SYN-006 | | 300.00 | 13,000.00 |

Statement footer totals must include total deposits ₹4,000.00, total withdrawals ₹1,000.00, and closing balance ₹13,000.00. The parser must extract exactly six rows. Opening balance, footer totals, repeated headers, and page numbers must be accounted for as document structure. They are excluded from the list of candidate transactions.

Expected normalized parser output:

```json
[
  { "sourceRowId": "p1-r1", "amountDate": "2026-12-01", "description": "Customer payment Invoice 1042", "reference": "SYN-001", "amountType": "Credit", "amount": 2500 },
  { "sourceRowId": "p1-r2", "amountDate": "2026-12-02", "description": "Fuel purchase", "amountType": "Debit", "amount": 450.5 },
  { "sourceRowId": "p1-r3", "amountDate": "2026-12-02", "description": "Fuel purchase", "amountType": "Debit", "amount": 450.5 },
  { "sourceRowId": "p2-r1", "amountDate": "2026-12-03", "description": "Consulting fee", "reference": "SYN-004", "amountType": "Credit", "amount": 1200 },
  { "sourceRowId": "p2-r2", "amountDate": "2026-12-04", "description": "Bank charges", "reference": "SYN-005", "amountType": "Debit", "amount": 99 },
  { "sourceRowId": "p2-r3", "amountDate": "2026-12-05", "description": "Refund", "reference": "SYN-006", "amountType": "Credit", "amount": 300 }
]
```

The two Fuel purchase rows are legitimate separate transactions. They have the same date, description, and amount and must retain distinct source row IDs.

### End-to-end acceptance scenario using this fixture

1. Seed an isolated user's HDFC account with one existing manually entered expense of ₹99.00 on 2026-12-04 with description `Bank charges`. Seed no other transactions for that account during the statement period.
2. Open the fixture and preview all six rows. Exactly one row (`p2-r2`) should be a possible duplicate of the manual entry. The remaining five are ready and selected by default. Reconciliation must report deposits ₹4,000.00, withdrawals ₹1,000.00, and closing balance ₹13,000.00.
3. Leave the bank charges row deselected and manually deselect the Refund row (`p2-r3`). Confirm the other four rows. The selection has income ₹3,700.00, expense ₹901.00, and net ₹2,799.00. Both Fuel purchase rows must be included.
4. Expect four new transaction documents associated with the user's selected bank/account. The result page reports four inserted and two excluded before import. On the dashboard, filtering HDFC and December 1–5 must show five transactions (including the existing manual expense), income ₹3,700.00, expense ₹1,000.00, and app balance ₹2,700.00. The app balance represents the difference between recorded income and expenses, so the statement's ₹10,000.00 opening balance is excluded from imported transaction records.
5. Reopen exactly the same original PDF. Four rows are now `Already imported`, the manual bank charge remains a possible duplicate, and Refund remains ready. Select Refund and confirm. Exactly one new transaction is inserted. A further identical re-import must flag five exact imported rows and one possible duplicate, producing zero new entries unless the user deliberately chooses to keep the manual overlap as a separate transaction.
6. With the fixture fully accounted for, the filtered dashboard displays six transactions, income ₹4,000.00, expenses ₹1,000.00, and net ₹3,000.00. Adding the local statement opening balance to this net yields the fixture's closing balance of ₹13,000.00.

## 4. PDF extraction architecture

### Recommended design

Use the `pdfjs-dist` package in the React frontend with a bundled PDF.js worker. Pass the selected file as binary data with the password to `getDocument()`. Read each page through `getTextContent()` and pass the text and its position information to the appropriate bank-statement parser.

PDF.js supports loading password-protected PDFs and extracting page text. [PDF.js document API](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib.html) · [PDF.js page API](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib-PDFPageProxy.html)

```text
Selected PDF + password
    → Browser PDF worker
    → Bank-specific parser
    → Normalized candidate transactions
    → Backend validation and duplicate preview
    → User review and confirmation
    → Bulk import API
    → Existing MongoDB transaction collection
    → Dashboard refresh
```

Keep the PDF and password within the browser's processing session. Send structured transaction fields and minimal import metadata to the backend. Bundling the parser locally also avoids a dependency on a third-party document-processing service.

### Parser requirements

- Identify the statement format from its header and transaction table structure. A saved bank name can guide parser selection, but it is insufficient to establish that a PDF has the expected format.
- Use text coordinates to reconstruct rows and columns. Handle different spacing, multiline descriptions, repeated table headers, page breaks, opening/closing balances, and totals printed outside the transaction table.
- Use the statement's transaction date and normalize it to `YYYY-MM-DD`. Use the bank-specific column labels to distinguish the transaction date from the value date.
- Interpret withdrawal/debit as `Debit` and deposit/credit as `Credit`. Store the transaction amount as a positive value. A bank adapter must recognize the format's signs and `DR`/`CR` conventions before making that decision.
- Parse decimal amounts, including Indian thousands separators, into integer paise during extraction and reconciliation. Convert to the existing two-decimal numeric representation for the API. Reject ambiguous values, zero amounts, invalid dates, and rows containing both debit and credit amounts.
- Preserve transaction reference numbers when available. Use the transaction description for the existing description field and keep the reference as optional import metadata.
- Give every detected row a stable source row ID based on its original page and row position, before editing or deselection. Compute a SHA-256 fingerprint of the original PDF bytes locally. Editing a preview row must preserve its source row ID.
- Reconcile extracted withdrawals and deposits against statement summary amounts and opening/closing balances where available. Surface discrepancies and unreadable rows for review before confirmation.
- Maintain a parser ID and version for each supported format. Keep parsing logic separate from the UI so it can be tested against sample documents and extended for additional banks.

Suggested frontend files under `front-end/src/` are `Components/StatementImport.tsx`, `Service/PdfStatement.ts`, and `Service/StatementParsers/`. The import UI should follow the existing responsive dashboard, light/dark themes, inline error handling, and confirmation patterns.

### 4.1 Extraction contract and implementation details

Use one shared parser interface with typed input and output. The following TypeScript shapes describe the expected frontend data flow and can be refined to match existing project naming conventions.

```ts
interface PositionedText {
    text: string;
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
}

interface StatementRow {
    sourceRowId: string;
    amountDate: string; // ISO calendar date, YYYY-MM-DD
    description: string;
    reference?: string;
    amountType: 'Debit' | 'Credit';
    amount: number; // positive, at most two decimal places
}

interface StatementIssue {
    page: number;
    sourceRowId?: string;
    code: 'unreadable_row' | 'ambiguous_amount' | 'invalid_date' | 'unbalanced_statement' | 'unknown_currency';
    message: string;
    sourceExcerpt?: string; // local to the browser
}

interface ParsedStatement {
    parserId: string;
    parserVersion: string;
    statementHash: string;
    detectedCurrency: string | null;
    maskedAccountHint?: string;
    statementFrom?: string;
    statementTo?: string;
    openingBalancePaise?: number;
    closingBalancePaise?: number;
    declaredDebitPaise?: number;
    declaredCreditPaise?: number;
    rows: StatementRow[];
    issues: StatementIssue[];
}

interface StatementParser {
    id: string;
    version: string;
    supports(pages: PositionedText[][]): boolean;
    parse(pages: PositionedText[][]): Omit<ParsedStatement, 'statementHash'>;
}
```

Implement `PdfStatement.ts` in this order.

1. Validate that exactly one file was selected, its size is at most 10 MiB, and it has a PDF signature near the start of the byte stream. Use the file extension and MIME type as helpful hints. Reject corrupt input using the PDF loading result.
2. Read the file with `arrayBuffer()` and construct a `Uint8Array`. Compute the lowercase 64-character hex SHA-256 fingerprint using `crypto.subtle.digest` before handing the buffer to the worker. PDF.js may transfer ownership of the buffer to its worker. [PDF.js document parameters](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib.html)
3. Import the PDF.js version and worker asset together through Vite, using its supported worker entry for the installed version. Set `GlobalWorkerOptions.workerSrc` to the locally bundled worker URL. Lazy-load the parser when the Import page needs it, preserving the current dashboard startup performance. Review the strict CSP in `front-end/vercel.json`; a same-origin worker should work with the existing policy or an explicit `worker-src 'self'`. Keep the rest of the policy restrictive.
4. Load `getDocument({ data, password, isEvalSupported: false, enableXfa: false })` using supported options from the selected PDF.js release. Handle the library's password-required and incorrect-password responses separately. The password can be empty for unprotected PDFs. Stop the previous loading task correctly before retrying with another password. Use a 60-second extraction timeout as an initial resource limit and support explicit cancellation.
5. Once unlocked, require at most 100 pages, then iterate from page 1 through `numPages`. Call `page.getTextContent()` and retain the visible text, page number, text transform's x/y position, width, and height. Report progress after each page. Skip empty non-transaction pages only after the parser establishes their purpose, such as an identified terms-and-conditions page. If transaction-table pages lack usable text, report an unsupported or partially unreadable statement requiring review.
6. Run the bank-specific parser registry. Select the adapter matching the recognized bank/header and column structure. If none matches, or two disagree, prompt the user to choose a supported format or provide a different statement. Initial adapter `hdfc-text` version `1` must pass the golden fixture and real redacted samples.
7. Cluster text by page and baseline, sorting pieces from left to right to reconstruct lines. Derive transaction column boundaries from actual header positions, rather than splitting text on a fixed number of spaces. Use the transaction date column to recognize a new row; on continuation lines append narration text to the preceding row when the layout supports it. Preserve the original page/row ordinal even when a row requires correction. Repeated headers and footer totals must be identified through the adapter. Do not infer a missing transaction amount from an unrelated balance field.
8. Parse currency and decimal values carefully. Strip recognized thousands separators, spaces, and currency markers, then parse integer paise with an explicit decimal conversion. Accept at most two fractional digits. Adapter-specific `DR`/`CR` or withdrawal/deposit columns determine the direction. Normalize dates with explicitly supported input patterns, requiring a real calendar date and preserving the transaction day without a time zone shift.
9. Trim and normalize ordinary whitespace in descriptions and references while preserving meaningful text. A description exceeding the 500-character application limit must be flagged for editing rather than silently truncated. Keep statement metadata and unreadable excerpts local. Validate that every parsable candidate has a unique stable source row ID and assign issue IDs to unreadable rows.
10. Compute the sum of extracted credits and debits in integer paise. When the statement includes reliable opening/closing balances or declared totals, compare against those numbers exactly to the paise. If reconciliation cannot be calculated, display `Statement totals could not be verified automatically` and require review. When reconciliation fails, display the numeric discrepancy. Preserve regular opening/closing balances as local review context.
11. Limit a single confirmation to 1,000 selected rows. If a larger statement is detected, make the complete row count visible, preview in groups of up to 1,000 rows, and let the user import selected subsets with a maximum of 1,000 rows per confirmation. Exact-source duplicate detection applies to subsequent batches. Avoid silent truncation.
12. After extraction completes, release the worker/document handles and clear the password from UI state. Keep only the locally held preview data, original document fingerprint, and non-sensitive metadata required for review. The original file can be discarded once parsing succeeds. Canceling or starting another import releases all pending document references.

For the synthetic sample, page-row IDs use `p1-r1`, `p1-r2`, and so on, based on recognized transaction rows on each physical page before any review edits. Keep the rule identical for the same document and parser version. If parser changes later alter the row mapping, the heuristic match check must still surface probable overlaps; verify old fixtures against the new parser version.

## 5. Backend API and validation

Continue using the existing Express `/api/v1` API, HttpOnly session cookie, trusted Origin checks, and user-scoped MongoDB access.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/v1/transactions/imports/preview` | Validate candidate rows and identify possible duplicates without saving transactions. |
| POST | `/api/v1/transactions/imports` | Confirm and save selected rows in a batch. |
| GET | `/api/v1/transactions/imports` | List recent imports for the signed-in user, newest first. |
| GET | `/api/v1/transactions/imports/:importId` | Retrieve the authenticated user's import status and per-row results, including after a connection failure. |
| POST | `/api/v1/transactions/imports/:importId/retry` | Resume unfinished, retryable rows from a previously confirmed import. |

The preview and confirmation endpoints can share a normalized request schema. A confirmation also includes an idempotency key, generated once for that confirmation and reused on retries. Include it in the JSON body to work with the current CORS configuration.

### 5.1 Request contracts

For `POST /api/v1/transactions/imports/preview`, send the following shared envelope and every candidate from the normalized parser output in section 3. Each row must have a stable source row ID. Structurally invalid envelopes are rejected; individual row validation problems are returned with their source row IDs so the UI can highlight them.

| Field | Required | Validation |
| --- | --- | --- |
| `bankId` | Yes | Valid MongoDB ObjectId belonging to signed-in user. |
| `statementHash` | Yes | Exactly 64 lowercase hexadecimal characters. |
| `parserId` | Yes | Registered supported adapter ID, initially `hdfc-text`. |
| `parserVersion` | Yes | Supported adapter version, initially `1`. |
| `currency` | Yes | `INR` for v1, verified or explicitly confirmed during review. |
| `statementFrom`, `statementTo` | Optional pair | ISO calendar dates with start on or before end, used to restore the statement period in the result and dashboard. If absent, derive the range from validated transaction dates. |
| `rows` | Yes | Array containing 1 to 1,000 candidate rows with unique source row IDs. |
| `requestId` | Confirmation only | UUID generated once at confirmation. Use the same value for a connection retry. |

Each candidate row contains the following fields. Apply strict Joi schema validation and reject unknown properties.

| Row field | Validation |
| --- | --- |
| `sourceRowId` | Required, stable source ID matching `^p[1-9][0-9]*-r[1-9][0-9]*$`, length at most 40. |
| `amountDate` | Required real ISO calendar date; existing supported date rules and manual-entry date policy. |
| `amountType` | `Debit` or `Credit`. |
| `amount` | Positive JSON number from 0.01 to 1,000,000,000, at most two decimal places. |
| `description` | String, trimmed, at most 500 characters; empty allowed. Normalize ordinary whitespace and reject unexpected control characters. |
| `reference` | Optional string, trimmed, at most 128 characters. Empty is treated as absent. |
| `allowPossibleDuplicate` | Confirmation only. Boolean, defaults to false. True means the user reviewed and chose to keep a possible duplicate. |
| `acknowledgedMatchHash` | Confirmation only. The 64-character match-set digest returned by preview when the user explicitly chooses to keep a possible duplicate. Required when `allowPossibleDuplicate` is true. The server recomputes the digest and checks that the reviewed match set still matches. |

Example preview request for the golden scenario. The statement hash and bank ID are placeholders in this example; use the actual computed hash and owned bank ID in implementation.

```json
{
  "bankId": "65a1b2c3d4e5f67890123456",
  "statementHash": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "parserId": "hdfc-text",
  "parserVersion": "1",
  "currency": "INR",
  "statementFrom": "2026-12-01",
  "statementTo": "2026-12-05",
  "rows": [
    { "sourceRowId": "p1-r1", "amountDate": "2026-12-01", "description": "Customer payment Invoice 1042", "reference": "SYN-001", "amountType": "Credit", "amount": 2500 },
    { "sourceRowId": "p1-r2", "amountDate": "2026-12-02", "description": "Fuel purchase", "amountType": "Debit", "amount": 450.5 },
    { "sourceRowId": "p1-r3", "amountDate": "2026-12-02", "description": "Fuel purchase", "amountType": "Debit", "amount": 450.5 },
    { "sourceRowId": "p2-r1", "amountDate": "2026-12-03", "description": "Consulting fee", "reference": "SYN-004", "amountType": "Credit", "amount": 1200 },
    { "sourceRowId": "p2-r2", "amountDate": "2026-12-04", "description": "Bank charges", "reference": "SYN-005", "amountType": "Debit", "amount": 99 },
    { "sourceRowId": "p2-r3", "amountDate": "2026-12-05", "description": "Refund", "reference": "SYN-006", "amountType": "Credit", "amount": 300 }
  ]
}
```

Expected preview response (`200 OK`) when the manual Bank charges transaction exists. Return minimal row statuses and duplicate summaries alongside validated totals. The UI maps the results back to local preview rows using `sourceRowId`. The preview has no database side effects on the transaction collection.

The preview's `summary.income`, `expenses`, and `net` represent the amounts across all valid candidate rows, including exact and possible duplicates. The UI derives a second summary from the current selection, recalculating in integer paise after each edit or checkbox change. The confirmation response contains only the totals added by the import.

```json
{
  "bankId": "65a1b2c3d4e5f67890123456",
  "bankName": "HDFC - account 1234",
  "summary": {
    "submitted": 6,
    "ready": 5,
    "possibleDuplicates": 1,
    "alreadyImported": 0,
    "invalid": 0,
    "income": 4000,
    "expenses": 1000,
    "net": 3000
  },
  "rows": [
    { "sourceRowId": "p1-r1", "status": "ready", "selectedByDefault": true, "issues": [], "matches": [] },
    { "sourceRowId": "p1-r2", "status": "ready", "selectedByDefault": true, "issues": [], "matches": [] },
    { "sourceRowId": "p1-r3", "status": "ready", "selectedByDefault": true, "issues": [], "matches": [] },
    { "sourceRowId": "p2-r1", "status": "ready", "selectedByDefault": true, "issues": [], "matches": [] },
    { "sourceRowId": "p2-r2", "status": "possible_duplicate", "selectedByDefault": false, "issues": [], "matchCount": 1, "matchHash": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "matches": [
        { "transactionId": "65a1b2c3d4e5f67890123458", "amountDate": "2026-12-04", "amount": 99, "amountType": "Debit", "description": "Bank charges" }
    ] },
    { "sourceRowId": "p2-r3", "status": "ready", "selectedByDefault": true, "issues": [], "matches": [] }
  ]
}
```

An invalid row response has `status: "invalid"`, `selectedByDefault: false`, and field-specific issues such as `[{ "field": "amount", "code": "INVALID_AMOUNT", "message": "Enter a positive amount with up to two decimal places." }]`. An exact duplicate has `status: "already_imported"`, `selectedByDefault: false`, and the existing transaction ID when present. Return at most five match summaries per row, truncate match descriptions to 128 characters for display, and include the full `matchCount`. Display `Showing 5 of N matching transactions` when more exist and explain that keeping the row creates an additional transaction despite those matches. The user can inspect their dashboard and explicitly acknowledge the full match set, or leave the row excluded. Compute `matchHash` using SHA-256 of the sorted full matching transaction IDs, scoped to the user, bank, and candidate fields. The example hash is a placeholder; the backend calculates the actual digest.

For `POST /api/v1/transactions/imports`, send only the selected, valid, reviewed rows, along with the same envelope and idempotency request ID. In the golden scenario the user leaves Bank charges out and deselects Refund, so the request contains four rows:

```json
{
  "requestId": "94cd5b4b-962e-4ead-96ed-0136e074c538",
  "bankId": "65a1b2c3d4e5f67890123456",
  "statementHash": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "parserId": "hdfc-text",
  "parserVersion": "1",
  "currency": "INR",
  "statementFrom": "2026-12-01",
  "statementTo": "2026-12-05",
  "rows": [
    {
      "sourceRowId": "p1-r1",
      "amountDate": "2026-12-01",
      "amount": 2500,
      "amountType": "Credit",
      "description": "Customer payment Invoice 1042",
      "reference": "SYN-001",
      "allowPossibleDuplicate": false
    },
    {
      "sourceRowId": "p1-r2",
      "amountDate": "2026-12-02",
      "amount": 450.5,
      "amountType": "Debit",
      "description": "Fuel purchase",
      "allowPossibleDuplicate": false
    },
    { "sourceRowId": "p1-r3", "amountDate": "2026-12-02", "amount": 450.5, "amountType": "Debit", "description": "Fuel purchase", "allowPossibleDuplicate": false },
    { "sourceRowId": "p2-r1", "amountDate": "2026-12-03", "amount": 1200, "amountType": "Credit", "description": "Consulting fee", "reference": "SYN-004", "allowPossibleDuplicate": false }
  ]
}
```

All selected rows are revalidated before writes. A `possible_duplicate` row needs `allowPossibleDuplicate: true` and the match-set digest specifically acknowledged during preview. If the user selects Keep both on Bank charges, include the `acknowledgedMatchHash` from that row's preview. If its match set changes during confirmation, return a `409` with the affected row and new match summaries, and bring the user back to review. For an exact source row saved by a concurrent import, skip it safely and report it as already imported. The original statement range is for navigation and history; if an edited transaction date falls outside that period, the final dashboard filter must include the selected transaction dates and the original range.

### 5.2 Response, history, and error contracts

Expected `201 Created` result for the selected four rows:

```json
{
  "Message": "Bank statement import completed.",
  "importId": "65a1b2c3d4e5f67890123457",
  "requestId": "94cd5b4b-962e-4ead-96ed-0136e074c538",
  "bankId": "65a1b2c3d4e5f67890123456",
  "bankName": "HDFC - account 1234",
  "statementFrom": "2026-12-01",
  "statementTo": "2026-12-05",
  "status": "completed",
  "summary": {
    "submitted": 4,
    "inserted": 4,
    "alreadyImported": 0,
    "pending": 0,
    "failed": 0,
    "needsReview": 0,
    "incomeAdded": 3700,
    "expensesAdded": 901,
    "netAdded": 2799,
    "from": "2026-12-01",
    "to": "2026-12-03"
  },
  "retryable": false,
  "rows": [
    { "sourceRowId": "p1-r1", "status": "inserted", "transactionId": "65a1b2c3d4e5f67890123461" },
    { "sourceRowId": "p1-r2", "status": "inserted", "transactionId": "65a1b2c3d4e5f67890123462" },
    { "sourceRowId": "p1-r3", "status": "inserted", "transactionId": "65a1b2c3d4e5f67890123463" },
    { "sourceRowId": "p2-r1", "status": "inserted", "transactionId": "65a1b2c3d4e5f67890123464" }
  ]
}
```

Transaction and import IDs in the examples are synthetic placeholders; implementation generates real IDs. Submitted row statuses must add up to the number of submitted rows. Rows deselected on the client are excluded from the request, so `Excluded before import` is computed from the local preview and selected count, separately from server counts. The response totals count only entries inserted by this import. Existing matched records never inflate these totals.

- `status` is one of `processing`, `completed`, or `partial`. Completed includes successful imports that contain previously imported rows. Individual row statuses are `pending`, `inserted`, `already_imported`, `failed`, and `needs_review`. `failed` describes unfinished retryable writes; `needs_review` is a changed duplicate or other semantic conflict requiring review before a new confirmation. `retryable` indicates unfinished rows eligible for retry.
- If the server cannot conclude the batch, return or recover a `partial` status with accurate durable row outcomes, a reason per unresolved row, and the same `importId`. A repeated POST using the same request ID and canonical request data returns the existing result after completion or `202 Accepted` with a status resource while another request is processing it. A different payload under the same request ID is a `409 Conflict`.
- `GET /api/v1/transactions/imports?page=1&limit=20` lists the current user's batches ordered by creation time descending, with a maximum page size of 50. Defaults are page 1 and limit 20. Return import ID, request ID, bank label, timestamps, status, and summary counts, along with page, limit, totalCount, and totalPages. Exclude full stored row data from the list. `GET /api/v1/transactions/imports/:importId` returns the full result contract above and the selected row data needed for reviewing failed rows. Both routes scope results to the authenticated user. An unknown or other user's ID returns `404`.
- `POST /api/v1/transactions/imports/:importId/retry` accepts an empty JSON object. It resumes the original confirmed rows eligible for retry, preserving the request ID, digest, row keys, and saved results. If an unfinished row has a newly detected semantic conflict, flag it `needs_review`; the user can review and submit that row in a new import. Already recorded successful rows stay terminal. If all rows are terminal, return the recorded result without issuing writes.
- Use the response summary and job timestamps to drive the progress/status UI. After a failed POST with no returned import ID, first retry the original request ID and payload, or open recent import history after reload. This avoids blind resubmissions.

Example import-history response for `GET /api/v1/transactions/imports?page=1&limit=20` after the golden scenario's first successful import:

```json
{
  "page": 1,
  "limit": 20,
  "totalCount": 1,
  "totalPages": 1,
  "imports": [
    {
      "importId": "65a1b2c3d4e5f67890123457",
      "requestId": "94cd5b4b-962e-4ead-96ed-0136e074c538",
      "bankId": "65a1b2c3d4e5f67890123456",
      "bankName": "HDFC - account 1234",
      "status": "completed",
      "statementFrom": "2026-12-01",
      "statementTo": "2026-12-05",
      "submitted": 4,
      "inserted": 4,
      "alreadyImported": 0,
      "pending": 0,
      "failed": 0,
      "needsReview": 0,
      "createdAt": "2026-12-24T08:30:00.000Z",
      "completedAt": "2026-12-24T08:30:02.000Z"
    }
  ]
}
```

When a detailed result contains a `failed` or `needs_review` row, return its safe reason code and normalized selected input so the user can understand or resolve the issue. A partial batch with only semantic conflicts is displayed as `Needs review` with a disabled retry action. The user may review those rows through the normal preview workflow and submit a fresh confirmation for the corrected selection. Keep the earlier job as historical evidence of what it actually saved.

| HTTP status | Failure or result | Expected UI behavior |
| --- | --- | --- |
| 200 | Preview loaded, status/history retrieved, completed replay or partial result retrieved | Render the matching screen and structured results. |
| 201 | A new import completes successfully | Display completion counts and refresh dashboard. |
| 202 | Import is still processing | Show progress and poll the status resource every two seconds, stopping on completion, partial status, or navigation. |
| 400 | Malformed request, invalid envelope or selected row | Display inline error or affected row messages. Preserve the review draft. |
| 401 | Session expired | Use existing authenticated API behavior to redirect to login. Recover a previously confirmed batch through history after signing in again. |
| 404 | Unknown or other user's bank/import ID | Display a generic unavailable message; prompt for a bank selection or history refresh. |
| 409 | Reused request ID with changed data, new duplicate candidate, or bank import already in progress | Show appropriate conflict details, refresh preview or open existing import. |
| 413 | Request exceeds row/body limit | Show limit guidance and allow a smaller selection. |
| 429 | Import rate limit reached | Show retry guidance and preserve selected rows. |
| 503/500 | Database failure or unexpected error | Show an inline error, preserve draft/request ID, and offer status recovery or a safe retry. |

Error bodies must contain `Message` and a stable application `code`, with optional `rows` or `importId` fields when applicable. For a newly conflicting duplicate, for example:

```json
{
  "Message": "A matching transaction was added after your preview. Review the affected rows.",
  "code": "IMPORT_PREVIEW_STALE",
  "rows": [
    {
      "sourceRowId": "p2-r2",
        "status": "possible_duplicate",
      "matchCount": 1,
        "matchHash": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "matches": [{ "transactionId": "65a1b2c3d4e5f67890123458", "amountDate": "2026-12-04", "amount": 99, "amountType": "Debit", "description": "Bank charges" }]
    }
  ]
}
```

### Reuse existing transaction logic

- In `Validation/ValidateAddAmount.ts`, share the existing amount, date, type, and description rules with a new import validator. Validate all rows and return errors by source row ID before attempting any database writes.
- In `Controller/AddAmount.ts`, extract the currently private transaction field mapping and bank ownership logic into reusable helpers. Resolve the selected bank once per import using `{ _id: bankId, user: res.locals.userId }`, and derive `bankName`, `date`, `amountDateMonth`, and `amountDateYear` on the server.
- Create `Validation/ValidateStatementImport.ts`, `Controller/StatementImport.ts`, `Models/StatementImport.ts`, and a focused import service for matching and batch persistence. Register the routes with `validateToken` in `Routes/Route.ts` and initialize the new model indexes in `index.ts`. Register the literal `/transactions/imports` routes before parameterized transaction routes.
- Use the existing `userAmountModel` in `Models/Amount.ts` for imported transaction documents. The server must set the owner from the authenticated session and check bank ownership for every import.
- Validate the request ID, document hash, parser identifiers, unique source row IDs within the request, optional reference length, and explicit duplicate decisions. Reject unknown fields, including PDF contents, passwords, user IDs, and client-calculated database fields.
- Apply the current transaction limits (positive amounts between 0.01 and 1,000,000,000, at most two decimals, descriptions up to 500 characters, supported dates). Align the import date policy with the manual transaction entry form.
- The existing global `express.json({ limit: '16kb' })` is too small for a typical 100-row statement. Set a 3 MiB JSON body limit specifically for the preview and confirmation POST routes, using a conditional JSON parser before the existing routes so the 16 KB default continues to apply everywhere else. Cap each request at 1,000 rows, measure serialized request size in the frontend with `TextEncoder`, and process database upserts in internal chunks of 100. This is within Vercel's default function request/response limit of 4.5 MB, and keeps the PDF self-contained in the browser. Test deployed limits with the production build. [Vercel limits](https://vercel.com/docs/functions/limitations)
- Implement per-user preview and confirmation rate limits using the existing MongoDB-backed limiter and `res.locals.userId` key generator after `validateToken`. Initial limits are 30 previews and 10 confirmations/retries per 15 minutes. Debounce preview updates to avoid needless requests. Constrain simultaneous saves for the same account using the durable import lease in section 6.

Return user-readable errors using the existing `Message` convention, with structured per-row details for the preview. Use `400` for invalid input, `401` for an expired session, `409` for a conflicting request ID or newly conflicting duplicates, `413` for oversized input, and `429` for rate limits. Recheck all validation and duplicate decisions during confirmation, since the database may change between preview and saving.

## 6. Duplicate detection and reliable bulk saving

Two legitimate payments can have identical dates, amounts, and descriptions. A simple unique index on those three fields could silently discard valid transactions.

### Duplicate policy

1. **Exact source row.** Compute `importKey = SHA256(JSON.stringify([statementHash, sourceRowId]))` on the server. Scope uniqueness by authenticated user ID and immutable original bank/account ID (`importBankId`). When the same PDF is imported again, skip previously saved source rows. The key stays the same when the user edits amount, description, date, or bank assignment later, or selects a different subset of the same file.
2. **Potential overlap.** Query existing transactions owned by the current user that belong to the selected account (their current bank or original import bank) using indexed date ranges. For each candidate, match equal calendar date, positive numeric amount in paise, and direction, plus either equal normalized description or the same nonempty normalized reference. Normalize matching text with Unicode normalization, case folding, whitespace trimming and collapsing. Preserve its display text. Perform queries in batches and compare text in memory or using indexed normalized fields if measuring performance shows a need. Return the matched existing records, `matchCount`, and `matchHash`, scoped to the user. A different fingerprint or changed parser version can still trigger this overlap check. A user can keep both when they represent separate real payments.
3. **Stable bank reference.** A bank-specific adapter may establish a sufficiently distinctive identifier across different statement downloads. Treat matching reference numbers as possible overlaps in v1. Promote a reference to stronger deduplication in a later version only after its uniqueness and account scope have been verified.

Compare distinct source rows within the same statement normally. Require unique source row IDs, but preserve identical-looking rows with distinct source positions, as shown by the two Fuel purchase transactions in section 3. During a retry, exclude successful rows belonging to that same import from heuristic duplicate candidates, since they were selected together. Exact source-key checks still apply.

Treat browser-supplied fingerprints and source IDs as import metadata. They provide repeat-import protection, while authentication and backend validation establish which records the user can create.

### Data model and import history

Add optional, server-managed metadata fields in `backend/Models/Amount.ts`. Keep the current transaction document structure so existing queries, aggregation, editing, deletion, and financial metrics work normally. The original import bank must be immutable even when the user later edits the ordinary `bankId` field.

| Field | Type | Behavior |
| --- | --- | --- |
| `importId` | Optional ObjectId | References the batch creating this record. |
| `importKey` | Optional string | Server-computed source-row hash, immutable on imported transactions. |
| `importBankId` | Optional ObjectId | Original saved bank/account used for the import, immutable. |
| `importReference` | Optional string | Bank reference if provided, at most 128 characters. |

Use this partial unique index (adapt schema syntax to the existing Mongoose model):

```ts
userAmount.index(
    { user: 1, importBankId: 1, importKey: 1 },
    {
        unique: true,
        partialFilterExpression: {
            importBankId: { $type: 'objectId' },
            importKey: { $type: 'string' },
        },
    },
);
```

The partial index constrains only imported records carrying the metadata. Existing transaction records and new manual transactions continue to work with their current fields. [MongoDB partial unique indexes](https://www.mongodb.com/docs/manual/core/index-partial/)

For example, this is the desired document shape for the first Fuel purchase row after import. IDs and the hash are synthetic placeholders.

```json
{
  "_id": "65a1b2c3d4e5f67890123462",
  "user": "65a1b2c3d4e5f67890123450",
  "amount": 450.5,
  "amountType": "Debit",
  "bankId": "65a1b2c3d4e5f67890123456",
  "bankName": "HDFC - account 1234",
  "description": "Fuel purchase",
  "date": "2026-12-02",
  "amountDateMonth": 12,
  "amountDateYear": 2026,
  "importId": "65a1b2c3d4e5f67890123457",
  "importBankId": "65a1b2c3d4e5f67890123456",
  "importKey": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
}
```

Mongoose will add normal timestamps. All financial properties must be derived from validated server-side values, matching the existing `amountFields()` logic. User-supplied import metadata must never be accepted by the existing single-transaction create/update endpoints. An edit to the ordinary amount, description, date, or bank must preserve the source identity.

### 6.1 Import history schema

Create `backend/Models/StatementImport.ts`. Use this model to persist an import job and the information needed to retry or recover it, keeping the selected normalized transaction data only as long as necessary for an unfinished import.

| Field | Type and purpose |
| --- | --- |
| `_id`, `user`, `bankId` | ObjectIds. Bind the import to the authenticated user and original saved account. |
| `bankName` | Server-derived snapshot of the chosen bank name. |
| `requestId` | Required UUID string. Client retry identity. |
| `requestDigest` | Required lowercase SHA-256 hex string. Digest of the canonical confirmed request, calculated by the server. |
| `statementHash` | Required 64-character lowercase hex string from the client. |
| `parserId`, `parserVersion`, `currency` | Supported parser metadata and `INR` currency. |
| `statementFrom`, `statementTo` | Optional ISO calendar dates. |
| `status` | `processing`, `partial`, or `completed`. |
| `rows` | Validated confirmed source rows with import keys, normalized values, and reviewed duplicate decisions. Required while the batch is unfinished. |
| `rowResults` | One record per submitted row, with source row ID, import key, status, transaction ID if known, original validated amount/type, and a safe reason code for unresolved rows. |
| `summary` | Server-calculated submitted, inserted, already imported, pending, failed, needs-review counts and added totals. Store the selected date range. |
| `processingToken` | Random current processing lease token. Never return this token to the client. |
| `createdAt`, `updatedAt`, `completedAt` | Timestamps. |

Create a unique index on `{ user: 1, requestId: 1 }` and a history index on `{ user: 1, createdAt: -1, _id: -1 }`. Calculate `requestDigest` by canonicalizing the validated envelope and row data with a fixed property order, trimming normalized strings, representing amounts in integer paise, and sorting rows by source row ID. Include the duplicate acknowledgment values. The same semantic request must produce the same digest. A request ID reused with different bank, document, selection, amounts, or other confirmed fields must return a conflict.

Once a job is completed, remove the redundant stored request rows if they are no longer needed. Retain the source identities, request digest, row results, historical amounts, and summary for later history and repeat-request recovery. A retry for a completed request returns those recorded results even if an ordinary transaction was subsequently edited or deleted. This avoids silently recreating transactions that the user intentionally removed.

### 6.2 Concurrency and safe bulk save algorithm

Use a resumable batch implementation that works with the existing standalone MongoDB integration environment. This is the v1 persistence contract. The import must display partial results accurately if a database write or connection fails. Multi-document atomicity across an import history document and every transaction would require a MongoDB replica-set or sharded deployment and a corresponding change to the integration setup. [MongoDB transaction availability](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/)

Create `Models/StatementImportLock.ts` to serialize active import processing per authenticated user and saved bank. Its `_id` is a deterministic user-and-bank key; store `user`, `bankId`, `importId`, a random processing token, and `expiresAt` with a TTL index. Acquire the lock atomically using an upsert that matches an expired lease or inserts a fresh lock. A duplicate-key error indicates an active import; return `409 IMPORT_IN_PROGRESS` with the same-user import ID where available. A two-minute renewable lease is the starting setting. Refresh it during processing, check ownership before each database chunk, and release it only by matching its random token. When a process exits unexpectedly, another request can resume after expiration. This lock complements the unique import-key index and is separate from the fifteen-minute API rate limit.

Confirmation workflow to implement in `Service/StatementImport.ts`:

1. Authenticate with `validateToken`, validate the envelope and every selected row, resolve the owned bank, compute canonical source keys and request digest, and validate duplicate acknowledgments. Reject invalid selected rows before storing or writing the import.
2. Look up `{ user, requestId }` in the history collection. If a record exists, compare its digest. A mismatch returns `409 IMPORT_REQUEST_CONFLICT`. If completed, return its saved result. If processing, return `202` with its ID and current state. If partial, return its current result and recovery action. This lookup occurs before creating a new batch.
3. For a new request, allocate the import ID, acquire the bank processing lock, and recheck duplicate candidates under that lock. If an unacknowledged or changed match appears, release the lock and return `409 IMPORT_PREVIEW_STALE` with affected rows. Exact existing import keys may be marked `already_imported` and skipped. Initial validation and stale-preview errors must leave the transaction collection untouched.
4. Insert a `StatementImport` document containing the validated confirmed selection, request digest, processing token, and per-row outcomes initially marked `pending` or `already_imported`. The unique request-ID index protects against simultaneous creation. In case of a race, read the existing job and follow step 2.
5. Process remaining pending rows in chunks of up to 100. Use the shared transaction field mapper, resolve the original bank label, set authenticated owner ID, and attach the immutable import metadata. Validate mapped records explicitly before writing. In `userAmountModel.bulkWrite`, create an `updateOne` upsert per row, matching `{ user, importBankId, importKey }` and using `$setOnInsert` for all transaction fields. Disable automatic update timestamps for this operation and assign creation/update timestamps only on insert, so a matched record stays unmodified.
6. Use unordered bulk writes to allow independent valid operations to complete if one row encounters a database error. For duplicate-key or ambiguous connection errors, re-query the exact scoped import keys and use the stored `importId` to identify records created by this batch. A record with this `importId` counts as inserted by the job; an equivalent record created by another import counts as already imported. Rows that are still absent remain retryable or receive a safe failure reason. [MongoDB bulk write behavior](https://www.mongodb.com/docs/manual/core/bulk-write-operations/)
7. Persist recovered row outcomes and processing progress after each chunk. Protect job updates by matching the active processing token to prevent an expired worker from overwriting a newer attempt. Calculate summary counts and added totals from recorded results using integer paise. Do not infer success just because a bulk-write call returned without a thrown exception. Verify the matching records.
8. When all selected rows are either inserted or already imported, set `completed` and persist the final result and completion timestamp. Otherwise save `partial`, including pending, failed, or needs-review rows. Release the matching lease when done. Return the result and make it accessible through history. If the database is temporarily unavailable after writes, the client can recover the result by its request ID or import history.
9. On retry, reacquire the bank lock, renew the processing token, and reconcile the original job's pending and failed rows against existing exact import keys first. Preserve all terminal row outcomes. Recheck probable duplicates for remaining rows, excluding successes from this import. If a new unreviewed match exists, mark the affected row `needs_review`; the user can open that row in a review screen and submit a new confirmation with its original document fingerprint and source row ID. Retry only absent eligible rows via the same upsert process.
10. An interrupted processing job with no valid lease must appear as an interrupted/partial result with a retry option in history or status retrieval. Recover it through step 9. Avoid reporting any pending row as successfully imported until the exact scoped record is confirmed. A user-triggered retry is an explicit request to finish unresolved rows; previously recorded successes must never be written again.

Example partial result after a connection/write failure:

```json
{
  "Message": "Some transactions could not be saved. Retry unfinished rows.",
  "importId": "65a1b2c3d4e5f67890123457",
  "status": "partial",
  "summary": {
    "submitted": 100,
    "inserted": 96,
    "alreadyImported": 2,
    "pending": 0,
    "failed": 2,
    "needsReview": 0,
    "incomeAdded": 12000,
    "expensesAdded": 4570,
    "netAdded": 7430
  },
  "retryable": true
}
```

After retrying the two missing rows, the same import should report a completed result with 98 inserted and 2 already imported. The number of new records remains 98 even if the confirmation or retry is submitted multiple times. The full real response includes all per-row results as defined in section 5.2.

## 7. Privacy and resource handling

- Accept PDFs through a local file picker. Check file signatures, file size, and page count. Begin with reasonable configurable limits, such as 10 MB and 100 pages, and surface a usable error for oversized files.
- Use an up-to-date PDF.js release and a worker bundled with the application. Extract text and avoid executing PDF JavaScript, actions, forms, or embedded external links. Handle corrupt PDFs, wrong passwords, parser timeouts, and canceled imports.
- Keep the PDF password and raw file in browser memory for processing. Clear the password field and release PDF worker/file references on completion or cancellation. Avoid storing either in browser storage, MongoDB, logs, analytics, or external services.
- Keep full account numbers, unrelated statement metadata, and raw balance information out of uploaded payloads. Persist only the transaction data and import metadata required for reliable duplicate detection and recovery.
- Treat text extracted from the PDF as untrusted data. Render descriptions as text and apply the existing backend validation. Retain authenticated user ownership and Origin checks on every preview, confirmation, and result request.
- Use redacted or synthetic PDF fixtures in the repository. Keep production statement files and personal financial information outside source control.

## 8. Implementation sequence

### 8.1 Repository handoff and file checklist

Use these intended paths, adapting small naming details only when required by existing project conventions. Every feature must work through the normal React route and Express endpoints. Keep the current single-transaction API and authentication behavior compatible with existing users.

| File | Implementation responsibility |
| --- | --- |
| `front-end/package.json` and `package-lock.json` | Add maintained `pdfjs-dist` dependency and lock its version. |
| `front-end/src/App.tsx` | Register authenticated `/dashboard/import` route and maintain session/theme behavior. |
| `front-end/src/Components/DataPrint.tsx` | Add Import statement action and support applying initial bank/date filters when returning from import. |
| `front-end/src/Components/AddAmount.tsx` | Reuse existing dashboard shell and bank creation/selection logic where necessary. |
| `front-end/src/Components/StatementImport.tsx` | Orchestrate Upload, Review, Confirmation, Result and Import history states. |
| `front-end/src/Components/StatementImport.css` | Responsive table/card layouts, progress, badges, dialogs, and both themes using existing CSS variables. |
| `front-end/src/Components/Types/StatementImport.ts` | Type definitions for parser output, preview, confirmation, history, and result contracts. |
| `front-end/src/Service/PdfStatement.ts` | Local file validation, SHA-256 fingerprint, password handling, worker lifecycle, positioned extraction. |
| `front-end/src/Service/StatementParsers/HdfcStatement.ts` | First supported parser and matching fixture tests. |
| `front-end/src/Service/StatementParsers/index.ts` | Adapter registration and selection logic. |
| `front-end/src/Service/Service.ts` | Reuse `apiRequest` and `ApiError` for JSON endpoints and session expiration. Handle request body limits and import status recoveries. |
| `front-end/vercel.json` | Confirm production CSP permits the same-origin worker and retains current protections. |
| `backend/Validation/ValidateAddAmount.ts` | Export reusable row validation primitives while retaining existing API validation. |
| `backend/Validation/ValidateStatementImport.ts` | Implement strict envelope, candidate row, confirmation, status and retry validation. |
| `backend/Models/Amount.ts` | Add optional immutable import metadata and partial unique/index support. |
| `backend/Models/StatementImport.ts` | Durable scoped import history, idempotency record, row states, and results. |
| `backend/Models/StatementImportLock.ts` | Scoped processing lease, token and expiration index. |
| `backend/Service/TransactionFields.ts` | Share transaction database field mapping and owned bank resolution with manual transactions and import. |
| `backend/Service/StatementImport.ts` | Preview matching, canonical digests, processing leases, idempotent chunk writes, result reconciliation and recovery. |
| `backend/Controller/StatementImport.ts` | Translate validated requests to service calls and return the defined response/error contracts. |
| `backend/Controller/AddAmount.ts` | Use shared mapping/bank resolution consistently, preserve imported metadata during manual updates. |
| `backend/Routes/Route.ts` | Add protected preview, confirmation, list, status, and retry routes with rate limits. |
| `backend/index.ts` | Initialize new model indexes and apply route-specific 3 MiB JSON body limits. |
| `backend/test/security.test.cjs` | Verify request validation, authorization, protected routes, duplicate and error behavior. |
| `backend/test/mongo.integration.cjs` | Verify real isolated MongoDB bulk writes, retry consistency, imported totals, account ownership and coexistence with manual entries. |
| `front-end/src/App.test.tsx` | Regress UI state, validation, selection, confirmation and dashboard navigation. Add focused parser/component tests in suitable test files. |
| `README.md` | Add the supported statement formats, import route/API documentation, limits, and how to run import tests. |

For the frontend route, use URL query parameters such as `/dashboard?bankId=<saved-bank-id>&from=2026-12-01&to=2026-12-05` on `View transactions`. Initialize both applied and draft dashboard filters from validated parameters and preserve their normal Apply/Reset behavior. Ignore invalid parameters gracefully. If a statement range is absent, use the validated selected date range. If the dashboard is opened normally, continue using its existing default monthly view.

### Phase A — Sample analysis and extraction

- [ ] Obtain representative redacted or synthetic protected and unprotected statements from the first supported bank.
- [ ] Confirm transaction columns, date format, currency, reference format, multi-page structure, and balance reconciliation rules.
- [ ] Implement local PDF unlocking, extraction, and the first bank parser, with understandable error messages and cancellation.
- [ ] Create a responsive review table with editable rows, warnings, a selected-row summary, and bank/account selection.
- [ ] Compare parser output and reconciliation against the six-row golden scenario exactly. Provide documented synthetic protected/unprotected fixtures and their expected row JSON.

### Phase B — Backend preview and import

- [ ] Define the import request/response types and shared validation rules.
- [ ] Refactor existing transaction mapping and bank ownership checks for reuse.
- [ ] Implement protected preview and confirmation routes with bounded request sizes and rate limits.
- [ ] Add import history, scoped indexes, row identity, duplicate checks, and idempotent saves.
- [ ] Connect the review table to backend warnings and confirmation, then refresh the existing transaction list and financial summary.
- [ ] Implement partial-result recovery and import status retrieval.
- [ ] Verify the confirmed four-row sample produces the exact documents, response counts, filtered totals, and repeat-import behavior described in sections 3, 5, and 6.

### Phase C — QA and additional bank support

- [ ] Add fixture-based parser tests and backend unit/integration tests.
- [ ] Test the full flow using Playwright and an isolated MongoDB database.
- [ ] Verify mobile and desktop layouts in dark and light modes.
- [ ] Test the deployed frontend worker loading and authenticated import payload/response limits. Confirm reliable retry behavior under write errors and network timeouts.
- [ ] After first-bank accuracy is verified, expand the parser registry using samples of additional statement formats. Evaluate local OCR for image-only statements as a separate enhancement.

## 9. Acceptance criteria and QA scenarios

| Scenario | Expected result |
| --- | --- |
| Protected PDF with correct or incorrect password | Correct password opens the statement; wrong password offers a retry. |
| Unprotected, corrupt, unsupported, or scanned PDF | Supported text PDFs parse; unsupported files produce clear guidance. |
| Multi-page statement with 100+ transactions | All recognizable transactions appear in the preview, in statement order, with accurate dates, types, amounts, and descriptions. |
| Opening balance, footer totals, repeated headers, multiline description | Non-transaction rows are excluded and actual transactions are preserved. |
| Reconciliation or parsing discrepancy | Visible warning and user review before saving. |
| Invalid date, zero/negative amount, excessive precision, or missing bank/account | Affected rows are flagged and excluded from an invalid confirmation. |
| Identical-looking legitimate transactions | Both can be kept after review. |
| Same PDF imported twice, including overlapping selections | Already saved source rows are skipped; newly selected rows remain importable. |
| Overlapping regenerated PDFs or manually entered matching records | Possible duplicates appear in the preview with an explicit choice. |
| Retry after timeout or concurrent confirmation | Unique records and consistent import results. |
| Partial database failure | Clear partial status and retry for unfinished rows with no duplicate insertion. |
| Another user's saved bank or import ID | Access rejected and no data disclosure. |
| User cancels before confirmation | The transaction database remains untouched. |
| Successful import, then edit/delete/filter the imported records | Existing dashboard behavior and totals update correctly. |
| Password or PDF retention checks | Local processing keeps the source document and password out of API traffic, persistent storage, and application logs. |

Use `backend/test/security.test.cjs` and `backend/test/mongo.integration.cjs` for server validation, ownership, duplicate protection, retries, and financial total tests. Use frontend component tests and Playwright for file selection, wrong-password recovery, preview editing, confirmation, cancellation, and dashboard refresh.

### 9.1 Fixture creation and repeatable tests

Under an appropriate frontend test-fixture folder, create a reproducible fixture generator and an expected JSON file for the six-row synthetic statement. Generate a two-page PDF with positioned selectable text, using a test-only PDF generator, with the exact transaction and balance values in section 3. Retain the unprotected fixture and create an AES-256 fixture with qpdf, using the following test-only passwords:

```powershell
qpdf --encrypt Statement-QA-123 FixtureOwner-QA-123 256 -- statement-synthetic.pdf statement-synthetic-protected.pdf
```

Use qpdf only for synthetic fixture creation. Production extraction uses the bundled PDF.js worker. [qpdf encryption command documentation](https://qpdf.readthedocs.io/en/stable/cli.html)

Add the following independent fixtures and scenarios.

| Fixture or test scenario | Exact expected output |
| --- | --- |
| Six-row synthetic fixture, protected and unprotected versions | Each extracts the exact six rows in section 3 and reconciles to ₹13,000.00 closing balance. A different file encryption may change the document hash and must trigger probable overlap matching if both versions are imported. |
| Protected fixture, wrong password and then `Statement-QA-123` | First attempt shows the password error without saving data; second extracts six rows. |
| 100-transaction synthetic multi-page fixture with 50 credit records of ₹100 and 50 debit records of ₹20 | Opening balance ₹10,000.00, deposits ₹5,000.00, withdrawals ₹1,000.00, net ₹4,000.00, closing balance ₹14,000.00. Importing into an empty saved account inserts exactly 100 documents, displays income ₹5,000.00 and expenses ₹1,000.00, and supports dashboard pagination. Exact replay inserts zero additional documents. |
| Two identical Fuel purchase lines in the six-row fixture | The two source IDs are distinct and both amounts remain ₹450.50. |
| Two copies of the same PDF bytes under different file names | Identical statement hash and exact duplicate protection. |
| Regenerated overlapping PDF, same transaction values and reference with a different file hash | Possible duplicate warnings and explicit Keep both or exclude choice. |
| Invalid amount 0, amount 12.345, impossible calendar date, and an ambiguous line with both deposit and withdrawal | Affected row marked invalid or unreadable, with no invalid database entry. |
| Missing currency and a foreign-currency PDF | Missing currency requires explicit INR confirmation; foreign-currency import is blocked with a clear message. |
| PDF with no usable selectable text or a truncated/corrupt file | Unsupported-format or file-read error; no transactions created. |
| Fixture missing one debit row but retaining the original footer totals | Reconciliation reports the exact missing amount and requires review; no automatic confirmation. |
| Preview row edited from ₹450.50 to ₹451.50 | Preview and selected totals change by ₹1.00, exact source row ID remains unchanged, and the server re-evaluates duplicates. |
| User submits a bank ID, import ID, or matched transaction ID belonging to another user | Ownership-scoped error or no exposed match; no write for the other user. |
| User sends PDF/password/user ID in JSON, unknown parser value, invalid hash, or insufficient source row ID | Backend rejects malformed/unknown data, and logs contain no sensitive request data. |
| Same request ID submitted twice with same rows | Same import ID and saved outcome; second POST adds zero duplicate documents. |
| Same request ID submitted with changed amount or selected rows | HTTP 409 `IMPORT_REQUEST_CONFLICT`; original import remains intact. |
| Two simultaneous confirmations of the same file | One processing lock or existing result; at most one document per scoped source key. |
| A new probable duplicate is added after preview | Confirmation returns 409 `IMPORT_PREVIEW_STALE` before writing; the user reviews the new match. |
| Simulated database failure after the first chunk of a large import | Partial outcome from durable results; status/retry restores only unfinished rows. The final count equals the selected valid rows minus exact prior imports. |
| Connection failure after commit, followed by the same request ID | Recorded result returns successfully. No duplicate creation. |
| Browser closed while an import is in progress | On returning, import history opens the current result; a stale processing lease expires and unfinished rows can be safely resumed. |
| Editing the original bank of an imported transaction | Its immutable original import bank/key still prevents a duplicate from importing the same PDF into the original bank. |
| Deleting a completed imported transaction and repeating the completed request | Returns historical result and does not resurrect the deleted transaction. |
| API payload beyond 3 MiB, 1,001 selected rows, PDF beyond 10 MiB or 100 pages | Appropriate limit message while manual entry and other existing API limits remain functional. |
| User clicks Cancel at confirmation or closes preview | Zero rows inserted; selected data discarded only after the confirmed discard action. |

### 9.2 Browser end-to-end acceptance script

Run a real local API against an isolated test database with the actual frontend, using a synthetic authenticated account. Seed the golden scenario's one manual charge. Execute these user actions in order and assert the exact values in section 3.

1. Sign in, click `Import statement`, select the saved HDFC account, and select the protected synthetic fixture.
2. Enter an incorrect password and verify the inline error. Correct the password; wait for the Review stage and assert six rows, with five Ready and one Possible duplicate. Verify matching statement totals.
3. Edit a ready row and confirm the source ID and selected total behavior. Cancel the edit or restore the original amount for the golden expected values. Filter by Possible duplicates, inspect the manual charge match, and leave it excluded. Clear the filter and deselect Refund.
4. Open the confirmation dialog. Cancel and assert the database still contains only the seed transaction. Reopen and confirm the selected four rows. Assert the Result stage, then View transactions and check five account transactions, income ₹3,700.00, expense ₹1,000.00, and balance ₹2,700.00.
5. Repeat the import with the identical PDF, select only Refund, and confirm. Assert exactly one newly saved transaction and the final six-record totals. Repeat once more and confirm the UI identifies the five exact imports and the one manual duplicate, with no new records selected by default.
6. Navigate to import history, open the previously completed batch, reload the page, and verify the same counts. Test the retry and partial-result paths using a fault-injected database write or connection interruption in the isolated environment.
7. Edit an imported transaction using the existing transaction editor, press Enter, and verify the form clears without phantom errors. Cancel and then confirm deletion of a disposable imported test record. Verify bank/date/type/search filters and dashboard summary reflect the changes.
8. Repeat the upload/review/result layout checks at desktop, 768px, 390px and 320px viewport sizes, in dark and light themes. Confirm no page overflow, usable selection/edit controls, accessible status text, and correct keyboard focus in the confirmation dialog.
9. Verify requests with a synthetic browser/network inspector. The PDF bytes, PDF password, full account number, and raw statement text must be absent from all API requests, history responses, browser storage, and application logs. Test login expiration during preview and recovery through import history after confirmation.

### 9.3 Completion checklist for the implementation owner

- [ ] All three workflow stages, account selection, parser, preview, selection, edits, confirmation, result, and import recovery work using the normal authenticated browser route.
- [ ] The golden fixture yields the precise recognition, selected totals, persistence results, dashboard counts, duplicate outcomes, and repeat-import behavior specified above.
- [ ] The 100-transaction fixture imports all 100 records with correct results; tests cover partial failure, retries, concurrent confirmation, authorization and input limits.
- [ ] The current application regression suites still pass, including registration, login, email change, bank management, manual entry, filters, pagination, and deletion confirmation.
- [ ] Both applications build successfully with the locally bundled PDF worker and actual production CSP; preview and save requests succeed within deployed limits.
- [ ] API routes, payload constraints, supported statement formats, fixture generation instructions, and any remaining unsupported layouts are documented in the project README. The final implementation includes test evidence and representative screenshots of the upload, review, confirmation, success, and partial-result screens.

Run the existing project commands in their respective directories before declaring completion:

```powershell
# backend
npm.cmd run build
npm.cmd test
npm.cmd run test:integration

# front-end
npm.cmd run build
npm.cmd test
```

In addition, execute the browser end-to-end acceptance script above. Use temporary MongoDB data and synthetic statements for all automated tests. Compare extracted totals against independently calculated expected statement totals and verify real redacted format samples for each bank offered in the UI.
