import { useEffect, useState } from "react";
import { api } from "../api";
import type { Dict } from "../i18n";
import type { AgentCall } from "../types";

interface Props {
  t: Dict;
}

export default function ActivityPage({ t }: Props) {
  const [calls, setCalls] = useState<AgentCall[]>([]);

  useEffect(() => {
    const load = () =>
      api
        .agentCalls(50)
        .then(setCalls)
        .catch(() => {});
    load();
    const interval = setInterval(load, 4000);
    return () => clearInterval(interval);
  }, []);

  if (calls.length === 0) return <div className="h-vacio"><b>{t.assistant_activity_empty}</b></div>;

  return <table className="h-tabla actividad">
    <thead><tr><th>{t.tool}</th><th>{t.when}</th><th className="h-num">{t.duration}</th><th>{t.result}</th></tr></thead>
    <tbody>{calls.map(c => <tr key={c.id}>
      <td title={c.args_summary}>{c.tool}<small>{c.args_summary}</small></td>
      <td>{new Date(c.created_at).toLocaleString(document.documentElement.lang)}</td>
      <td className="h-num">{Math.round(c.duration_ms)} ms</td>
      <td>{c.ok ? t.ok : <span className="error-text" title={c.error ?? undefined}>{c.error || t.failed}</span>}</td>
    </tr>)}</tbody>
  </table>;
}
