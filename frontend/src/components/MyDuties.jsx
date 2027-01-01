import { useState } from "react";
import Modal from "./Modal";
import { ROLES } from "../utils/roles";

export function Duties({ role }) {
  const x = ROLES[role];
  return <>
    <p>{x.summary}. Reports to: <b>{x.reportsTo}</b></p>
    <ol>{x.duties.map((d) => <li key={d}>{d}</li>)}</ol>
    <p><b>Accountable for:</b> {x.accountable}</p>
  </>;
}

export default function MyDuties({ role }) {
  const [open, setOpen] = useState(false);
  if (!ROLES[role]) return null;
  return <>
    <button className="btn btn-secondary" onClick={() => setOpen(true)}>My duties</button>
    <Modal open={open} title={ROLES[role].title} onClose={() => setOpen(false)}><Duties role={role} /></Modal>
  </>;
}
