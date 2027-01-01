import { useCallback, useEffect, useState } from "react";
import api, { errorMessage } from "../../api/client";
import Modal from "../../components/Modal";
import { peso } from "../../utils/constants";

/**
 * Admin refund console.
 *
 * Refunds are irreversible and move real money, so the flow is deliberately
 * two-step: look up a booking, see exactly which payments are refundable and for
 * how much, then confirm. There's no one-click refund anywhere in the UI.
 */
export default function Refunds() {
  const [register, setRegister] = useState(null);
  const [bookingId, setBookingId] = useState("");
  const [lookup, setLookup] = useState(null);
  const [refunding, setRefunding] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const loadRegister = useCallback(() => {
    api
      .get("/finance/refunds")
      .then(({ data }) => setRegister(data))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    loadRegister();
  }, [loadRegister]);

  const search = async (e) => {
    e?.preventDefault();
    if (!bookingId.trim()) return;

    setBusy(true);
    setError("");
    setLookup(null);
    try {
      const { data } = await api.get(`/refunds/bookings/${bookingId.trim()}/refundable`);
      setLookup(data);
    } catch (err) {
      setError(errorMessage(err, "Could not find that booking"));
    } finally {
      setBusy(false);
    }
  };

  const markSettled = async (refundId) => {
    if (!window.confirm("Confirm the cash has physically been handed to the customer?")) return;
    try {
      await api.patch(`/refunds/${refundId}/settled`);
      loadRegister();
    } catch (err) {
      alert(errorMessage(err));
    }
  };

  return (
    <div>
      {error && <div className="alert alert-danger">{error}</div>}

      {register && register.pendingManualCount > 0 && (
        <div className="alert alert-warn">
          <b>{register.pendingManualCount} cash refund(s) still to hand over</b>, totalling{" "}
          {peso(register.pendingManualTotal)}. These aren't settled until someone physically
          pays the customer.
        </div>
      )}

      <div className="card">
        <h3>Issue a refund</h3>
        <p className="muted">
          Paste a booking reference to see what can be refunded against it.
        </p>

        <form className="inline-form" onSubmit={search}>
          <input
            value={bookingId}
            onChange={(e) => setBookingId(e.target.value)}
            placeholder="Booking ID"
            style={{ minWidth: 320 }}
          />
          <button className="btn btn-primary" disabled={busy || !bookingId.trim()}>
            {busy ? "Looking up…" : "Look Up"}
          </button>
        </form>

        {lookup && (
          <>
            <h4 style={{ marginTop: 22 }}>
              {lookup.booking.customerName} — {peso(lookup.totalRefundable)} refundable
            </h4>

            {lookup.transactions.length === 0 ? (
              <p className="muted">No settled payments on this booking.</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Description</th>
                    <th>Paid</th>
                    <th>Method</th>
                    <th>Already refunded</th>
                    <th>Refundable</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lookup.transactions.map((t) => (
                    <tr key={t.id}>
                      <td><code>{t.documentNo || "—"}</code></td>
                      <td>{t.description}</td>
                      <td>{peso(t.amount)}</td>
                      <td>
                        <span className={`pill ${t.isOnline ? "pill-approved" : "pill-pending"}`}>
                          {t.isOnline ? "Online" : "Cash"}
                        </span>
                      </td>
                      <td>{t.refundedAmount > 0 ? peso(t.refundedAmount) : "—"}</td>
                      <td><b>{peso(t.refundable)}</b></td>
                      <td>
                        <button
                          className="btn btn-danger btn-sm"
                          disabled={t.refundable <= 0}
                          onClick={() => setRefunding(t)}
                        >
                          Refund
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>

      <div className="card">
        <h3>Refund register</h3>
        {!register ? (
          <p className="muted">Loading…</p>
        ) : register.refunds.length === 0 ? (
          <div className="empty-state"><p>No refunds issued yet.</p></div>
        ) : (
          <>
            <p className="muted">
              {register.refunds.length} refund(s), totalling <b>{peso(register.total)}</b>.
            </p>
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Document</th>
                  <th>Customer</th>
                  <th>Amount</th>
                  <th>Reason</th>
                  <th>Settlement</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {register.refunds.map((r) => {
                  const pending = r.metadata?.settlement === "manual_pending";
                  return (
                    <tr key={r.id}>
                      <td>{new Date(r.createdAt).toLocaleDateString()}</td>
                      <td><code>{r.documentNo || "—"}</code></td>
                      <td>{r.booking?.customer?.fullName || "—"}</td>
                      <td>{peso(r.amount)}</td>
                      <td className="muted small">{r.refundReason}</td>
                      <td>
                        <span className={`pill ${pending ? "pill-pending" : "pill-completed"}`}>
                          {r.metadata?.settlement === "gateway"
                            ? "Via PayMongo"
                            : pending
                            ? "Cash — pending"
                            : "Cash — settled"}
                        </span>
                      </td>
                      <td>
                        {pending && (
                          <button className="btn btn-ghost btn-sm" onClick={() => markSettled(r.id)}>
                            Mark handed over
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </div>

      {refunding && (
        <RefundDialog
          transaction={refunding}
          onClose={() => setRefunding(null)}
          onDone={() => {
            setRefunding(null);
            search();
            loadRegister();
          }}
        />
      )}
    </div>
  );
}

function RefundDialog({ transaction, onClose, onDone }) {
  const [amount, setAmount] = useState(String(transaction.refundable));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const value = Number(amount);
  const canSubmit =
    value > 0 && value <= transaction.refundable + 0.001 && reason.trim().length >= 5;

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/refunds", {
        transactionId: transaction.id,
        amount: value,
        reason: reason.trim(),
      });
      setResult(data);
    } catch (err) {
      setError(errorMessage(err, "Could not issue the refund"));
      setBusy(false);
    }
  };

  if (result) {
    return (
      <Modal open title="Refund issued" onClose={onDone} footer={
        <button className="btn btn-primary" onClick={onDone}>Done</button>
      }>
        <div className="alert alert-success">{result.message}</div>
        <p className="muted">
          Refund document <code>{result.refund?.documentNo}</code>. The customer has been
          emailed a confirmation.
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      open
      title="Issue refund"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-danger" onClick={submit} disabled={busy || !canSubmit}>
            {busy ? "Processing…" : `Refund ${peso(value || 0)}`}
          </button>
        </>
      }
    >
      {error && <div className="alert alert-danger">{error}</div>}

      <p className="muted">
        Refunding against <b>{transaction.description}</b> ({peso(transaction.amount)} paid
        by {transaction.isOnline ? "card or e-wallet" : "cash"}).
      </p>

      <div className="field">
        <label htmlFor="refundValue">Amount to refund (₱)</label>
        <input
          id="refundValue"
          type="number"
          min="0.01"
          max={transaction.refundable}
          step="0.01"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <p className="field-hint">Maximum {peso(transaction.refundable)}.</p>
        {value > transaction.refundable + 0.001 && (
          <p className="field-error">That's more than is left to refund on this payment.</p>
        )}
      </div>

      <div className="field">
        <label htmlFor="refundReason">Reason</label>
        <textarea
          id="refundReason"
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Repair failed within the guarantee window — agreed full refund on case DSP-3F2A91."
        />
        <p className="field-hint">Recorded in the audit log and shown on the refund document.</p>
      </div>

      <div className="alert alert-warn">
        {transaction.isOnline
          ? "This sends the refund to PayMongo immediately. It can't be undone from here."
          : "This records a cash refund. You'll still need to physically hand the money over and mark it settled."}
      </div>
    </Modal>
  );
}
