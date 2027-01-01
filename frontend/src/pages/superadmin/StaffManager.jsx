import { useEffect, useState } from "react";
import api, { errorMessage } from "../../api/client";
import Modal from "../../components/Modal";
import { Duties } from "../../components/MyDuties";
import { ROLES } from "../../utils/roles";

const EMPTY = { fullName: "", email: "", phone: "", password: "" };

export default function StaffManager() {
  const [staff, setStaff] = useState([]);
  const [role, setRole] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [msg, setMsg] = useState("");

  const load = async () => {
    try {
      const { data } = await api.get("/staff");
      setStaff(data);
      return true;
    } catch (error) {
      setMsg(errorMessage(error));
      return false;
    }
  };
  useEffect(() => { load(); }, []);
  const run = async (fn, ok) => {
    try {
      const response = await fn();
      if (!(await load())) return;
      setMsg(response?.data?.sessionWarning || response?.data?.auditWarning || ok);
    } catch (e) {
      setMsg(errorMessage(e));
    }
  };
  const close = () => { setRole(null); setForm(EMPTY); setMsg(""); };

  return <>
    <h2>Our team</h2>
    <div className="choices big">
      {Object.entries(ROLES).map(([k, x]) => (
        <button key={k} className="choice" onClick={() => setRole(k)}>
          <b>{x.title}</b><span>{x.summary}</span>
          <span>{staff.filter((s) => s.role === k && s.isActive).length} active</span>
        </button>
      ))}
    </div>
    <Modal open={!!role} title={role ? ROLES[role].title : ""} onClose={close}>
      {role && <>
        <Duties role={role} />
        {msg && <p className="alert alert-warn">{msg}</p>}
        {staff.filter((s) => s.role === role).map((s) => (
          <p key={s.id}><b>{s.fullName}</b> ({s.email}){" "}
            <button className="btn btn-secondary" onClick={() => run(() => api.patch(`/staff/${s.id}/active`, { isActive: !s.isActive }), "Saved.")}>{s.isActive ? "Disable" : "Enable"}</button>
          </p>
        ))}
        <h4>Add a {ROLES[role].title}</h4>
        {[["fullName", "Full name", "text"], ["email", "Email", "email"], ["phone", "Phone (optional)", "tel"], ["password", "Temporary password (8+ characters)", "password"]].map(([k, t, type]) => (
          <div className="field" key={k}><label>{t}</label><input type={type} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></div>
        ))}
        <button className="btn btn-primary" disabled={!form.fullName || !form.email || form.password.length < 8}
          onClick={() => run(async () => { await api.post("/auth/staff", { ...form, role }); setForm(EMPTY); }, "Account created.")}>Create account</button>
      </>}
    </Modal>
  </>;
}
