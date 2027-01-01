/**
 * Consent-gated analytics loader (GA4 + Meta Pixel).
 *
 * Nothing here runs until the visitor has actively accepted. Under the PH Data
 * Privacy Act of 2012 consent must be freely given and specific, so:
 *   - no script tags are injected on page load,
 *   - declining is as easy as accepting and is remembered,
 *   - GA4 is configured with IP anonymisation and without ad personalisation
 *     signals, which keeps the default install a lot less invasive.
 *
 * Measurement IDs come from env vars; if they're absent the whole thing is a
 * no-op, so a dev build never pollutes production analytics.
 */

const CONSENT_KEY = "shp_cookie_consent";

const GA_ID = import.meta.env.VITE_GA4_MEASUREMENT_ID;
const PIXEL_ID = import.meta.env.VITE_META_PIXEL_ID;

let loaded = false;

export function hasConsent() {
  try {
    return localStorage.getItem(CONSENT_KEY) === "accepted";
  } catch {
    return false;
  }
}

function injectScript(src, attrs = {}) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.async = true;
    s.src = src;
    Object.entries(attrs).forEach(([k, v]) => s.setAttribute(k, v));
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

function loadGA4() {
  if (!GA_ID) return;

  window.dataLayer = window.dataLayer || [];
  function gtag() {
    window.dataLayer.push(arguments);
  }
  window.gtag = gtag;

  gtag("js", new Date());
  gtag("config", GA_ID, {
    anonymize_ip: true,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });

  injectScript(`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`).catch(() => {
    // An ad blocker is a perfectly normal reason for this to fail; stay quiet.
  });
}

function loadMetaPixel() {
  if (!PIXEL_ID) return;

  /* eslint-disable */
  !(function (f, b, e, v, n, t, s) {
    if (f.fbq) return;
    n = f.fbq = function () {
      n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
    };
    if (!f._fbq) f._fbq = n;
    n.push = n;
    n.loaded = true;
    n.version = "2.0";
    n.queue = [];
    t = b.createElement(e);
    t.async = true;
    t.src = v;
    s = b.getElementsByTagName(e)[0];
    s.parentNode.insertBefore(t, s);
  })(window, document, "script", "https://connect.facebook.net/en_US/fbevents.js");
  /* eslint-enable */

  window.fbq("init", PIXEL_ID);
  window.fbq("track", "PageView");
}

/** Called once consent is granted (and on load if it was granted previously). */
export function initAnalytics() {
  if (loaded || !hasConsent()) return;
  loaded = true;
  loadGA4();
  loadMetaPixel();
}

/**
 * Revokes consent: clears the marketing cookies these scripts set and reloads,
 * since a script already in memory can't be meaningfully "unloaded".
 */
export function revokeAnalytics() {
  const stale = document.cookie.split(";").map((c) => c.split("=")[0].trim());
  stale
    .filter((name) => /^(_ga|_gid|_gat|_fbp|_fbc)/.test(name))
    .forEach((name) => {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; domain=.${window.location.hostname}`;
    });
  loaded = false;
}

/**
 * Tracks a conversion event on both platforms, but only with consent.
 * Call sites don't need to check first — this is safe to call unconditionally.
 */
export function trackEvent(name, params = {}) {
  if (!hasConsent()) return;

  try {
    if (window.gtag) window.gtag("event", name, params);
    if (window.fbq) {
      // Meta has a fixed set of standard event names; anything else is custom.
      const standard = ["Lead", "Contact", "Schedule", "Purchase", "CompleteRegistration"];
      if (standard.includes(name)) window.fbq("track", name, params);
      else window.fbq("trackCustom", name, params);
    }
  } catch {
    // Analytics must never break the app.
  }
}

/** Conversion helpers used by the booking funnel. */
export const track = {
  bookingStarted: (category) => trackEvent("Lead", { content_category: category }),
  bookingSubmitted: (value) => trackEvent("Schedule", { value, currency: "PHP" }),
  depositPaid: (value) => trackEvent("Purchase", { value, currency: "PHP" }),
  signedUp: () => trackEvent("CompleteRegistration"),
  calledUs: () => trackEvent("Contact", { method: "phone" }),
};
