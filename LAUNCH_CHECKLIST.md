# Launch Checklist — Safe Hands Plumbing

Things that must be settled by a person before this goes live. The code is
ready; several of these are legal or commercial decisions that code can't make.

Grouped by what blocks what. **Red** items can create legal exposure if you
launch without them.

> **Engineering status (checked locally):** `npx prisma migrate status` reports
> the local database is up to date with seven migrations. This does not verify a
> production database. The repository-root `src/` is the active API; a stale
> duplicate still exists under `backend/` and must not be used for deployment.
> The root seed now requires a unique production bootstrap password, and local
> QA accounts are opt-in.

---

## 🔴 Financing (in-house instalments)

The instalment feature lets customers pay a large job over 3–12 months, with
Safe Hands carrying the receivable. That is *lending*, and it's the single
highest-risk thing in this build.

- [ ] **Confirm with a Philippine lawyer whether this brings you under SEC
      lending-company rules.** Financing your own services is treated
      differently from lending cash, but "we charge a service fee for deferred
      payment" is close enough to the line that you want a written opinion, not
      a forum post.
- [ ] **RA 3765 (Truth in Lending Act) disclosure.** If it applies, you must
      disclose the finance charge and effective rate in a prescribed format
      before the customer commits. The current UI shows the flat service fee and
      total repayable, which is honest but may not be the *required* wording.
- [ ] Decide the arrears policy. The code marks instalments `OVERDUE` and
      notifies the customer. It does **not** charge late fees, report to any
      bureau, or suspend service. If you want any of that, it needs building and
      disclosing upfront.
- [ ] Set the real numbers in `.env`: `INSTALLMENT_FEE_3/6/12`,
      `INSTALLMENT_MIN_AMOUNT`, `INSTALLMENT_MIN_DOWN_PCT`.

**Until this is resolved:** set `INSTALLMENT_MIN_AMOUNT` very high (e.g.
`99999999`) to make the feature unreachable, or remove the "Payment plan" button
in `frontend/src/pages/customer/MyBookings.jsx`. The rest of the app works fine
without it.

---

## 🔴 Receipts, invoices and the BIR

- [ ] **The PDFs this system generates are NOT official receipts.** In the
      Philippines, official receipts require BIR authority — either an Authority
      to Print (ATP) for pre-printed booklets, or a permit for a Computerised
      Accounting System / CRM-POS if you want to issue them electronically.
- [ ] Apply for the relevant BIR permit if you intend these to serve as official
      receipts, **or** keep issuing BIR-registered receipts separately and treat
      these PDFs as internal/courtesy documents only.
- [ ] Fill in `COMPANY_TIN`, `COMPANY_ADDRESS`, `COMPANY_NAME` in `.env`. They
      print on every document.
- [ ] Set `COMPANY_VAT_REGISTERED=true` **only** once you actually are. It
      changes how totals are broken down, and claiming VAT registration you
      don't have is a real problem.
- [ ] Have your accountant check the CSV export columns in
      `src/controllers/financeController.js` match what they actually want.

---

## 🔴 Data privacy (RA 10173)

- [ ] **Register with the National Privacy Commission** if required for your
      size. You're processing names, addresses, phone numbers, geolocation and
      payment references — that's well past trivial.
- [ ] Appoint a Data Protection Officer and put their contact in the Privacy
      Policy.
- [ ] Have a lawyer review `frontend/src/pages/PrivacyPolicy.jsx` and
      `TermsOfService.jsx`. They're reasonable drafts, not legal advice.
- [ ] Decide your data retention period and implement deletion. Nothing in the
      system currently purges old bookings or customer records.
- [ ] Confirm the consent banner behaviour matches your policy. Analytics only
      load after explicit acceptance, which is the defensible default.

---

## 🔴 Customer terms and warranty

- [ ] Have a Philippine lawyer review the customer terms, cancellation/refund
      policy, and workmanship coverage before launch. The current draft makes no
      warranty promise; the app and legal terms must stay aligned with the final
      written policy.
- [ ] Confirm any advertised licenses, insurance, emergency hours, and response
      times before publishing those claims.

---

## 🟡 Business identity

Placeholder legal numbers are no longer shown in the public footer. Provide real
business details before launch and add only verified information to the site.

- [ ] PCAB License No.
- [ ] DTI Registration No.
- [ ] TIN
- [ ] Confirm the business phone number. `+639171234567` is used as a placeholder
      throughout the marketing pages and the chat widget.
- [ ] Confirm the email address (`hello@safehandsplumbing.com`).
- [ ] Confirm the domain, and make `robots.txt`, `scripts-sitemap.mjs`
      (`SITE_ORIGIN`) and your canonical hostname agree. Pick www or apex, then
      301-redirect the other.

---

## 🟡 Reviews and testimonials

- [ ] Configure `VITE_GOOGLE_REVIEWS_WIDGET_URL` and a real
      `VITE_GOOGLE_PROFILE_URL`, or keep the reviews section hidden until real
      customer reviews are available.

  Note: Google has no free public embed for your own reviews. The Places API
  returns at most five, may not be cached beyond 30 days, and would expose your
  API key if called from the browser — hence the two options above.

- [ ] Do not invent testimonials. Fabricated reviews are a consumer-protection
      issue under the Consumer Act and Google penalises them.

---

## 🟡 Photos

- [ ] Add real repair photos to the public site only after getting written
      homeowner permission. The booking's job photos are private and are not
      automatically marketing material.

---

## 🟢 Technical deployment

- [ ] **Check the production database migration status** before launch:

      ```
      npx prisma migrate status
      npx prisma migrate deploy
      npx prisma generate
      ```

      The local database is current; production must be checked separately.
      Review migration SQL and take a verified backup before deployment.

- [ ] **Check your deploy config points at the right directory.** The repo
      originally contained two drifted copies of the backend (`./src` and
      `./backend/src`). The stale `backend/` copy still exists and must not be
      deployed. Point the host build and start commands at the repository root.
- [ ] Set every variable in `.env.example`. `JWT_ACCESS_SECRET` and
      `JWT_REFRESH_SECRET` must be long, random, and different from each other.
- [ ] Set `UPLOAD_DIR` to a persistent mounted volume and test that uploaded job
      photos remain available after an application restart. The local `./uploads`
      default is not a production backup or shared-storage plan.
- [ ] Before running the root seed in production, set a unique
      `SEED_SUPERADMIN_PASSWORD` of at least 16 characters. Do not run the
      legacy `backend/` seed; local QA accounts should remain disabled in production.
- [ ] Set `TRUST_PROXY=1` if deploying behind a load balancer, otherwise rate
      limiting sees the proxy's IP and one abusive client can lock out everyone.
- [ ] Configure the PayMongo webhook to point at `/api/payments/webhook` and set
      `PAYMONGO_WEBHOOK_SECRET`. Without it, payments never confirm.
- [ ] Use live PayMongo credentials in production; test credentials must not be
      used to collect real payments.
- [ ] Set up and verify the company GCash, Maya, or bank-transfer details, or
      train staff on signed cash collection. Unconfigured transfer choices are
      disabled by the app.
- [ ] Set real service add-on prices and commissions in the owner’s Work Safety
      screen, and confirm the inspection fee before dispatching jobs.
- [ ] Set `SEMAPHORE_API_KEY` (or the Twilio trio) for SMS notifications. The
      Semaphore key accepts the documented `SEMAPHORE_API_KEY` setting.
- [ ] If running more than one instance, set `RUN_SCHEDULED_JOBS=false` and drive
      `scripts/runJobs.js` from an external cron. Otherwise every instance sends
      the same reminders.

---

## 🟢 SEO

- [ ] **Consider pre-rendering.** This is a Vite SPA, so the per-service and
      per-area landing pages set their meta tags client-side. Google renders
      JavaScript and will see them, but most social scrapers and some crawlers
      read only the static HTML. If organic traffic matters commercially,
      pre-render these routes at build time (`vite-plugin-ssr`,
      `react-snap`, or moving to Next.js).
- [ ] Verify the site in Google Search Console and submit `sitemap.xml`.
- [ ] Claim and complete the Google Business Profile. For a local trade business
      this outranks almost everything else you can do on-site.
- [ ] Re-run `node scripts-sitemap.mjs` after adding any service or area.

---

## 🟢 Pre-launch smoke test

Worth walking through end to end on staging:

- [ ] Register → receive verification email → click link → verified
- [ ] Try to pay a deposit *before* verifying (should be blocked)
- [ ] Book → estimate → approve → schedule → pay deposit → webhook confirms
- [ ] Operator assigns plumber → plumber marks en route → customer sees updates
- [ ] Plumber raises a change order → customer approves → balance reflects it
- [ ] Customer declines repair after paying a deposit → refund any amount above the inspection fee → confirm the job cannot close until the refund is recorded
- [ ] Upload all three proof photos; verify a pending transfer cannot close the
      job until an admin verifies it; record cash only after the customer signs
      the displayed amount; then close the job and download the receipt
- [ ] Approve one safety flag while another remains open; verify the plumber's
      earnings remain on hold until every flag for that job is resolved
- [ ] Raise a dispute → staff reply → resolve with partial refund
- [ ] Issue that refund → confirm it reaches PayMongo and the register updates
- [ ] Enable 2FA → log out → log back in with a TOTP code → then a recovery code
- [ ] Forgot password → reset → confirm all other sessions were terminated
- [ ] Export transactions CSV and open it in Excel (check no formula injection,
      and that peso amounts read correctly)
- [ ] Book a recurring job, complete it, confirm the next one is created
