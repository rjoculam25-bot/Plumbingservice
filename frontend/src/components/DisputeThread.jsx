import { useState } from "react";
import api, { errorMessage } from "../api/client";
import { useAuth } from "../context/AuthContext";

/**
 * Threaded conversation on a dispute. Shared by the customer view and the staff
 * queue — the only difference is that staff get the "internal note" switch, and
 * internal notes are already filtered out server-side for customers.
 */
export default function DisputeThread({ dispute, onPosted, canReply = true, allowInternal = false }) {
  const { user } = useAuth();
  const [body, setBody] = useState("");
  const [isInternal, setIsInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const post = async (e) => {
    e.preventDefault();
    if (!body.trim()) return;

    setBusy(true);
    setError("");
    try {
      await api.post(`/disputes/${dispute.id}/messages`, {
        body: body.trim(),
        ...(allowInternal ? { isInternal } : {}),
      });
      setBody("");
      setIsInternal(false);
      onPosted?.();
    } catch (err) {
      setError(errorMessage(err, "Could not post your message"));
    } finally {
      setBusy(false);
    }
  };

  const messages = dispute.messages || [];

  return (
    <div className="thread">
      <div className="thread-messages">
        {messages.map((m) => {
          const mine = m.authorId === user?.id;
          return (
            <div
              key={m.id}
              className={`thread-msg ${mine ? "mine" : ""} ${m.isInternal ? "internal" : ""}`}
            >
              <div className="thread-msg-head">
                <b>{mine ? "You" : m.author?.fullName || "Safe Hands"}</b>
                {m.author?.role && m.author.role !== "CUSTOMER" && (
                  <span className="role-chip">{m.author.role.replace(/_/g, " ")}</span>
                )}
                {m.isInternal && <span className="role-chip internal-chip">Internal note</span>}
                <time>{new Date(m.createdAt).toLocaleString()}</time>
              </div>
              <p>{m.body}</p>

              {m.attachmentUrls?.length > 0 && (
                <div className="thread-attachments">
                  {m.attachmentUrls.map((u) => (
                    <a key={u} href={u} target="_blank" rel="noreferrer">Attachment</a>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {messages.length === 0 && <p className="muted">No messages yet.</p>}
      </div>

      {canReply ? (
        <form className="thread-composer" onSubmit={post}>
          {error && <div className="alert alert-danger">{error}</div>}

          <textarea
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write a reply…"
            maxLength={4000}
          />

          <div className="thread-composer-actions">
            {allowInternal && (
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={isInternal}
                  onChange={(e) => setIsInternal(e.target.checked)}
                />
                Internal note (not visible to the customer)
              </label>
            )}
            <button className="btn btn-primary btn-sm" disabled={busy || !body.trim()}>
              {busy ? "Sending…" : isInternal ? "Add Note" : "Send Reply"}
            </button>
          </div>
        </form>
      ) : (
        <p className="muted small">This case is closed, so replies are turned off.</p>
      )}
    </div>
  );
}
