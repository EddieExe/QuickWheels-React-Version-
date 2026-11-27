// src/pages/admin/EmailTemplateEditor.jsx
// Admin > Email Templates. Same screen and look as before, now wired to the real email system:
//   * every email QuickWheels sends is listed (grouped), and the admin edits its WORDS: subject, heading, message, closing line, button text
//   * {{placeholders}} (the "Injectable" badges) are filled in when the email is sent
//   * Preview = the exact email (the server draws it from the real layout with sample data); "Send Test Email" sends it to the admin's own address
//   * "Deploy Production" saves it: the server checks every text first (callable saveEmailTemplate); the next email of that type uses it
// The layout/design of the emails is one fixed layout (EmailJS' free plan has one template), so only wording is editable.
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { callFunction, errorText } from "../../utils/callFunction";

const T = {
  cyan: "#4ce3f7",
  green: "#22c55e",
  red: "#ef4444",
  orange: "#f59e0b",
  purple: "#a855f7",
  darkPurple: "#7c3aed",
  blue: "#3b82f6",
  textSec: "rgba(255,255,255,0.4)",
};

// colour of each group of emails in the list
const GROUP_COLOR = { Bookings: T.green, Reminders: T.purple, Penalties: T.orange, Payments: T.cyan, Trips: T.blue, Commission: T.darkPurple, Documents: T.cyan, Safety: T.red, Account: T.blue };
const groupColor = (name) => GROUP_COLOR[name] || T.purple;

// small icon + colour for a group (also used by the sidebar in Admin.jsx)
export function groupMeta(name) {
  const color = groupColor(name);
  const common = { width: "16", height: "16", viewBox: "0 0 24 24", fill: "none", stroke: color, strokeWidth: "2.5", strokeLinecap: "round", strokeLinejoin: "round" };
  if (name === "Bookings") return { color, icon: <svg {...common}><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg> };
  if (name === "Penalties" || name === "Safety") return { color, icon: <svg {...common}><circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></svg> };
  if (name === "Reminders" || name === "Trips") return { color, icon: <svg {...common}><circle cx="12" cy="12" r="10" /><line x1="10" y1="15" x2="10" y2="9" /><line x1="14" y1="15" x2="14" y2="9" /></svg> };
  return { color, icon: <svg {...common}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></svg> };
}

const FIELDS = [
  { key: "heading", label: "Heading", hint: "The short line under the greeting.", multi: false },
  { key: "message", label: "Message", hint: "The main text in the highlighted box. Leave empty for no box. Press Enter for a new line.", multi: true },
  { key: "footer", label: "Closing Line", hint: "The line above the button.", multi: false },
  { key: "buttonText", label: "Button Text", hint: "The words on the button.", multi: false },
];
const emptyDraft = { subject: "", heading: "", message: "", footer: "", buttonText: "" };
// what the editor shows for an email: the admin's saved wording where there is one, otherwise the original wording
const toDraft = (t) => {
  if (!t) return { ...emptyDraft };
  const saved = t.saved ? Object.fromEntries(Object.entries(t.saved).filter(([, v]) => v !== "")) : {};
  return { ...emptyDraft, ...t.defaults, ...saved };
};
const sameDraft = (a, b) => Object.keys(emptyDraft).every((k) => (a[k] || "") === (b[k] || ""));
const usedTokens = (t) => {
  const names = new Set();
  Object.values((t && t.defaults) || {}).forEach((s) => String(s).replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, n) => names.add(n)));
  return names;
};
const timeAgo = (iso) => {
  if (!iso) return "never";
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
};


const summarize = (types) => {
  const groups = [];
  types.forEach((t) => {
    let g = groups.find((x) => x.name === t.group);
    if (!g) { g = { name: t.group, count: 0, edited: 0 }; groups.push(g); }
    g.count += 1;
    if (t.customised) g.edited += 1;
  });
  const times = types.filter((t) => t.updatedAt).map((t) => t.updatedAt).sort();
  return { total: types.length, edited: types.filter((t) => t.customised).length, groups, lastUpdated: times.length ? times[times.length - 1] : null };
};

// the outline buttons of the action footer (same look as before)
function OutlineButton({ children, onClick, disabled }) {
  return (
    <button
      onClick={onClick} disabled={disabled}
      style={{
        padding: "9px 18px", background: "rgba(255,255,255,0.02)",
        border: "1px solid rgba(255,255,255,0.06)", borderRadius: "10px",
        color: "rgba(255,255,255,0.7)", cursor: disabled ? "default" : "pointer", fontSize: "12px", opacity: disabled ? 0.55 : 1,
        fontWeight: "700", fontFamily: "inherit", transition: "all 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
      }}
      onMouseEnter={e => { e.currentTarget.style.background = "rgba(255,255,255,0.05)"; e.currentTarget.style.borderColor = `${T.purple}30`; e.currentTarget.style.color = "#fff"; }}
      onMouseLeave={e => { e.currentTarget.style.background = "rgba(255,255,255,0.02)"; e.currentTarget.style.borderColor = "rgba(255,255,255,0.06)"; e.currentTarget.style.color = "rgba(255,255,255,0.7)"; }}
    >
      {children}
    </button>
  );
}

const fieldStyle = {
  width: "100%", padding: "10px 14px", background: "rgba(0,0,0,0.15)",
  border: "1px solid rgba(255,255,255,0.05)", borderRadius: "10px",
  color: "#fff", fontFamily: "inherit", fontSize: "13px", fontWeight: "600",
  outline: "none", boxSizing: "border-box", transition: "all 0.25s ease",
};
const fieldFocus = (e) => { e.target.style.borderColor = T.purple; e.target.style.boxShadow = `0 0 0 4px ${T.purple}10`; };
const fieldBlur = (e) => { e.target.style.borderColor = "rgba(255,255,255,0.05)"; e.target.style.boxShadow = "none"; };
const labelStyle = { color: T.purple, fontSize: "10px", fontWeight: "800", marginBottom: "6px", display: "block", letterSpacing: "1px", textTransform: "uppercase" };
const hintStyle = { fontSize: "10px", color: "rgba(255,255,255,0.25)", marginTop: "5px", lineHeight: 1.5 };

export default function EmailTemplateEditor({ onSummary, group = "" }) {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [selectedType, setSelectedType] = useState("");
  const [draft, setDraft] = useState({ ...emptyDraft });
  const [busy, setBusy] = useState(""); // "save" | "test" | "reset" | "window"
  const [notification, setNotification] = useState(null);
  const [editorTab, setEditorTab] = useState("code");
  const [preview, setPreview] = useState({ html: "", subject: "", error: "", loading: false });
  const [focusKey, setFocusKey] = useState("subject");
  const fieldRefs = useRef({});
  const selectedRef = useRef("");
  const onSummaryRef = useRef(onSummary);
  const previewTimer = useRef(0);
  const previewSeq = useRef(0);
  const notifyTimer = useRef(0);
  onSummaryRef.current = onSummary;

  const showNotification = (message, type = "info") => {
    setNotification({ message, type });
    window.clearTimeout(notifyTimer.current);
    notifyTimer.current = window.setTimeout(() => setNotification(null), 3000);
  };

  // everything comes from the server in one call: the emails, their original wording, the admin's saved wording, the placeholders
  const load = useCallback(async (keepSelection) => {
    try {
      const res = await callFunction("getEmailTemplates");
      setData(res);
      setLoadError("");
      const keep = keepSelection && res.types.some((t) => t.id === selectedRef.current);
      const id = keep ? selectedRef.current : (res.types[0] && res.types[0].id) || "";
      selectedRef.current = id;
      setSelectedType(id);
      setDraft(toDraft(res.types.find((t) => t.id === id)));
      if (onSummaryRef.current) onSummaryRef.current(summarize(res.types));
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, []);
  useEffect(() => { load(false); }, [load]);

  const selected = useMemo(() => (data ? data.types.find((t) => t.id === selectedType) : null), [data, selectedType]);
  const dirty = !!selected && !sameDraft(draft, toDraft(selected));
  const differsFromOriginal = !!selected && !sameDraft(draft, { ...emptyDraft, ...selected.defaults });
  const visibleTypes = useMemo(() => (data ? (group ? data.types.filter((t) => t.group === group) : data.types) : []), [data, group]);
  const groups = useMemo(() => {
    const out = [];
    visibleTypes.forEach((t) => {
      let g = out.find((x) => x.name === t.group);
      if (!g) { g = { name: t.group, audience: t.audience, items: [] }; out.push(g); }
      g.items.push(t);
    });
    return out;
  }, [visibleTypes]);
  const chips = useMemo(() => {
    if (!data) return [];
    const used = usedTokens(selected);
    return [...data.placeholders].sort((a, b) => Number(used.has(b.token)) - Number(used.has(a.token)));
  }, [data, selected]);

  // the Preview tab: the server draws the exact email from the (unsaved) draft
  useEffect(() => {
    if (!selected || editorTab !== "preview") return undefined;
    window.clearTimeout(previewTimer.current);
    const seq = ++previewSeq.current;
    setPreview((p) => ({ ...p, loading: true }));
    previewTimer.current = window.setTimeout(async () => {
      try {
        const r = await callFunction("previewEmailTemplate", { type: selected.id, fields: draft });
        if (seq === previewSeq.current) setPreview({ html: r.html, subject: r.subject, error: "", loading: false });
      } catch (e) {
        if (seq === previewSeq.current) setPreview((p) => ({ ...p, error: errorText(e), loading: false }));
      }
    }, 400);
    return () => window.clearTimeout(previewTimer.current);
  }, [selected, draft, editorTab]);

  const setField = (key, value) => setDraft((d) => ({ ...d, [key]: value }));

  const choose = (id) => {
    if (id === selectedRef.current) return;
    if (dirty && !window.confirm("You have unsaved changes. Leave without deploying?")) return;
    selectedRef.current = id;
    setSelectedType(id);
    setDraft(toDraft(data.types.find((t) => t.id === id)));
    setFocusKey("subject");
  };

  // "Injectable" badges: put {{placeholder}} where the cursor is, in the box being typed in
  const insertToken = (token) => {
    const key = focusKey;
    const el = fieldRefs.current[key];
    const text = `{{${token}}}`;
    setDraft((d) => {
      const cur = d[key] || "";
      const start = el && typeof el.selectionStart === "number" ? el.selectionStart : cur.length;
      const end = el && typeof el.selectionEnd === "number" ? el.selectionEnd : cur.length;
      return { ...d, [key]: cur.slice(0, start) + text + cur.slice(end) };
    });
    showNotification(`Added {{${token}}}`, "info");
    if (el) window.setTimeout(() => el.focus(), 0);
  };

  const save = async () => {
    if (!dirty) { showNotification("No changes to deploy", "info"); return; }
    setBusy("save");
    try {
      await callFunction("saveEmailTemplate", { type: selected.id, fields: draft });
      await load(true);
      showNotification("Template deployed. The next email of this type uses your wording.", "success");
    } catch (e) { showNotification(errorText(e), "error"); }
    setBusy("");
  };
  const reset = async () => {
    if (!window.confirm("Go back to the original wording of this email?")) return;
    setBusy("reset");
    try {
      await callFunction("resetEmailTemplate", { type: selected.id });
      await load(true);
      showNotification("Back to the original wording", "success");
    } catch (e) { showNotification(errorText(e), "error"); }
    setBusy("");
  };
  const sendTest = async () => {
    setBusy("test");
    try {
      const r = await callFunction("sendTestEmail", { type: selected.id, fields: draft });
      showNotification(`Test email sent to ${r.to}. Check the spam folder too.`, "success");
    } catch (e) { showNotification(errorText(e), "error"); }
    setBusy("");
  };
  // opens the exact email on its own in a new window (the window is opened first so the browser does not block it)
  const launchWindow = async () => {
    setBusy("window");
    const outWin = window.open("", "_blank");
    try {
      const r = await callFunction("previewEmailTemplate", { type: selected.id, fields: draft });
      if (outWin) { outWin.document.write(r.html); outWin.document.close(); }
    } catch (e) {
      if (outWin) outWin.close();
      showNotification(errorText(e), "error");
    }
    setBusy("");
  };

  if (loadError) return <div style={{ color: "#fca5a5", fontFamily: "'Quicksand', -apple-system, sans-serif", fontSize: "13px" }}>{loadError} <button className="btn" onClick={() => load(false)}>Try again</button></div>;
  if (!data || !selected) return <div style={{ color: "rgba(255,255,255,0.5)", fontFamily: "'Quicksand', -apple-system, sans-serif", fontSize: "13px" }}>Loading email templates...</div>;

  const renderTemplateSvg = (id, color) => {
    switch (id) {
      case "booking_confirmed":
        return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>;
      case "pickup_reminder":
        return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="3" width="15" height="13" rx="2"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>;
      case "return_reminder":
        return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>;
      case "late_return":
        return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>;
      case "no_show_penalty":
        return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>;
      case "pickup_2h_reminder":
        return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>;
      default:
        return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>;
    }
  };

  // the six original icons are kept; the other emails borrow the icon of their group
  const iconIdFor = (tpl) => {
    if (["booking_confirmed", "pickup_reminder", "return_reminder", "late_return", "no_show_penalty", "pickup_2h_reminder"].includes(tpl.id)) return tpl.id;
    return { Bookings: "booking_confirmed", Reminders: "return_reminder", Penalties: "late_return", Payments: "pickup_reminder", Trips: "pickup_2h_reminder", Commission: "no_show_penalty", Documents: "booking_confirmed", Safety: "late_return" }[tpl.group] || "booking_confirmed";
  };

  return (
    <div 
      style={{ 
        display: "flex", 
        flexDirection: "column",
        height: "100%",
        color: "#f8fafc",
        fontFamily: "'Quicksand', -apple-system, sans-serif"
      }}
    >
      <style>{`
        @keyframes toastIn {
          from { transform: translateY(-20px) scale(0.95); opacity: 0; }
          to { transform: translateY(0) scale(1); opacity: 1; }
        }
        @keyframes contentFade {
          from { opacity: 0; transform: translateY(6px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .premium-scroll::-webkit-scrollbar { width: 6px; height: 6px; }
        .premium-scroll::-webkit-scrollbar-track { background: transparent; }
        .premium-scroll::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.06); border-radius: 10px; }
        .premium-scroll::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.12); }
        
        .side-nav-btn { 
          transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1); 
          position: relative; 
        }
        .side-nav-btn:hover { 
          color: #fff !important; 
          background: rgba(255,255,255,0.04) !important; 
        }

        /* Mobile responsive */
        @media (max-width: 768px) {
          .template-editor-container {
            flex-direction: column !important;
            gap: 12px !important;
          }
          .template-editor-container > div:first-child {
            width: 100% !important;
            flex-shrink: 0 !important;
          }
          .template-editor-container > div:last-child {
            width: 100% !important;
          }
          .template-editor-container > div:last-child > div {
            padding: 16px !important;
          }
          .template-nav-buttons {
            flex-direction: row !important;
            flex-wrap: wrap !important;
            gap: 4px !important;
          }
          .template-nav-buttons button {
            flex: 1 !important;
            min-width: calc(50% - 4px) !important;
            padding: 8px 10px !important;
            font-size: 11px !important;
          }
          .template-nav-buttons button svg {
            width: 14px !important;
            height: 14px !important;
          }
          .template-editor-header h2 {
            font-size: 18px !important;
          }
          .template-editor-header p {
            font-size: 11px !important;
          }
          .template-editor-header {
            flex-direction: column !important;
            align-items: flex-start !important;
            gap: 8px !important;
            margin-bottom: 16px !important;
          }
          .template-subject-input {
            font-size: 13px !important;
            padding: 10px 12px !important;
          }
          .template-variable-badges {
            gap: 4px !important;
          }
          .template-variable-badges span {
            font-size: 9px !important;
            padding: 2px 6px !important;
          }
          .template-editor-tabs {
            gap: 4px !important;
          }
          .template-editor-tabs button {
            font-size: 10px !important;
            padding: 3px 10px !important;
          }
          .template-textarea {
            font-size: 11px !important;
            padding: 12px !important;
            min-height: 200px !important;
          }
          .template-preview {
            height: 250px !important;
            padding: 12px !important;
          }
          .template-action-footer {
            flex-direction: column !important;
            gap: 8px !important;
            padding-top: 14px !important;
          }
          .template-action-footer button {
            width: 100% !important;
            justify-content: center !important;
            padding: 10px !important;
            font-size: 12px !important;
          }
        }

        @media (max-width: 480px) {
          .template-nav-buttons button {
            min-width: calc(50% - 2px) !important;
            font-size: 10px !important;
            padding: 6px 8px !important;
          }
          .template-nav-buttons button svg {
            width: 12px !important;
            height: 12px !important;
          }
          .template-editor-header h2 {
            font-size: 16px !important;
          }
          .template-editor-header p {
            font-size: 10px !important;
          }
          .template-subject-input {
            font-size: 12px !important;
            padding: 8px 10px !important;
          }
          .template-textarea {
            font-size: 10px !important;
            padding: 10px !important;
            min-height: 160px !important;
          }
          .template-preview {
            height: 200px !important;
            padding: 10px !important;
          }
          .template-action-footer button {
            font-size: 11px !important;
            padding: 8px !important;
          }
        }
      `}</style>

      {/* Global Status Toast */}
      {notification && (
        <div
          style={{
            position: "fixed", top: "24px", right: "32px", padding: "14px 24px", borderRadius: "14px",
            background: notification.type === "error" ? "linear-gradient(135deg, #ef4444, #b91c1c)" : "linear-gradient(135deg, #10b981, #059669)",
            color: "#fff", fontSize: "13px", fontWeight: "700", zIndex: 1100,
            boxShadow: "0 20px 40px -10px rgba(0,0,0,0.5)", border: "1px solid rgba(255,255,255,0.12)",
            display: "flex", alignItems: "center", gap: "10px",
            animation: "toastIn 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards",
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
          {notification.message}
        </div>
      )}


      {/* TWO-COLUMN LAYOUT */}
      <div className="template-editor-container" style={{ display: "flex", gap: "24px", flex: 1, minHeight: 0, overflow: "hidden" }}>
        
        {/* LEFT COLUMN - Template Index (22%) */}
        <div className="premium-scroll" style={{ width: "22%", display: "flex", flexDirection: "column", flexShrink: 0, overflowY: "auto", paddingRight: "2px" }}>
          <div 
            style={{ 
              background: "rgba(255,255,255,0.01)", 
              border: "1px solid rgba(255,255,255,0.04)", 
              borderRadius: "16px", 
              padding: "14px 10px",
              display: "flex",
              flexDirection: "column",
              gap: "4px"
            }}
          >
            <div style={{ padding: "0 12px 8px 12px", fontSize: "10px", fontWeight: "800", color: T.textSec, letterSpacing: "1.5px", textTransform: "uppercase" }}>
              Notification Models
            </div>
            
            <div className="template-nav-buttons" style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
              {groups.map((g) => (
                <div key={g.name} style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                  <div style={{ padding: "8px 12px 3px 12px", fontSize: "9px", fontWeight: "800", color: groupColor(g.name), letterSpacing: "1.2px", textTransform: "uppercase", opacity: 0.8 }}>
                    {g.audience} &middot; {g.name}
                  </div>
                  {g.items.map((template) => {
                    const isSelected = selectedType === template.id;
                    return (
                  <button
                    key={template.id}
                    onClick={() => choose(template.id)}
                    className="side-nav-btn"
                    style={{
                      display: "flex", 
                      alignItems: "center", 
                      gap: "10px", 
                      padding: "8px 12px", 
                      borderRadius: "10px",
                      fontFamily: "inherit", 
                      fontSize: "12px", 
                      fontWeight: "600", 
                      cursor: "pointer", 
                      border: "none", 
                      width: "100%", 
                      textAlign: "left",
                      background: isSelected ? `rgba(168,85,247,0.08)` : "transparent",
                      color: isSelected ? T.purple : "rgba(255,255,255,0.45)",
                      borderLeft: isSelected ? `3px solid ${T.purple}` : "3px solid transparent",
                      transition: "all 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
                    }}
                    onMouseEnter={e => {
                      if (!isSelected) {
                        e.currentTarget.style.background = "rgba(255,255,255,0.04)";
                        e.currentTarget.style.borderLeftColor = T.purple;
                        e.currentTarget.style.transform = "translateX(2px)";
                        e.currentTarget.style.color = "rgba(255,255,255,0.75)";
                      }
                    }}
                    onMouseLeave={e => {
                      if (!isSelected) {
                        e.currentTarget.style.background = "transparent";
                        e.currentTarget.style.borderLeftColor = "transparent";
                        e.currentTarget.style.transform = "translateX(0)";
                        e.currentTarget.style.color = "rgba(255,255,255,0.45)";
                      }
                    }}
                  >
                    <div style={{ 
                      display: "flex", 
                      alignItems: "center", 
                      justifyContent: "center", 
                      flexShrink: 0,
                      width: "24px",
                      height: "24px",
                      borderRadius: "6px",
                      background: isSelected ? `rgba(168,85,247,0.12)` : "rgba(255,255,255,0.03)",
                      transition: "all 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
                    }}
                    onMouseEnter={e => {
                      if (!isSelected) {
                        e.currentTarget.style.background = `rgba(168,85,247,0.12)`;
                      }
                    }}
                    onMouseLeave={e => {
                      if (!isSelected) {
                        e.currentTarget.style.background = "rgba(255,255,255,0.03)";
                      }
                    }}
                    >
                      {renderTemplateSvg(iconIdFor(template), groupColor(template.group))}
                    </div>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "11.5px" }}>
                      {template.label}
                    </span>
                    {template.customised && (
                      <span title="You changed the wording" style={{ marginLeft: "auto", fontSize: "8.5px", fontWeight: "800", letterSpacing: "0.5px", color: T.orange, background: `${T.orange}15`, padding: "1px 6px", borderRadius: "4px", flexShrink: 0 }}>EDITED</span>
                    )}
                  </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN - Editor Workspace (78%) */}
        <div 
          className="premium-scroll" 
          style={{ 
            width: "78%", 
            overflowY: "auto", 
            paddingBottom: "20px", 
            paddingRight: "2px",
            animation: "contentFade 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards"
          }}
        >
          <div 
            style={{ 
              background: "rgba(255,255,255,0.01)", 
              border: "1px solid rgba(255,255,255,0.04)", 
              borderRadius: "16px", 
              padding: "20px"
            }}
          >

            {/* SUBJECT FIELD */}
            <div style={{ marginBottom: "18px" }}>
              <label style={{ color: T.purple, fontSize: "10px", fontWeight: "800", marginBottom: "6px", display: "block", letterSpacing: "1px", textTransform: "uppercase" }}>
                Email Subject Header Line
                <span style={{ float: "right", color: (draft.subject || "").length > data.limits.subject ? T.red : "rgba(255,255,255,0.25)", fontWeight: "700" }}>{(draft.subject || "").length}/{data.limits.subject}</span>
              </label>
              <input 
                type="text" 
                value={draft.subject} 
                id="tpl-subject"
                ref={(el) => { fieldRefs.current.subject = el; }}
                onChange={(e) => setField("subject", e.target.value)} 
                className="template-subject-input"
                style={{ 
                  width: "100%", padding: "10px 14px", background: "rgba(0,0,0,0.15)", 
                  border: "1px solid rgba(255,255,255,0.05)", borderRadius: "10px", 
                  color: "#fff", fontFamily: "inherit", fontSize: "13px", fontWeight: "600",
                  outline: "none", boxSizing: "border-box",
                  transition: "all 0.25s ease",
                }}
                onFocus={e => { setFocusKey("subject"); e.target.style.borderColor = T.purple; e.target.style.boxShadow = `0 0 0 4px ${T.purple}10`; }}
                onBlur={e => { e.target.style.borderColor = "rgba(255,255,255,0.05)"; e.target.style.boxShadow = "none"; }}
                placeholder="The subject line of this email" 
              />

              {/* VARIABLE BADGES */}
              <div className="template-variable-badges" style={{ display: "flex", flexWrap: "wrap", gap: "5px", marginTop: "8px", alignItems: "center" }}>
                <span style={{ fontSize: "10px", color: "rgba(255,255,255,0.25)", marginRight: "2px", fontWeight: "700" }}>INJECTABLE:</span>
                {chips.map((chip) => { const variable = chip.token; return (
                  <span 
                    key={variable} 
                    onClick={() => insertToken(variable)}
                    title={`${chip.label}, for example: ${chip.example}`}
                    style={{ 
                      fontSize: "9px", fontFamily: "monospace", background: "rgba(255,255,255,0.02)", 
                      color: "rgba(168,85,247,0.6)", padding: "2px 7px", borderRadius: "5px", 
                      border: "1px solid rgba(255,255,255,0.03)", cursor: "pointer", 
                      transition: "all 0.2s cubic-bezier(0.16, 1, 0.3, 1)",
                    }}
                    onMouseEnter={(e) => { 
                      e.currentTarget.style.borderColor = T.purple; 
                      e.currentTarget.style.color = "#c084fc"; 
                      e.currentTarget.style.background = `rgba(168,85,247,0.08)`;
                      e.currentTarget.style.transform = "translateY(-1px)";
                    }}
                    onMouseLeave={(e) => { 
                      e.currentTarget.style.borderColor = "rgba(255,255,255,0.03)"; 
                      e.currentTarget.style.color = "rgba(168,85,247,0.6)"; 
                      e.currentTarget.style.background = "rgba(255,255,255,0.02)";
                      e.currentTarget.style.transform = "translateY(0)";
                    }}
                  >
                    {"{{"}{variable}{"}}"}
                  </span>
                ); })}
              </div>
            </div>
            </div>

            {/* CONTENT EDITOR */}
            <div style={{ marginBottom: "18px" }}>
            {/* HTML EDITOR */}
            <div style={{ marginBottom: "18px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                <label style={{ color: T.purple, fontSize: "10px", fontWeight: "800", display: "block", letterSpacing: "1px", textTransform: "uppercase" }}>
                  Email Content Matrix
                </label>
                
                <div className="template-editor-tabs" style={{ display: "flex", background: "rgba(0,0,0,0.2)", padding: "2px", borderRadius: "7px", border: "1px solid rgba(255,255,255,0.04)" }}>
                  <button 
                    onClick={() => setEditorTab("code")}
                    style={{
                      padding: "3px 10px", fontSize: "10px", fontWeight: "700", borderRadius: "5px", cursor: "pointer", border: "none", fontFamily: "inherit",
                      background: editorTab === "code" ? `rgba(168,85,247,0.15)` : "transparent",
                      color: editorTab === "code" ? T.purple : "rgba(255,255,255,0.3)",
                      transition: "all 0.2s ease",
                    }}
                    onMouseEnter={e => {
                      if (editorTab !== "code") {
                        e.currentTarget.style.background = "rgba(255,255,255,0.04)";
                        e.currentTarget.style.color = "rgba(255,255,255,0.7)";
                      }
                    }}
                    onMouseLeave={e => {
                      if (editorTab !== "code") {
                        e.currentTarget.style.background = "transparent";
                        e.currentTarget.style.color = "rgba(255,255,255,0.3)";
                      }
                    }}
                  >
                    Edit
                  </button>
                  <button 
                    onClick={() => setEditorTab("preview")}
                    style={{
                      padding: "3px 10px", fontSize: "10px", fontWeight: "700", borderRadius: "5px", cursor: "pointer", border: "none", fontFamily: "inherit",
                      background: editorTab === "preview" ? `rgba(168,85,247,0.15)` : "transparent",
                      color: editorTab === "preview" ? T.purple : "rgba(255,255,255,0.3)",
                      transition: "all 0.2s ease",
                    }}
                    onMouseEnter={e => {
                      if (editorTab !== "preview") {
                        e.currentTarget.style.background = "rgba(255,255,255,0.04)";
                        e.currentTarget.style.color = "rgba(255,255,255,0.7)";
                      }
                    }}
                    onMouseLeave={e => {
                      if (editorTab !== "preview") {
                        e.currentTarget.style.background = "transparent";
                        e.currentTarget.style.color = "rgba(255,255,255,0.3)";
                      }
                    }}
                  >
                    Preview
                  </button>
                </div>
              </div>

              {editorTab === "code" ? (
                <div>
                  {FIELDS.filter((f) => f.key !== "buttonText" || selected.hasButton).map((f) => {
                    const value = draft[f.key] || "";
                    const limit = data.limits[f.key];
                    const common = {
                      id: `tpl-${f.key}`, value, className: f.multi ? "template-textarea" : "template-subject-input",
                      ref: (el) => { fieldRefs.current[f.key] = el; },
                      onChange: (e) => setField(f.key, e.target.value),
                      onFocus: (e) => { setFocusKey(f.key); fieldFocus(e); }, onBlur: fieldBlur,
                    };
                    return (
                      <div key={f.key} style={{ marginBottom: "14px" }}>
                        <label htmlFor={`tpl-${f.key}`} style={labelStyle}>
                          {f.label}
                          <span style={{ float: "right", color: value.length > limit ? T.red : "rgba(255,255,255,0.25)", fontWeight: "700" }}>{value.length}/{limit}</span>
                        </label>
                        {f.multi ? (
                          <textarea {...common} rows={5} style={{ ...fieldStyle, fontWeight: "500", lineHeight: "1.6", resize: "vertical", minHeight: "120px" }} />
                        ) : (
                          <input type="text" {...common} style={fieldStyle} />
                        )}
                        <div style={hintStyle}>{f.hint}</div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div>
                  <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.45)", marginBottom: "8px", wordBreak: "break-word" }}>
                    <b style={{ color: T.purple }}>SUBJECT</b> &nbsp;{preview.subject || "..."} {preview.loading && <span style={{ color: "rgba(255,255,255,0.25)" }}>&nbsp;updating...</span>}
                  </div>
                  {preview.error && <div role="alert" style={{ fontSize: "11.5px", color: "#fca5a5", marginBottom: "8px" }}>{preview.error}</div>}
                  <div 
                    className="template-preview"
                    style={{
                      width: "100%", height: "640px", background: "#090d16",
                      border: "1px solid rgba(255,255,255,0.05)", borderRadius: "12px",
                      padding: "0", overflow: "hidden", boxSizing: "border-box",
                      transition: "all 0.25s ease",
                    }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = `${T.purple}30`; }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = "rgba(255,255,255,0.05)"; }}
                  >
                    <iframe title="Email preview" sandbox="" srcDoc={preview.html} style={{ width: "100%", height: "100%", border: "none", background: "#f4f6f9" }} />
                  </div>
                  <div style={hintStyle}>Drawn with sample data (a made-up customer and car). Real emails use the real details.</div>
                </div>
              )}
            </div>

            {/* ACTION FOOTER */}
            <div className="template-action-footer" style={{ display: "flex", justifyContent: "flex-end", gap: "12px", borderTop: "1px solid rgba(255,255,255,0.03)", paddingTop: "16px", flexWrap: "wrap" }}>
              <OutlineButton onClick={reset} disabled={!!busy || (!selected.customised && !differsFromOriginal)}>
                {busy === "reset" ? "Restoring..." : "Back to Original"}
              </OutlineButton>
              <OutlineButton onClick={sendTest} disabled={!!busy}>
                {busy === "test" ? "Sending..." : "Send Test Email"}
              </OutlineButton>
              <OutlineButton onClick={launchWindow} disabled={!!busy}>
                Launch Isolation Window
              </OutlineButton>
              
              <button 
                className="btn"
                onClick={save}
                disabled={!!busy}
                style={{ opacity: dirty ? 1 : 0.7 }}
              >
                {busy === "save" ? "Compiling..." : "Deploy Production"}
              </button>
            </div>

          </div>
        </div>

      </div>
    </div>
  );
}