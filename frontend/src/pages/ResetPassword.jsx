import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import api, { errorMessage } from "../api/client";
import PasswordStrength, { passwordProblems } from "../components/PasswordStrength";

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") || "";
  const navigate = useNavigate();

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const problems = passwordProblems(password);
  const mismatch = confirm.length > 0 && password !== confirm;
  const canSubmit = token && problems.length === 0 && !mismatch && confirm.length > 0;

  const submit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;

    setBusy(true);
    setError("");
    try {
      await api.post("/auth/reset-password", { token, password });
      // Every existing session was revoked server-side, so any stale tokens in
      // this browser are already dead — clear them rather than leave them around.
      localStorage.removeItem("accessToken");
      localStorage.removeItem("refreshToken");
      localStorage.removeItem("user");
      setDone(true);
      setTimeout(() => navigate("/login"), 2500);
    } catch (err) {
      setError(errorMessage(err, "Could not reset your password"));
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <div className="auth-wrap">
        <div className="auth-card">
          <h2>Link not valid</h2>
          <p className="muted">
            This reset link is missing its token. It may have been broken by your email
            client. Request a fresh one and open it directly.
          </p>
          <Link to="/forgot-password" className="btn btn-primary btn-block">
            Request a new link
          </Link>
        </div>
      </div>
    );
  }

  if (done) {
    return (
      <div className="auth-wrap">
        <div className="auth-card">
          <div className="auth-icon">✅</div>
          <h2>Password updated</h2>
          <p className="muted">
            For safety, every device signed in to this account has been logged out.
            Taking you to the sign-in page…
          </p>
          <Link to="/login" className="btn btn-primary btn-block">Sign in now</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <h2>Choose a new password</h2>

        {error && <div className="alert alert-danger">{error}</div>}

        <div className="field">
          <label htmlFor="password">New password</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            autoFocus
            required
          />
          <PasswordStrength password={password} />
        </div>

        <div className="field">
          <label htmlFor="confirm">Confirm new password</label>
          <input
            id="confirm"
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
            required
          />
          {mismatch && <p className="field-error">Passwords don't match</p>}
        </div>

        <button className="btn btn-primary btn-block" disabled={busy || !canSubmit}>
          {busy ? "Updating…" : "Update Password"}
        </button>
      </form>
    </div>
  );
}
