# Safe Hands: how the work flows (Polomolok, South Cotabato)

```mermaid
flowchart LR
  A[Customer requests a service] --> B[Adds issue, address, time, optional photos]
  B --> C[Reviews estimate and pays deposit]
  C --> D{Dispatcher review}
  D -- decline --> X[Customer gets the reason]
  D -- assign --> E[Plumber assigned and customer gets PIN]
  E --> F[Plumber arrives and enters PIN]
  F --> G[Before photo, then repair]
  G -- extra work needed --> H[Photo and price sent to customer]
  H -- decline --> I[Stop extra work or choose inspection only]
  H -- approve --> G
  G --> J[Three proof photos and official payment]
  I --> J
  J --> K[Plumber completes job and customer gets receipt check]
  K --> L[24-hour verification, then payout]
```

| Role | Daily job | Accountable for | Reports to |
|---|---|---|---|
| Owner | Staff accounts, review results | Business, safety, compliance | — |
| Manager | Reports, refunds, complaints | Daily performance | Owner |
| Dispatcher | Approve and assign, follow up | No unanswered request | Manager |
| Plumber | On duty, job steps, extra-work approval | Safe, quality work | Dispatcher |
| Cashier | Record cash, reconcile daily | Money matches records | Manager |
| Stock Keeper | Stock in/out, reorder, count | Correct stock | Manager |

**Handover:** Dispatcher assigns → Plumber checks in and records work → Customer approves changes and payment → Plumber closes the job → Manager reviews flags and payout eligibility. Stock Keeper issues parts before the visit.

**Check daily:** urgent requests, jobs not moved for 2 hours, pending customer approvals, unverified payment references, open safety flags, payout holds, complaints, and low stock.

**Completion rule:** A job is not complete until the three proof photos are uploaded, every extra-work request has an answer, and the full official total is recorded. A customer transfer reference is not payment confirmation until staff verify it. Cash requires the customer's signature for the amount shown.

**Inspection-only refund:** If a customer declines repair after paying a deposit, compare the settled amount with the inspection fee. Issue any excess through the refund screen before the plumber closes the job. A cash refund must also be marked as handed over; the job stays open until the refund is recorded.

**Payout rule:** Keep earnings on hold while any safety flag is open. Resolving one flag must not release earnings if another flag for the same job is still open.

## Email confirmation and account access
1. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` in the backend environment. For Gmail, use an app password, not the normal account password.
2. Run `npm run check:env` from the repository root before testing signup. The check catches missing or example SMTP values; it cannot confirm that a provider accepts the credentials.
3. Create a test customer, confirm the link from the email, then book a service. Check spam/junk if the message is missing.
4. If sending fails, Account Settings reports that failure instead of claiming the link was sent. Fix the mail-provider credentials, then use **Resend the link**. Booking remains locked until a real confirmation link is used.

## Payments and field records
1. Configure at least one real company transfer method in the backend environment, or make sure the signed-cash workflow is staffed. The app hides unconfigured transfer methods and the API rejects attempts to submit them.
2. Set real prices and commission rates for each extra-work task in the owner’s Work Safety screen. A task with no positive price stays unavailable to plumbers.
3. Mount `UPLOAD_DIR` on persistent storage before production. The default `./uploads` folder is suitable only for local development; local files are not a multi-instance or backup strategy.
4. Use the owner’s Safety Alerts and Earnings screens to review flags, payment references, and payout holds. Keep a separate verified database and photo backup, and test restoring both before launch.

## Adding branches (planned, not yet built)
1. Add a `Branch` table and a `branchId` on staff, plumbers, bookings and inventory.
2. Route each booking to a branch by the customer's town or barangay.
3. Dispatchers and plumbers see only their branch; the owner sees all and can compare.
4. Pilot a second branch before adding more. Keep backups and a phone/paper fallback for outages.
