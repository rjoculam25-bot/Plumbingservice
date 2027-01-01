import { useEffect, useState } from "react";
import api, { errorMessage } from "../../api/client";
import { peso } from "../../utils/constants";

export default function MyEarnings() {
  const [wallet, setWallet] = useState(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    api.get("/protection/plumber/earnings")
      .then(({ data }) => setWallet(data))
      .catch((error) => setMessage(errorMessage(error, "Your earnings could not be loaded.")));
  }, []);

  if (message) return <div className="alert alert-warn">{message}</div>;
  if (!wallet) return <div className="card">Loading your earnings…</div>;

  const { totals } = wallet;
  return (
    <div className="earnings-page">
      <header className="booking-intro">
        <p className="eyebrow">PLUMBER WALLET</p>
        <h2>My Earnings</h2>
        <p>Your job earnings are checked before they can be paid out.</p>
      </header>
      <div className="earnings-summary">
        <WalletCard title="Available for Payout" amount={totals.available} />
        <WalletCard title="Pending Verification" amount={totals.pendingVerification} />
        <WalletCard title="On Hold" amount={totals.onHold} />
        <WalletCard title="Already Paid" amount={totals.paid} />
      </div>
      <section className="card">
        <h3>Earning history</h3>
        {wallet.earnings.length ? wallet.earnings.map((earning) => (
          <article className="safety-row" key={earning.id}>
            <div>
              <b>{earning.changeOrder?.reason || (earning.booking ? "Job labor" : "Job earning")}</b>
              <p>{peso(earning.amount)} · Booking {earning.booking.id}</p>
              <small>{earning.status.replace(/_/g, " ")}{earning.eligibleAt ? ` · Review ends ${new Date(earning.eligibleAt).toLocaleString()}` : ""}</small>
            </div>
          </article>
        )) : <p>No earnings recorded yet.</p>}
      </section>
      <section className="card">
        <h3>Recent payouts</h3>
        {wallet.batches.length ? wallet.batches.map((batch) => (
          <article className="safety-row" key={batch.id}>
            <div>
              <b>{peso(batch.amount)} · {batch.method.replace(/_/g, " ")}</b>
              <p>{batch.referenceNo || "Paid in cash"} · {new Date(batch.paidAt || batch.createdAt).toLocaleDateString()}</p>
            </div>
          </article>
        )) : <p>No payouts yet.</p>}
      </section>
    </div>
  );
}

function WalletCard({ title, amount }) {
  return (
    <article className="card earnings-card">
      <span>{title}</span>
      <b>{peso(amount)}</b>
    </article>
  );
}
