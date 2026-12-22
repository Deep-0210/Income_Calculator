# Income Calculator

The application uses a React frontend and an Express/MongoDB backend. Node.js 22.12 or newer is required for the current toolchain.

## Local development

1. In `backend`, install dependencies with `npm ci` and copy `.env.example` to `.env` if one does not already exist. Configure the MongoDB URL and a random JWT secret of at least 32 bytes. The application uses the `incomeManagement` database.
2. In `front-end`, install dependencies with `npm ci`. Copy `.env.example` to `.env` and configure the API URL if needed. The existing `REACT_APP_API` variable is supported too.
3. Run `npm run dev` in `backend` and `npm start` in `front-end`. The API and frontend default to ports 3010 and 3004 respectively. Use the same hostname (for example, localhost) for both URLs so session cookies work.

Registration requires `SMTP_URL` and `EMAIL_FROM`. Use an authenticated SMTP server with TLS (for example, `smtps://username:encoded-password@your-mail-server:465`). Registration codes expire after ten minutes and can be requested again after one minute. Existing users can sign in without SMTP configuration.

## Production

- Set `JWT_ENCRYPT` to a securely generated secret in your deployment environment and use a MongoDB connection with appropriate access controls and TLS. Sessions expire after one hour and are revoked at logout. Clients must use the HttpOnly session cookie, and state-changing API requests must include an allowed Origin. Legacy local-storage tokens are invalidated.
- Set `FRONTEND_ORIGINS` to the exact HTTPS frontend origins, and set `VITE_API_BASE_URL` to the HTTPS API URL. Host the frontend and API on the same site where possible to allow the default `SameSite=Lax` session cookie. For an explicitly cross-site HTTPS deployment, set `SESSION_COOKIE_SAME_SITE=none`; browser third-party-cookie restrictions can affect this deployment model.
- Set `TRUST_PROXY_HOPS` only to the number of trusted reverse proxies in front of the API (Vercel defaults to one). Set `ADMIN_EMAIL` only if the legacy `/logs` endpoint is needed.
- On startup, the backend creates a case-insensitive unique email index and expiration indexes. Resolve any pre-existing duplicate email records before starting the updated application. Older pending registration codes must be requested again. New passwords require at least 15 characters and must fit within bcrypt's 72-byte limit. Existing cost-10 bcrypt passwords are supported.
- The frontend Vercel configuration sets SPA routing and security headers. For another static host, configure the equivalent routing and headers.

## Verification

Run `npm run build` and `npm test` in both directories. The backend tests mock MongoDB access and do not write to the configured database or send email.

To run the optional integration test against a fresh temporary local MongoDB instance, install `mongod` and run `npm run test:integration` in `backend`. SMTP delivery is stubbed in this test.
