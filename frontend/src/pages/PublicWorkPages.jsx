import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import api, { errorMessage, API_BASE } from "../api/client";
import { peso } from "../utils/constants";

const TRUST_MESSAGE =
  "Official job record: only approved work belongs on your bill. Pay only the official total shown in your booking, and do not pay for unlisted side work.";

export function ApproveWork() {
  const { token } = useParams();
  const [request, setRequest] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`/change-orders/approval/${token}`)
      .then(({ data }) => setRequest(data))
      .catch((error) => setMessage(errorMessage(error, "This approval link is no longer active.")));
  }, [token]);

  const respond = async (decision, inspectionOnly = false) => {
    setBusy(true);
    setMessage("");
    try {
      const { data } = await api.post(`/change-orders/approval/${token}/respond`, { decision, inspectionOnly });
      setRequest(null);
      setMessage(data.notificationWarning || (decision === "APPROVE"
        ? "Approved. Your plumber has been notified and may proceed."
        : inspectionOnly
          ? `Declined. Only the inspection fee of ${peso(request.inspectionFee)} will be billed.`
          : "Declined. No extra work will be added to your bill."));
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="public-work-page">
      <section className="card public-work-card">
        <p className="eyebrow">SAFE HANDS · EXTRA WORK APPROVAL</p>
        <h1>Review the extra work</h1>
        {message && <div className="alert alert-info" role="status">{message}</div>}
        {request && <>
          <img
            className="public-work-photo"
            src={`${API_BASE}/change-orders/approval/${token}/photo`}
            alt="Photo showing why the extra work is needed"
          />
          <h2>{request.name}</h2>
          <p>{request.description}</p>
          <p>{request.quantity} {request.unit} · <b>{peso(request.additionalCost)}</b></p>
          <div className="public-work-total">
            <span>New estimated total</span>
            <b>{peso(request.newTotal)}</b>
          </div>
          <div className="alert alert-info">{TRUST_MESSAGE}</div>
          <div className="public-work-actions">
            <button className="btn btn-primary" disabled={busy} onClick={() => respond("APPROVE")}>
              Approve &amp; Add to Bill
            </button>
            <button className="btn btn-secondary" disabled={busy} onClick={() => respond("DECLINE")}>
              Decline
            </button>
            {request.inspectionOnlyAllowed && (
              <button className="btn btn-ghost" disabled={busy} onClick={() => respond("DECLINE", true)}>
                Decline and stop the repair · {peso(request.inspectionFee)} inspection fee
              </button>
            )}
          </div>
        </>}
      </section>
    </main>
  );
}

export function VerifyReceipt() {
  const { token } = useParams();
  const [receipt, setReceipt] = useState(null);
  const [concreteBroken, setConcreteBroken] = useState(null);
  const [paidExact, setPaidExact] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`/protection/receipt/${token}`)
      .then(({ data }) => {
        setReceipt(data);
        if (data.alreadyAnswered) setMessage("Thanks. Your receipt check has already been recorded.");
      })
      .catch((error) => setMessage(errorMessage(error, "This receipt check link is no longer active.")));
  }, [token]);

  const submit = async () => {
    if (concreteBroken === null || paidExact === null) {
      setMessage("Please answer both questions.");
      return;
    }
    setBusy(true);
    try {
      const { data } = await api.post(`/protection/receipt/${token}`, { concreteBroken, paidExact });
      setReceipt((current) => ({ ...current, alreadyAnswered: true }));
      setMessage(data.flagged
        ? "Thank you. Your response has been sent to our manager for review."
        : "Thank you. Your receipt check has been recorded.");
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="public-work-page">
      <section className="card public-work-card">
        <p className="eyebrow">SAFE HANDS · RECEIPT CHECK</p>
        <h1>Quick check about your repair</h1>
        <p>Official total: <b>{receipt ? peso(receipt.total) : "Loading…"}</b></p>
        {message && <div className="alert alert-info" role="status">{message}</div>}
        {receipt && !receipt.alreadyAnswered && <>
          <Question
            title="Did our plumber break any concrete, tiles, or walls today?"
            value={concreteBroken}
            onChange={setConcreteBroken}
          />
          <Question
            title={`Did you pay the exact official total of ${peso(receipt.total)}?`}
            value={paidExact}
            onChange={setPaidExact}
          />
          <button className="btn btn-primary" disabled={busy} onClick={submit}>Send answers</button>
        </>}
      </section>
    </main>
  );
}

function Question({ title, value, onChange }) {
  return (
    <fieldset className="receipt-question">
      <legend>{title}</legend>
      <div className="public-work-actions">
        <button
          type="button"
          className={`btn ${value === true ? "btn-primary" : "btn-secondary"}`}
          aria-pressed={value === true}
          onClick={() => onChange(true)}
        >Yes</button>
        <button
          type="button"
          className={`btn ${value === false ? "btn-primary" : "btn-secondary"}`}
          aria-pressed={value === false}
          onClick={() => onChange(false)}
        >No</button>
      </div>
    </fieldset>
  );
}
