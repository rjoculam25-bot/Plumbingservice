/**
 * Live password requirement checklist.
 *
 * The rules here mirror `rules.password()` in the backend's validation
 * middleware exactly. If you change one, change the other — a mismatch means the
 * UI says a password is fine and then the API rejects it, which is a miserable
 * experience.
 */

const RULES = [
  { id: "length", label: "At least 10 characters", test: (p) => p.length >= 10 },
  { id: "letter", label: "Contains a letter", test: (p) => /[a-zA-Z]/.test(p) },
  { id: "number", label: "Contains a number", test: (p) => /[0-9]/.test(p) },
];

/** Returns the labels of any unmet rules — empty array means the password passes. */
export function passwordProblems(password) {
  const p = password || "";
  return RULES.filter((r) => !r.test(p)).map((r) => r.label);
}

export default function PasswordStrength({ password }) {
  // Nothing typed yet: stay quiet rather than greeting the user with red crosses.
  if (!password) return null;

  const results = RULES.map((r) => ({ ...r, ok: r.test(password) }));
  const met = results.filter((r) => r.ok).length;

  // A rough "is this actually a good password" signal beyond the hard minimums.
  const bonus =
    (password.length >= 16 ? 1 : 0) +
    (/[^a-zA-Z0-9]/.test(password) ? 1 : 0) +
    (/[A-Z]/.test(password) && /[a-z]/.test(password) ? 1 : 0);

  const score = met < RULES.length ? 0 : Math.min(3, bonus + 1);
  const strength = ["Too short", "Okay", "Good", "Strong"][score];

  return (
    <div className="pw-strength">
      <div className="pw-bar" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span key={i} className={`pw-seg ${score > i ? `pw-seg-${score}` : ""}`} />
        ))}
      </div>
      <p className={`pw-label pw-label-${score}`}>{strength}</p>

      <ul className="pw-rules">
        {results.map((r) => (
          <li key={r.id} className={r.ok ? "met" : "unmet"}>
            <span aria-hidden="true">{r.ok ? "✓" : "○"}</span> {r.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
