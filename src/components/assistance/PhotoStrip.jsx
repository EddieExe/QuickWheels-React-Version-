// src/components/assistance/PhotoStrip.jsx
// Shows private roadside photos (storage paths). Tap a photo to open it big in a new tab.
import { useState, useEffect } from "react";
import { resolvePrivateUrl } from "../../utils/privateStorage";

function Thumb({ path, alt }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    resolvePrivateUrl(path)
      .then((u) => { if (alive) setUrl(u); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [path]);

  const box = { width: "84px", height: "84px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.12)", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(255,255,255,0.04)", color: "rgba(255,255,255,0.4)", fontSize: "10px", textAlign: "center" };
  if (failed) return <div style={box}>Cannot open</div>;
  if (!url) return <div style={box}>Loading...</div>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" style={box}>
      <img src={url} alt={alt} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
    </a>
  );
}

export default function PhotoStrip({ title, paths }) {
  const list = Array.isArray(paths) ? paths.filter((p) => typeof p === "string") : [];
  if (list.length === 0) return null;
  return (
    <div style={{ marginTop: "10px", fontFamily: "Quicksand, sans-serif" }}>
      {title ? <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "11px", fontWeight: 700, marginBottom: "6px" }}>{title}</div> : null}
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        {list.map((p) => <Thumb key={p} path={p} alt={title || "Photo"} />)}
      </div>
    </div>
  );
}