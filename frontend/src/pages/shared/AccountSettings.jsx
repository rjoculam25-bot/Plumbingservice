import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import api, { errorMessage } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import PasswordStrength, { passwordProblems } from "../../components/PasswordStrength";

/**
 * Account settings: profile, notification preferences, password, two-factor and
 * active sessions. Shared by every role — staff need 2FA more than customers do.
 */
export default function AccountSettings() {
  const { user, updateUser, refreshUser } = useAuth();
  const location = useLocation();
  const [tab, setTab] = useState("profile");

  if (!user) return null;

  const TABS = [
    { id: "profile", label: "Profile" },
    { id: "notifications", label: "Notifications" },
    { id: "security", label: "Security" },
  ];

  return (
    <div>
      <div className="tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`tab ${tab === t.id ? "tab-active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "profile" && (
        <ProfileSection
          user={user}
          updateUser={updateUser}
          emailDeliveryFailed={location.state?.verificationEmailSent === false}
        />
      )}
      {tab === "notifications" && <NotificationSection user={user} updateUser={updateUser} />}
      {tab === "security" && <SecuritySection user={user} refreshUser={refreshUser} />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function ProfileSection({ user, updateUser, emailDeliveryFailed }) {
  const [form, setForm] = useState({ fullName: user.fullName, phone: user.phone || "" });
  const [status, setStatus] = useState(
    emailDeliveryFailed
      ? {
          type: "error",
          text: "Your account is ready, but we couldn't send the confirmation email. Try resending the link below; if it still fails, contact support.",
        }
      : null
  );
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      const { data } = await api.patch("/auth/me", form);
      updateUser(data);
      setStatus({ type: "ok", text: "Profile updated." });
    } catch (err) {
      setStatus({ type: "error", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setStatus(null);
    setResent(false);
    try {
      await api.post("/auth/resend-verification");
      setResent(true);
      setStatus({ type: "ok", text: "Confirmation link sent. Check your inbox and spam folder." });
    } catch (err) {
      setStatus({ type: "error", text: errorMessage(err) });
    }
  };

  return (
    <div className="card">
      <h3>Profile</h3>

      {!user.emailVerified && (
        <div className="alert alert-warn">
          <b>Your email isn't confirmed yet.</b> You'll need to confirm it before you
          can pay a deposit and get a plumber booked in.
          {resent ? (
            <p style={{ margin: "8px 0 0" }}>A new link is on its way.</p>
          ) : (
            <button className="linkish" onClick={resend} style={{ marginLeft: 6 }}>
              Resend the link
            </button>
          )}
        </div>
      )}

      {status && (
        <div className={`alert ${status.type === "ok" ? "alert-success" : "alert-danger"}`}>
          {status.text}
        </div>
      )}

      <form onSubmit={save}>
        <div className="field">
          <label htmlFor="fullName">Full name</label>
          <input
            id="fullName"
            value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
          />
        </div>

        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" value={user.email} disabled />
          <p className="field-hint">
            Contact support to change the email on your account.
          </p>
        </div>

        <div className="field">
          <label htmlFor="phone">Mobile number</label>
          <input
            id="phone"
            placeholder="09171234567"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
        </div>

        <button className="btn btn-primary" disabled={busy}>
          {busy ? "Saving…" : "Save Changes"}
        </button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------

function NotificationSection({ user, updateUser }) {
  const [prefs, setPrefs] = useState({
    notifyByEmail: user.notifyByEmail,
    notifyBySms: user.notifyBySms,
    marketingEmailsOptIn: user.marketingEmailsOptIn,
    marketingSmsOptIn: user.marketingSmsOptIn,
  });
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  const toggle = (key) => setPrefs((p) => ({ ...p, [key]: !p[key] }));

  const save = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const { data } = await api.patch("/auth/me/notification-preferences", prefs);
      updateUser(data);
      setStatus({ type: "ok", text: "Preferences saved." });
    } catch (err) {
      setStatus({ type: "error", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const noPhone = !user.phone;

  return (
    <div className="card">
      <h3>Notifications</h3>
      <p className="muted">
        Choose how we reach you. Service updates keep you informed about bookings you've
        made; promotional messages are entirely optional and off by default.
      </p>

      {status && (
        <div className={`alert ${status.type === "ok" ? "alert-success" : "alert-danger"}`}>
          {status.text}
        </div>
      )}

      <h4 className="pref-group">Service updates</h4>

      <Toggle
        checked={prefs.notifyByEmail}
        onChange={() => toggle("notifyByEmail")}
        label="Email"
        hint="Booking confirmations, cost estimates, payment receipts."
      />
      <Toggle
        checked={prefs.notifyBySms}
        onChange={() => toggle("notifyBySms")}
        disabled={noPhone}
        label="SMS"
        hint={
          noPhone
            ? "Add a mobile number on the Profile tab to enable text updates."
            : "Plumber en route, arrival, and extra-work approvals."
        }
      />

      {!prefs.notifyByEmail && !prefs.notifyBySms && (
        <div className="alert alert-warn">
          With both switched off you'll only see updates by signing in. You could miss
          an arrival alert or a request to approve extra work.
        </div>
      )}

      <h4 className="pref-group">Promotions and reminders</h4>

      <Toggle
        checked={prefs.marketingEmailsOptIn}
        onChange={() => toggle("marketingEmailsOptIn")}
        label="Promotional email"
        hint="Seasonal maintenance reminders and occasional offers."
      />
      <Toggle
        checked={prefs.marketingSmsOptIn}
        onChange={() => toggle("marketingSmsOptIn")}
        disabled={noPhone}
        label="Promotional SMS"
        hint="Rare, and you can switch it off at any time."
      />

      <button className="btn btn-primary" onClick={save} disabled={busy} style={{ marginTop: 18 }}>
        {busy ? "Saving…" : "Save Preferences"}
      </button>
    </div>
  );
}

function Toggle({ checked, onChange, label, hint, disabled }) {
  return (
    <label className={`toggle-row ${disabled ? "toggle-disabled" : ""}`}>
      <input type="checkbox" checked={!!checked} onChange={onChange} disabled={disabled} />
      <span>
        <b>{label}</b>
        {hint && <em>{hint}</em>}
      </span>
    </label>
  );
}

// ---------------------------------------------------------------------------

function SecuritySection({ user, refreshUser }) {
  return (
    <>
      <PasswordCard />
      <TwoFactorCard user={user} refreshUser={refreshUser} />
      <SessionsCard />
    </>
  );
}

function PasswordCard() {
  const [form, setForm] = useState({ currentPassword: "", password: "", confirm: "" });
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  const problems = passwordProblems(form.password);
  const mismatch = form.confirm.length > 0 && form.password !== form.confirm;
  const canSubmit = form.currentPassword && problems.length === 0 && !mismatch && form.confirm;

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      const { data } = await api.post("/auth/change-password", {
        currentPassword: form.currentPassword,
        password: form.password,
      });
      // The server rotates our session as part of the change; store the new pair
      // so this tab isn't logged out along with everything else.
      if (data.accessToken) localStorage.setItem("accessToken", data.accessToken);
      if (data.refreshToken) localStorage.setItem("refreshToken", data.refreshToken);

      setForm({ currentPassword: "", password: "", confirm: "" });
      setStatus({ type: "ok", text: "Password changed. Other devices have been signed out." });
    } catch (err) {
      setStatus({ type: "error", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h3>Password</h3>

      {status && (
        <div className={`alert ${status.type === "ok" ? "alert-success" : "alert-danger"}`}>
          {status.text}
        </div>
      )}

      <form onSubmit={save}>
        <div className="field">
          <label htmlFor="currentPassword">Current password</label>
          <input
            id="currentPassword"
            type="password"
            autoComplete="current-password"
            value={form.currentPassword}
            onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
          />
        </div>

        <div className="field">
          <label htmlFor="newPassword">New password</label>
          <input
            id="newPassword"
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          <PasswordStrength password={form.password} />
        </div>

        <div className="field">
          <label htmlFor="confirmPassword">Confirm new password</label>
          <input
            id="confirmPassword"
            type="password"
            autoComplete="new-password"
            value={form.confirm}
            onChange={(e) => setForm({ ...form, confirm: e.target.value })}
          />
          {mismatch && <p className="field-error">Passwords don't match</p>}
        </div>

        <button className="btn btn-primary" disabled={busy || !canSubmit}>
          {busy ? "Updating…" : "Change Password"}
        </button>
      </form>
    </div>
  );
}

function TwoFactorCard({ user, refreshUser }) {
  // idle -> setup (QR shown) -> codes (recovery codes shown)
  const [stage, setStage] = useState("idle");
  const [qr, setQr] = useState(null);
  const [manualKey, setManualKey] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  const begin = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const { data } = await api.post("/auth/2fa/setup");
      setQr(data.qrDataUrl);
      setManualKey(data.manualEntryKey);
      setStage("setup");
    } catch (err) {
      setStatus({ type: "error", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (e) => {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      const { data } = await api.post("/auth/2fa/confirm", { code });
      setRecoveryCodes(data.recoveryCodes || []);
      setStage("codes");
      setCode("");
      await refreshUser();
    } catch (err) {
      setStatus({ type: "error", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const disable = async (e) => {
    e.preventDefault();
    if (!window.confirm("Turn off two-factor authentication? Your account will be less protected.")) return;

    setBusy(true);
    setStatus(null);
    try {
      await api.post("/auth/2fa/disable", { password });
      setPassword("");
      setStage("idle");
      await refreshUser();
      setStatus({ type: "ok", text: "Two-factor authentication is off." });
    } catch (err) {
      setStatus({ type: "error", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const downloadCodes = () => {
    const text = [
      "Safe Hands Plumbing — two-factor recovery codes",
      `Account: ${user.email}`,
      `Generated: ${new Date().toLocaleString()}`,
      "",
      "Each code works once. Keep them somewhere safe and offline.",
      "",
      ...recoveryCodes,
    ].join("\n");

    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "safe-hands-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="card">
      <h3>
        Two-factor authentication{" "}
        <span className={`pill ${user.twoFactorEnabled ? "pill-completed" : "pill-pending"}`}>
          {user.twoFactorEnabled ? "On" : "Off"}
        </span>
      </h3>

      {status && (
        <div className={`alert ${status.type === "ok" ? "alert-success" : "alert-danger"}`}>
          {status.text}
        </div>
      )}

      {stage === "codes" && (
        <>
          <div className="alert alert-warn">
            <b>Save these recovery codes now.</b> They're the only way back into your
            account if you lose your phone, and they won't be shown again.
          </div>
          <div className="recovery-grid">
            {recoveryCodes.map((c) => (
              <code key={c}>{c}</code>
            ))}
          </div>
          <button className="btn btn-secondary" onClick={downloadCodes}>Download Codes</button>
          <button className="btn btn-primary" style={{ marginLeft: 10 }} onClick={() => setStage("idle")}>
            I've saved them
          </button>
        </>
      )}

      {stage === "setup" && (
        <form onSubmit={confirm}>
          <p className="muted">
            Scan this with Google Authenticator, Authy, or any TOTP app, then enter the
            6-digit code it shows.
          </p>
          {qr && <img src={qr} alt="Two-factor setup QR code" className="qr-image" />}
          <p className="field-hint">
            Can't scan? Enter this key manually: <code>{manualKey}</code>
          </p>

          <div className="field" style={{ maxWidth: 220 }}>
            <label htmlFor="totp">6-digit code</label>
            <input
              id="totp"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              maxLength={6}
              autoComplete="one-time-code"
              required
            />
          </div>

          <button className="btn btn-primary" disabled={busy || code.length !== 6}>
            {busy ? "Verifying…" : "Turn On 2FA"}
          </button>
          <button type="button" className="btn btn-secondary" style={{ marginLeft: 10 }} onClick={() => setStage("idle")}>
            Cancel
          </button>
        </form>
      )}

      {stage === "idle" && !user.twoFactorEnabled && (
        <>
          <p className="muted">
            Add a second step at sign-in using an authenticator app. Strongly recommended
            for staff accounts, which can see customer data and move money.
          </p>
          <button className="btn btn-primary" onClick={begin} disabled={busy}>
            {busy ? "Preparing…" : "Set Up Two-Factor"}
          </button>
        </>
      )}

      {stage === "idle" && user.twoFactorEnabled && (
        <form onSubmit={disable}>
          <p className="muted">
            Two-factor authentication is protecting this account. To turn it off, confirm
            your password.
          </p>
          <div className="field" style={{ maxWidth: 320 }}>
            <label htmlFor="disablePw">Password</label>
            <input
              id="disablePw"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
          </div>
          <button className="btn btn-danger" disabled={busy || !password}>
            {busy ? "Working…" : "Turn Off 2FA"}
          </button>
        </form>
      )}
    </div>
  );
}

function SessionsCard() {
  const [sessions, setSessions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);

  const load = () =>
    api
      .get("/auth/sessions")
      .then(({ data }) => setSessions(data))
      .catch(() => {});

  useEffect(() => {
    load();
  }, []);

  const endAll = async () => {
    if (!window.confirm("Sign out of every device, including this one?")) return;

    setBusy(true);
    try {
      await api.post("/auth/logout-all");
      localStorage.clear();
      window.location.href = "/login";
    } catch (err) {
      setStatus({ type: "error", text: errorMessage(err) });
      setBusy(false);
    }
  };

  /** Turns a raw user-agent into something a person can recognise. */
  const describe = (ua) => {
    if (!ua) return "Unknown device";
    const browser =
      /Edg\//.test(ua) ? "Edge"
      : /Chrome\//.test(ua) ? "Chrome"
      : /Safari\//.test(ua) ? "Safari"
      : /Firefox\//.test(ua) ? "Firefox"
      : "Browser";
    const os =
      /Android/.test(ua) ? "Android"
      : /iPhone|iPad/.test(ua) ? "iOS"
      : /Windows/.test(ua) ? "Windows"
      : /Mac OS/.test(ua) ? "macOS"
      : /Linux/.test(ua) ? "Linux"
      : "";
    return [browser, os].filter(Boolean).join(" on ");
  };

  return (
    <div className="card">
      <h3>Active sessions</h3>
      <p className="muted">
        Devices currently signed in to your account. If you see something you don't
        recognise, end all sessions and change your password.
      </p>

      {status && <div className="alert alert-danger">{status.text}</div>}

      <table className="table">
        <thead>
          <tr>
            <th>Device</th>
            <th>IP address</th>
            <th>Signed in</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <tr key={s.id}>
              <td>{describe(s.userAgent)}</td>
              <td>{s.ipAddress || "—"}</td>
              <td>{new Date(s.createdAt).toLocaleString()}</td>
            </tr>
          ))}
          {sessions.length === 0 && (
            <tr>
              <td colSpan={3} className="center muted">No other active sessions.</td>
            </tr>
          )}
        </tbody>
      </table>

      <button className="btn btn-danger" onClick={endAll} disabled={busy} style={{ marginTop: 14 }}>
        {busy ? "Signing out…" : "Sign Out Everywhere"}
      </button>
    </div>
  );
}
