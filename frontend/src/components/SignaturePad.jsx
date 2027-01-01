import { useRef, useState } from "react";

export default function SignaturePad({ onSave, busy }) {
  const canvasRef = useRef(null);
  const [drawing, setDrawing] = useState(false);
  const [hasInk, setHasInk] = useState(false);

  const point = (event) => {
    const canvas = canvasRef.current;
    const bounds = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * (canvas.width / bounds.width),
      y: (event.clientY - bounds.top) * (canvas.height / bounds.height),
    };
  };

  const start = (event) => {
    const canvas = canvasRef.current;
    const context = canvas.getContext("2d");
    const { x, y } = point(event);
    context.beginPath();
    context.moveTo(x, y);
    canvas.setPointerCapture(event.pointerId);
    setDrawing(true);
  };

  const draw = (event) => {
    if (!drawing) return;
    const context = canvasRef.current.getContext("2d");
    const { x, y } = point(event);
    context.lineWidth = 4;
    context.lineCap = "round";
    context.strokeStyle = "#102b46";
    context.lineTo(x, y);
    context.stroke();
    setHasInk(true);
  };

  const clear = () => {
    const canvas = canvasRef.current;
    canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  };

  const save = () => {
    canvasRef.current.toBlob((blob) => {
      if (blob) onSave(new File([blob], "customer-cash-signature.png", { type: "image/png" }));
    }, "image/png");
  };

  return (
    <div className="signature-pad-wrap">
      <p>Ask the customer to sign here to confirm the cash amount.</p>
      <canvas
        ref={canvasRef}
        className="signature-pad"
        width="600"
        height="180"
        aria-label="Customer signature area"
        onPointerDown={start}
        onPointerMove={draw}
        onPointerUp={() => setDrawing(false)}
        onPointerCancel={() => setDrawing(false)}
      />
      <div className="booking-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={clear}>Clear signature</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy || !hasInk} onClick={save}>Save signature</button>
      </div>
    </div>
  );
}
