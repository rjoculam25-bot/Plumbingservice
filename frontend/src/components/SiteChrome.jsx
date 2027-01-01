import { useState } from "react";
import { Link } from "react-router-dom";
import CookieConsent from "./CookieConsent";
import LiveChat from "./LiveChat";
import { SERVICES, AREAS } from "../utils/seoContent";
import { track } from "../utils/analytics";

/**
 * Shared header/footer for all public marketing pages, so the landing pages and
 * the home page stay consistent — and so internal links to every service and
 * area page exist site-wide, which is what makes them crawlable.
 */
export function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);

  const closeMenu = () => setMenuOpen(false);

  return (
    <>
      <a href="tel:+639171234567" className="mobile-call-bar" onClick={() => track.calledUs()}>
        📞 Call for urgent plumbing help — (0917) 123-4567
      </a>

      <header className="navbar">
        <div className="container">
          <Link to="/" className="brand" onClick={closeMenu}>SAFE HANDS <span>PLUMBING</span></Link>
          <button
            type="button"
            className="site-nav-toggle"
            aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={menuOpen}
            aria-controls="site-navigation"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? "×" : "☰"}
          </button>
          <nav id="site-navigation" className={menuOpen ? "open" : ""} aria-label="Main navigation">
            <Link to="/services/leak-repair" onClick={closeMenu}>Services</Link>
            <Link to="/areas/poblacion" onClick={closeMenu}>Service Areas</Link>
            <Link to="/#faq" onClick={closeMenu}>FAQ</Link>
            {import.meta.env.VITE_GOOGLE_REVIEWS_WIDGET_URL && (
              <Link to="/#reviews" onClick={closeMenu}>Reviews</Link>
            )}
            <Link to="/login" onClick={closeMenu}>Log In</Link>
          </nav>
        </div>
      </header>
    </>
  );
}

export function SiteFooter() {
  return (
    <>
      <footer id="contact">
        <div className="container">
          <div className="grid-4">
            <div>
              <h4>Safe Hands Plumbing</h4>
              <p>
                Plumbing services for homes and businesses in Polomolok and the
                surrounding areas. Review your estimate and approve extra work
                before it is added to the bill.
              </p>
              <p style={{ marginTop: 10 }}>
                📞 <a href="tel:+639171234567" onClick={() => track.calledUs()}>(0917) 123-4567</a>
                <br />
                ✉️ hello@safehandsplumbing.com
              </p>
            </div>

            <div>
              <h4>Services</h4>
              {SERVICES.map((s) => (
                <p key={s.slug}>
                  <Link to={`/services/${s.slug}`}>{s.name.replace(/&amp;/g, "&")}</Link>
                </p>
              ))}
            </div>

            <div>
              <h4>Service Areas</h4>
              {AREAS.map((a) => (
                <p key={a.slug}>
                  <Link to={`/areas/${a.slug}`}>{a.name}</Link>
                </p>
              ))}
            </div>

            <div>
              <h4>Company</h4>
              <p><Link to="/privacy">Privacy Policy</Link></p>
              <p><Link to="/terms">Terms of Service</Link></p>
              <p><Link to="/register">Book a Service</Link></p>
              <p>
                <button
                  className="linkish"
                  onClick={() => window.dispatchEvent(new Event("shp:open-cookie-settings"))}
                >
                  Cookie settings
                </button>
              </p>
            </div>
          </div>

          <div className="foot-bottom">
            <p>
              © {new Date().getFullYear()} Safe Hands Plumbing Services. All rights reserved.
            </p>
          </div>
        </div>
      </footer>

      <CookieConsent />
      <LiveChat />
    </>
  );
}
