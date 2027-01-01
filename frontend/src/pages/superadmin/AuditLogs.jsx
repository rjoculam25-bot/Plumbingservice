import { useEffect, useState } from "react";
import api from "../../api/client";

export default function AuditLogs() {
  const [logs, setLogs] = useState([]);

  useEffect(() => {
    api.get("/audit-logs").then((res) => setLogs(res.data));
  }, []);

  return (
    <div className="card">
      <h3>System Audit Log</h3>
      <table className="table">
        <thead><tr><th>User</th><th>Role</th><th>Action</th><th>When</th></tr></thead>
        <tbody>
          {logs.map((l) => (
            <tr key={l.id}>
              <td>{l.user.fullName}</td>
              <td>{l.user.role}</td>
              <td>{l.action}</td>
              <td>{new Date(l.createdAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
