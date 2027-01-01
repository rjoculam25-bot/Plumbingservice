import { useCallback, useEffect, useState } from "react";
import api, { errorMessage } from "../../api/client";
import Modal from "../../components/Modal";
import { peso } from "../../utils/constants";

const STATUS_PILL = {
  PENDING_ACTIVATION: "pill-pending",
  ACTIVE: "pill-approved",
  COMPLETED: "pill-completed",
  DEFAULTED: "pill-rejected",
  CANCELLED: "pill-rejected",
};

const INSTALLMENT_PILL = {
  SCHEDULED: "pill-pending",
  DUE: "pill-approved",
  PAID: "pill-completed",
  OVERDUE: "pill-rejected",
  WAIVED: "pill-rejected",
};

/**
 * Staff view of in-house financing: approve applications, watch for arrears, and
 * waive an instalment where that's the right call.
 */
export default function InstallmentPlans() {
  const [plans, setPlans] = useState([]);
  const [filter, setFilter] = useState("PENDING_ACTIVATION");
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/installments", {
        params: filter === "ALL" ? {} : { status: filter },
      });
      setPlans(data);
      setError("");
    } catch (err) {
      setError(errorMessage(err, "Could not load payment plans"));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);

  const totalOverdue = plans.reduce((s, p) => s + Number(p.overdueAmount || 0), 0);

  return (
    <div>
      {error && <div className="alert alert-danger">{error}</div>}

      {totalOverdue > 0 && (
        <div className="alert alert-warn">
          <b>{peso(totalOverdue)} in overdue instalments</b> across these plans. Customers
          have been notified automatically, but the larger balances are usually worth a call.
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <h3>Payment Plans</h3>
          <div className="filter-row">
            {[
              ["PENDING_ACTIVATION", "Awaiting approval"],
              ["ACTIVE", "Active"],
              ["COMPLETED", "Completed"],
              ["ALL", "All"],
            ].map(([value, label]) => (
              <button
                key={value}
                className={`chip ${filter === value ? "chip-active" : ""}`}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <p className="muted">Loading…</p>
        ) : plans.length === 0 ? (
          <div className="empty-state"><p>No payment plans in this view.</p></div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Service</th>
                <th>Total</th>
                <th>Term</th>
                <th>Monthly</th>
                <th>Status</th>
                <th>Arrears</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {plans.map((p) => (
                <tr key={p.id} className={p.overdueCount > 0 ? "row-danger" : ""}>
                  <td>
                    {p.booking?.customer?.fullName}
                    <br />
                    <span className="muted small">{p.booking?.customer?.phone || p.booking?.customer?.email}</span>
                  </td>
                  <td>{p.booking?.serviceCategory?.name}</td>
                  <td>{peso(p.totalAmount)}</td>
                  <td>{p.termMonths} mo</td>
                  <td>{peso(p.monthlyAmount)}</td>
                  <td>
                    <span className={`pill ${STATUS_PILL[p.status]}`}>
                      {p.status.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td>
                    {p.overdueCount > 0 ? (
                      <b className="amount-debit">{peso(p.overdueAmount)}</b>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    <button className="btn btn-secondary btn-sm" onClick={() => setSelected(p)}>
                      {p.status === "PENDING_ACTIVATION" ? "Review" : "Open"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {selected && (
        <PlanDialog
          plan={selected}
          onClose={() => setSelected(null)}
          onChanged={() => {
            setSelected(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function PlanDialog({ plan, onClose, onChanged }) {
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");

  const load = useCallback(() => {
    api
      .get(`/installments/bookings/${plan.bookingId}`)
      .then(({ data }) => setDetail(data))
      .catch((err) => setError(errorMessage(err)));
  }, [plan.bookingId]);

  useEffect(() => {
    load();
  }, [load]);

  const decide = async (approve) => {
    if (!approve && reason.trim().length < 3) {
      setError("Give a short reason so the customer knows why.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      await api.patch(`/installments/plans/${plan.id}/approve`, {
        approve,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      onChanged();
    } catch (err) {
      setError(errorMessage(err, "Could not update the plan"));
      setBusy(false);
    }
  };

  const waive = async (installmentId) => {
    const why = window.prompt("Why is this instalment being waived?");
    if (!why) return;

    try {
      await api.patch(`/installments/${installmentId}/waive`, { reason: why });
      load();
    } catch (err) {
      alert(errorMessage(err));
    }
  };

  const isPending = plan.status === "PENDING_ACTIVATION";

  return (
    <Modal
      open
      title={`Payment plan — ${plan.booking?.customer?.fullName || ""}`}
      onClose={onClose}
      width={720}
      footer={
        isPending ? (
          <>
            <button className="btn btn-ghost" onClick={() => decide(false)} disabled={busy}>
              Decline
            </button>
            <button className="btn btn-primary" onClick={() => decide(true)} disabled={busy}>
              {busy ? "Saving…" : "Approve Plan"}
            </button>
          </>
        ) : (
          <button className="btn btn-secondary" onClick={onClose}>Close</button>
        )
      }
    >
      {error && <div className="alert alert-danger">{error}</div>}

      <dl className="booking-meta">
        <div><dt>Job total</dt><dd>{peso(plan.totalAmount)}</dd></div>
        <div><dt>Down payment</dt><dd>{peso(plan.downPaymentAmount)}</dd></div>
        <div><dt>Financed</dt><dd>{peso(plan.financedAmount)}</dd></div>
        <div><dt>Service fee</dt><dd>{plan.interestRatePct}%</dd></div>
        <div><dt>Term</dt><dd>{plan.termMonths} months at {peso(plan.monthlyAmount)}</dd></div>
        <div><dt>Address</dt><dd>{plan.booking?.serviceAddress}</dd></div>
      </dl>

      {isPending && (
        <>
          <div className="alert alert-info">
            Approving makes the first instalment immediately payable and emails the
            customer. Check they've settled previous jobs before extending credit.
          </div>
          <div className="field">
            <label htmlFor="planReason">Note to the customer (required if declining)</label>
            <textarea
              id="planReason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </>
      )}

      <h4 style={{ marginTop: 18 }}>Schedule</h4>

      {!detail ? (
        <p className="muted">Loading schedule…</p>
      ) : (
        <>
          {detail.progress && (
            <p className="muted small">
              {detail.progress.paidCount} of {detail.progress.totalCount} paid ·{" "}
              {peso(detail.progress.remainingAmount)} remaining
            </p>
          )}

          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Due</th>
                <th>Amount</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {detail.installments?.map((i) => (
                <tr key={i.id} className={i.status === "OVERDUE" ? "row-danger" : ""}>
                  <td>{i.sequence}</td>
                  <td>{new Date(i.dueDate).toLocaleDateString()}</td>
                  <td>{peso(i.amount)}</td>
                  <td>
                    <span className={`pill ${INSTALLMENT_PILL[i.status]}`}>{i.status}</span>
                  </td>
                  <td>
                    {!["PAID", "WAIVED"].includes(i.status) && (
                      <button className="btn btn-ghost btn-sm" onClick={() => waive(i.id)}>
                        Waive
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Modal>
  );
}
