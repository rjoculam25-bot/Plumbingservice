import { useCallback, useEffect, useState } from "react";
import api, { errorMessage, downloadFile } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { peso } from "../../utils/constants";

/** First day of the current month, as YYYY-MM-DD. */
function monthStart() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
}

const PRESETS = [
  { id: "month", label: "This month" },
  { id: "quarter", label: "Last 90 days" },
  { id: "year", label: "This year" },
  { id: "all", label: "All time" },
];

function rangeFor(preset) {
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date();

  switch (preset) {
    case "month":
      return { from: monthStart(), to: today };
    case "quarter":
      return { from: new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10), to: today };
    case "year":
      return { from: new Date(now.getFullYear(), 0, 1).toISOString().slice(0, 10), to: today };
    default:
      return { from: "", to: "" };
  }
}

export default function FinanceReports() {
  const { user } = useAuth();
  const [preset, setPreset] = useState("month");
  const [range, setRange] = useState(rangeFor("month"));
  const [summary, setSummary] = useState(null);
  const [byMethod, setByMethod] = useState({});
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState("");

  const params = { ...(range.from ? { from: range.from } : {}), ...(range.to ? { to: range.to } : {}) };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, t] = await Promise.all([
        api.get("/finance/summary", { params }),
        api.get("/finance/transactions", { params }),
      ]);
      setSummary(s.data.summary);
      setByMethod(s.data.byMethod || {});
      setTransactions(t.data);
      setError("");
    } catch (err) {
      setError(errorMessage(err, "Could not load financial data"));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to]);

  useEffect(() => {
    load();
  }, [load]);

  const choosePreset = (id) => {
    setPreset(id);
    setRange(rangeFor(id));
  };

  const doExport = async (kind) => {
    setExporting(kind);
    const stamp = new Date().toISOString().slice(0, 10);
    const map = {
      transactions: [`/finance/export/transactions.csv`, `transactions-${stamp}.csv`],
      bookings: [`/finance/export/bookings.csv`, `bookings-${stamp}.csv`],
      pdf: [`/finance/export/summary.pdf`, `finance-report-${stamp}.pdf`],
    };
    const [path, filename] = map[kind];
    const query = new URLSearchParams(params).toString();

    try {
      await downloadFile(query ? `${path}?${query}` : path, filename);
    } catch (err) {
      alert(errorMessage(err, "Export failed"));
    } finally {
      setExporting("");
    }
  };

  return (
    <div>
      {error && <div className="alert alert-danger">{error}</div>}

      <div className="card">
        <div className="card-head">
          <h3>Reporting period</h3>
          <div className="filter-row">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                className={`chip ${preset === p.id ? "chip-active" : ""}`}
                onClick={() => choosePreset(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="inline-form">
          <label>
            From
            <input
              type="date"
              value={range.from}
              onChange={(e) => {
                setPreset("custom");
                setRange({ ...range, from: e.target.value });
              }}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={range.to}
              onChange={(e) => {
                setPreset("custom");
                setRange({ ...range, to: e.target.value });
              }}
            />
          </label>
        </div>

        <div className="export-row">
          <span className="muted small">Hand-off to your accountant:</span>
          <button className="btn btn-secondary btn-sm" onClick={() => doExport("transactions")} disabled={!!exporting}>
            {exporting === "transactions" ? "Preparing…" : "⬇ Transactions CSV"}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => doExport("bookings")} disabled={!!exporting}>
            {exporting === "bookings" ? "Preparing…" : "⬇ Bookings CSV"}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => doExport("pdf")} disabled={!!exporting}>
            {exporting === "pdf" ? "Preparing…" : "⬇ Summary PDF"}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="card">Loading…</div>
      ) : (
        <>
          <div className="stat-grid stat-grid-4">
            <StatCard label="Revenue collected" value={peso(summary?.revenue)} tone="ok" />
            <StatCard label="Expenses" value={peso(summary?.expenses)} tone="warn" />
            <StatCard label="Refunds" value={peso(summary?.refunds)} tone="danger" />
            <StatCard label="Net income" value={peso(summary?.netIncome)} tone="accent" />
          </div>

          {summary?.receivables > 0 && (
            <div className="alert alert-warn">
              <b>{peso(summary.receivables)} still uncollected</b> across bookings in this
              period — worth chasing before it ages further.
            </div>
          )}

          {Object.keys(byMethod).length > 0 && (
            <div className="card">
              <h3>Collected by method</h3>
              <p className="muted small">
                Reconcile cash against the tin, and online against your PayMongo payout report.
              </p>
              <table className="table">
                <thead><tr><th>Method</th><th>Amount</th></tr></thead>
                <tbody>
                  {Object.entries(byMethod).map(([method, amount]) => (
                    <tr key={method}>
                      <td>{method === "ONLINE" ? "Online (PayMongo)" : method === "CASH" ? "Cash" : method}</td>
                      <td><b>{peso(amount)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {user.role !== "SUPER_ADMIN" && (
            <p className="muted" style={{ marginBottom: 16 }}>
              You have view-only access to financial reports. Contact the Super Admin for edits.
            </p>
          )}

          <div className="card">
            <h3>Transactions ({transactions.length})</h3>
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Document</th>
                  <th>Type</th>
                  <th>Description</th>
                  <th>Status</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((t) => {
                  const isCredit = t.type === "BOOKING_PAYMENT";
                  return (
                    <tr key={t.id}>
                      <td>{new Date(t.createdAt).toLocaleDateString()}</td>
                      <td><code>{t.documentNo || "—"}</code></td>
                      <td>{t.type.replace(/_/g, " ")}</td>
                      <td>{t.description}</td>
                      <td>
                        <span className={`pill ${t.paymentStatus === "PAID" ? "pill-completed" : "pill-pending"}`}>
                          {t.paymentStatus}
                        </span>
                      </td>
                      <td className={isCredit ? "amount-credit" : "amount-debit"}>
                        {isCredit ? "" : "−"}{peso(t.amount)}
                      </td>
                    </tr>
                  );
                })}
                {transactions.length === 0 && (
                  <tr><td colSpan={6} className="center muted">No transactions in this period.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function StatCard({ label, value, tone }) {
  return (
    <div className={`stat-card stat-${tone}`}>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}
