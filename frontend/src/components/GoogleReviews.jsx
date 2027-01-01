import { useState } from "react";

/**
 * Google Business Profile reviews.
 *
 * Important constraint: Google has no free, public embed for your own reviews.
 * The Places API "place details" response returns at most five reviews, you may
 * not cache them beyond 30 days, and calling it from the browser would expose
 * your API key. So this component supports two honest options:
 *
 * Reviews are shown only when a real review widget and profile URL are configured.
 *
 * Do not add placeholder or invented testimonials. See LAUNCH_CHECKLIST.md.
 */

const PROFILE_URL = import.meta.env.VITE_GOOGLE_PROFILE_URL;
const WIDGET_URL = import.meta.env.VITE_GOOGLE_REVIEWS_WIDGET_URL;

export default function GoogleReviews() {
  const [widgetFailed, setWidgetFailed] = useState(false);

  if (!WIDGET_URL) return null;

  return (
    <section id="reviews">
      <div className="container">
        <div className="section-title">
          <h2>What our customers say</h2>
          <p>Reviews from our Google Business Profile.</p>
        </div>
        {widgetFailed ? (
          <div className="alert alert-warn" role="status">
            The review panel is temporarily unavailable. Please try again later.
          </div>
        ) : (
          <iframe
            src={WIDGET_URL}
            title="Google reviews"
            className="reviews-embed"
            loading="lazy"
            onError={() => setWidgetFailed(true)}
          />
        )}
        {PROFILE_URL && (
          <div className="center" style={{ marginTop: 18 }}>
            <a href={PROFILE_URL} target="_blank" rel="noreferrer" className="btn btn-secondary">
              See all reviews on Google
            </a>
          </div>
        )}
      </div>
    </section>
  );
}
