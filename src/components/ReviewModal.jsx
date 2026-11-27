// src/components/ReviewModal.jsx
import { useState } from "react";
import { createPortal } from "react-dom";
import { db } from "../firebase";
import { doc, getDoc, writeBatch, serverTimestamp } from "firebase/firestore";

function ReviewModal({ booking, onClose, onReviewSubmitted }) {
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async () => {
    if (rating === 0) {
      setError("Please select a rating");
      return;
    }
    if (booking.reviewed) {
      setError("This trip has already been reviewed.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      // FIX: this used to write `dealerName: booking.dealerBusinessName`, which is
      // undefined on most bookings — and Firestore rejects a document containing
      // an undefined value outright, so EVERY review failed with the generic
      // "Failed to submit" message. Resolve the name properly and never send
      // undefined.
      let dealerName = booking.dealerBusinessName || booking.dealerName || "";
      if (!dealerName && booking.dealerId) {
        try {
          const dealerSnap = await getDoc(doc(db, "dealers", booking.dealerId));
          if (dealerSnap.exists()) {
            const d = dealerSnap.data();
            dealerName = d.businessName || d.dealerBusinessName || d.name || "";
          }
        } catch {
          /* the name is cosmetic — never block a review on it */
        }
      }

      // One review per booking: the review's id IS the booking's document id, so
      // a second attempt can't create a duplicate (the security rules reject it).
      // Review + "reviewed" flag are written together, all or nothing.
      const batch = writeBatch(db);
      batch.set(doc(db, "reviews", booking.id), {
        bookingId: booking.bookingId || booking.id, // display id, e.g. QW-123
        bookingDocId: booking.id,
        userId: booking.userId,
        // Display name only — the customer's email stays out of a collection
        // that dealers and admins list.
        userName: booking.userName || (booking.userEmail || "").split("@")[0] || "Customer",
        carModel: booking.carModel || "",
        dealerId: booking.dealerId || "",
        dealerName,
        rating,
        comment: comment.trim(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, "bookings", booking.id), {
        reviewed: true,
        reviewedAt: serverTimestamp(),
      });
      await batch.commit();

      onReviewSubmitted();
      onClose();
    } catch (err) {
      console.error("Error submitting review:", err.code, err.message);
      setError(
        err.code === "permission-denied"
          ? "This trip can't be reviewed right now. Only the customer of a completed trip can review it, once."
          : "Failed to submit review. Please check your connection and try again."
      );
    } finally {
      setLoading(false);
    }
  };

  // Rendered into document.body (a portal) so the dashboard's scrolling/transformed
  // containers can't clip it — that clipping is what hid the Submit button.
  return createPortal(
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.85)",
        backdropFilter: "blur(8px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 10000,
        padding: "12px",
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: "linear-gradient(135deg, #1a1a2e, #0f0f2a)",
          borderRadius: "24px",
          maxWidth: "420px",
          width: "100%",
          maxHeight: "calc(100vh - 24px)",
          overflowY: "auto",
          boxSizing: "border-box",
          padding: "20px 22px",
          border: "1px solid rgba(255,215,0,0.2)",
          boxShadow: "0 25px 50px rgba(0,0,0,0.5)",
          position: "relative",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close button */}
        <button
          onClick={onClose}
          style={{
            position: "absolute",
            top: "16px",
            right: "16px",
            background: "rgba(255,255,255,0.05)",
            border: "none",
            borderRadius: "50%",
            width: "32px",
            height: "32px",
            cursor: "pointer",
            color: "rgba(255,255,255,0.5)",
            fontSize: "16px",
          }}
        >
          ✕
        </button>

        {/* Header */}
        <div style={{ textAlign: "center", marginBottom: "12px" }}>
          <span style={{ fontSize: "30px" }}>⭐</span>
          <h2 style={{ color: "#fff", margin: "4px 0 2px", fontSize: "19px" }}>
            Rate Your Experience
          </h2>
          <p style={{ color: "rgba(255,255,255,0.5)", fontSize: "12px", margin: 0 }}>
            {booking.carModel} · #{booking.bookingId}
          </p>
        </div>

        {/* Star Rating */}
        <div style={{ textAlign: "center", marginBottom: "12px" }}>
          <div style={{ display: "flex", gap: "6px", justifyContent: "center", marginBottom: "4px" }}>
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                onClick={() => setRating(star)}
                onMouseEnter={() => setHoverRating(star)}
                onMouseLeave={() => setHoverRating(0)}
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  fontSize: "30px",
                  lineHeight: 1,
                  padding: "0",
                  transition: "transform 0.2s",
                  transform: rating >= star || hoverRating >= star ? "scale(1.1)" : "scale(1)",
                }}
              >
                <span
                  style={{
                    color: rating >= star || hoverRating >= star ? "#fbbf24" : "rgba(255,255,255,0.2)",
                    textShadow: rating >= star || hoverRating >= star ? "0 0 10px rgba(251,191,36,0.5)" : "none",
                  }}
                >
                  ★
                </span>
              </button>
            ))}
          </div>
          <p style={{ color: "rgba(255,255,255,0.4)", fontSize: "12px", margin: 0, minHeight: "16px" }}>
            {rating === 1 && "Poor"}
            {rating === 2 && "Fair"}
            {rating === 3 && "Good"}
            {rating === 4 && "Very Good"}
            {rating === 5 && "Excellent!"}
          </p>
        </div>

        {/* Comment */}
        <div style={{ marginBottom: "12px" }}>
          <label style={{ color: "#fff", fontSize: "13px", fontWeight: "600", marginBottom: "6px", display: "block" }}>
            Your Feedback (Optional)
          </label>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Share your experience with the car and dealer..."
            rows={3}
            maxLength={1000}
            style={{
              width: "100%",
              boxSizing: "border-box",
              padding: "10px 12px",
              borderRadius: "12px",
              background: "rgba(255,255,255,0.05)",
              border: "1px solid rgba(255,255,255,0.1)",
              color: "#fff",
              fontSize: "13px",
              fontFamily: "inherit",
              resize: "vertical",
              outline: "none",
            }}
            onFocus={(e) => (e.target.style.borderColor = "#fbbf24")}
            onBlur={(e) => (e.target.style.borderColor = "rgba(255,255,255,0.1)")}
          />
        </div>

        {/* Error Message */}
        {error && (
          <div
            style={{
              background: "rgba(239,68,68,0.1)",
              border: "1px solid rgba(239,68,68,0.3)",
              borderRadius: "10px",
              padding: "8px",
              marginBottom: "10px",
              color: "#ef4444",
              fontSize: "12px",
              textAlign: "center",
            }}
          >
            {error}
          </div>
        )}

        {/* Submit Button */}
        <button
          onClick={handleSubmit}
          disabled={loading}
          style={{
            width: "100%",
            padding: "11px",
            borderRadius: "12px",
            border: "none",
            background: loading
              ? "rgba(251,191,36,0.3)"
              : "linear-gradient(135deg, #fbbf24, #f59e0b)",
            color: "#000",
            fontWeight: "800",
            fontSize: "15px",
            cursor: loading ? "not-allowed" : "pointer",
            transition: "all 0.3s",
          }}
          onMouseEnter={(e) => {
            if (!loading) {
              e.currentTarget.style.transform = "translateY(-2px)";
              e.currentTarget.style.boxShadow = "0 8px 20px rgba(251,191,36,0.3)";
            }
          }}
          onMouseLeave={(e) => {
            if (!loading) {
              e.currentTarget.style.transform = "translateY(0)";
              e.currentTarget.style.boxShadow = "none";
            }
          }}
        >
          {loading ? "Submitting..." : "Submit Review"}
        </button>

        <p style={{ color: "rgba(255,255,255,0.3)", fontSize: "11px", textAlign: "center", margin: "10px 0 0" }}>
          Your review helps other drivers make better choices
        </p>
      </div>
    </div>,
    document.body
  );
}

export default ReviewModal;