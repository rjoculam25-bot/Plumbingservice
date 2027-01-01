import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { errorMessage } from "../api/client";
import PasswordStrength, { passwordProblems } from "../components/PasswordStrength";

export default function Register() {
  const { register, loading } = useAuth();
  const navigate = useNavigate();

  const [form, setForm] = useState({ fullName: "", email: "", phone: "", password: "" });
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});

  const problems = passwordProblems(form.password);
  const canSubmit = form.fullName && form.email && problems.length === 0;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setFieldErrors({});

    try {
      const result = await register(form);
      navigate(result.verificationEmailSent ? "/customer" : "/customer/settings", {
        state: { verificationEmailSent: result.verificationEmailSent },
      });
    } catch (err) {
      setError(errorMessage(err, "Registration failed"));

      // The API returns per-field details; surface them next to the inputs.
      const details = err?.response?.data?.details;
      if (Array.isArray(details)) {
        setFieldErrors(Object.fromEntries(details.map((d) => [d.field, d.message])));
      }
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <Link to="/" className="auth-back">&larr; Back to site</Link>
        <h2>Create Your Account</h2>
        <p className="muted" style={{ marginTop: -8 }}>Book plumbing services in minutes</p>

        {error && <div className="alert alert-danger">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="fullName">Full Name</label>
            <input
              id="fullName"
              required
              autoComplete="name"
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            />
            {fieldErrors.fullName && <p className="field-error">{fieldErrors.fullName}</p>}
          </div>

          <div className="field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
            {fieldErrors.email && <p className="field-error">{fieldErrors.email}</p>}
            <p className="field-hint">We'll send a confirmation link here.</p>
          </div>

          <div className="field">
            <label htmlFor="phone">Mobile Number</label>
            <input
              id="phone"
              autoComplete="tel"
              inputMode="tel"
              placeholder="09171234567"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
            {fieldErrors.phone && <p className="field-error">{fieldErrors.phone}</p>}
            <p className="field-hint">
              Optional, but it's how we text you when your plumber is on the way.
            </p>
          </div>

          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              required
              autoComplete="new-password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
            {fieldErrors.password && <p className="field-error">{fieldErrors.password}</p>}
            <PasswordStrength password={form.password} />
          </div>

          <button className="btn btn-primary btn-block" type="submit" disabled={loading || !canSubmit}>
            {loading ? "Creating account…" : "Create Account"}
          </button>

          <p className="muted" style={{ fontSize: 12.5, marginTop: 14 }}>
            By creating an account you agree to our <Link to="/terms">Terms of Service</Link> and{" "}
            <Link to="/privacy">Privacy Policy</Link>.
          </p>
        </form>

        <p style={{ marginTop: 18, fontSize: 14 }}>
          Already have an account? <Link to="/login">Log in</Link>
        </p>
      </div>
    </div>
  );
}
