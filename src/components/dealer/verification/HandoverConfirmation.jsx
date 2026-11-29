// src/components/dealer/verification/HandoverConfirmation.jsx
import { useState, useRef, useEffect } from "react";
import { saveDigitalSignature } from "../../../utils/verificationUtils";

const T = {
  cyan: "#4ce3f7",
  green: "#22c55e",
  textSec: "rgba(255,255,255,0.4)",
};

export default function HandoverConfirmation({ booking, onConfirm, onBack }) {
  const [signatureType, setSignatureType] = useState("dealer");
  const [isDrawing, setIsDrawing] = useState(false);
  const [signatures, setSignatures] = useState({ dealer: null, customer: null });
  // Local (not-yet-uploaded) canvas snapshots per signer, so switching tabs
  // doesn't lose or bleed strokes between dealer/customer.
  const [localDrawings, setLocalDrawings] = useState({ dealer: null, customer: null });
  const [loading, setLoading] = useState(false);
  const [savingSignature, setSavingSignature] = useState(false);
  const [agreed, setAgreed] = useState(false);
  // NOTE: payment confirmation used to live in this step as a checkbox. It is
  // now its own workflow step ("Confirm Payment Received", PickupPaymentModal)
  // that unlocks after this handover is verified, so identity/signatures and
  // money each get their own audit point and status.

  const canvasRef = useRef(null);
  const ctxRef = useRef(null);

  const fillWhiteBackground = () => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    if (!canvas || !ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  };

  // Initial canvas setup — runs once on mount
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.width = canvas.offsetWidth;
      canvas.height = 200;
      const ctx = canvas.getContext("2d");
      ctx.strokeStyle = "#1a1a2e"; // dark stroke so it's visible on any background
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctxRef.current = ctx;
      fillWhiteBackground();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Restore the correct signer's drawing whenever the active tab changes
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    if (!canvas || !ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    fillWhiteBackground();

    const saved = localDrawings[signatureType];
    if (saved) {
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      };
      img.src = saved;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signatureType]);

  const getCoords = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    const point = e.touches && e.touches.length > 0 ? e.touches[0] : e;
    return {
      x: point.clientX - rect.left,
      y: point.clientY - rect.top,
    };
  };

  const startDrawing = (e) => {
    e.preventDefault();
    setIsDrawing(true);
    const { x, y } = getCoords(e);
    ctxRef.current.beginPath();
    ctxRef.current.moveTo(x, y);
  };

  const draw = (e) => {
    if (!isDrawing) return;
    e.preventDefault();
    const { x, y } = getCoords(e);
    ctxRef.current.lineTo(x, y);
    ctxRef.current.stroke();
  };

  const stopDrawing = (e) => {
    if (e) e.preventDefault();
    setIsDrawing(false);
    ctxRef.current.beginPath();
  };

  // Switching tabs snapshots the outgoing signer's strokes before clearing,
  // so nothing is lost and nothing bleeds into the other signer's canvas.
  const switchSignatureType = (type) => {
    if (type === signatureType) return;
    const canvas = canvasRef.current;
    const currentDataUrl = canvas ? canvas.toDataURL() : null;
    setLocalDrawings((prev) => ({ ...prev, [signatureType]: currentDataUrl }));
    setSignatureType(type);
  };

  const clearSignature = () => {
    const canvas = canvasRef.current;
    const ctx = ctxRef.current;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    fillWhiteBackground();
    setSignatures((prev) => ({ ...prev, [signatureType]: null }));
    setLocalDrawings((prev) => ({ ...prev, [signatureType]: null }));
  };

  const saveSignature = async () => {
    const canvas = canvasRef.current;
    setSavingSignature(true);
    try {
      const signatureUrl = await saveDigitalSignature(canvas, booking.id, signatureType);
      setSignatures((prev) => ({ ...prev, [signatureType]: signatureUrl }));
      setLocalDrawings((prev) => ({ ...prev, [signatureType]: canvas.toDataURL() }));
      alert(`${signatureType === "dealer" ? "Dealer" : "Customer"} signature saved!`);
    } catch (error) {
      console.error("Error saving signature:", error);
      alert("Failed to save signature. Please try again.");
    } finally {
      setSavingSignature(false);
    }
  };

  const handleConfirm = async () => {
    if (!signatures.dealer) {
      alert("Please add dealer signature");
      return;
    }
    if (!signatures.customer) {
      alert("Please add customer signature");
      return;
    }
    if (!agreed) {
      alert("Please agree to the handover terms");
      return;
    }

    setLoading(true);
    try {
      onConfirm({
        signatures,
        handoverTime: new Date().toISOString(),
        agreedTerms: agreed,
      });
    } catch (error) {
      console.error("Error saving handover:", error);
      alert("Failed to complete handover");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ padding: "20px" }}>
      <h3 style={{ color: T.cyan, marginBottom: "20px" }}>✍️ Vehicle Handover Confirmation</h3>

      <div style={{ marginBottom: "20px" }}>
        <div style={{ display: "flex", gap: "10px", marginBottom: "15px" }}>
          <button
            onClick={() => switchSignatureType("dealer")}
            style={{
              flex: 1,
              padding: "10px",
              background: signatureType === "dealer" ? `${T.cyan}20` : "rgba(255,255,255,.05)",
              border: signatureType === "dealer" ? `1px solid ${T.cyan}` : "1px solid rgba(255,255,255,.1)",
              borderRadius: "8px",
              color: signatureType === "dealer" ? T.cyan : T.textSec,
              cursor: "pointer",
              fontWeight: "600"
            }}
          >
            🖊️ Dealer Signature
            {signatures.dealer && <span style={{ marginLeft: "5px" }}>✓</span>}
          </button>
          <button
            onClick={() => switchSignatureType("customer")}
            style={{
              flex: 1,
              padding: "10px",
              background: signatureType === "customer" ? `${T.cyan}20` : "rgba(255,255,255,.05)",
              border: signatureType === "customer" ? `1px solid ${T.cyan}` : "1px solid rgba(255,255,255,.1)",
              borderRadius: "8px",
              color: signatureType === "customer" ? T.cyan : T.textSec,
              cursor: "pointer",
              fontWeight: "600"
            }}
          >
            👤 Customer Signature
            {signatures.customer && <span style={{ marginLeft: "5px" }}>✓</span>}
          </button>
        </div>

        <div style={{
          border: "2px dashed rgba(255,255,255,.2)",
          borderRadius: "10px",
          padding: "10px",
          background: "rgba(255,255,255,.02)"
        }}>
          <canvas
            ref={canvasRef}
            onMouseDown={startDrawing}
            onMouseMove={draw}
            onMouseUp={stopDrawing}
            onMouseLeave={stopDrawing}
            onTouchStart={startDrawing}
            onTouchMove={draw}
            onTouchEnd={stopDrawing}
            onTouchCancel={stopDrawing}
            style={{
              width: "100%",
              height: "200px",
              background: "#fff",
              borderRadius: "8px",
              cursor: "crosshair",
              touchAction: "none"
            }}
          />
          <div style={{ display: "flex", gap: "10px", marginTop: "10px" }}>
            <button
              onClick={clearSignature}
              style={{
                padding: "6px 12px",
                background: "rgba(255,255,255,.05)",
                border: "1px solid rgba(255,255,255,.1)",
                borderRadius: "6px",
                color: T.textSec,
                cursor: "pointer",
                fontSize: "12px"
              }}
            >
              Clear
            </button>
            <button
              onClick={saveSignature}
              disabled={savingSignature}
              style={{
                padding: "6px 12px",
                background: `linear-gradient(135deg, ${T.cyan}, #0400ff)`,
                border: "none",
                borderRadius: "6px",
                color: "#fff",
                cursor: savingSignature ? "not-allowed" : "pointer",
                fontSize: "12px",
                opacity: savingSignature ? 0.6 : 1
              }}
            >
              {savingSignature ? "Saving..." : "Save Signature"}
            </button>
          </div>
        </div>
      </div>

      <div style={{
        background: "rgba(255,255,255,.03)",
        borderRadius: "10px",
        padding: "16px",
        marginBottom: "20px"
      }}>
        <h4 style={{ color: "#fff", marginBottom: "10px", fontSize: "14px" }}>Handover Checklist</h4>
        <div style={{ fontSize: "13px", color: T.textSec, lineHeight: "1.8" }}>
          <div>✓ Vehicle inspected and photos taken</div>
          <div>✓ Customer identity verified</div>
          <div>✓ Documents handed over (RC, Insurance, PUC)</div>
          <div>✓ Fuel level recorded: {booking.pickupFuel || "—"}%</div>
          <div>✓ Odometer reading: {booking.pickupOdometer || "—"} km</div>
          <div>✓ Emergency contact shared</div>
          <div>✓ Return location and time confirmed</div>
        </div>
      </div>

      <label style={{
        display: "flex",
        alignItems: "center",
        gap: "12px",
        marginBottom: "20px",
        cursor: "pointer"
      }}>
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          style={{ width: "20px", height: "20px", cursor: "pointer" }}
        />
        <span style={{ fontSize: "13px", color: T.textSec }}>
          I confirm that the vehicle has been handed over in the condition described above,
          and the customer has agreed to the rental terms and conditions.
        </span>
      </label>

      <div style={{ display: "flex", gap: "10px" }}>
        <button
          onClick={onBack}
          style={{
            flex: 1,
            padding: "12px",
            background: "rgba(255,255,255,.05)",
            border: "1px solid rgba(255,255,255,.1)",
            borderRadius: "8px",
            color: "#fff",
            cursor: "pointer"
          }}
        >
          ← Back
        </button>
        <button
          onClick={handleConfirm}
          disabled={loading || !signatures.dealer || !signatures.customer || !agreed}
          style={{
            flex: 2,
            padding: "12px",
            background: (loading || !signatures.dealer || !signatures.customer || !agreed) ? "rgba(255,255,255,.1)" : `linear-gradient(135deg, ${T.green}, #16a34a)`,
            border: "none",
            borderRadius: "8px",
            color: "#fff",
            cursor: (loading || !signatures.dealer || !signatures.customer || !agreed) ? "not-allowed" : "pointer",
            fontWeight: "600"
          }}
        >
          {loading ? "Processing..." : "Confirm Handover →"}
        </button>
      </div>
    </div>
  );
}