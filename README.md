# Safe Hands Plumbing Services — Web System

Full-stack plumbing service management platform: online booking, assessment forms with
auto-generated cost estimates, plumber selection, operator dispatch, real-time job tracking,
hardware/inventory management, and financial reporting — with seven role-based accounts
(Customer, Admin, Plumber, Operator, Super Admin, Cashier, Stock Clerk).

## Tech Stack
- **Frontend:** React + Vite, React Router, Axios, Socket.io-client
- **Backend:** Node.js + Express, Socket.io, JWT auth (access + refresh tokens)
- **Database:** PostgreSQL + Prisma ORM
- **Dev tools:** VS Code, Docker (optional, for local Postgres)

## Project Structure
```
safe-hands-plumbing/
├── src/              Express API (routes, controllers, services, jobs, utils)
├── prisma/           Prisma schema + migrations
├── frontend/         React (Vite) client
└── docker-compose.yml  Local PostgreSQL container
```
The backend lives at the repo root (not in a `backend/` subfolder) — `package.json`,
`src/`, and `prisma/` are siblings of `frontend/`. A stale duplicate still exists under
`backend/`; do not deploy or seed from that folder. Use the repository-root files.

## 1. Database Setup

Option A — Docker (recommended, fastest):
```bash
docker compose up -d
```
This starts PostgreSQL on `localhost:5432` with database `safe_hands_plumbing`.

Option B — Local PostgreSQL install: create a database named `safe_hands_plumbing` yourself
and update the connection string in `.env` (repo root).

## 2. Backend Setup
```bash
# from the repo root
cp .env.example .env
# edit .env: set DATABASE_URL, JWT secrets, company details, etc. — see LAUNCH_CHECKLIST.md
npm install
npx prisma generate
npx prisma migrate deploy   # applies both migrations in prisma/migrations/, in order
npm run seed                 # creates Super Admin account + starter categories/inventory
npm run dev                  # starts API on http://localhost:5000
```
Seven migrations currently ship in `prisma/migrations/`. Check your target database with
`npx prisma migrate status`; deploy reviewed migrations with `npx prisma migrate deploy`.
Never use `migrate dev` against production.

**Local-only Super Admin login (created by the seed script outside production):**
- Email: `owner@safehandsplumbing.com`
- Password: `ChangeMe123!`
In production, set `SEED_SUPERADMIN_PASSWORD` to a unique password of at least 16 characters
before running the root seed. The seed rotates the Super Admin password and never prints it.
Local QA accounts are disabled by default; set `SEED_TEST_ACCOUNTS=true` only for local testing.

## 3. Frontend Setup
```bash
cd frontend
cp .env.example .env
npm install
npm run dev          # starts client on http://localhost:5173
```

## 4. Creating Staff Accounts (Admin, Operator, Plumber)
Only the Super Admin can create these. After logging in as Super Admin, call:
```
POST /api/auth/staff
Authorization: Bearer <super_admin_access_token>
{
  "email": "operator@safehandsplumbing.com",
  "password": "SecurePass123!",
  "fullName": "Jane Operator",
  "role": "OPERATOR"   // or ADMIN, PLUMBER, SUPER_ADMIN
}
```
The Super Admin dashboard includes a staff-management screen.

## System Roles
| Role | Access |
|---|---|
| **Super Admin** | Full access: staff accounts, pricing, inventory, audit logs, all financials |
| **Admin** (shareholder/co-owner) | View-only dashboards: bookings, revenue, expenses, reports |
| **Operator** | Approves/rejects bookings, assigns plumbers, logs calls/texts, updates job status |
| **Plumber** | Views assigned jobs, updates status, requests materials from inventory |
| **Customer** | Books services, fills assessment form, reviews estimate, selects plumber, pays, reviews |

## Core Flow Implemented
1. Landing page (trust-building: services, reviews, how-it-works, contact)
2. Customer registration/login
3. Booking → Assessment Form → Auto-generated Cost Estimate → Customer Approval
4. Schedule + Location + optional Preferred Plumber selection (with ratings/performance stats)
5. **Deposit payment via PayMongo checkout** — required before the booking enters the operator queue
6. Operator reviews queue → Approve/Reject → Auto-notify assigned plumber
7. Real-time status updates (En Route → Arrived → In Progress → Completed) via Socket.io
8. Hardware/Inventory module: plumbers log materials used, stock auto-deducts, low-stock alerts
9. **Remaining balance settled at completion** — online via PayMongo or cash marked by
   operator/plumber; all transactions (revenue, material costs, expenses) logged to the
   Transactions table, with receipts emailed automatically for online payments
10. Financial reports: Admin (view-only) and Super Admin (full) dashboards
11. Post-job customer review/rating, which updates the plumber's public profile stats
12. Full audit log of critical actions (Super Admin only)

## Recently Added (this update)
- **Payment Gateway Integration (PayMongo):** customers now pay a deposit (30% of the
  low-end estimate by default, configurable via `DEPOSIT_PERCENTAGE`) through a hosted
  PayMongo Checkout Session (card, GCash, Maya, GrabPay) right after finalizing their
  schedule/address/plumber. A booking only enters the operator queue once the deposit is
  confirmed paid. When a job is marked `COMPLETED`, the system auto-generates a remaining
  balance transaction (base estimate minus deposit, plus any approved change orders), which
  the customer can settle online (`POST /api/payments/bookings/:id/balance-checkout`) or the
  operator/plumber can mark as paid in cash on-site (`POST /api/payments/bookings/:id/mark-cash`).
  A webhook (`POST /api/payments/webhook`, verified via PayMongo's signed payload) confirms
  online payments, flips the booking's `depositPaid`/`balancePaid` flags, notifies the customer
  in-app, and emails a receipt via Nodemailer (see below).
- **Email receipts:** `src/utils/email.js` wires Nodemailer (SMTP) to send a receipt
  email whenever a deposit or balance payment is confirmed via webhook. If SMTP isn't
  configured yet, it logs to the console instead of failing the payment flow.
- **Fixed booking flow bug:** booking creation now happens right after the assessment form
  (so the estimate can be generated), and a separate `PATCH /bookings/:id/finalize` endpoint
  captures the schedule, address, and plumber choice afterward. A booking only appears in the
  operator queue once it's been finalized with a real address and time window **and the
  deposit has been paid**.
- **Operator "Active Jobs" is now fully wired**: `GET /bookings/active` powers a real dropdown
  of in-progress jobs (no more manual booking-ID pasting) for call/text logging and status
  updates, and now also surfaces completed jobs with an unpaid balance so operators can
  follow up on payment.
- **Change Orders (extra work mid-job):** plumbers/operators can raise a change order from the
  job screen; customers see a pending-approval banner on "My Bookings" and can approve or decline,
  which auto-creates a transaction record on approval (bundled into the balance checkout above).
- **Photo uploads:** customers can attach photos/videos to the assessment form (multer-based
  local disk storage at `uploads/` (repo root), served at `/uploads/...`).
- **Staff management screen:** Super Admin can create Admin/Operator/Plumber/Super Admin accounts
  and enable/disable them directly from the dashboard (`/super-admin/staff`), using the
  `POST /api/auth/staff` and `/api/staff` endpoints.

## Payment Setup (PayMongo)
1. Create a PayMongo account and grab your test keys from **Dashboard → Developers → API Keys**.
2. Set `PAYMONGO_SECRET_KEY` and `PAYMONGO_PUBLIC_KEY` in `.env` (repo root).
3. Under **Dashboard → Developers → Webhooks**, create a webhook pointed at
   `https://your-api-domain.com/api/payments/webhook` listening for the
   `checkout_session.payment.paid` event, then copy its signing secret into
   `PAYMONGO_WEBHOOK_SECRET`.
4. For local testing, expose your backend with a tunnel (e.g. `ngrok http 5000`) and point the
   webhook at the tunnel URL, since PayMongo needs to reach your server directly.
5. (Optional) Adjust `DEPOSIT_PERCENTAGE` in `.env` to change the upfront deposit fraction —
   defaults to `0.3` (30%) with a ₱200 floor.
6. To receive receipt emails, also fill in the `SMTP_*` variables (see below).

## What to Build Next (Recommended Roadmap)
- Real SMS notifications (Twilio or Semaphore) — email receipts are wired via Nodemailer, but
  SMS for booking approvals, plumber-en-route alerts, and payment confirmations still needs
  `SMS_PROVIDER`/`SMS_API_KEY` hooked into `src/utils/notify.js`
- Swap local disk file storage (multer) for S3/Cloudinary before production — local storage
  doesn't survive redeploys on most hosts
- Live map tracking for "En Route" plumbers (Google Maps/Mapbox + geolocation from plumber's device)
- Plumber public profile editor UI (backend endpoint `PATCH /staff/plumber-profile/:userId`
  already supports bio, photo, specialties, availability — just needs a form)
- "Manage Pricing Rules" screen so Super Admin can tune the cost-estimate engine without code
  changes (this would also let the deposit % and estimate formula live in the DB instead of `.env`)
- Automated tests (Jest for backend, React Testing Library for frontend) — the payment flow
  (checkout creation, webhook signature verification, balance bundling) is a good first target
  given it's money-handling code
- Production deployment: Dockerize both services, use a managed Postgres (e.g. Supabase, RDS),
  and deploy behind HTTPS (e.g. Render, Railway, or a VPS with Nginx + Let's Encrypt) — note the
  webhook requires a publicly reachable HTTPS URL, so this becomes a hard requirement once you
  go live with payments

## Security Notes
- Passwords hashed with bcrypt (12 rounds)
- JWT access tokens (15 min) + refresh tokens (7 days)
- Role-based route protection on both frontend (route guards) and backend (middleware)
- Rate limiting on auth endpoints
- Helmet.js for HTTP security headers
- All secrets in `.env` (never committed — see `.gitignore`)
