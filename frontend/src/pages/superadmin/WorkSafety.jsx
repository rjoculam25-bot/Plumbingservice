import { useCallback, useEffect, useState } from "react";
import api, { errorMessage } from "../../api/client";
import { peso } from "../../utils/constants";

export default function WorkSafety() {
  const [addons, setAddons] = useState([]);
  const [flags, setFlags] = useState([]);
  const [payments, setPayments] = useState([]);
  const [earnings, setEarnings] = useState([]);
  const [methods, setMethods] = useState({});
  const [references, setReferences] = useState({});
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const [addonRes, flagRes, paymentRes, earningsRes] = await Promise.all([
        api.get("/protection/addons"),
        api.get("/protection/admin/audit-flags"),
        api.get("/protection/admin/payment-submissions"),
        api.get("/protection/admin/earnings"),
      ]);
      setAddons(addonRes.data);
      setFlags(flagRes.data);
      setPayments(paymentRes.data);
      setEarnings(earningsRes.data);
      setMessage("");
    } catch (error) {
      setMessage(errorMessage(error, "Could not load work safety information."));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const saveAddon = async (addon) => {
    setBusy(addon.id);
    try {
      await api.patch(`/protection/admin/addons/${addon.id}`, addon);
      setMessage(`${addon.name} saved.`);
      await load();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy("");
    }
  };

  const reviewPayment = async (id, decision) => {
    setBusy(id);
    try {
      await api.post(`/protection/admin/payment-submissions/${id}`, { decision });
      setMessage(decision === "VERIFY" ? "Payment reference verified." : "Payment reference rejected.");
      await load();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy("");
    }
  };

  const clearFlag = async (flag) => {
    const note = window.prompt("Add a short note explaining how this alert was reviewed.");
    if (!note) return;
    setBusy(flag.id);
    try {
      await api.patch(`/protection/admin/audit-flags/${flag.id}/resolve`, { note });
      setMessage("Safety alert cleared. Any held earnings will return to verification.");
      await load();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy("");
    }
  };

  const payout = async (item) => {
    const method = methods[item.plumberProfileId] || "GCASH";
    setBusy(item.plumberProfileId);
    try {
      await api.post("/protection/admin/payouts", {
        plumberProfileId: item.plumberProfileId,
        method,
        referenceNo: references[item.plumberProfileId] || "",
      });
      setMessage(`Payout of ${peso(item.available)} marked paid to ${item.plumberName}.`);
      await load();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="work-safety-page">
      <header className="booking-intro">
        <p className="eyebrow">OWNER TOOLS</p>
        <h2>Work Safety &amp; Payouts</h2>
        <p>Set extra-work prices, review payment references and safety alerts, and pay verified plumber earnings.</p>
      </header>
      {message && <div className="alert alert-info" role="status">{message}</div>}

      <section className="card">
        <h3>Heavy-work prices</h3>
        <p className="muted">Items stay unavailable to plumbers until a price is set and activated. Heavy-work commission starts at 65%.</p>
        <div className="work-safety-list">
          {addons.map((addon) => (
            <AddonEditor key={addon.id} addon={addon} busy={busy === addon.id} onSave={saveAddon} />
          ))}
          {!addons.length && <p>No heavy-work tasks are set up.</p>}
        </div>
      </section>

      <section className="card">
        <h3>Safety alerts ({flags.filter((flag) => !flag.isResolved).length} open)</h3>
        {flags.length ? flags.map((flag) => (
          <article className="safety-row" key={flag.id}>
            <div>
              <b>{flag.code === "LONG_JOB_NO_HEAVY_WORK" ? "Long repair without a heavy-work charge" : "Customer reported a mismatch"}</b>
              <p>{flag.details}</p>
              <small>{flag.booking.customer.fullName} · {flag.booking.plumberProfile?.user?.fullName || "No plumber"}</small>
              {flag.isResolved && <p className="muted">Reviewed: {flag.resolutionNote}</p>}
            </div>
            {!flag.isResolved && <button className="btn btn-secondary btn-sm" disabled={busy === flag.id} onClick={() => clearFlag(flag)}>Review and clear</button>}
          </article>
        )) : <p>No safety alerts.</p>}
      </section>

      <section className="card">
        <h3>Payment references to verify ({payments.length})</h3>
        {payments.length ? payments.map((payment) => (
          <article className="safety-row" key={payment.id}>
            <div>
              <b>{payment.booking.customer.fullName} · {peso(payment.amount)}</b>
              <p>{payment.method.replace(/_/g, " ")} · Reference: {payment.referenceNo}</p>
              <small>Booking {payment.bookingId}</small>
            </div>
            <div className="booking-actions">
              <button className="btn btn-primary btn-sm" disabled={busy === payment.id} onClick={() => reviewPayment(payment.id, "VERIFY")}>Verify</button>
              <button className="btn btn-secondary btn-sm" disabled={busy === payment.id} onClick={() => reviewPayment(payment.id, "REJECT")}>Reject</button>
            </div>
          </article>
        )) : <p>No payment references are waiting.</p>}
      </section>

      <section className="card">
        <h3>Approve payout batches</h3>
        {earnings.map((item) => (
          <article className="safety-row" key={item.plumberProfileId}>
            <div>
              <b>{item.plumberName}</b>
              <p>Available {peso(item.available)} · Pending {peso(item.pending)} · On hold {peso(item.onHold)}</p>
            </div>
            {item.available > 0 && (
              <div className="payout-controls">
                <select
                  aria-label={`Payout method for ${item.plumberName}`}
                  value={methods[item.plumberProfileId] || "GCASH"}
                  onChange={(event) => setMethods({ ...methods, [item.plumberProfileId]: event.target.value })}
                >
                  <option value="GCASH">GCash</option>
                  <option value="MAYA">Maya</option>
                  <option value="BANK_TRANSFER">Bank transfer</option>
                  <option value="CASH">Cash</option>
                </select>
                {(methods[item.plumberProfileId] || "GCASH") !== "CASH" && (
                  <input
                    aria-label={`Payout reference for ${item.plumberName}`}
                    placeholder="Transfer reference"
                    value={references[item.plumberProfileId] || ""}
                    onChange={(event) => setReferences({ ...references, [item.plumberProfileId]: event.target.value })}
                  />
                )}
                <button className="btn btn-primary btn-sm" disabled={busy === item.plumberProfileId} onClick={() => payout(item)}>
                  Approve Payout Batch
                </button>
              </div>
            )}
          </article>
        ))}
        {!earnings.length && <p>No plumber earnings yet.</p>}
      </section>
    </div>
  );
}

function AddonEditor({ addon, busy, onSave }) {
  const [draft, setDraft] = useState({
    ...addon,
    unitPrice: Number(addon.unitPrice),
    commissionRate: Number(addon.commissionRate) * 100,
  });
  const update = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  return (
    <form className="addon-editor" onSubmit={(event) => {
      event.preventDefault();
      onSave({ ...draft, unitPrice: Number(draft.unitPrice), commissionRate: Number(draft.commissionRate) / 100 });
    }}>
      <div className="addon-editor-fields">
        <label>Name<input value={draft.name} onChange={(event) => update("name", event.target.value)} /></label>
        <label>Description<input value={draft.description} onChange={(event) => update("description", event.target.value)} /></label>
        <label>Unit<input value={draft.unit} onChange={(event) => update("unit", event.target.value)} /></label>
        <label>Price per unit (₱)<input type="number" min="0" step="0.01" value={draft.unitPrice} onChange={(event) => update("unitPrice", event.target.value)} /></label>
        <label>Plumber share (%)<input type="number" min="0" max="100" step="1" value={draft.commissionRate} onChange={(event) => update("commissionRate", event.target.value)} /></label>
      </div>
      <label className="checkbox-label">
        <input type="checkbox" checked={draft.isActive} onChange={(event) => update("isActive", event.target.checked)} />
        Available to plumbers
      </label>
      <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>{busy ? "Saving…" : "Save task"}</button>
    </form>
  );
}
