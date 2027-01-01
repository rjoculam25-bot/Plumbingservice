import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { initAnalytics, revokeAnalytics } from "../utils/analytics";

const STORAGE_KEY = "shp_cookie_consent";

/**
 * Consent banner. Nothing analytic loads until "Accept" is clicked; declining is
 * one click and is remembered, as the PH Data Privacy Act expects.
 *
 * Re-opened later via the "Cookie settings" link in the footer, so a visitor can
 * change their mind — consent you can't withdraw isn't really consent.
 */
export default function CookieConsent() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let stored = null;
    try {
      stored = localStorage.getItem(STORAGE_KEY);
    } catch {
      // Private browsing with storage disabled: show the banner, accept nothing.
    }

    if (!stored) setVisible(true);
    else if (stored === "accepted") initAnalytics();

    // The footer link dispatches this to bring the banner back.
    const reopen = () => setVisible(true);
    window.addEventListener("shp:open-cookie-settings", reopen);
    return () => window.removeEventListener("shp:open-cookie-settings", reopen);
  }, []);

  const respond = (value) => {
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Ignore storage failures; the banner simply reappears next visit.
    }

    if (value === "accepted") initAnalytics();
    else revokeAnalytics();

    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div className="cookie-consent" role="dialog" aria-label="Cookie consent">
      <p>
        Essential cookies keep this site running. Allow analytics cookies to help us improve it.
        Read our <Link to="/privacy">Privacy Policy</Link>.
      </p>
      <div className="cookie-consent-actions">
        <button className="btn btn-secondary" onClick={() => respond("declined")}>
          Essential only
        </button>
        <button className="btn btn-primary" onClick={() => respond("accepted")}>
          Accept all
        </button>
      </div>
    </div>
  );
}
