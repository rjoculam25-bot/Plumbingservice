import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import api, { errorMessage } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { routeForRole } from "../utils/roleRouting";

export default function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") || "";
  const { user, refreshUser } = useAuth();

  const [state, setState] = useState(token ? "verifying" : "missing");
  const [message, setMessage] = useState("");
  // React 18 StrictMode double-invokes effects in development. The token is
  // single-use, so firing twice would make the second call report "already used".
  const attempted = useRef(false);

  useEffect(() => {
    if (!token || attempted.current) return;
    attempted.current = true;

    api
      .post("/auth/verify-email", { token })
      .then(({ data }) => {
        setState("success");
        setMessage(data.message || "Your email is verified.");
        // Refresh the cached profile so the "unverified" banner disappears.
        refreshUser().catch(() => {});
      })
      .catch((err) => {
        setState("error");
        setMessage(errorMessage(err, "We couldn't verify this link"));
      });
  }, [token, refreshUser]);

  const content = {
    verifying: { icon: "⏳", title: "Verifying your email…", body: "This will only take a moment." },
    success: { icon: "✅", title: "Email verified", body: message },
    error: { icon: "⚠️", title: "Verification failed", body: message },
    missing: {
      icon: "⚠️",
      title: "Link not valid",
      body: "This verification link is missing its token. Try opening it directly from the email.",
    },
  }[state];

  return (
    <div className="auth-wrap">
      <div className="auth-card center">
        <div className="auth-icon">{content.icon}</div>
        <h2>{content.title}</h2>
        <p className="muted">{content.body}</p>

        {state === "success" && (
          <Link to={user ? routeForRole(user.role) : "/login"} className="btn btn-primary btn-block">
            {user ? "Go to my dashboard" : "Sign in"}
          </Link>
        )}

        {(state === "error" || state === "missing") && (
          <>
            {user ? (
              <ResendButton />
            ) : (
              <Link to="/login" className="btn btn-primary btn-block">
                Sign in to request a new link
              </Link>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ResendButton() {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const resend = async () => {
    setBusy(true);
    setError("");
    try {
      await api.post("/auth/resend-verification");
      setSent(true);
    } catch (err) {
      setError(errorMessage(err, "Could not resend the email"));
    } finally {
      setBusy(false);
    }
  };

  if (sent) return <p className="muted">A fresh verification email is on its way.</p>;

  return (
    <>
      {error && <div className="alert alert-danger">{error}</div>}
      <button className="btn btn-primary btn-block" onClick={resend} disabled={busy}>
        {busy ? "Sending…" : "Send me a new link"}
      </button>
    </>
  );
}
