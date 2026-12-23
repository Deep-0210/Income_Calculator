# Income Calculator

The application uses a React frontend and an Express/MongoDB backend. Node.js 22.12 or newer is required for the current toolchain.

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
| `GET` | `/api/v1/transactions?page=1&limit=10&month=1&year=2026` | List and summarize monthly transactions |
| `POST` | `/api/v1/transactions` | Create a transaction |
| `PUT` | `/api/v1/transactions/:id` | Update a transaction |
| `DELETE` | `/api/v1/transactions/:id` | Delete a transaction |
| `GET` | `/api/v1/admin/logs` | Administrator-only logs |

Deploy the updated frontend and backend together because the API paths and transaction query parameters have changed. The frontend pages are `/`, `/sign-up`, `/verify-email`, and `/dashboard`; the previous verification and dashboard URLs redirect to their new paths.

New registrations include a full name. Existing users can edit their profile from the dashboard. Email changes require matching `email` and `confirmEmail` fields, the current password, and separate six-digit verification codes delivered to the current and new addresses. Codes expire after ten minutes, can be requested again after one minute, and are bound to the originating session. A successful email change rotates the session and invalidates prior sessions. Add a bank using `POST /api/v1/banks` with a `name`, then select the returned `_id` as `bankId` when creating or editing a transaction. Omit the bank or use `null` to create an unassigned transaction; `null` explicitly clears a bank on edit. Historical free-text bank names are automatically linked to each user's saved banks. Existing unassigned transactions remain accessible.

Transaction filters support a monthly period (`month`, `year`), a custom inclusive date range (`from`, `to` in `YYYY-MM-DD` format), or `period=all`. Combine the period with optional `bankId` (a saved bank ID or `none`), `amountType` (`Debit` or `Credit`), and `search` (description text). For example, `/api/v1/transactions?page=1&limit=10&from=2026-01-01&to=2026-01-31&amountType=Debit`. Pagination and period totals apply to all matching transactions; all-time totals retain the selected bank, type, and description filters across dates.

## Production

- Set `JWT_ENCRYPT` to a securely generated secret in your deployment environment and use a MongoDB connection with appropriate access controls and TLS. Sessions expire after one hour and are revoked at logout. Clients must use the HttpOnly session cookie, and state-changing API requests must include an allowed Origin. Legacy local-storage tokens are invalidated.
- Set `FRONTEND_ORIGINS` to the exact HTTPS frontend origins, and set `VITE_API_BASE_URL` to the HTTPS API URL. Host the frontend and API on the same site where possible to allow the default `SameSite=Lax` session cookie. For an explicitly cross-site HTTPS deployment, set `SESSION_COOKIE_SAME_SITE=none`; browser third-party-cookie restrictions can affect this deployment model.
- Set `TRUST_PROXY_HOPS` only to the number of trusted reverse proxies in front of the API (Vercel defaults to one). Set `ADMIN_EMAIL` only if `/api/v1/admin/logs` is needed.
- On startup, the backend creates a case-insensitive unique email index and expiration indexes. Resolve any pre-existing duplicate email records before starting the updated application. Older pending registration codes must be requested again. New passwords require at least 8 characters with uppercase and lowercase letters, a number and a special character, within bcrypt's 72-byte limit. Passwords cannot contain the user's name or email username (case-insensitive matching of fragments of at least three characters). Existing cost-10 bcrypt passwords are supported.
- The frontend Vercel configuration sets SPA routing and security headers. For another static host, configure the equivalent routing and headers.

## Verification

Run `npm run build` and `npm test` in both directories. The backend tests mock MongoDB access and do not write to the configured database or send email.

To run the optional integration test against a fresh temporary local MongoDB instance, install `mongod` and run `npm run test:integration` in `backend`. SMTP delivery is stubbed in this test.
