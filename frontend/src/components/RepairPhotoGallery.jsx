import { useEffect, useState } from "react";
import api from "../api/client";

const PHOTO_PATH = "/uploads/repair-photos/";

export default function RepairPhotoGallery({ photoUrls, title = "Repair photos" }) {
  const photos = Array.isArray(photoUrls)
    ? photoUrls.filter((url) => typeof url === "string" && url.startsWith(PHOTO_PATH) && url.length > PHOTO_PATH.length)
    : [];

  if (!photos.length) return null;

  return (
    <section className="repair-photo-gallery" aria-label={title}>
      <h4>{title} <span>({photos.length})</span></h4>
      <div className="repair-photo-grid">
        {photos.map((url, index) => (
          <PrivateRepairPhoto key={`${url}-${index}`} url={url} index={index} />
        ))}
      </div>
    </section>
  );
}

function PrivateRepairPhoto({ url, index }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const filename = url.slice(PHOTO_PATH.length);

  useEffect(() => {
    let active = true;
    let objectUrl = "";

    api.get(`/uploads/repair-photos/${encodeURIComponent(filename)}`, { responseType: "blob" })
      .then(({ data }) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(data);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [filename]);

  if (failed) {
    return <div className="repair-photo-message" role="alert">Photo {index + 1} could not be loaded.</div>;
  }

  if (!src) {
    return <div className="repair-photo-message" role="status">Loading photo {index + 1}…</div>;
  }

  return (
    <figure className="repair-photo">
      <a href={src} target="_blank" rel="noreferrer" aria-label={`Open repair photo ${index + 1} in a new tab`}>
        <img src={src} alt={`Repair area photo ${index + 1}`} loading="lazy" />
      </a>
      <figcaption>Photo {index + 1}</figcaption>
    </figure>
  );
}
