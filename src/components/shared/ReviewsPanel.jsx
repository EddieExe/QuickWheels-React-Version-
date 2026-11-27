// src/components/shared/ReviewsPanel.jsx
//
// The complete "Customer Reviews" screen — left sidebar (total card + filter
// matrix) and right side (header, rating summary, review list). Admin and the
// dealer dashboard BOTH render this, so the two screens are identical by
// construction and any future change is made once.
//
// Props
//   reviews      review docs to show (admin: all of them, dealer: only theirs)
//   header       ReactNode rendered above the list — each dashboard passes its
//                own section-header component so the heading matches the rest
//                of that dashboard
//   showDealer   show the dealer's name on each card (admin)
//   onMarkRead   optional (review) => void  (admin: "NEW" badge + button)
//   height       CSS height of the panel; "100%" for a flex parent that already
//                has a height, or e.g. "calc(100vh - 92px)" otherwise
//   emptyText    shown when there are no reviews at all

import { useState, useMemo } from "react";
import ReviewList, { ReviewSummary } from "./ReviewList";

const FONT = "'Quicksand', -apple-system, sans-serif";
const GOLD = "#fbbf24";

const fieldStyle = {
  width: "100%",
  fontFamily: FONT,
  padding: "14px 16px 14px 44px",
  background: "rgba(255,255,255,0.03)",
  border: "1px solid rgba(255,255,255,0.08)",
  borderRadius: "14px",
  color: "#fff",
  fontSize: "13.5px",
  outline: "none",
  boxSizing: "border-box",
  transition: "all 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
};
const focusOn = (e) => {
  e.target.style.borderColor = GOLD;
  e.target.style.background = "rgba(255,255,255,0.05)";
};
const focusOff = (e) => {
  e.target.style.borderColor = "rgba(255,255,255,0.08)";
  e.target.style.background = "rgba(255,255,255,0.03)";
};

const Icon = ({ children }) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);
const iconWrap = {
  position: "absolute",
  left: "16px",
  top: "50%",
  transform: "translateY(-50%)",
  opacity: 0.4,
  display: "flex",
  alignItems: "center",
  pointerEvents: "none",
};

export default function ReviewsPanel({
  reviews = [],
  header = null,
  showDealer = false,
  onMarkRead = null,
  height = "100%",
  emptyText = "No reviews yet.",
}) {
  const [search, setSearch] = useState("");
  const [car, setCar] = useState("");
  const [rating, setRating] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(true);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const carTerm = car.trim().toLowerCase();
    return reviews.filter((r) => {
      if (
        term &&
        ![r.carModel, r.userName, r.dealerName, r.bookingId, r.comment].some((v) =>
          String(v || "").toLowerCase().includes(term),
        )
      )
        return false;
      if (carTerm && !String(r.carModel || "").toLowerCase().includes(carTerm)) return false;
      if (rating === "5" && r.rating !== 5) return false;
      if (rating === "4" && !(r.rating >= 4)) return false;
      if (rating === "critical" && !(r.rating < 3)) return false;
      return true;
    });
  }, [reviews, search, car, rating]);

  const avg = reviews.length
    ? reviews.reduce((s, r) => s + (Number(r.rating) || 0), 0) / reviews.length
    : 0;
  const filtering = !!(search || car || rating);

  return (
    <div
      className="qw-reviews-layout"
      style={{
        display: "flex",
        height,
        gap: "32px",
        padding: "20px",
        boxSizing: "border-box",
        color: "#f8fafc",
        fontFamily: FONT,
        animation: "qwReviewsFade 0.4s cubic-bezier(0.16, 1, 0.3, 1)",
      }}
    >
      <style>{`
        @keyframes qwReviewsFade { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
        .qw-reviews-input::placeholder { color: rgba(255,255,255,0.35); }
        .qw-reviews-scroll::-webkit-scrollbar { width: 6px; }
        .qw-reviews-scroll::-webkit-scrollbar-track { background: transparent; }
        .qw-reviews-scroll::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 10px; }
        .qw-reviews-scroll::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.2); }
        @media (max-width: 900px) {
          .qw-reviews-layout { flex-direction: column !important; height: auto !important; }
          .qw-reviews-side, .qw-reviews-main { flex: 1 1 auto !important; }
        }
      `}</style>

      {/* ───── LEFT SIDEBAR (22%) ───── */}
      <div
        className="qw-reviews-side"
        style={{ flex: "0 0 22%", minWidth: "220px", display: "flex", flexDirection: "column", minHeight: 0 }}
      >
        <div style={{ flexShrink: 0, paddingBottom: "12px", borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
          {/* Total card */}
          <div
            style={{
              background: "linear-gradient(135deg, #92400e 0%, #f59e0b 100%)",
              padding: "16px",
              borderRadius: "16px",
              color: "#fff",
              boxShadow: "0 8px 24px rgba(245,158,11,0.25), inset 0 1px 1px rgba(255,255,255,0.15)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "12px",
            }}
          >
            <div>
              <p style={{ margin: "0 0 4px", fontSize: "10px", letterSpacing: "2px", fontWeight: 700, opacity: 0.65 }}>TOTAL LEDGER</p>
              <p style={{ margin: "0 0 2px", fontWeight: 800, fontSize: "18px", letterSpacing: "-0.4px", lineHeight: 1.1 }}>
                {reviews.length} Review{reviews.length === 1 ? "" : "s"}
              </p>
              <p style={{ margin: 0, fontSize: "10px", fontWeight: 500, opacity: 0.6 }}>
                Passenger evaluations{reviews.length ? ` · ${avg.toFixed(1)}★ avg` : ""}
              </p>
            </div>
            <div
              style={{
                width: "40px",
                height: "40px",
                borderRadius: "11px",
                background: "rgba(255,255,255,0.12)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
              </svg>
            </div>
          </div>

          {/* Filter toggle */}
          <button
            onClick={() => setFiltersOpen((o) => !o)}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              width: "100%",
              padding: "10px 14px",
              background: "rgba(255,255,255,0.03)",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: "12px",
              color: "rgba(255,255,255,0.6)",
              cursor: "pointer",
              fontFamily: FONT,
              fontSize: "12px",
              fontWeight: 700,
              letterSpacing: "1px",
            }}
          >
            <span>FILTER MATRIX</span>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ transition: "transform 0.3s", transform: filtersOpen ? "rotate(180deg)" : "rotate(0deg)" }}
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>

        {/* Filters */}
        <div
          className="qw-reviews-scroll"
          style={{
            overflowY: "auto",
            overflowX: "hidden",
            minHeight: 0,
            paddingTop: "12px",
            maxHeight: filtersOpen ? "600px" : "0",
            opacity: filtersOpen ? 1 : 0,
            transition: "max-height 0.4s cubic-bezier(0.4,0,0.2,1), opacity 0.2s",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ position: "relative" }}>
              <span style={iconWrap}>
                <Icon>
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </Icon>
              </span>
              <input
                className="qw-reviews-input"
                placeholder="Search comments, names…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={fieldStyle}
                onFocus={focusOn}
                onBlur={focusOff}
              />
            </div>

            <div style={{ position: "relative" }}>
              <span style={iconWrap}>
                <Icon>
                  <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 1 12v4c0 .6.4 1 1 1h2" />
                  <circle cx="7" cy="17" r="3" />
                  <circle cx="17" cy="17" r="3" />
                </Icon>
              </span>
              <input
                className="qw-reviews-input"
                placeholder="Filter by vehicle model…"
                value={car}
                onChange={(e) => setCar(e.target.value)}
                style={fieldStyle}
                onFocus={focusOn}
                onBlur={focusOff}
              />
            </div>

            <div style={{ position: "relative" }}>
              <span style={iconWrap}>
                <Icon>
                  <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                </Icon>
              </span>
              <select
                value={rating}
                onChange={(e) => setRating(e.target.value)}
                style={{ ...fieldStyle, padding: "14px 40px 14px 44px", cursor: "pointer", appearance: "none" }}
                onFocus={focusOn}
                onBlur={focusOff}
              >
                <option value="" style={{ background: "#111" }}>All Star Ratings</option>
                <option value="5" style={{ background: "#111" }}>5 Stars Perfect</option>
                <option value="4" style={{ background: "#111" }}>4 Stars &amp; Above</option>
                <option value="critical" style={{ background: "#111" }}>Critical Ratings (&lt;3 Stars)</option>
              </select>
              <span style={{ position: "absolute", right: "16px", top: "50%", transform: "translateY(-50%)", opacity: 0.4, pointerEvents: "none", display: "flex" }}>
                <Icon>
                  <polyline points="6 9 12 15 18 9" />
                </Icon>
              </span>
            </div>

            {filtering && (
              <button
                onClick={() => {
                  setSearch("");
                  setCar("");
                  setRating("");
                }}
                style={{
                  width: "100%",
                  padding: "14px 16px",
                  background: "rgba(239,68,68,0.05)",
                  border: "1px solid rgba(239,68,68,0.25)",
                  borderRadius: "14px",
                  color: "#fca5a5",
                  cursor: "pointer",
                  fontWeight: 700,
                  fontSize: "12px",
                  letterSpacing: "0.5px",
                  fontFamily: FONT,
                  boxSizing: "border-box",
                }}
              >
                RESET FILTERS
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ───── RIGHT CONTENT (78%) ───── */}
      <div
        className="qw-reviews-main"
        style={{ flex: "1 1 0", minWidth: 0, display: "flex", flexDirection: "column", minHeight: 0 }}
      >
        {header}

        <div className="qw-reviews-scroll" style={{ flex: 1, overflowY: "auto", paddingBottom: "40px", paddingRight: "4px" }}>
          {reviews.length > 0 && <ReviewSummary reviews={reviews} />}
          <ReviewList
            reviews={filtered}
            showDealer={showDealer}
            onMarkRead={onMarkRead}
            emptyText={reviews.length === 0 ? emptyText : "No reviews match these filters."}
          />
        </div>
      </div>
    </div>
  );
}