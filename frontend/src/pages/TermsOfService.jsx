import { Link } from "react-router-dom";

// TEMPLATE ONLY — have this reviewed by a PH-licensed lawyer before launch.
export default function TermsOfService() {
  return (
    <div className="container legal-page">
      <p><Link to="/">← Back to home</Link></p>
      <h1>Terms of Service</h1>
      <p><em>Last updated: [date]. This is a starting template — have it reviewed by a lawyer before publishing.</em></p>

      <h2>Bookings & Estimates</h2>
      <p>All service estimates are provided in writing before work begins and must be approved by the customer. Additional work discovered on-site (a "change order") requires separate approval before proceeding.</p>

      <h2>Payments</h2>
      <p>A deposit is required to confirm a booking, with the remaining balance due upon job completion. [State deposit percentage, accepted payment methods, and refund conditions.]</p>

      <h2>Cancellations & Rescheduling</h2>
      <p>[State your cancellation window, any cancellation fees, and rescheduling policy.]</p>

      <h2>Workmanship Coverage</h2>
      <p>These draft terms do not establish a workmanship warranty. Ask the business for written coverage details before approving work.</p>

      <h2>Limitation of Liability</h2>
      <p>[Have a lawyer draft this section — liability limitations vary by jurisdiction and should reflect your business insurance coverage.]</p>

      <h2>Contact</h2>
      <p>Safe Hands Plumbing Services<br />hello@safehandsplumbing.com</p>
    </div>
  );
}
