import { useCallback, useEffect, useState } from "react";
import api, { errorMessage } from "../../api/client";
import Modal from "../../components/Modal";
import DisputeThread from "../../components/DisputeThread";
import { useAuth } from "../../context/AuthContext";
import {
  DISPUTE_STATUS_LABELS,
  DISPUTE_STATUS_PILL,
  DISPUTE_CATEGORIES,
  peso,
} from "../../utils/constants";

const RESOLUTIONS = [
  { value: "NO_FAULT_FOUND", label: "No fault found" },
  { value: "REDO_JOB", label: "Redo the job at no charge" },
  { value: "GOODWILL_CREDIT", label: "Goodwill credit" },
  { value: "PARTIAL_REFUND", label: "Partial refund" },
  { value: "FULL_REFUND", label: "Full refund" },
];

/**
 * Staff complaints queue. Sorted so the case nearest to breaching its SLA is at
 * the top, since that's the one that should be picked up next.
 */
export default function DisputeQueue() {
  const { user } = useAuth();
  const [disputes, setDisputes] = useState([]);
  const [stats, setStats] = useState(null);
  const [filter, setFilter] = useState("open");
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [d, s] = await Promise.all([
        api.get("/disputes", { params: { status: filter === "all" ? undefined : filter } }),
        api.get("/disputes/stats"),
      ]);
      setDisputes(d.data);
      setStats(s.data);
      setError("");
    } catch (err) {
      setError(errorMessage(err, "Could not load the complaints queue"));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);

  const claim = async (id) => {
    try {
      await api.patch(`/disputes/${id}/assign`, {});
      load();
    } catch (err) {
      alert(errorMessage(err));
    }
  };

  return (
    <div>
      {error && <div className="alert alert-danger">{error}</div>}

      {stats && (
        <div className="stat-grid">
          <StatCard label="Open cases" value={stats.open} />
          <StatCard label="Past SLA" value={stats.overdue} tone={stats.overdue > 0 ? "danger" : "ok"} />
          <StatCard label="Resolved this month" value={stats.resolvedThisMonth} tone="ok" />
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <h3>Complaints</h3>
          <div className="filter-row">
            {["open", "closed", "all"].map((f) => (
              <button
                key={f}
                className={`chip ${filter === f ? "chip-active" : ""}`}
                onClick={() => setFilter(f)}
              >
                {f[0].toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <p className="muted">Loading…</p>
        ) : disputes.length === 0 ? (
          <div className="empty-state"><p>Nothing here. Good sign.</p></div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Ref</th>
                <th>Customer</th>
                <th>Category</th>
                <th>Subject</th>
                <th>Due by</th>
                <th>Status</th>
                <th>Assigned</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {disputes.map((d) => (
                <tr key={d.id} className={d.isOverdue ? "row-danger" : ""}>
                  <td><code>{d.reference}</code></td>
                  <td>
                    {d.raisedBy?.fullName}
                    <br />
                    <span className="muted small">{d.raisedBy?.phone || d.raisedBy?.email}</span>
                  </td>
                  <td>
                    {DISPUTE_CATEGORIES.find((c) => c.value === d.category)?.label || d.category}
                  </td>
                  <td>{d.subject}</td>
                  <td>
                    {d.dueBy ? new Date(d.dueBy).toLocaleString() : "—"}
                    {d.isOverdue && <span className="pill pill-rejected" style={{ marginLeft: 6 }}>Overdue</span>}
                  </td>
                  <td>
                    <span className={`pill ${DISPUTE_STATUS_PILL[d.status]}`}>
                      {DISPUTE_STATUS_LABELS[d.status]}
                    </span>
                  </td>
                  <td>{d.assignedTo?.fullName || <span className="muted">Unassigned</span>}</td>
                  <td>
                    <button className="btn btn-secondary btn-sm" onClick={() => setSelected(d.id)}>
                      Open
                    </button>
                    {!d.assignedTo && (
                      <button className="btn btn-ghost btn-sm" onClick={() => claim(d.id)}>
                        Claim
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {selected && (
        <DisputeWorkDialog
          disputeId={selected}
          currentUser={user}
          onClose={() => setSelected(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}

function StatCard({ label, value, tone }) {
  return (
    <div className={`stat-card ${tone ? `stat-${tone}` : ""}`}>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------

function DisputeWorkDialog({ disputeId, currentUser, onClose, onChanged }) {
  const [dispute, setDispute] = useState(null);
  const [resolving, setResolving] = useState(false);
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

  const isOpen = dispute && !["RESOLVED", "REJECTED", "WITHDRAWN"].includes(dispute.status);

  return (
    <Modal
      open
      title={dispute ? `${dispute.reference} — ${dispute.subject}` : "Loading…"}
      onClose={onClose}
      width={760}
      footer={
        <>
          {isOpen && (
            <button className="btn btn-primary" onClick={() => setResolving(true)}>
              Resolve / Close
            </button>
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
          <dl className="booking-meta">
            <div>
              <dt>Customer</dt>
              <dd>
                {dispute.raisedBy?.fullName}
                <br />
                <span className="muted small">
                  {dispute.raisedBy?.email} · {dispute.raisedBy?.phone || "no phone"}
                </span>
              </dd>
            </div>
            <div>
              <dt>Booking</dt>
              <dd>
                {dispute.booking?.serviceCategory?.name}
                <br />
                <span className="muted small">{dispute.booking?.serviceAddress}</span>
              </dd>
            </div>
            <div>
              <dt>Plumber</dt>
              <dd>{dispute.booking?.plumberProfile?.user?.fullName || "—"}</dd>
            </div>
            <div>
              <dt>Raised</dt>
              <dd>{new Date(dispute.createdAt).toLocaleString()}</dd>
            </div>
          </dl>

          {dispute.status === "RESOLVED" && (
            <div className="alert alert-success">
              <b>Closed as {dispute.resolutionType?.replace(/_/g, " ").toLowerCase()}.</b>{" "}
              {dispute.resolutionNotes}
              {dispute.refundAmount > 0 && (
                <p style={{ margin: "6px 0 0" }}>
                  Refund approved: <b>{peso(dispute.refundAmount)}</b>. Issue it from the
                  Refunds page if you haven't already.
                </p>
              )}
            </div>
          )}

          <DisputeThread
            dispute={dispute}
            canReply={isOpen}
            allowInternal
            onPosted={() => {
              load();
              onChanged();
            }}
          />

          {resolving && (
            <ResolveDialog
              dispute={dispute}
              onClose={() => setResolving(false)}
              onDone={() => {
                setResolving(false);
                load();
                onChanged();
              }}
            />
          )}
        </>
      )}
    </Modal>
  );
}

function ResolveDialog({ dispute, onClose, onDone }) {
  const [form, setForm] = useState({
    resolutionType: "NO_FAULT_FOUND",
    resolutionNotes: "",
    refundAmount: "",
    reject: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const needsAmount = ["PARTIAL_REFUND", "FULL_REFUND"].includes(form.resolutionType);
  const canSubmit =
    form.resolutionNotes.trim().length >= 5 && (!needsAmount || Number(form.refundAmount) > 0);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await api.patch(`/disputes/${dispute.id}/resolve`, {
        resolutionType: form.resolutionType,
        resolutionNotes: form.resolutionNotes,
        ...(needsAmount ? { refundAmount: Number(form.refundAmount) } : {}),
        reject: form.reject,
      });
      onDone();
    } catch (err) {
      setError(errorMessage(err, "Could not close the complaint"));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="Close this complaint"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose} disabled={busy}>Back</button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || !canSubmit}>
            {busy ? "Saving…" : "Close Complaint"}
          </button>
        </>
      }
    >
      {error && <div className="alert alert-danger">{error}</div>}

      <div className="field">
        <label htmlFor="resolutionType">Outcome</label>
        <select
          id="resolutionType"
          value={form.resolutionType}
          onChange={(e) => setForm({ ...form, resolutionType: e.target.value })}
        >
          {RESOLUTIONS.map((r) => (
            <option key={r.value} value={r.value}>{r.label}</option>
          ))}
        </select>
      </div>

      {needsAmount && (
        <div className="field">
          <label htmlFor="refundAmount">Refund amount (₱)</label>
          <input
            id="refundAmount"
            type="number"
            min="1"
            step="0.01"
            value={form.refundAmount}
            onChange={(e) => setForm({ ...form, refundAmount: e.target.value })}
          />
          <p className="field-hint">
            This records the decision. The money is moved separately from the Refunds
            page, so there's a single audit trail for cash leaving the business.
          </p>
        </div>
      )}

      <div className="field">
        <label htmlFor="resolutionNotes">What are you telling the customer?</label>
        <textarea
          id="resolutionNotes"
          rows={4}
          value={form.resolutionNotes}
          onChange={(e) => setForm({ ...form, resolutionNotes: e.target.value })}
          placeholder="This is sent to the customer, so write it for them."
        />
      </div>

      <label className="inline-check">
        <input
          type="checkbox"
          checked={form.reject}
          onChange={(e) => setForm({ ...form, reject: e.target.checked })}
        />
        Close as <b>not upheld</b> (we don't consider this our fault)
      </label>
    </Modal>
  );
}
