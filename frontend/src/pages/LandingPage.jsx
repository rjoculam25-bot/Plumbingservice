import { Link } from "react-router-dom";
import { useState } from "react";
import Seo from "../components/Seo";
import { SiteHeader, SiteFooter } from "../components/SiteChrome";
import GoogleReviews from "../components/GoogleReviews";
import { SERVICES, AREAS } from "../utils/seoContent";

export default function LandingPage() {
  return (
    <div className="landing-page">
      <Seo
        title="Plumbing Services in Polomolok | Safe Hands Plumbing"
        description="Request plumbing repairs in Polomolok, review a written estimate, approve extra work before it is added, and see job photos and payment records."
        canonical="/"
      />

      <SiteHeader />

      <section className="hero">
        <div className="container">
          <div>
            <h1>Plumbing help, with every step clear</h1>
            <p>
              Request a repair, review the written estimate, and approve any extra work before it
              is added to your bill. Your booking keeps the job updates, photos, and payment record
              together.
            </p>
            <div className="cta-row">
              <Link to="/register" className="btn btn-primary">Start a Booking</Link>
              <a href="tel:+639171234567" className="btn btn-secondary">Call (0917) 123-4567</a>
            </div>
          </div>

          <div className="hero-card">
            <h3>Clear steps from request to repair</h3>
            <ul className="tick-list">
              <li>See the estimate before work begins</li>
              <li>Review and approve extra work first</li>
              <li>Check job photos and the official total</li>
            </ul>
          </div>
        </div>
      </section>

      <section id="services">
        <div className="container">
          <div className="section-title">
            <h2>Choose a service</h2>
            <p>See starting prices, then review your written estimate before work begins.</p>
          </div>
          <div className="grid-3">
            {SERVICES.map((service) => (
              <Link to={`/services/${service.slug}`} className="card card-link service-card" key={service.slug}>
                <h3>{service.name.replace(/&amp;/g, "&")}</h3>
                <p className="accent">
                  From ₱{service.priceFrom.toLocaleString()} <span aria-hidden="true">→</span>
                </p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section id="how" style={{ background: "white" }}>
        <div className="container">
          <div className="section-title">
            <h2>How It Works</h2>
            <p>Four clear steps, from request to completed job.</p>
          </div>
          <div className="how-steps">
            {["Choose a service", "Review and confirm the estimate", "Approve any extra work", "Check photos and final bill"].map((step, i) => (
              <div className="how-step" key={step}>
                <div className="num">{i + 1}</div>
                <div>{step}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="areas">
        <div className="container">
          <div className="section-title">
            <h2>Service Areas</h2>
            <p>We currently serve these Polomolok areas.</p>
          </div>
          <div className="area-tags">
            {AREAS.map((area) => (
              <Link to={`/areas/${area.slug}`} className="area-tag" key={area.slug}>
                {area.name}
              </Link>
            ))}
          </div>
        </div>
      </section>

      <FAQSection />

      <GoogleReviews />

      <section className="cta-band">
        <div className="container">
          <h2>Got a plumbing problem right now?</h2>
          <p>Send a booking request or call to ask the team about availability.</p>
          <div className="cta-row" style={{ justifyContent: "center", marginTop: 20 }}>
            <Link to="/register" className="btn btn-secondary">Book a Service</Link>
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}

const FAQ_ITEMS = [
  {
    q: "How are the price and extra work agreed?",
    a: "Review the written estimate before work begins. If extra work is needed, you will see its photo and price and can approve or decline it first.",
  },
  {
    q: "What should I do about an active leak?",
    a: "If it is safe, shut off the water supply and contact the team using the number shown on this page. Availability and arrival time will be confirmed with you.",
  },
  {
    q: "What areas do you service?",
    a: "The areas listed above are the current service areas. Contact the team if you are just outside the listed locations.",
  },
  {
    q: "What payment methods do you accept?",
    a: "The payment options available for your booking will be shown in the app. Pay only the official total shown on your job record.",
  },
];

function FAQSection() {
  const [openIndex, setOpenIndex] = useState(-1);

  return (
    <section id="faq" style={{ background: "white" }}>
      <div className="container">
        <div className="section-title">
          <h2>Frequently Asked Questions</h2>
          <p>Answers to what homeowners usually want to know before booking.</p>
        </div>
        <div className="faq-list">
          {FAQ_ITEMS.map((item, i) => {
            const isOpen = openIndex === i;
            return (
              <div className={`faq-item${isOpen ? " faq-open" : ""}`} key={item.q}>
                <button
                  className="faq-question"
                  onClick={() => setOpenIndex(isOpen ? -1 : i)}
                  aria-expanded={isOpen}
                >
                  <span>{item.q}</span>
                  <span className="faq-icon">{isOpen ? "–" : "+"}</span>
                </button>
                {isOpen && <div className="faq-answer">{item.a}</div>}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
