// src/hooks/useSystemHealth.js
// Live System Monitor numbers, built only from real records (see utils/systemHealth.js).
// It listens only while the System Monitor is open (enabled = true), so other admin pages cost no extra reads.
import { useEffect, useState } from "react";
import { doc, collection, query, where, orderBy, limit, onSnapshot, Timestamp } from "firebase/firestore";
import { db } from "../firebase";
import { computeHealth } from "../utils/systemHealth";

export default function useSystemHealth(enabled = true) {
  const [now, setNow] = useState(() => Date.now());
  const [scheduler, setScheduler] = useState(null);
  const [dealerSync, setDealerSync] = useState(null);
  const [logs, setLogs] = useState([]);
  const [emailLogs, setEmailLogs] = useState([]);
  const [dbState, setDbState] = useState("checking");

  useEffect(() => {
    if (!enabled) return undefined;
    const id = setInterval(() => setNow(Date.now()), 30000); // so "5 min ago" keeps counting
    return () => clearInterval(id);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    const dayAgo = Timestamp.fromMillis(Date.now() - 24 * 3600 * 1000);
    const failed = (e) => setDbState(e && e.code === "permission-denied" ? "denied" : "error");
    const unsubs = [
      onSnapshot(doc(db, "system_status", "scheduler"), (s) => { setScheduler(s.exists() ? s.data() : null); setDbState("ok"); setNow(Date.now()); }, failed),
      onSnapshot(doc(db, "system_status", "dealerSync"), (s) => setDealerSync(s.exists() ? s.data() : null), () => {}),
      onSnapshot(query(collection(db, "system_logs"), where("timestamp", ">=", dayAgo), orderBy("timestamp", "desc"), limit(300)), (s) => setLogs(s.docs.map((d) => d.data())), () => {}),
      onSnapshot(query(collection(db, "email_logs"), where("sentAt", ">=", dayAgo), orderBy("sentAt", "desc"), limit(500)), (s) => setEmailLogs(s.docs.map((d) => d.data())), () => {}),
    ];
    return () => unsubs.forEach((u) => u());
  }, [enabled]);

  return computeHealth({ now, scheduler, dealerSync, logs, emailLogs, dbState });
}