import { Link } from "react-router-dom";

// TEMPLATE ONLY — have this reviewed by a PH-licensed lawyer before launch.
// Since this business collects names, phone numbers, home addresses, and
// payment data, it is a "personal information controller" under the
// Data Privacy Act of 2012 (RA 10173) and should register with the
// National Privacy Commission if required.
export default function PrivacyPolicy() {
  return (
    <div className="container legal-page">
      <p><Link to="/">← Back to home</Link></p>
      <h1>Privacy Policy</h1>
      <p><em>Last updated: [date]. This is a starting template — replace bracketed sections and have it reviewed by a lawyer familiar with the Data Privacy Act of 2012 (RA 10173) before publishing.</em></p>

      <h2>Information We Collect</h2>
      <p>When you book a service, we collect your name, phone number, email address, service address, and payment information necessary to schedule and complete your job.</p>

      <h2>How We Use Your Information</h2>
      <p>We use your information to schedule bookings, dispatch plumbers, process payments, send service updates, and improve our service quality.</p>

      <h2>Sharing of Information</h2>
      <p>We share limited information (such as your service address and job details) with the plumber assigned to your booking, and with our payment processor (PayMongo) to process transactions.</p>

      <h2>Data Retention</h2>
      <p>[State how long booking, payment, and account records are retained, and your process for deletion requests.]</p>

      <h2>Your Rights</h2>
      <p>Under the Data Privacy Act of 2012, you have the right to access, correct, and request deletion of your personal data. Contact us at [privacy email] to exercise these rights.</p>

      <h2>Contact</h2>
      <p>Safe Hands Plumbing Services<br />[Registered business address]<br />hello@safehandsplumbing.com</p>
    </div>
  );
}
