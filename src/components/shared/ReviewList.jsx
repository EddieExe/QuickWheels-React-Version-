// src/components/shared/ReviewList.jsx
//
// One review UI shared by the dealer dashboard and the admin dashboard, so a
// review looks the same everywhere it is shown. Reviews live in the Firestore
// "reviews" collection (one document per booking, id = the booking's document
// id) — nothing is kept in localStorage.
//
//   <ReviewSummary reviews={list} />           average + rating breakdown
//   <ReviewList reviews={list} showDealer />   the review cards
//
// Props for ReviewList:
//   reviews     array of review docs ({ id, rating, comment, userName, ... })
//   showDealer  show which dealer the review is about (admin view)
//   onMarkRead  optional (review) => void; when given, unread reviews
//               (viewedByAdmin !== true) get a "New" badge and a button
//   emptyText   message when the list is empty

const GOLD = "#fbbf24";

function toDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

function Stars({ rating = 0, size = 15 }) {
  return (
    <span style={{ fontSize: `${size}px`, letterSpacing: "1px", whiteSpace: "nowrap" }} aria-label={`${rating} out of 5 stars`}>
      <span style={{ color: GOLD }}>{"★".repeat(Math.max(0, Math.min(5, rating)))}</span>
      <span style={{ color: "rgba(255,255,255,0.18)" }}>{"★".repeat(5 - Math.max(0, Math.min(5, rating)))}</span>
    </span>
  );
}

export function ReviewSummary({ reviews = [] }) {
  const count = reviews.length;
  const avg = count ? reviews.reduce((s, r) => s + (Number(r.rating) || 0), 0) / count : 0;
  const perStar = [5, 4, 3, 2, 1].map((n) => ({ n, c: reviews.filter((r) => r.rating === n).length }));

  return (
    <div
      style={{
        display: "flex",
        gap: "28px",
        alignItems: "center",
        flexWrap: "wrap",
        padding: "20px 24px",
        marginBottom: "20px",
        borderRadius: "16px",
        background: "rgba(255,255,255,0.03)",
        border: "1px solid rgba(255,255,255,0.08)",
      }}
    >
      <div style={{ textAlign: "center", minWidth: "110px" }}>
        <div style={{ fontSize: "40px", fontWeight: 800, color: "#fff", lineHeight: 1 }}>
          {count ? avg.toFixed(1) : "—"}
        </div>
        <div style={{ margin: "6px 0 2px" }}>
          <Stars rating={Math.round(avg)} size={16} />
        </div>
        <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.4)" }}>
          {count} review{count === 1 ? "" : "s"}
        </div>
      </div>

      <div style={{ flex: 1, minWidth: "180px" }}>
        {perStar.map(({ n, c }) => (
          <div key={n} style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
            <span style={{ width: "12px", fontSize: "11px", color: "rgba(255,255,255,0.5)" }}>{n}</span>
            <span style={{ color: GOLD, fontSize: "11px" }}>★</span>
            <div style={{ flex: 1, height: "6px", borderRadius: "3px", background: "rgba(255,255,255,0.06)", overflow: "hidden" }}>
              <div style={{ width: count ? `${(c / count) * 100}%` : "0%", height: "100%", background: GOLD }} />
            </div>
            <span style={{ width: "22px", textAlign: "right", fontSize: "11px", color: "rgba(255,255,255,0.4)" }}>{c}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ReviewList({
  reviews = [],
  showDealer = false,
  onMarkRead = null,
  emptyText = "No reviews yet.",
}) {
  const sorted = [...reviews].sort(
    (a, b) => (toDate(b.createdAt)?.getTime() || 0) - (toDate(a.createdAt)?.getTime() || 0),
  );

  if (sorted.length === 0) {
    return (
      <div
        style={{
          textAlign: "center",
          padding: "60px 24px",
          borderRadius: "20px",
          border: "1px dashed rgba(255,255,255,0.1)",
          color: "rgba(255,255,255,0.4)",
          fontSize: "14px",
        }}
      >
        {emptyText}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {sorted.map((r) => {
        const date = toDate(r.createdAt);
        const isNew = !!onMarkRead && r.viewedByAdmin !== true;
        const name = r.userName || "Customer";
        return (
          <div
            key={r.id}
            style={{
              padding: "16px 18px",
              borderRadius: "16px",
              background: "rgba(255,255,255,0.03)",
              border: `1px solid ${isNew ? "rgba(251,191,36,0.35)" : "rgba(255,255,255,0.08)"}`,
              borderLeft: `3px solid ${GOLD}`,
            }}
          >
            <div style={{ display: "flex", gap: "12px", alignItems: "flex-start" }}>
              <div
                style={{
                  width: "38px",
                  height: "38px",
                  borderRadius: "12px",
                  flexShrink: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontWeight: 800,
                  color: "#fff",
                  background: "linear-gradient(135deg,#4f46e5,#9333ea)",
                }}
              >
                {name.trim().charAt(0).toUpperCase() || "C"}
              </div>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", flexWrap: "wrap" }}>
                  <div style={{ minWidth: 0 }}>
                    <span style={{ color: "#fff", fontWeight: 700, fontSize: "14px" }}>{name}</span>
                    {isNew && (
                      <span
                        style={{
                          marginLeft: "8px",
                          padding: "2px 7px",
                          borderRadius: "6px",
                          fontSize: "9px",
                          fontWeight: 800,
                          letterSpacing: "0.5px",
                          color: "#000",
                          background: GOLD,
                        }}
                      >
                        NEW
                      </span>
                    )}
                    <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.4)", marginTop: "2px" }}>
                      {r.carModel || "Vehicle"}
                      {r.bookingId ? ` · #${r.bookingId}` : ""}
                      {showDealer && r.dealerName ? ` · ${r.dealerName}` : ""}
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <Stars rating={r.rating} />
                    <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.3)", marginTop: "2px" }}>
                      {date ? date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : ""}
                    </div>
                  </div>
                </div>

                {r.comment ? (
                  <p style={{ margin: "10px 0 0", fontSize: "13px", lineHeight: 1.55, color: "rgba(255,255,255,0.75)", wordBreak: "break-word" }}>
                    {r.comment}
                  </p>
                ) : (
                  <p style={{ margin: "10px 0 0", fontSize: "12px", color: "rgba(255,255,255,0.3)", fontStyle: "italic" }}>
                    No written feedback.
                  </p>
                )}

                {isNew && (
                  <button
                    onClick={() => onMarkRead(r)}
                    style={{
                      marginTop: "10px",
                      padding: "5px 12px",
                      borderRadius: "8px",
                      cursor: "pointer",
                      fontSize: "11px",
                      fontWeight: 700,
                      fontFamily: "inherit",
                      color: GOLD,
                      background: "rgba(251,191,36,0.08)",
                      border: "1px solid rgba(251,191,36,0.25)",
                    }}
                  >
                    Mark as read
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}