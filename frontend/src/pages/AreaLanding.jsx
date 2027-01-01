import { Link, Navigate, useParams } from "react-router-dom";
import Seo, { serviceSchema } from "../components/Seo";
import { SiteHeader, SiteFooter } from "../components/SiteChrome";
import GoogleReviews from "../components/GoogleReviews";
import { findArea, AREAS, SERVICES } from "../utils/seoContent";
import { track } from "../utils/analytics";

/** Per-area landing page — targets "plumber in <barangay>" searches. */
export default function AreaLanding() {
  const { slug } = useParams();
  const area = findArea(slug);

  if (!area) return <Navigate to="/" replace />;

  return (
    <div>
      <Seo
        title={area.metaTitle}
        description={`${area.blurb} Review a written estimate and approve any additional work before it is added. Submit a booking request online.`}
        canonical={`/areas/${area.slug}`}
        jsonLd={serviceSchema({
          name: `Plumbing services in ${area.name}`,
          description: area.blurb,
          priceFrom: 600,
          priceTo: 10000,
          areaName: area.name,
        })}
      />

      <SiteHeader />

      <section className="hero">
        <div className="container">
          <div>
            <nav className="breadcrumb" aria-label="Breadcrumb">
              <Link to="/">Home</Link> <span>/</span> <span>{area.name}</span>
            </nav>

            <h1>Plumber in {area.name}, Polomolok</h1>
            <p>{area.blurb}</p>

            <div className="cta-row">
              <Link to="/register" className="btn btn-primary" onClick={() => track.bookingStarted(area.name)}>
                Book a Plumber
              </Link>
              <a href="tel:+639171234567" className="btn btn-secondary" onClick={() => track.calledUs()}>
                Call (0917) 123-4567
              </a>
            </div>

            <div className="trust-badges">
              <div className="badge">Written estimate before work</div>
              <div className="badge">Extra work needs approval</div>
              <div className="badge">Job photos in your record</div>
            </div>
          </div>

          <div className="hero-card">
            <h3>What we're called out for in {area.name}</h3>
            <ul className="tick-list">
              {area.common.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            {area.landmarks?.length > 0 && (
              <p className="muted small" style={{ marginTop: 14 }}>
                We cover the area around {area.landmarks.join(", ")}.
              </p>
            )}
          </div>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="section-title">
            <h2>Services we offer in {area.name}</h2>
            <p>Every service below is available across {area.name} at standard city rates.</p>
          </div>

          <div className="grid-3">
            {SERVICES.map((s) => (
              <Link to={`/services/${s.slug}`} className="card card-link" key={s.slug}>
                <h3>{s.name.replace(/&amp;/g, "&")}</h3>
                <p>{s.metaDescription}</p>
                <p className="accent" style={{ marginTop: 10, fontWeight: 600 }}>
                  From ₱{s.priceFrom.toLocaleString()} →
                </p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <GoogleReviews />

      <section className="cta-band">
        <div className="container">
          <h2>Need a plumber in {area.name} today?</h2>
          <p style={{ marginBottom: 20 }}>
            Book online in a couple of minutes, or call us if it's urgent.
          </p>
          <Link to="/register" className="btn btn-secondary">Book Online</Link>
        </div>
      </section>

      <section style={{ background: "white" }}>
        <div className="container">
          <div className="section-title">
            <h2>Other areas we serve</h2>
          </div>
          <div className="area-tags">
            {AREAS.filter((a) => a.slug !== area.slug).map((a) => (
              <Link key={a.slug} to={`/areas/${a.slug}`} className="area-tag">
                {a.name}
              </Link>
            ))}
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
