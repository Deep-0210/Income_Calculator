# Income Calculator

The application uses a React frontend and an Express/MongoDB backend. Use Node.js 22.13 or newer in the Node.js 22 line, or Node.js 24 or newer.

## Local development

1. In `backend`, install dependencies with `npm ci` and copy `.env.example` to `.env` if one does not already exist. Configure the MongoDB URL and a random JWT secret of at least 32 bytes. The application uses the `incomeManagement` database.
2. In `front-end`, install dependencies with `npm ci`. Copy `.env.example` to `.env` and configure the API URL if needed. The existing `REACT_APP_API` variable is supported too.
3. Run `npm run dev` in `backend` and `npm start` in `front-end`. The API and frontend default to ports 3010 and 3004 respectively. Use the same hostname (for example, localhost) for both URLs so session cookies work.

Registration email can use Gmail with `Mail_Email` (Gmail address), `Mail_Secret` (Google App Password), and `Mail_Subject` (verification email subject). Alternatively, configure `SMTP_URL` and `EMAIL_FROM` for an authenticated SMTP server with TLS (for example, `smtps://username:encoded-password@your-mail-server:465`). A configured `SMTP_URL` takes precedence. Registration codes expire after ten minutes and can be requested again after one minute. Existing users can sign in without SMTP configuration.

## API routes

The application API uses the `/api/v1` prefix. Set the frontend API base URL to the backend origin, such as `http://localhost:3010`.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Service and database health |
| `POST` | `/api/v1/auth/registrations` | Request a registration code |
| `POST` | `/api/v1/auth/registrations/resend` | Request another code for an active registration challenge |
| `POST` | `/api/v1/auth/registrations/verify` | Verify the code and create an account |
| `POST` | `/api/v1/auth/session` | Sign in |
| `GET` | `/api/v1/auth/session` | Read the authenticated session |
| `DELETE` | `/api/v1/auth/session` | Sign out |
| `PUT` | `/api/v1/users/me` | Update the signed-in user's display name |
| `POST` | `/api/v1/users/me/email-change` | Reauthenticate and request verification codes at both email addresses |
| `POST` | `/api/v1/users/me/email-change/verify` | Verify both codes and update the login email |
| `GET` | `/api/v1/banks` | List the signed-in user's saved banks |
| `POST` | `/api/v1/banks` | Add a bank name |
| `GET` | `/api/v1/banks/:id/mappings` | List saved structural column mappings for a bank |
| `POST` | `/api/v1/banks/:id/mappings` | Save a reusable structural column mapping for a bank |
| `PUT` | `/api/v1/banks/:id/mappings/:mappingId` | Replace a saved structural column mapping |
| `DELETE` | `/api/v1/banks/:id/mappings/:mappingId` | Delete a saved structural column mapping |
| `GET` | `/api/v1/transactions?page=1&limit=10&month=1&year=2026` | List and summarize monthly transactions |
| `POST` | `/api/v1/transactions` | Create a transaction |
| `POST` | `/api/v1/transactions/imports/preview` | Validate candidate rows and check for duplicates |
| `POST` | `/api/v1/transactions/imports` | Save confirmed rows with a UUID request ID |
| `GET` | `/api/v1/transactions/imports` | List recent imports |
| `GET` | `/api/v1/transactions/imports/:importId` | Get the status and row outcomes for an import |
| `POST` | `/api/v1/transactions/imports/:importId/retry` | Retry unfinished rows from a confirmed import |
| `PUT` | `/api/v1/transactions/:id` | Update a transaction |
| `DELETE` | `/api/v1/transactions/:id` | Delete a transaction |
| `GET` | `/api/v1/admin/logs` | Administrator-only logs |

Deploy the updated frontend and backend together because the API paths and transaction query parameters have changed. The frontend pages are `/`, `/sign-up`, `/verify-email`, and `/dashboard`; the previous verification and dashboard URLs redirect to their new paths.

New registrations include a full name. Existing users can edit their profile from the dashboard. Email changes require matching `email` and `confirmEmail` fields, the current password, and separate six-digit verification codes delivered to the current and new addresses. Codes expire after ten minutes, can be requested again after one minute, and are bound to the originating session. A successful email change rotates the session and invalidates prior sessions. Add a bank using `POST /api/v1/banks` with a `name` and optional `currency` (defaults to `INR`), then select the returned `_id` as `bankId` when creating or editing a transaction. Omit the bank or use `null` to create an unassigned transaction with an explicit or default `INR` currency; `null` explicitly clears a bank on edit. Transactions and statement imports validate amounts in exact integer minor units matching the bank or selected currency, and financial summaries group balances separately per currency.

Transaction filters support a monthly period (`month`, `year`), a custom inclusive date range (`from`, `to` in `YYYY-MM-DD` format), or `period=all`. Combine the period with optional `bankId` (a saved bank ID or `none`), `currency` (e.g. `INR`, `USD`, `EUR`, `JPY`), `amountType` (`Debit` or `Credit`), and `search` (description text). For example, `/api/v1/transactions?page=1&limit=10&from=2026-01-01&to=2026-01-31&amountType=Debit`. Pagination and period totals apply to all matching transactions; lifetime totals are grouped per currency.

To audit, batch-backfill, or roll back legacy INR records missing explicit `currency` / `amountMinor` fields, build `backend` and run `node dist/scripts/migrate-currency.js audit`, `migrate INR`, or `rollback`.

## Bank statement import

Open **Transactions → Import statement** on the dashboard, select a saved bank account, and choose a statement PDF matching that account's currency. Enter the PDF password if prompted. Review the extracted rows, correct or exclude exceptions, then confirm the selected transactions. Import history provides results and lets you retry unfinished writes.

The importer accepts scanned, text-based, and mixed PDFs matching the selected bank account's currency (with English Tesseract OCR on scanned pages), including password-protected statements. It recognizes HDFC-style and multi-line INR savings statements as well as international regional date/number conventions (separate debit/credit, signed amounts, `DR`/`CR` indicators, `1,234.56` and European `1.234,56`, and 0/2/3-decimal currencies such as `JPY`, `INR`, `USD`, `EUR`, `GBP`, and `KWD`). Use **Match statement columns** when the layout or date order is ambiguous, then choose **Save mapping for this bank** after a completed import to reuse structural column settings on future statements (reopening column matching when a layout diverges). The tested synthetic fixture matrix is recorded in `front-end/test/fixtures/coverage-manifest.json`.

Scanned pages use the English Tesseract model in the browser. PDF bytes, the password, page images, and raw recognition output stay on the device. The app loads the OCR engine and model from its own origin when a scan needs recognition. Text-only statements use the PDF text layer. The import API receives normalized transaction fields and source identifiers.

Use **Statement pages** to inspect scan results, retry at a higher resolution, rotate a sideways scan, or explicitly exclude an unreadable page. Check the scanned dates, amounts, and directions before saving. The importer verifies running balances where available and asks you to review discrepancies. Recognition quality depends on the scan and layout. A clearer or text-based copy can help with faint scans and unfamiliar layouts.

To recover a missing transaction, open its source page, choose **Add missing transaction**, and mark the date on the line. Enter the transaction and, if available, the running balance printed after it. The row joins the same validation and duplicate review as extracted rows. For a page that needs review, mark it checked after recovering its missing transactions. The importer checks the updated running balances and totals before confirmation.

When a page contains the wrong table or its columns cannot be matched, choose **Statement pages → Mark table area**. Select two corners, choose the printed header row or numbered columns, and match the transaction fields. Applying the mapping replaces the extracted rows on that page. Mark additional pages individually, or choose **Use automatic extraction** to restore a page. The marked areas and headers stay in the browser.

An identical PDF for the same saved account skips source rows already imported. Possible matches require review. Requests support up to 1,000 rows and 3 MiB of JSON per preview or confirmation. The local reader accepts one file up to 10 MiB and 100 pages.

The synthetic fixtures live in `front-end/test/fixtures`. Run `node front-end/test/fixtures/generate-statements.mjs` to regenerate the text fixtures. On Windows, run `node front-end/test/fixtures/generate-scanned-statements.mjs` to regenerate the mixed, rotated, unreadable, and image-only fixtures. Both scripts use qpdf on PATH (or `STATEMENT_QPDF`) for password-protected variants. The protected fixture password is `Statement-QA-123`. Run the frontend tests for parsing and scan overlap, and the backend integration suite for scoped idempotency, nearby source matches, totals, concurrent requests, and recovery from a partial write.

## Production

- Set `JWT_ENCRYPT` to a securely generated secret in your deployment environment and use a MongoDB connection with appropriate access controls and TLS. Sessions expire after one hour and are revoked at logout. Clients must use the HttpOnly session cookie, and state-changing API requests must include an allowed Origin. Legacy local-storage tokens are invalidated.
- Set `FRONTEND_ORIGINS` to the exact HTTPS frontend origins, and set `VITE_API_BASE_URL` to the HTTPS API URL. Host the frontend and API on the same site where possible to allow the default `SameSite=Lax` session cookie. For an explicitly cross-site HTTPS deployment, set `SESSION_COOKIE_SAME_SITE=none`; browser third-party-cookie restrictions can affect this deployment model.
- Set `TRUST_PROXY_HOPS` only to the number of trusted reverse proxies in front of the API (Vercel defaults to one). Set `ADMIN_EMAIL` only if `/api/v1/admin/logs` is needed.
- On startup, the backend creates a case-insensitive unique email index and expiration indexes. Resolve any pre-existing duplicate email records before starting the updated application. Older pending registration codes must be requested again. New passwords require at least 8 characters with uppercase and lowercase letters, a number and a special character, within bcrypt's 72-byte limit. Passwords cannot contain the user's name or email username (case-insensitive matching of fragments of at least three characters). Existing cost-10 bcrypt passwords are supported.
- The frontend Vercel configuration sets SPA routing and security headers. For another static host, configure the equivalent routing and headers.

## Verification

Run `npm run build` and `npm test` in both directories. The backend tests mock MongoDB access and do not write to the configured database or send email.

To run the optional integration test against a fresh temporary local MongoDB instance, install `mongod` and run `npm run test:integration` in `backend`. SMTP delivery is stubbed in this test.
