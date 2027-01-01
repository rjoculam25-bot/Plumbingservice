import { Link, Navigate, useParams } from "react-router-dom";
import Seo, { faqSchema, serviceSchema } from "../components/Seo";
import { SiteHeader, SiteFooter } from "../components/SiteChrome";
import FaqAccordion from "../components/FaqAccordion";
import GoogleReviews from "../components/GoogleReviews";
import { findService, SERVICES, AREAS } from "../utils/seoContent";
import { track } from "../utils/analytics";

/** Per-service landing page — one indexable URL per service we sell. */
export default function ServiceLanding() {
  const { slug } = useParams();
  const service = findService(slug);

  if (!service) return <Navigate to="/" replace />;

  const name = service.name.replace(/&amp;/g, "&");

  return (
    <div>
      <Seo
        title={service.metaTitle}
        description={service.metaDescription}
        canonical={`/services/${service.slug}`}
        jsonLd={{
          "@context": "https://schema.org",
          "@graph": [
            serviceSchema({
              name,
              description: service.metaDescription,
              priceFrom: service.priceFrom,
              priceTo: service.priceTo,
            }),
            faqSchema(service.faqs),
          ],
        }}
      />

      <SiteHeader />

      <section className={`hero ${service.isEmergency ? "hero-urgent" : ""}`}>
        <div className="container">
          <div>
            <nav className="breadcrumb" aria-label="Breadcrumb">
              <Link to="/">Home</Link> <span>/</span> <span>{name}</span>
            </nav>

            <h1 dangerouslySetInnerHTML={{ __html: service.h1 }} />
            <p>{service.intro}</p>

            <div className="price-flag">
              From <b>₱{service.priceFrom.toLocaleString()}</b> · typical range ₱
              {service.priceFrom.toLocaleString()}–₱{service.priceTo.toLocaleString()}
            </div>

            <div className="cta-row">
              {service.isEmergency ? (
                <a href="tel:+639171234567" className="btn btn-primary" onClick={() => track.calledUs()}>
                  📞 Call Now — (0917) 123-4567
                </a>
              ) : (
                <Link to="/register" className="btn btn-primary" onClick={() => track.bookingStarted(name)}>
                  Book {name}
                </Link>
              )}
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
            <h3>Signs you need this</h3>
            <ul className="tick-list">
              {service.symptoms.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
            <p className="muted small" style={{ marginTop: 14 }}>
              Recognise two or more? Worth getting looked at before it escalates.
            </p>
          </div>
        </div>
      </section>

      <section>
        <div className="container">
          <div className="section-title">
            <h2>How we handle {name.toLowerCase()}</h2>
            <p>No surprises, no work starting before you've seen a price.</p>
          </div>

          <div className="grid-4">
            {service.process.map((step, i) => (
              <div className="card" key={step.title}>
                <div className="icon-circle">{i + 1}</div>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="price-band">
        <div className="container">
          <div className="section-title">
            <h2>What it costs</h2>
            <p>
              Most {name.toLowerCase()} jobs in Polomolok fall between ₱
              {service.priceFrom.toLocaleString()} and ₱{service.priceTo.toLocaleString()}.
              You'll see a written range before anyone picks up a tool, and anything found
              on site needs your approval before it's added.
            </p>
          </div>
          <div className="center">
            <Link to="/register" className="btn btn-primary" onClick={() => track.bookingStarted(name)}>
              Get My Free Estimate
            </Link>
          </div>
        </div>
      </section>

      <FaqAccordion faqs={service.faqs} title={`${name} — common questions`} />

      <GoogleReviews />

      <section>
        <div className="container">
          <div className="section-title">
            <h2>{name} across Polomolok</h2>
            <p>Choose your barangay to check whether it is within the service area.</p>
          </div>
          <div className="area-tags">
            {AREAS.map((a) => (
              <Link key={a.slug} to={`/areas/${a.slug}`} className="area-tag">
                {a.name}
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section style={{ background: "white" }}>
        <div className="container">
          <div className="section-title">
            <h2>Other services</h2>
          </div>
          <div className="area-tags">
            {SERVICES.filter((s) => s.slug !== service.slug).map((s) => (
              <Link key={s.slug} to={`/services/${s.slug}`} className="area-tag">
                {s.name.replace(/&amp;/g, "&")}
              </Link>
            ))}
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
