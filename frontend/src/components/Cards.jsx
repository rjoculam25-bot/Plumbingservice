export const FLOW = [["PENDING_REVIEW","Waiting for office"],["ASSIGNED","Plumber assigned"],["EN_ROUTE","On the way"],["ARRIVED","Arrived"],["IN_PROGRESS","Working"],["COMPLETED","Done"]];
export const label = (s) => FLOW.find(([k]) => k === s)?.[1] || s;

export function Tracker({ status }) {
  const at = FLOW.findIndex(([k]) => k === status);
  return <ol className="tracker">{FLOW.map(([k, t], i) => <li key={k} className={i <= at ? "done" : ""}>{t}</li>)}</ol>;
}

export function Choices({ options, value, onPick }) {
  return (
    <div className="choices">
      {options.map((o) => {
        const [v, t, hint] = Array.isArray(o) ? o : [o, o];
        return (
          <button type="button" key={v} className={`choice ${value === v ? "on" : ""}`} aria-pressed={value === v} onClick={() => onPick(v)}>
            <b>{t}</b>{hint && <span>{hint}</span>}
          </button>
        );
      })}
    </div>
  );
}
