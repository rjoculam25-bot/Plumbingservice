import { useEffect, useState } from "react";
import api, { errorMessage } from "../../api/client";
import Modal from "../../components/Modal";
import { Choices } from "../../components/Cards";
import { TIME_WINDOWS, peso } from "../../utils/constants";
import { BARANGAYS } from "../../utils/polomolok";
import { compressPhoto } from "../../utils/photoCompression";

const PLACES = ["Kitchen", "Bathroom", "Toilet", "Laundry area", "Outside / yard", "Not sure"];
const SEVERITY = [["minor", "Small", "Can wait a few days"], ["moderate", "Medium", "Needs fixing soon"], ["major", "Serious", "No water or flooding"]];
const BOOKING_STEPS = ["Issue", "Schedule", "Address", "Estimate"];
const MAX_REPAIR_PHOTOS = 4;
const MAX_REPAIR_PHOTO_SIZE = 5 * 1024 * 1024;
const REPAIR_PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function serviceIcon(name) {
  const service = name.toLowerCase();
  if (service.includes("leak")) return "💧";
  if (service.includes("drain") || service.includes("clog")) return "🚿";
  if (service.includes("pipe") || service.includes("repip")) return "🛠️";
  if (service.includes("heater")) return "♨️";
  if (service.includes("masonry")) return "🧱";
  if (service.includes("emergency")) return "⚡";
  return "🔧";
}

export default function NewBooking() {
  const [cats, setCats] = useState([]);
  const [loadingCategories, setLoadingCategories] = useState(true);
  const [cat, setCat] = useState(null);
  const [step, setStep] = useState(0);
  const [a, setA] = useState({ issueLocation: "", severity: "", propertyType: "house" });
  const [s, setS] = useState({ date: "", time: "", barangay: "", landmark: "" });
  const [photos, setPhotos] = useState([]);
  const [uploadedPhotoUrls, setUploadedPhotoUrls] = useState([]);
  const [photoError, setPhotoError] = useState("");
  const [booking, setBooking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api.get("/service-categories")
      .then((r) => { if (active) setCats(r.data); })
      .catch((e) => { if (active) setError(errorMessage(e)); })
      .finally(() => { if (active) setLoadingCategories(false); });
    return () => { active = false; };
  }, []);

  const days = [...Array(7)].map((_, i) => {
    const d = new Date(Date.now() + i * 864e5);
    return [d.toLocaleDateString("en-CA"), i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString("en-PH", { weekday: "short", month: "short", day: "numeric" })];
  });
  const address = `Brgy. ${s.barangay}, Polomolok, South Cotabato${s.landmark ? ` (${s.landmark})` : ""}`;
  const close = () => {
    setCat(null);
    setStep(0);
    setBooking(null);
    setPhotos([]);
    setUploadedPhotoUrls([]);
    setPhotoError("");
    setError("");
  };
  const run = async (fn) => {
    setBusy(true); setError("");
    try { await fn(); } catch (e) { setError(errorMessage(e)); }
    setBusy(false);
  };

  const addPhotos = (event) => {
    const selected = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = "";
    setPhotoError("");
    if (!selected.length) return;

    if (photos.length + selected.length > MAX_REPAIR_PHOTOS) {
      setPhotoError(`Choose up to ${MAX_REPAIR_PHOTOS} photos.`);
      return;
    }
    if (selected.some((file) => !REPAIR_PHOTO_TYPES.has(file.type))) {
      setPhotoError("Use JPG, PNG, or WebP image files.");
      return;
    }
    if (selected.some((file) => file.size > MAX_REPAIR_PHOTO_SIZE)) {
      setPhotoError("Each photo must be 5 MB or smaller.");
      return;
    }

    setPhotos((current) => [...current, ...selected]);
    setUploadedPhotoUrls([]);
  };

  const removePhoto = (index) => {
    setPhotos((current) => current.filter((_, photoIndex) => photoIndex !== index));
    setUploadedPhotoUrls([]);
    setPhotoError("");
  };

  const uploadPhotos = async () => {
    if (!photos.length) return [];
    if (uploadedPhotoUrls.length === photos.length) return uploadedPhotoUrls;

    const formData = new FormData();
    const compressedPhotos = await Promise.all(photos.map(compressPhoto));
    compressedPhotos.forEach((photo) => formData.append("files", photo));
    const { data } = await api.post("/uploads/repair-photos", formData);
    if (!Array.isArray(data.urls) || data.urls.length !== photos.length) {
      throw new Error("The photos could not be attached. Please try again.");
    }

    setUploadedPhotoUrls(data.urls);
    return data.urls;
  };

  const getEstimate = () => run(async () => {
    const photoUrls = await uploadPhotos();
    const { data } = await api.post("/bookings", {
      serviceCategoryId: cat.id,
      isEmergency: a.severity === "major",
      assessment: { ...a, issueType: cat.name, photoUrls },
    });
    setBooking(data); setStep(3);
  });

  const confirm = () => run(async () => {
    const id = booking.booking.id;
    await api.patch(`/bookings/${id}/approve-estimate`);
    await api.patch(`/bookings/${id}/finalize`, { scheduledDate: s.date, scheduledTimeWindow: s.time, serviceAddress: address });
    const { data } = await api.post(`/payments/bookings/${id}/deposit-checkout`);
    window.location.href = data.checkoutUrl;
  });

  const titles = ["Tell us about the issue", "Choose a service time", "Add your service address", "Review your estimate"];
  const descriptions = [
    "A few details help us prepare the right team and tools for your repair.",
    "Choose a preferred date and arrival window for your visit.",
    "Tell us where the plumber should go. You can add a nearby landmark too.",
    "Review the estimated price and visit details before continuing to payment.",
  ];
  const ready = [a.issueLocation && a.severity, s.date && s.time, s.barangay, true][step];
  const next = () => (step === 2 ? getEstimate() : step === 3 ? confirm() : setStep(step + 1));

  return (
    <>
      <div className="booking-home">
        <header className="booking-intro">
          <p className="eyebrow">BOOK A SERVICE</p>
          <h2>Choose a plumbing service</h2>
          <p>Select the option that best matches the problem. You’ll review an estimate before confirming.</p>
        </header>

        {error && !cat && <div className="alert alert-danger" role="alert">{error}</div>}

        <section className="service-picker" aria-labelledby="service-picker-title">
          <div className="service-picker-head">
            <div>
              <h3 id="service-picker-title">Available services</h3>
              <p>Select one to begin.</p>
            </div>
            {!loadingCategories && cats.length > 0 && (
              <span className="service-count">{cats.length} services</span>
            )}
          </div>

          {loadingCategories ? (
            <div className="service-loading" role="status">Loading available services…</div>
          ) : cats.length > 0 ? (
            <div className="choices service-choices">
              {cats.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="choice service-choice"
                  aria-label={`Book ${c.name}, starting at ${peso(c.basePriceMin)}`}
                  onClick={() => setCat(c)}
                >
                  <span className="service-mark" aria-hidden="true">{serviceIcon(c.name)}</span>
                  <span className="service-choice-copy">
                    <b>{c.name}</b>
                    <span className="service-price">Starting at <strong>{peso(c.basePriceMin)}</strong></span>
                  </span>
                  <span className="service-arrow" aria-hidden="true">→</span>
                </button>
              ))}
            </div>
          ) : !error ? (
            <div className="service-loading">No services are available right now. Please check back soon.</div>
          ) : null}
        </section>
      </div>

      <Modal open={!!cat} title={`${titles[step]} (${step + 1} of 4)`} onClose={close}
        footer={<>
          {step > 0 && step < 3 && <button className="btn btn-secondary" onClick={() => setStep(step - 1)}>Back</button>}
          <button className="btn btn-primary" disabled={!ready || busy} onClick={next}>
            {busy ? "Please wait…" : ["Continue to schedule", "Continue to address", "Get estimate", "Confirm and pay deposit"][step]}
          </button>
        </>}>
        <ol className="booking-progress" aria-label="Booking steps">
          {BOOKING_STEPS.map((label, index) => (
            <li
              key={label}
              className={`${index < step ? "complete" : ""}${index === step ? " current" : ""}`}
              aria-current={index === step ? "step" : undefined}
            >
              <span className="booking-progress-number" aria-hidden="true">
                {index < step ? "✓" : index + 1}
              </span>
              <span>{label}</span>
            </li>
          ))}
        </ol>
        <p className="modal-intro">{descriptions[step]}</p>
        {error && <div className="alert alert-danger" role="alert">{error}</div>}
        {step === 0 && <>
          <div className="question-group" role="group" aria-labelledby="issue-location-label">
            <h4 id="issue-location-label">Where is the problem?</h4>
            <Choices options={PLACES} value={a.issueLocation} onPick={(v) => setA({ ...a, issueLocation: v })} />
          </div>
          <div className="question-group" role="group" aria-labelledby="issue-severity-label">
            <h4 id="issue-severity-label">How urgent is it?</h4>
            <Choices options={SEVERITY} value={a.severity} onPick={(v) => setA({ ...a, severity: v })} />
          </div>
          <div className="question-group" role="group" aria-labelledby="property-type-label">
            <h4 id="property-type-label">What type of property?</h4>
            <Choices options={[["house", "House"], ["apartment", "Apartment"], ["commercial", "Business"]]} value={a.propertyType} onPick={(v) => setA({ ...a, propertyType: v })} />
          </div>
          <div className="repair-photo-upload">
            <label htmlFor="repair-photos">
              Photos of the repair area <span className="optional-label">Optional</span>
            </label>
            <p id="repair-photo-hint">
              Add up to 4 JPG, PNG, or WebP photos (5 MB max each). Only you and staff handling your booking can view them.
            </p>
            <input
              id="repair-photos"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              disabled={busy}
              aria-describedby={`repair-photo-hint${photoError ? " repair-photo-error" : ""}`}
              onChange={addPhotos}
            />
            {photoError && <p id="repair-photo-error" className="field-error" role="alert">{photoError}</p>}
            {photos.length > 0 && (
              <div className="repair-photo-previews" aria-label={`${photos.length} selected repair photos`}>
                {photos.map((photo, index) => (
                  <SelectedRepairPhoto
                    key={`${photo.name}-${photo.size}-${index}`}
                    photo={photo}
                    index={index}
                    onRemove={() => removePhoto(index)}
                  />
                ))}
              </div>
            )}
          </div>
        </>}
        {step === 1 && <>
          <div className="question-group" role="group" aria-label="Choose a preferred service date">
            <h4>Choose a day</h4>
            <Choices options={days} value={s.date} onPick={(v) => setS({ ...s, date: v })} />
          </div>
          <div className="question-group" role="group" aria-label="Choose an arrival time">
            <h4>Choose an arrival window</h4>
            <Choices options={TIME_WINDOWS} value={s.time} onPick={(v) => setS({ ...s, time: v })} />
          </div>
        </>}
        {step === 2 && <>
          <div className="question-group" role="group" aria-label="Choose your barangay">
            <h4>Select your barangay</h4>
            <Choices options={BARANGAYS} value={s.barangay} onPick={(v) => setS({ ...s, barangay: v })} />
          </div>
          <div className="field">
            <label htmlFor="booking-landmark">Street or nearby landmark <span className="optional-label">Optional</span></label>
            <p className="field-hint">Help your plumber find the right home or building.</p>
            <input id="booking-landmark" value={s.landmark} onChange={(e) => setS({ ...s, landmark: e.target.value })} />
          </div>
        </>}
        {step === 3 && booking && <>
          <p><b>{cat.name}</b><br />{s.date}, {s.time}<br />{address}</p>
          <p className="price">{peso(booking.costEstimate.estimateMin)} – {peso(booking.costEstimate.estimateMax)}</p>
          <p>This is an estimate. Extra work needs your approval first.</p>
          <div className="alert alert-info">
            <b>Your arrival PIN: {booking.booking.arrivalPin}</b>
            <p>Show this 4-digit PIN to your plumber when they arrive. They need it to start the job timer.</p>
          </div>
          {photos.length > 0 && (
            <p>{photos.length} repair photo{photos.length === 1 ? "" : "s"} attached to your request.</p>
          )}
        </>}
      </Modal>
    </>
  );
}

function SelectedRepairPhoto({ photo, index, onRemove }) {
  const [src, setSrc] = useState("");

  useEffect(() => {
    const objectUrl = URL.createObjectURL(photo);
    setSrc(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [photo]);

  return (
    <figure className="repair-photo-preview">
      {src ? <img src={src} alt={`Selected repair photo ${index + 1}`} /> : <div className="repair-photo-message" role="status">Loading preview…</div>}
      <figcaption>
        Photo {index + 1}
        <button type="button" onClick={onRemove} aria-label={`Remove photo ${index + 1}`}>Remove</button>
      </figcaption>
    </figure>
  );
}
