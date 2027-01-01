import { useEffect, useState } from "react";
import { MapContainer, TileLayer, Marker, useMapEvents, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// Default marker icons don't load correctly with bundlers unless pointed at CDN assets directly.
const markerIcon = new L.Icon({
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

const DEFAULT_CENTER = [6.2208, 125.0647]; // Polomolok fallback if geolocation is unavailable/denied

async function reverseGeocode(lat, lng) {
  const res = await fetch(
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
    { headers: { Accept: "application/json" } }
  );
  if (!res.ok) throw new Error("Reverse geocoding failed");
  const data = await res.json();
  return data.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

function ClickToPlacePin({ onPlace }) {
  useMapEvents({
    click(e) {
      onPlace(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function RecenterOnce({ center }) {
  const map = useMap();
  useEffect(() => {
    map.setView(center, map.getZoom());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center[0], center[1]]);
  return null;
}

/**
 * Interactive pin-drop map. Click/drag the marker to set the exact spot;
 * the address text is auto-filled via reverse geocoding (OpenStreetMap Nominatim).
 *
 * Props:
 *  - value: { latitude, longitude, address } | null
 *  - onChange: (({ latitude, longitude, address }) => void)
 */
export default function LocationPicker({ value, onChange }) {
  const [position, setPosition] = useState(
    value?.latitude && value?.longitude ? [value.latitude, value.longitude] : DEFAULT_CENTER
  );
  const [locating, setLocating] = useState(false);
  const [geocoding, setGeocoding] = useState(false);
  const [hasPinned, setHasPinned] = useState(!!(value?.latitude && value?.longitude));

  const placePin = async (lat, lng) => {
    setPosition([lat, lng]);
    setHasPinned(true);
    setGeocoding(true);
    try {
      const address = await reverseGeocode(lat, lng);
      onChange({ latitude: lat, longitude: lng, address });
    } catch {
      onChange({ latitude: lat, longitude: lng, address: value?.address || "" });
    } finally {
      setGeocoding(false);
    }
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        placePin(pos.coords.latitude, pos.coords.longitude);
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  return (
    <div>
      <div style={{ display: "flex", gap: 8, marginBottom: 10, alignItems: "center" }}>
        <button type="button" className="btn" onClick={useMyLocation} disabled={locating}>
          {locating ? "Locating..." : "📍 Use my current location"}
        </button>
        {geocoding && <span style={{ fontSize: 13, color: "#5c6b7a" }}>Looking up address…</span>}
      </div>

      <div style={{ borderRadius: 8, overflow: "hidden", border: "1px solid #d8dee5" }}>
        <MapContainer center={position} zoom={15} style={{ height: 320, width: "100%" }}>
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <ClickToPlacePin onPlace={placePin} />
          <RecenterOnce center={position} />
          {hasPinned && (
            <Marker
              position={position}
              icon={markerIcon}
              draggable
              eventHandlers={{
                dragend: (e) => {
                  const { lat, lng } = e.target.getLatLng();
                  placePin(lat, lng);
                },
              }}
            />
          )}
        </MapContainer>
      </div>
      <p style={{ fontSize: 13, color: "#5c6b7a", marginTop: 6 }}>
        {hasPinned
          ? "Drag the pin to fine-tune the exact spot, or tap elsewhere on the map to move it."
          : "Tap on the map to drop a pin at the exact location that needs a plumber."}
      </p>

      <div className="field" style={{ marginTop: 10 }}>
        <label>Address (auto-filled — feel free to edit)</label>
        <input
          value={value?.address || ""}
          onChange={(e) => onChange({ ...value, address: e.target.value })}
          placeholder="Address will appear here once you drop a pin"
        />
      </div>
    </div>
  );
}
