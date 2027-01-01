import { Link } from "react-router-dom";

export default function SuperAdminOverview() {
  return (
    <div className="card">
      <h3>Owner Overview</h3>
      <p style={{ color: "#5c6b7a" }}>
        Review safety alerts, configure extra-work prices, verify customer transfers, and approve plumber payout batches.
      </p>
      <Link className="btn btn-primary" to="/super-admin/work-safety">Open Work Safety &amp; Payouts</Link>
    </div>
  );
}
