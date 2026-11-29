/**
 * src/components/notifications/NotificationBell.jsx
 * NotificationBell.jsx
 * Bell icon button with unread badge — uses the exact same markup,
 * classes (dnav-bell-btn / dnav-bell-badge), SVG icon, and hover/ring
 * animation as the DealerDashboard header bell, defined in header.css.
 */

export default function NotificationBell({ unreadCount = 0, onClick, isOpen }) {
  return (
    <button
      className="dnav-bell-btn"
      onClick={onClick}
      aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ''}`}
      aria-expanded={isOpen}
      title="Notifications"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
      {unreadCount > 0 && (
        <span className="dnav-bell-badge">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </button>
  );
}