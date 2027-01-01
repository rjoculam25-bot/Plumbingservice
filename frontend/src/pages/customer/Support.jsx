import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import api, { errorMessage } from "../../api/client";
import Modal from "../../components/Modal";
import DisputeThread from "../../components/DisputeThread";
import {
  DISPUTE_CATEGORIES,
  DISPUTE_STATUS_LABELS,
  DISPUTE_STATUS_PILL,
  peso,
} from "../../utils/constants";

/**
 * Customer-facing complaints. Lists the cases they've raised, lets them open a
 * new one against an eligible booking, and carries the conversation with staff.
 */
export default function Support() {
  const [disputes, setDisputes] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [selected, setSelected] = useState(null);
  const [composing, setComposing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [searchParams, setSearchParams] = useSearchParams();
  const presetBookingId = searchParams.get("bookingId");

  const load = useCallback(async () => {
    try {
      const [d, b] = await Promise.all([
        api.get("/disputes/mine"),
        api.get("/bookings/mine"),
      ]);
      setDisputes(d.data);
      setBookings(b.data);
      setError("");
    } catch (err) {
      setError(errorMessage(err, "Could not load your support cases"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Arriving from "Report a problem" on a booking card opens the form directly.
  useEffect(() => {
    if (presetBookingId && !loading) setComposing(true);
  }, [presetBookingId, loading]);

  const eligible = bookings.filter((b) =>
    ["COMPLETED", "CANCELLED", "IN_PROGRESS", "ARRIVED", "EN_ROUTE"].includes(b.status)
  );

  if (loading) return <div className="card">Loading…</div>;

  return (
    <div>
      {error && <div className="alert alert-danger">{error}</div>}

      <div className="card">
        <div className="card-head">
          <h3>Support &amp; Complaints</h3>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => setComposing(true)}
            disabled={eligible.length === 0}
          >
            Report a Problem
          </button>
        </div>

        {eligible.length === 0 && disputes.length === 0 && (
          <div className="empty-state">
            <p>
              Nothing to report yet. Once a plumber has been dispatched to one of your
              bookings, you'll be able to raise an issue here.
            </p>
          </div>
        )}

        {disputes.length > 0 && (
          <div className="dispute-list">
            {disputes.map((d) => (
              <button key={d.id} className="dispute-row" onClick={() => setSelected(d.id)}>
                <div>
                  <b>{d.subject}</b>
                  <p className="muted small">
                    {d.reference} · {d.booking?.serviceCategory?.name} ·{" "}
                    {new Date(d.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <span className={`pill ${DISPUTE_STATUS_PILL[d.status]}`}>
                  {DISPUTE_STATUS_LABELS[d.status]}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <NewDisputeDialog
        open={composing}
        bookings={eligible}
        presetBookingId={presetBookingId}
        onClose={() => {
          setComposing(false);
          if (presetBookingId) setSearchParams({});
        }}
        onCreated={(d) => {
          setComposing(false);
          if (presetBookingId) setSearchParams({});
          load();
          setSelected(d.id);
        }}
      />

      {selected && (
        <DisputeDetailDialog
          disputeId={selected}
          onClose={() => setSelected(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function NewDisputeDialog({ open, bookings, presetBookingId, onClose, onCreated }) {
  const [form, setForm] = useState({
    bookingId: "",
    category: "WORKMANSHIP",
    subject: "",
    description: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setForm({
      bookingId: presetBookingId || bookings[0]?.id || "",
      category: "WORKMANSHIP",
      subject: "",
      description: "",
    });
    setError("");
  }, [open, presetBookingId, bookings]);

  const selectedCategory = DISPUTE_CATEGORIES.find((c) => c.value === form.category);
  const canSubmit =
    form.bookingId && form.subject.trim().length >= 5 && form.description.trim().length >= 20;

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/disputes", form);
      onCreated(data);
    } catch (err) {
      setError(errorMessage(err, "Could not submit your complaint"));
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Report a problem"
      onClose={onClose}
      width={600}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || !canSubmit}>
            {busy ? "Submitting…" : "Submit Complaint"}
          </button>
        </>
      }
    >
      {error && <div className="alert alert-danger">{error}</div>}

      <div className="field">
        <label htmlFor="disputeBooking">Which booking?</label>
        <select
          id="disputeBooking"
          value={form.bookingId}
          onChange={(e) => setForm({ ...form, bookingId: e.target.value })}
        >
          {bookings.map((b) => (
            <option key={b.id} value={b.id}>
              {b.serviceCategory?.name} — {new Date(b.scheduledDate).toLocaleDateString()}
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <label htmlFor="disputeCategory">What's the problem about?</label>
        <select
          id="disputeCategory"
          value={form.category}
          onChange={(e) => setForm({ ...form, category: e.target.value })}
        >
          {DISPUTE_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
        {selectedCategory && <p className="field-hint">{selectedCategory.hint}</p>}
      </div>

      <div className="field">
        <label htmlFor="disputeSubject">Summary</label>
        <input
          id="disputeSubject"
          value={form.subject}
          maxLength={140}
          onChange={(e) => setForm({ ...form, subject: e.target.value })}
          placeholder="e.g. Leak came back two days after the repair"
        />
      </div>

      <div className="field">
        <label htmlFor="disputeDescription">What happened?</label>
        <textarea
          id="disputeDescription"
          rows={6}
          value={form.description}
          maxLength={4000}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="Tell us what went wrong, when you noticed, and what you'd like us to do about it."
        />
        <p className="field-hint">
          {form.description.trim().length < 20
            ? `At least 20 characters (${form.description.trim().length} so far).`
            : `${form.description.length}/4000 characters.`}
        </p>
      </div>

      <div className="alert alert-info">
        We aim to respond within 24 hours — sooner for property damage or billing issues.
        You'll get a reference number by email.
      </div>
    </Modal>
  );
}

function DisputeDetailDialog({ disputeId, onClose, onChanged }) {
  const [dispute, setDispute] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api
      .get(`/disputes/${disputeId}`)
      .then(({ data }) => setDispute(data))
      .catch((err) => setError(errorMessage(err)));
  }, [disputeId]);

  useEffect(() => {
    load();
  }, [load]);

  const withdraw = async () => {
    if (!window.confirm("Withdraw this complaint? You can open a new one later if you need to.")) return;
    try {
      await api.patch(`/disputes/${disputeId}/withdraw`);
      load();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const isOpen = dispute && !["RESOLVED", "REJECTED", "WITHDRAWN"].includes(dispute.status);

  return (
    <Modal
      open
      title={dispute ? `${dispute.reference} — ${dispute.subject}` : "Loading…"}
      onClose={onClose}
      width={680}
      footer={
        <>
          {isOpen && (
            <button className="btn btn-ghost" onClick={withdraw}>Withdraw complaint</button>
          )}
          <button className="btn btn-secondary" onClick={onClose}>Close</button>
        </>
      }
    >
      {error && <div className="alert alert-danger">{error}</div>}

      {!dispute ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <div className="dispute-summary">
            <span className={`pill ${DISPUTE_STATUS_PILL[dispute.status]}`}>
              {DISPUTE_STATUS_LABELS[dispute.status]}
            </span>
            {dispute.assignedTo && (
              <span className="muted small">Handled by {dispute.assignedTo.fullName}</span>
            )}
          </div>

          {dispute.status === "RESOLVED" && dispute.resolutionNotes && (
            <div className="alert alert-success">
              <b>Resolution:</b> {dispute.resolutionNotes}
              {dispute.refundAmount > 0 && (
                <p style={{ margin: "6px 0 0" }}>
                  Refund approved: <b>{peso(dispute.refundAmount)}</b>
                </p>
              )}
            </div>
          )}

          {dispute.status === "AWAITING_CUSTOMER" && (
            <div className="alert alert-warn">
              We've replied and are waiting to hear back from you.
            </div>
          )}

          <DisputeThread
            dispute={dispute}
            onPosted={() => {
              load();
              onChanged();
            }}
            canReply={isOpen}
          />
        </>
      )}
    </Modal>
  );
}
