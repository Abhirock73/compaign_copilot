import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function ToolLogs() {
  const [logs, setLogs] = useState([]);

  useEffect(() => {
    const load = () => api('/tool-logs').then(setLogs).catch(() => {});
    load();
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, []);

  if (!logs.length) return <p className="empty">No tool calls yet.</p>;
  return (
    <table className="logs">
      <thead>
        <tr><th>Time</th><th>Tool</th><th>Status</th><th>Input</th><th>Result</th></tr>
      </thead>
      <tbody>
        {logs.map((l) => (
          <tr key={l.id}>
            <td>{new Date(l.created_at).toLocaleTimeString()}</td>
            <td>{l.tool_name}</td>
            <td><span className={`badge ${l.status}`}>{l.status}</span></td>
            <td><code>{l.sanitized_input_json}</code></td>
            <td><code>{l.result_summary_json}</code></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
