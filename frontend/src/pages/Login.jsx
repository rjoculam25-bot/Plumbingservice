import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { errorMessage } from "../api/client";
import { routeForRole } from "../utils/roleRouting";

export default function Login() {
  const { login, loading } = useAuth();
  const navigate = useNavigate();

  const [form, setForm] = useState({ email: "", password: "" });
  const [twoFactorCode, setTwoFactorCode] = useState("");
  // Once the server says a second factor is needed we swap the form rather than
  // navigating, so the already-typed password stays in memory for the retry.
  const [needsTwoFactor, setNeedsTwoFactor] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setWarning("");

    try {
      const result = await login(form.email, form.password, needsTwoFactor ? twoFactorCode : undefined);

      if (result?.twoFactorRequired) {
        setNeedsTwoFactor(true);
        return;
      }
      navigate(routeForRole(result.role));
    } catch (err) {
      setError(errorMessage(err, "Could not sign you in"));
      // The API warns as the lockout threshold approaches.
      setWarning(err?.response?.data?.warning || "");
    }
  };

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <Link to="/" className="auth-back">&larr; Back to site</Link>
        <h2>{needsTwoFactor ? "Two-step verification" : "Welcome back"}</h2>

        {error && <div className="alert alert-danger">{error}</div>}
        {warning && <div className="alert alert-warn">{warning}</div>}

        {needsTwoFactor ? (
          <>
            <p className="muted">
              Enter the 6-digit code from your authenticator app. If you've lost your
              phone, one of your recovery codes will work instead.
            </p>
            <div className="field">
              <label htmlFor="twoFactorCode">Authentication code</label>
              <input
                id="twoFactorCode"
                value={twoFactorCode}
                onChange={(e) => setTwoFactorCode(e.target.value)}
                placeholder="123456 or XXXX-XXXX-XXXX"
                autoComplete="one-time-code"
                inputMode="text"
                autoFocus
                required
              />
            </div>
            <button className="btn btn-primary btn-block" disabled={loading}>
              {loading ? "Verifying…" : "Verify & Sign In"}
            </button>
            <button
              type="button"
              className="linkish"
              onClick={() => {
                setNeedsTwoFactor(false);
                setTwoFactorCode("");
                setError("");
              }}
            >
              Use a different account
            </button>
          </>
        ) : (
          <>
            <div className="field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                autoComplete="email"
                required
              />
            </div>

            <div className="field">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                autoComplete="current-password"
                required
              />
            </div>

            <div className="field-row">
              <Link to="/forgot-password" className="linkish">Forgot your password?</Link>
            </div>

            <button className="btn btn-primary btn-block" disabled={loading}>
              {loading ? "Signing in…" : "Sign In"}
            </button>

            <p className="muted center" style={{ marginTop: 18 }}>
              New here? <Link to="/register">Create an account</Link>
            </p>
          </>
        )}
      </form>
    </div>
  );
}
