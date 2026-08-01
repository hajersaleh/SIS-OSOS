/**
 * Full-viewport loading indicator used for route-level Suspense fallbacks and
 * while the auth session is being resolved.
 */
export default function LoadingScreen({ label = 'Loading…' }) {
  return (
    <div
      className="d-flex flex-column align-items-center justify-content-center"
      style={{ minHeight: '100vh', gap: '1rem' }}
      role="status"
      aria-live="polite"
    >
      <div className="spinner-border text-primary" style={{ width: '2.5rem', height: '2.5rem' }}>
        <span className="visually-hidden">{label}</span>
      </div>
      <span className="text-muted">{label}</span>
    </div>
  );
}
