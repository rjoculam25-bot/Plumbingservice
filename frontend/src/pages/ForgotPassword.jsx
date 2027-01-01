import { useState } from "react";
import { Link } from "react-router-dom";
import api, { errorMessage } from "../api/client";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.post("/auth/forgot-password", { email });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err, "Could not send the reset link"));
    } finally {
      setBusy(false);
    }
  };

  // The API deliberately returns the same response whether or not the address is
  // registered, so the UI must not imply the account exists either.
  if (sent) {
    return (
      <div className="auth-wrap">
        <div className="auth-card">
          <div className="auth-icon">📧</div>
          <h2>Check your inbox</h2>
          <p className="muted">
            If an account exists for <b>{email}</b>, we've sent it a link to reset the
            password. The link is good for one hour and can only be used once.
          </p>
          <p className="muted">
            Nothing arrived? Check your spam folder, or{" "}
            <button type="button" className="linkish" onClick={() => setSent(false)}>
              try a different address
            </button>.
          </p>
          <Link to="/login" className="btn btn-secondary btn-block" style={{ marginTop: 14 }}>
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <Link to="/login" className="auth-back">&larr; Back to sign in</Link>
        <h2>Reset your password</h2>
        <p className="muted">
          Enter the email you signed up with and we'll send you a link to set a new password.
        </p>

        {error && <div className="alert alert-danger">{error}</div>}

        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            autoFocus
            required
          />
        </div>

        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "Sending…" : "Send Reset Link"}
        </button>
      </form>
    </div>
  );
}
