import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api, { errorMessage } from "../../api/client";

export default function AdminOverview() {
  const [flags, setFlags] = useState([]);
  const [message, setMessage] = useState("");

  useEffect(() => {
    api.get("/protection/admin/audit-flags")
      .then(({ data }) => setFlags(data))
      .catch((error) => setMessage(errorMessage(error, "Safety alerts could not be loaded.")));
  }, []);

  return (
    <div className="card">
      <div className="card-head">
        <h3>Safety alerts ({flags.length})</h3>
        <p>Review jobs that may need a manager’s attention.</p>
      </div>
      {message && <p className="alert alert-warn">{message}</p>}
      {flags.length ? flags.map((flag) => (
        <article className="safety-row" key={flag.id}>
          <div>
            <b>{flag.code === "LONG_JOB_NO_HEAVY_WORK" ? "Long repair without a heavy-work charge" : "Customer reported a mismatch"}</b>
            <p>{flag.details}</p>
            <small>{flag.booking.customer.fullName} · {flag.booking.plumberProfile?.user?.fullName || "No plumber"}</small>
          </div>
        </article>
      )) : !message && <p>No open safety alerts.</p>}
      <p className="muted small">Only the owner can clear an alert or approve a plumber payout.</p>
      <Link className="btn btn-secondary btn-sm" to="/admin/finance">Open financial reports</Link>
    </div>
  );
}
