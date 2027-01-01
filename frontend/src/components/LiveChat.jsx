import { useEffect, useState } from "react";
import { hasConsent } from "../utils/analytics";

/**
 * Live chat launcher.
 *
 * Two modes, chosen by env:
 *   - VITE_CHAT_PROVIDER="tawk" with VITE_TAWK_PROPERTY_ID/VITE_TAWK_WIDGET_ID
 *     loads Tawk.to (free, widely used in PH small business).
 *   - Otherwise falls back to a WhatsApp/Viber-style deep link to the business
 *     number.
 *
 * The third-party widget is treated as a tracking script: it sets cookies and
 * fingerprints visitors, so it only loads with analytics consent. The fallback
 * link sets no cookies and always works.
 */
export default function LiveChat() {
  const provider = import.meta.env.VITE_CHAT_PROVIDER;
  const phone = import.meta.env.VITE_BUSINESS_WHATSAPP || "639171234567";
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (provider !== "tawk" || !hasConsent()) return;

    const propertyId = import.meta.env.VITE_TAWK_PROPERTY_ID;
    const widgetId = import.meta.env.VITE_TAWK_WIDGET_ID || "default";
    if (!propertyId) return;

    // Guard against double-injection under React StrictMode.
    if (window.Tawk_API) return;

    window.Tawk_API = window.Tawk_API || {};
    window.Tawk_LoadStart = new Date();

    const s = document.createElement("script");
    s.async = true;
    s.src = `https://embed.tawk.to/${propertyId}/${widgetId}`;
    s.charset = "UTF-8";
    s.setAttribute("crossorigin", "*");
    document.head.appendChild(s);
  }, [provider]);

  // Tawk renders its own launcher, so ours would be a duplicate.
  if (provider === "tawk" && hasConsent()) return null;

  const waLink = `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(
    "Hi Safe Hands, I need help with a plumbing problem."
  )}`;

  return (
    <div className="chat-launcher">
      {open && (
        <div className="chat-panel" role="dialog" aria-label="Contact us">
          <div className="chat-panel-head">
            <b>Need a plumber?</b>
            <button onClick={() => setOpen(false)} aria-label="Close chat">×</button>
          </div>
          <p className="muted small">
            Send us a message. For active flooding or water near electricity, call the
            business number shown on this page.
          </p>
          <a className="btn btn-primary btn-block" href={waLink} target="_blank" rel="noreferrer">
            💬 Chat on WhatsApp
          </a>
          <a className="btn btn-secondary btn-block" href="tel:+639171234567" style={{ marginTop: 8 }}>
            📞 Call (0917) 123-4567
          </a>
          <p className="field-hint center" style={{ marginTop: 10 }}>
            Response times depend on staff availability.
          </p>
        </div>
      )}

      <button
        className="chat-fab"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Open chat"
      >
        {open ? "×" : "💬"}
      </button>
    </div>
  );
}
