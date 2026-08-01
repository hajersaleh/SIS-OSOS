import { useState } from 'react';
import Swal from 'sweetalert2';
import useApi from '../../hooks/useApi';

/**
 * Search-and-resolve student field — the student population is too large for
 * a plain <select>, so this replaces a raw "type the numeric StudentId"
 * input with a name/number search that resolves to a real StudentId.
 * Mirrors the pattern already proven in FinancePage.jsx's PaymentTab.
 */
export default function StudentPicker({ label = 'Student', required = false, initialLabel = '', onResolve }) {
  const api = useApi();
  const [query, setQuery] = useState('');
  const [resolvedLabel, setResolvedLabel] = useState(initialLabel);

  async function find() {
    if (!query.trim()) return;
    try {
      const res = await api.get('/students', { params: { search: query, size: 1 } });
      const s = res.data?.data?.[0];
      if (!s) {
        Swal.fire({ icon: 'warning', title: 'Not found', text: `No student matches "${query}"` });
        return;
      }
      setResolvedLabel(`${s.FullName} (${s.StudentNumber})`);
      onResolve(s.StudentId, s);
    } catch (err) {
      Swal.fire({ icon: 'error', title: 'Lookup failed', text: err?.message || 'Request failed' });
    }
  }

  return (
    <div>
      {label && (
        <label className="form-label">
          {label}
          {required && <span className="text-danger"> *</span>}
        </label>
      )}
      <div className="input-group">
        <input
          className="form-control"
          placeholder="Student number or name…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              find();
            }
          }}
        />
        <button type="button" className="btn btn-outline-secondary" onClick={find}>
          Find
        </button>
      </div>
      {resolvedLabel && <div className="form-text text-success">{resolvedLabel}</div>}
    </div>
  );
}
