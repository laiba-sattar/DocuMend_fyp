/** Waiting.jsx — the quiet screen while an account is checked or a page is loaded. */
import './require-account.css';

export default function Waiting({ late = false, children }) {
  return (
    <div className={`account-gate ${late ? 'account-gate-late' : ''}`} role="status">
      <span className="account-gate-spinner" aria-hidden="true" />
      <p>{children}</p>
    </div>
  );
}
