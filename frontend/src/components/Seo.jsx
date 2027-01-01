import { useEffect } from "react";

/**
 * Minimal document-head manager.
 *
 * This is a Vite SPA with no SSR, so these tags are set client-side. Google
 * renders JavaScript and will pick them up, but be aware that other crawlers
 * (and most social-media preview scrapers) read only the static HTML. If organic
 * traffic matters commercially, the real fix is pre-rendering these routes at
 * build time — see the note in LAUNCH_CHECKLIST.md.
 *
 * Every tag written here is tagged data-seo so the cleanup on unmount removes
 * exactly what this component added and nothing from index.html.
 */
export default function Seo({ title, description, canonical, jsonLd, noindex }) {
  useEffect(() => {
    const previousTitle = document.title;
    if (title) document.title = title;

    const created = [];

    const setMeta = (selector, attrs) => {
      let el = document.head.querySelector(selector);
      if (!el) {
        el = document.createElement(attrs.tag || "meta");
        el.setAttribute("data-seo", "true");
        document.head.appendChild(el);
        created.push(el);
      }
      Object.entries(attrs).forEach(([k, v]) => {
        if (k !== "tag" && v != null) el.setAttribute(k, v);
      });
      return el;
    };

    if (description) {
      setMeta('meta[name="description"]', { name: "description", content: description });
      setMeta('meta[property="og:description"]', { property: "og:description", content: description });
    }
    if (title) {
      setMeta('meta[property="og:title"]', { property: "og:title", content: title });
    }
    if (canonical) {
      const href = canonical.startsWith("http")
        ? canonical
        : `${window.location.origin}${canonical}`;
      setMeta('link[rel="canonical"]', { tag: "link", rel: "canonical", href });
      setMeta('meta[property="og:url"]', { property: "og:url", content: href });
    }
    if (noindex) {
      setMeta('meta[name="robots"]', { name: "robots", content: "noindex, follow" });
    }

    // Structured data for this page, kept separate from the site-wide
    // LocalBusiness block in index.html.
    let script = null;
    if (jsonLd) {
      script = document.createElement("script");
      script.type = "application/ld+json";
      script.setAttribute("data-seo", "true");
      script.textContent = JSON.stringify(jsonLd);
      document.head.appendChild(script);
    }

    return () => {
      document.title = previousTitle;
      created.forEach((el) => el.remove());
      script?.remove();
      // Restore indexability when navigating away from a noindex page.
      const robots = document.head.querySelector('meta[name="robots"][data-seo]');
      robots?.remove();
    };
  }, [title, description, canonical, jsonLd, noindex]);

  return null;
}

/** Builds a schema.org FAQPage block from a [{q, a}] list. */
export function faqSchema(faqs) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}

/** Builds a schema.org Service block tied to the local business. */
export function serviceSchema({ name, description, priceFrom, priceTo, areaName }) {
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    serviceType: name,
    description,
    provider: {
      "@type": "Plumber",
      name: "Safe Hands Plumbing Services",
      telephone: "+63-917-123-4567",
      address: {
        "@type": "PostalAddress",
        addressLocality: "Polomolok",
        addressRegion: "South Cotabato",
        addressCountry: "PH",
      },
    },
    areaServed: { "@type": "City", name: areaName || "Polomolok" },
    offers: {
      "@type": "Offer",
      priceCurrency: "PHP",
      priceSpecification: {
        "@type": "PriceSpecification",
        minPrice: priceFrom,
        maxPrice: priceTo,
        priceCurrency: "PHP",
      },
    },
  };
}
