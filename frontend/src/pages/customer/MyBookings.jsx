import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import api, { errorMessage, downloadFile } from "../../api/client";
import Modal from "../../components/Modal";
import RepairPhotoGallery from "../../components/RepairPhotoGallery";
import {
  TIME_WINDOWS,
  BOOKING_STATUS_PILL,
  MODIFIABLE_STATUSES,
  peso,
} from "../../utils/constants";

export default function MyBookings() {
  const [bookings, setBookings] = useState([]);
  const [changeOrders, setChangeOrders] = useState({});
  const [payments, setPayments] = useState({});
  const [paymentSummaries, setPaymentSummaries] = useState({});
  const [documents, setDocuments] = useState({});
  const [paying, setPaying] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Which booking each dialog is acting on (null = closed).
  const [cancelling, setCancelling] = useState(null);
  const [rescheduling, setRescheduling] = useState(null);
  const [financing, setFinancing] = useState(null);

  const [searchParams, setSearchParams] = useSearchParams();

  const load = useCallback(async () => {
    try {
      const { data } = await api.get("/bookings/mine");
      setBookings(data);

      // Per-booking side data. Promise.allSettled rather than Promise.all so one
      // failing lookup doesn't blank the entire page.
      const settle = async (fn) => {
        const results = await Promise.allSettled(data.map(fn));
        return Object.fromEntries(
          results
            .map((r, i) => (r.status === "fulfilled" ? [data[i].id, r.value] : null))
            .filter(Boolean)
        );
      };

      const [co, pay, summaries, docs] = await Promise.all([
        settle((b) => api.get(`/change-orders/booking/${b.id}`).then((r) => r.data)),
        settle((b) => api.get(`/payments/bookings/${b.id}`).then((r) => r.data)),
        settle((b) => api.get(`/protection/bookings/${b.id}/payment-summary`).then((r) => r.data)),
        settle((b) => api.get(`/documents/bookings/${b.id}`).then((r) => r.data)),
      ]);

      setChangeOrders(co);
      setPayments(pay);
      setPaymentSummaries(summaries);
      setDocuments(docs);
      setError("");
    } catch (err) {
      setError(errorMessage(err, "Could not load your bookings"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // PayMongo redirects back before its webhook has necessarily landed, so poll
  // briefly to pick up the confirmation rather than showing a stale "unpaid".
  useEffect(() => {
    if (!searchParams.get("payment")) return undefined;

    let attempts = 0;
    const interval = setInterval(() => {
      load();
      attempts += 1;
      if (attempts >= 5) clearInterval(interval);
    }, 2000);

    return () => clearInterval(interval);
  }, [searchParams, load]);

  const respond = async (id, decision) => {
    try {
      await api.patch(`/change-orders/${id}/respond`, { decision });
      load();
    } catch (err) {
      alert(errorMessage(err));
    }
  };

  const startCheckout = async (bookingId, kind) => {
    setPaying(bookingId);
    try {
      const { data } = await api.post(`/payments/bookings/${bookingId}/${kind}-checkout`);
      window.location.href = data.checkoutUrl;
    } catch (err) {
      alert(errorMessage(err, `Could not start the ${kind} payment`));
      setPaying("");
    }
  };

  const paymentResult = searchParams.get("payment");

  if (loading) return <div className="card">Loading your bookings…</div>;

  return (
    <div>
      {paymentResult && (
        <div className={`alert ${paymentResult === "success" ? "alert-success" : "alert-warn"}`}>
          {paymentResult === "success"
            ? "Payment received — it may take a few seconds to show below. Thank you!"
            : "Payment was cancelled. You can try again whenever you're ready."}
          <button className="linkish" style={{ marginLeft: 10 }} onClick={() => setSearchParams({})}>
            Dismiss
          </button>
        </div>
      )}

      {error && <div className="alert alert-danger">{error}</div>}

      <PendingChangeOrders changeOrders={changeOrders} onRespond={respond} />

      <div className="card">
        <div className="card-head">
          <h3>My Bookings</h3>
          <Link to="/customer" className="btn btn-primary btn-sm">Book a Service</Link>
        </div>

        {bookings.length === 0 ? (
          <div className="empty-state">
            <p>No bookings yet.</p>
            <Link to="/customer" className="btn btn-primary">Book your first service</Link>
          </div>
        ) : (
          <div className="booking-list">
            {bookings.map((b) => (
              <BookingCard
                key={b.id}
                booking={b}
                payment={payments[b.id]}
                paymentSummary={paymentSummaries[b.id]}
                docs={documents[b.id]}
                paying={paying === b.id}
                onPayDeposit={() => startCheckout(b.id, "deposit")}
                onPayBalance={() => startCheckout(b.id, "balance")}
                onCancel={() => setCancelling(b)}
                onReschedule={() => setRescheduling(b)}
                onFinance={() => setFinancing(b)}
                onPaymentSubmitted={load}
              />
            ))}
          </div>
        )}
      </div>

      <CancelDialog
        booking={cancelling}
        onClose={() => setCancelling(null)}
        onDone={() => {
          setCancelling(null);
          load();
        }}
      />
      <RescheduleDialog
        booking={rescheduling}
        onClose={() => setRescheduling(null)}
        onDone={() => {
          setRescheduling(null);
          load();
        }}
      />
      <FinancingDialog
        booking={financing}
        onClose={() => setFinancing(null)}
        onDone={() => {
          setFinancing(null);
          load();
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------

function BookingCard({
  booking: b,
  payment,
  paymentSummary,
  docs,
  paying,
  onPayDeposit,
  onPayBalance,
  onCancel,
  onReschedule,
  onFinance,
  onPaymentSubmitted,
}) {
  const canModify = MODIFIABLE_STATUSES.includes(b.status);
  const isClosed = ["COMPLETED", "CANCELLED", "REJECTED"].includes(b.status);
  const canDispute = ["COMPLETED", "CANCELLED", "IN_PROGRESS", "ARRIVED", "EN_ROUTE"].includes(b.status);
  const displayStatus = b.inspectionOnly && b.status === "COMPLETED"
    ? "COMPLETED_INSPECTION_ONLY"
    : b.status;

  // Hours until the appointment decides whether the free-change window has passed.
  const hoursUntil = (new Date(b.scheduledDate) - Date.now()) / 3600000;
  const insideCutoff = hoursUntil < 4 && hoursUntil > -24;

  return (
    <article className="booking-card">
      <header className="booking-card-head">
        <div>
          <h4>{b.serviceCategory?.name}</h4>
          <p className="muted small">
            {new Date(b.scheduledDate).toLocaleDateString()} · {b.scheduledTimeWindow || "Time not set"}
          </p>
        </div>
        <span className={`pill ${BOOKING_STATUS_PILL[b.status] || "pill-pending"}`}>
          {displayStatus.replace(/_/g, " ")}
        </span>
      </header>

      <dl className="booking-meta">
        <div>
          <dt>Plumber</dt>
          <dd>{b.plumberProfile?.user?.fullName || "Not yet assigned"}</dd>
        </div>
        <div>
          <dt>Address</dt>
          <dd>{b.serviceAddress || "Not finalised"}</dd>
        </div>
        <div>
          <dt>Estimate</dt>
          <dd>
            {b.costEstimate
              ? `${peso(b.costEstimate.estimateMin)} – ${peso(b.costEstimate.estimateMax)}`
              : "—"}
          </dd>
        </div>
        {b.arrivalPin && !isClosed && (
          <div>
            <dt>Arrival PIN</dt>
            <dd><b className="arrival-pin">{b.arrivalPin}</b> <span className="muted small">Share this with your plumber.</span></dd>
          </div>
        )}
        {b.checkinAt && (
          <div><dt>Job started</dt><dd>{new Date(b.checkinAt).toLocaleString()}</dd></div>
        )}
        {b.checkoutAt && (
          <div><dt>Job finished</dt><dd>{new Date(b.checkoutAt).toLocaleString()}</dd></div>
        )}
        {b.recurrenceInterval && b.recurrenceInterval !== "NONE" && (
          <div>
            <dt>Maintenance plan</dt>
            <dd className="accent">
              🔁 {b.recurrenceInterval === "MONTHLY" ? "Every month"
                : b.recurrenceInterval === "QUARTERLY" ? "Every 3 months" : "Once a year"}
            </dd>
          </div>
        )}
      </dl>

      <RepairPhotoGallery
        photoUrls={b.assessmentForm?.photoUrls}
        title="Your repair photos"
      />
      <RepairPhotoGallery
        photoUrls={[b.beforePhotoUrl, b.duringPhotoUrl, b.finishedPhotoUrl].filter(Boolean)}
        title="Plumber’s work proof photos"
      />

      {b.status === "CANCELLED" && b.cancellationReason && (
        <p className="muted small">Cancelled: {b.cancellationReason}</p>
      )}

      <PaymentRow
        booking={b}
        payment={payment}
        pendingManualPayment={paymentSummary?.pendingSubmission}
        paying={paying}
        onPayDeposit={onPayDeposit}
        onPayBalance={onPayBalance}
      />
      {["IN_PROGRESS", "COMPLETED"].includes(b.status) && paymentSummary && (
        <DirectPaymentForm
          booking={b}
          summary={paymentSummary}
          onSubmitted={onPaymentSubmitted}
        />
      )}

      <footer className="booking-actions">
        {canModify && (
          <>
            <button className="btn btn-secondary btn-sm" onClick={onReschedule} disabled={insideCutoff}>
              Reschedule
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onCancel}>
              Cancel
            </button>
          </>
        )}

        {insideCutoff && canModify && (
          <span className="muted small">
            Within 4 hours of your slot — please call us to make changes.
          </span>
        )}

        {!b.installmentPlan && payment && !payment.balancePaid && b.costEstimate
          && Number(b.costEstimate.estimateMax) >= 10000 && (
          <button className="btn btn-ghost btn-sm" onClick={onFinance}>
            Payment plan
          </button>
        )}

        {docs?.invoice && (
          <button
            className="btn btn-ghost btn-sm"
            onClick={() =>
              downloadFile(`/documents/bookings/${b.id}/invoice`, `invoice-${docs.invoice.documentNo}.pdf`)
            }
          >
            Invoice PDF
          </button>
        )}

        {docs?.receipts?.map((r) => (
          <button
            key={r.transactionId}
            className="btn btn-ghost btn-sm"
            onClick={() =>
              downloadFile(`/documents/receipts/${r.transactionId}`, `receipt-${r.documentNo || r.transactionId}.pdf`)
            }
          >
            {r.type === "REFUND" ? "Refund" : "Receipt"} {r.documentNo || ""}
          </button>
        ))}

        {canDispute && (
          <Link to={`/customer/support?bookingId=${b.id}`} className="btn btn-ghost btn-sm">
            Report a problem
          </Link>
        )}

        {isClosed && b.status === "COMPLETED" && !b.review && (
          <Link to={`/customer/bookings?review=${b.id}`} className="btn btn-ghost btn-sm">
            Leave a review
          </Link>
        )}
      </footer>
    </article>
  );
}

function PaymentRow({ booking: b, payment, pendingManualPayment, paying, onPayDeposit, onPayBalance }) {
  if (!payment) return null;
  if (pendingManualPayment) return null;

  if (!payment.depositPaid) {
    if (!b.serviceAddress) {
      return <p className="muted small">Finalise your schedule and address to pay the deposit.</p>;
    }
    return (
      <div className="pay-row">
        <button className="btn btn-primary btn-sm" disabled={paying} onClick={onPayDeposit}>
          {paying ? "Redirecting…" : `Pay Deposit (${peso(payment.depositAmount || 0)})`}
        </button>
      </div>
    );
  }

  if (b.status === "COMPLETED" && !payment.balancePaid && payment.outstandingBalance > 0) {
    return (
      <div className="pay-row">
        <button className="btn btn-primary btn-sm" disabled={paying} onClick={onPayBalance}>
          {paying ? "Redirecting…" : `Pay Balance (${peso(payment.outstandingBalance)})`}
        </button>
      </div>
    );
  }

  if (payment.balancePaid) {
    return <div className="pay-row"><span className="pill pill-completed">Fully paid</span></div>;
  }

  return <div className="pay-row"><span className="pill pill-approved">Deposit paid ✓</span></div>;
}

function DirectPaymentForm({ booking, summary, onSubmitted }) {
  const [options, setOptions] = useState(null);
  const [method, setMethod] = useState("GCASH");
  const [referenceNo, setReferenceNo] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    api.get("/protection/payment-options")
      .then(({ data }) => setOptions(data))
      .catch((err) => setMessage(errorMessage(err, "Payment details could not be loaded.")));
  }, []);

  const methodOptions = options
    ? [
        ["GCASH", "GCash", options.gcash],
        ["MAYA", "Maya", options.maya],
        ["BANK_TRANSFER", "Bank transfer", options.bankTransfer],
      ].filter(([, , account]) => account?.enabled)
    : [];

  if (summary.pendingSubmission) {
    return (
      <div className="pay-row">
        <span className="pill pill-pending">
          {summary.pendingSubmission.method.replace(/_/g, " ")} reference submitted · waiting for company verification
        </span>
      </div>
    );
  }
  if (summary.overpayment > 0.009) {
    return (
      <section className="direct-payment">
        <h4>Refund to arrange</h4>
        <p>
          Your payment is {peso(summary.overpayment)} above the official total.
          Please contact Safe Hands to arrange the refund. The job cannot be closed until it is recorded.
        </p>
      </section>
    );
  }
  if (summary.balancePaid || summary.outstanding <= 0) return null;
  if (!options) {
    return (
      <section className="direct-payment">
        <h4>Pay the company directly</h4>
        {message
          ? <p className="alert alert-warn">{message}</p>
          : <p className="muted small">Loading the company’s payment details…</p>}
      </section>
    );
  }
  if (!methodOptions.length) {
    return (
      <section className="direct-payment">
        <h4>Pay the company directly</h4>
        <p>Electronic transfer details are not set up yet. Ask your plumber about cash payment. They will show the official amount and ask you to sign before recording it.</p>
      </section>
    );
  }

  const selectedOption = methodOptions.find(([value]) => value === method) || methodOptions[0];
  const selectedMethod = selectedOption[0];
  const account = selectedOption[2];
  const submit = async () => {
    setBusy(true);
    setMessage("");
    try {
      await api.post(`/protection/bookings/${booking.id}/payment`, { method: selectedMethod, referenceNo });
      setMessage("Thanks. Your payment reference was sent to the company for verification.");
      onSubmitted();
    } catch (err) {
      setMessage(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="direct-payment">
      <h4>Pay the company directly</h4>
      <p>Amount due: <b>{peso(summary.outstanding)}</b></p>
      <div className="field">
        <label htmlFor={`payment-method-${booking.id}`}>Payment method</label>
        <select id={`payment-method-${booking.id}`} value={selectedMethod} onChange={(event) => setMethod(event.target.value)}>
          {methodOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      {account && (account.qrImageUrl || account.bankName || account.accountName || account.accountNumber) ? (
        <div className="payment-instructions">
          {account.qrImageUrl && <img src={account.qrImageUrl} alt={`${method} company payment QR`} />}
          {account.bankName && <p><b>Bank:</b> {account.bankName}</p>}
          {account.accountName && <p><b>Account name:</b> {account.accountName}</p>}
          {account.accountNumber && <p><b>Account number:</b> {account.accountNumber}</p>}
        </div>
      ) : (
        <p className="muted small">Company payment details are being set up. Contact Safe Hands before transferring.</p>
      )}
      <div className="field">
        <label htmlFor={`payment-reference-${booking.id}`}>Transfer reference number</label>
        <input
          id={`payment-reference-${booking.id}`}
          value={referenceNo}
          onChange={(event) => setReferenceNo(event.target.value)}
          placeholder="Enter the reference from your app"
        />
      </div>
      {message && <p className="alert alert-info">{message}</p>}
      <button className="btn btn-primary btn-sm" disabled={busy || !account?.enabled || referenceNo.trim().length < 4} onClick={submit}>
        {busy ? "Sending…" : "I’ve paid · Send reference"}
      </button>
    </section>
  );
}

// ---------------------------------------------------------------------------

function PendingChangeOrders({ changeOrders, onRespond }) {
  const pending = Object.values(changeOrders)
    .flat()
    .filter((o) => o?.status === "PENDING_APPROVAL");

  if (!pending.length) return null;

  return (
    <div className="card card-attention">
      <h3>⚠️ Additional work needs your approval</h3>
      <p className="muted">
        Your plumber found something beyond the original scope. Nothing extra is charged
        until you approve it.
      </p>

      {pending.map((o) => (
        <div key={o.id} className="change-order">
          <p><b>What's needed:</b> {o.reason}</p>
          <p><b>Additional cost:</b> {peso(o.additionalCost)}</p>
          <div className="booking-actions">
            <button className="btn btn-primary btn-sm" onClick={() => onRespond(o.id, "APPROVE")}>
              Approve
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => onRespond(o.id, "DECLINE")}>
              Decline
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------

function CancelDialog({ booking, onClose, onDone }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setReason("");
    setError("");
  }, [booking]);

  if (!booking) return null;

  const hoursUntil = (new Date(booking.scheduledDate) - Date.now()) / 3600000;
  const isLate = hoursUntil < 4;

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await api.patch(`/bookings/${booking.id}/cancel`, { reason });
      onDone();
    } catch (err) {
      setError(errorMessage(err, "Could not cancel the booking"));
      setBusy(false);
    }
  };

  return (
    <Modal
      open={!!booking}
      title="Cancel this booking?"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Keep booking
          </button>
          <button className="btn btn-danger" onClick={submit} disabled={busy}>
            {busy ? "Cancelling…" : "Yes, cancel it"}
          </button>
        </>
      }
    >
      {error && <div className="alert alert-danger">{error}</div>}

      <p>
        <b>{booking.serviceCategory?.name}</b> on{" "}
        {new Date(booking.scheduledDate).toLocaleDateString()} at {booking.scheduledTimeWindow}.
      </p>

      {isLate ? (
        <div className="alert alert-warn">
          This appointment is less than 4 hours away. Cancelling now counts as a late
          cancellation and a fee may apply — our team will be in touch about it.
        </div>
      ) : (
        <div className="alert alert-success">
          You're cancelling ahead of the 4-hour cutoff, so no cancellation fee applies.
          Any deposit you've paid will be reviewed for refund.
        </div>
      )}

      <div className="field">
        <label htmlFor="cancelReason">Reason (optional)</label>
        <textarea
          id="cancelReason"
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Helps us improve — e.g. fixed it myself, found another provider, timing no longer works."
        />
      </div>
    </Modal>
  );
}

function RescheduleDialog({ booking, onClose, onDone }) {
  const [form, setForm] = useState({ scheduledDate: "", scheduledTimeWindow: TIME_WINDOWS[0] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!booking) return;
    setForm({
      scheduledDate: new Date(booking.scheduledDate).toISOString().slice(0, 10),
      scheduledTimeWindow: booking.scheduledTimeWindow || TIME_WINDOWS[0],
    });
    setError("");
  }, [booking]);

  if (!booking) return null;

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await api.patch(`/bookings/${booking.id}/reschedule`, form);
      onDone();
    } catch (err) {
      setError(errorMessage(err, "Could not reschedule"));
      setBusy(false);
    }
  };

  // Can't book the past.
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Modal
      open={!!booking}
      title="Reschedule booking"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || !form.scheduledDate}>
            {busy ? "Saving…" : "Confirm New Time"}
          </button>
        </>
      }
    >
      {error && <div className="alert alert-danger">{error}</div>}

      <p className="muted">
        Currently {new Date(booking.scheduledDate).toLocaleDateString()} ·{" "}
        {booking.scheduledTimeWindow}.
      </p>

      <div className="field">
        <label htmlFor="newDate">New date</label>
        <input
          id="newDate"
          type="date"
          min={today}
          value={form.scheduledDate}
          onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })}
        />
      </div>

      <div className="field">
        <label htmlFor="newWindow">New time window</label>
        <select
          id="newWindow"
          value={form.scheduledTimeWindow}
          onChange={(e) => setForm({ ...form, scheduledTimeWindow: e.target.value })}
        >
          {TIME_WINDOWS.map((w) => (
            <option key={w}>{w}</option>
          ))}
        </select>
      </div>

      <p className="field-hint">
        If your preferred plumber is already booked for that slot we'll let you know and
        you can pick another. Rescheduling sends the booking back for confirmation.
      </p>
    </Modal>
  );
}

function FinancingDialog({ booking, onClose, onDone }) {
  const [quote, setQuote] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!booking) return;
    setQuote(null);
    setSelected(null);
    setError("");
    setSubmitted(false);

    api
      .get(`/installments/bookings/${booking.id}/quote`)
      .then(({ data }) => {
        setQuote(data);
        if (data.eligible && data.options?.length) setSelected(data.options[0].termMonths);
      })
      .catch((err) => setError(errorMessage(err, "Could not load financing options")));
  }, [booking]);

  if (!booking) return null;

  const apply = async () => {
    setBusy(true);
    setError("");
    try {
      await api.post(`/installments/bookings/${booking.id}/apply`, {
        termMonths: selected,
        downPaymentAmount: quote.minimumDownPayment,
      });
      setSubmitted(true);
    } catch (err) {
      setError(errorMessage(err, "Could not submit your application"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={!!booking}
      title="Spread the cost"
      onClose={onClose}
      width={600}
      footer={
        submitted ? (
          <button className="btn btn-primary" onClick={onDone}>Done</button>
        ) : (
          <>
            <button className="btn btn-secondary" onClick={onClose} disabled={busy}>Not now</button>
            <button
              className="btn btn-primary"
              onClick={apply}
              disabled={busy || !selected || !quote?.eligible}
            >
              {busy ? "Submitting…" : "Apply for This Plan"}
            </button>
          </>
        )
      }
    >
      {error && <div className="alert alert-danger">{error}</div>}

      {submitted ? (
        <div className="center">
          <div className="auth-icon">✅</div>
          <h4>Application received</h4>
          <p className="muted">
            Our team will review it and get back to you within one business day. You'll
            get an email either way.
          </p>
        </div>
      ) : !quote ? (
        <p className="muted">Checking your options…</p>
      ) : !quote.eligible ? (
        <div className="alert alert-warn">{quote.reason}</div>
      ) : (
        <>
          <p className="muted">
            Job total <b>{peso(quote.total)}</b>. Pay{" "}
            <b>{peso(quote.minimumDownPayment)}</b> up front
            ({quote.minimumDownPaymentPct}%), then monthly instalments.
          </p>

          <div className="plan-options">
            {quote.options.map((o) => (
              <label key={o.termMonths} className={`plan-option ${selected === o.termMonths ? "selected" : ""}`}>
                <input
                  type="radio"
                  name="term"
                  checked={selected === o.termMonths}
                  onChange={() => setSelected(o.termMonths)}
                />
                <div>
                  <b>{o.termMonths} months</b>
                  <span className="plan-amount">{peso(o.monthlyAmount)}/mo</span>
                  <em>
                    {o.serviceFeePct > 0
                      ? `${o.serviceFeePct}% service fee (${peso(o.serviceFee)}) · total ${peso(o.totalRepayable)}`
                      : `No service fee · total ${peso(o.totalRepayable)}`}
                  </em>
                </div>
              </label>
            ))}
          </div>

          <div className="alert alert-info">{quote.disclosure}</div>
        </>
      )}
    </Modal>
  );
}
