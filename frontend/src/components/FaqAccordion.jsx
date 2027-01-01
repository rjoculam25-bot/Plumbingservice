import { useState } from "react";

/**
 * FAQ accordion. The answers are always present in the DOM (hidden with CSS
 * rather than unmounted) so crawlers index them even when collapsed — which is
 * the entire point of pairing this with FAQPage structured data.
 */
export default function FaqAccordion({ faqs, title = "Frequently Asked Questions" }) {
  const [open, setOpen] = useState(0);

  if (!faqs?.length) return null;

  return (
    <section id="faq" style={{ background: "white" }}>
      <div className="container">
        <div className="section-title">
          <h2>{title}</h2>
        </div>

        <div className="faq-list">
          {faqs.map((f, i) => {
            const isOpen = open === i;
            return (
              <div className={`faq-item ${isOpen ? "faq-open" : ""}`} key={f.q}>
                <button
                  className="faq-question"
                  onClick={() => setOpen(isOpen ? -1 : i)}
                  aria-expanded={isOpen}
                  aria-controls={`faq-answer-${i}`}
                >
                  <span>{f.q}</span>
                  <span className="faq-icon" aria-hidden="true">{isOpen ? "−" : "+"}</span>
                </button>
                <div
                  className="faq-answer"
                  id={`faq-answer-${i}`}
                  hidden={!isOpen}
                >
                  {f.a}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
