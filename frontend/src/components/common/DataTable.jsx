import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ChevronUp, ChevronDown, ChevronsUpDown, MoreVertical } from 'lucide-react';

const MENU_WIDTH = 190;
const MENU_MARGIN = 6;

/**
 * Row-actions dropdown rendered into a `document.body` portal with
 * viewport-relative `position: fixed` coordinates computed from the trigger
 * button's bounding rect. A plain `position: absolute` menu nested inside a
 * table cell inherits every ancestor's stacking/overflow context — it gets
 * clipped by `.table-responsive`, hidden behind the pagination footer, or
 * cut off near the bottom of the viewport with no way to flip upward. A
 * portal sidesteps all of that: the menu answers only to the viewport.
 */
function RowActionsMenu({ anchorRef, actions, row, onClose }) {
  const [coords, setCoords] = useState(null);
  const menuRef = useRef(null);

  useEffect(() => {
    const btn = anchorRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const estimatedHeight = actions.length * 36 + 8;
    const opensUp = rect.bottom + estimatedHeight + MENU_MARGIN > window.innerHeight;
    setCoords({
      left: Math.max(MENU_MARGIN, rect.right - MENU_WIDTH),
      top: opensUp ? undefined : rect.bottom + MENU_MARGIN,
      bottom: opensUp ? window.innerHeight - rect.top + MENU_MARGIN : undefined,
    });
  }, [anchorRef, actions.length]);

  useEffect(() => {
    const close = () => onClose();
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  if (!coords) return null;

  return createPortal(
    <>
      <div className="position-fixed top-0 start-0 w-100 h-100" style={{ zIndex: 1040 }} onClick={onClose} />
      <div
        ref={menuRef}
        className="dropdown-menu show"
        style={{ position: 'fixed', left: coords.left, top: coords.top, bottom: coords.bottom, width: MENU_WIDTH, zIndex: 1041 }}
      >
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            className="dropdown-item d-flex align-items-center gap-2"
            onClick={() => {
              onClose();
              a.onClick(row);
            }}
          >
            {a.icon}
            {a.label}
          </button>
        ))}
      </div>
    </>,
    document.body
  );
}

/** Wraps the trigger button so its DOM node (a stable ref) can be handed to the portal menu for positioning. */
function RowActionsTrigger({ isOpen, onToggle }) {
  const { t } = useTranslation();
  const btnRef = useRef(null);
  return (
    <button
      ref={btnRef}
      type="button"
      className="btn btn-sm btn-icon"
      onClick={() => onToggle(btnRef)}
      aria-label={t('common.rowActions')}
      aria-expanded={isOpen}
    >
      <MoreVertical size={16} />
    </button>
  );
}

/**
 * Server-side paginated/sortable/selectable data table.
 *
 * Props:
 *  - columns: [{ key, label, sortable?, sortKey?, render?(row) }]
 *  - rows: object[]
 *  - loading: boolean
 *  - total: number (matching rows before pagination)
 *  - page, size: current pagination state (1-based page)
 *  - sort: 'field:asc'|'field:desc' — single active sort clause
 *  - rowKey: string field name used as the React key / selection identity
 *  - selectable: boolean — render a checkbox column
 *  - onSelectionChange(rows: object[])
 *  - onPageChange(page), onSizeChange(size), onSortChange(sortString)
 *  - actions: [{ icon, label, onClick(row) }]
 */
export default function DataTable({
  columns,
  rows,
  loading = false,
  total = 0,
  page = 1,
  size = 20,
  sort = '',
  rowKey = 'id',
  selectable = false,
  onSelectionChange,
  onPageChange,
  onSizeChange,
  onSortChange,
  actions = [],
}) {
  const { t } = useTranslation();
  const [selectedKeys, setSelectedKeys] = useState(new Set());
  const [openActions, setOpenActions] = useState(null); // { key, buttonRef }

  const [activeField, activeDir] = useMemo(() => {
    const [field, dir] = (sort || '').split(':');
    return [field, (dir || 'asc').toLowerCase()];
  }, [sort]);

  const totalPages = Math.max(1, Math.ceil(total / (size || 1)));

  function toggleSort(col) {
    if (!col.sortable || !onSortChange) return;
    const key = col.sortKey ?? col.key;
    const nextDir = activeField === key && activeDir === 'asc' ? 'desc' : 'asc';
    onSortChange(`${key}:${nextDir}`);
  }

  function emitSelection(nextKeys) {
    setSelectedKeys(nextKeys);
    const selectedRows = rows.filter((r) => nextKeys.has(r[rowKey]));
    onSelectionChange?.(selectedRows);
  }

  function toggleRow(row) {
    const next = new Set(selectedKeys);
    if (next.has(row[rowKey])) next.delete(row[rowKey]);
    else next.add(row[rowKey]);
    emitSelection(next);
  }

  function toggleAll() {
    if (selectedKeys.size === rows.length) {
      emitSelection(new Set());
    } else {
      emitSelection(new Set(rows.map((r) => r[rowKey])));
    }
  }

  return (
    <div className="card shadow-sm">
      <div className="table-responsive">
        <table className="table table-hover align-middle mb-0">
          <thead className="sis-datatable-head">
            <tr>
              {selectable && (
                <th style={{ width: 40 }}>
                  <input
                    type="checkbox"
                    className="form-check-input"
                    checked={rows.length > 0 && selectedKeys.size === rows.length}
                    onChange={toggleAll}
                    aria-label={t('common.selectAllRows')}
                  />
                </th>
              )}
              {columns.map((col) => (
                <th
                  key={col.key}
                  role={col.sortable ? 'button' : undefined}
                  onClick={() => toggleSort(col)}
                  style={{ whiteSpace: 'nowrap', cursor: col.sortable ? 'pointer' : 'default' }}
                >
                  {col.label}
                  {col.sortable && (
                    <span className="ms-1 text-muted align-middle">
                      {activeField === (col.sortKey ?? col.key) ? (
                        activeDir === 'asc' ? (
                          <ChevronUp size={14} />
                        ) : (
                          <ChevronDown size={14} />
                        )
                      ) : (
                        <ChevronsUpDown size={14} />
                      )}
                    </span>
                  )}
                </th>
              ))}
              {actions.length > 0 && <th style={{ width: 56 }} />}
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={columns.length + (selectable ? 1 : 0) + (actions.length ? 1 : 0)} className="text-center py-4 text-muted">
                  {t('common.loading')}
                </td>
              </tr>
            )}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={columns.length + (selectable ? 1 : 0) + (actions.length ? 1 : 0)} className="text-center py-4 text-muted">
                  {t('common.noRecords')}
                </td>
              </tr>
            )}
            {!loading &&
              rows.map((row) => (
                <tr key={row[rowKey]}>
                  {selectable && (
                    <td>
                      <input
                        type="checkbox"
                        className="form-check-input"
                        checked={selectedKeys.has(row[rowKey])}
                        onChange={() => toggleRow(row)}
                        aria-label={t('common.selectRow')}
                      />
                    </td>
                  )}
                  {columns.map((col) => (
                    <td key={col.key}>{col.render ? col.render(row) : (row[col.key] ?? '—')}</td>
                  ))}
                  {actions.length > 0 && (
                    <td className="text-end">
                      <RowActionsTrigger
                        isOpen={openActions?.key === row[rowKey]}
                        onToggle={(buttonRef) =>
                          setOpenActions((cur) => (cur?.key === row[rowKey] ? null : { key: row[rowKey], buttonRef }))
                        }
                      />
                      {openActions?.key === row[rowKey] && (
                        <RowActionsMenu
                          anchorRef={openActions.buttonRef}
                          actions={actions}
                          row={row}
                          onClose={() => setOpenActions(null)}
                        />
                      )}
                    </td>
                  )}
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 p-3 border-top">
        <div className="text-muted small">
          {t('common.recordCount', { count: total })}
        </div>
        <div className="d-flex align-items-center gap-2">
          <select
            className="form-select form-select-sm"
            style={{ width: 90 }}
            value={size}
            onChange={(e) => onSizeChange?.(Number(e.target.value))}
          >
            {[10, 20, 50, 100].map((s) => (
              <option key={s} value={s}>
                {t('common.perPage', { count: s })}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary"
            disabled={page <= 1}
            onClick={() => onPageChange?.(page - 1)}
          >
            {t('common.prevPage')}
          </button>
          <span className="small text-muted">
            {t('common.pageOf', { page, total: totalPages })}
          </span>
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary"
            disabled={page >= totalPages}
            onClick={() => onPageChange?.(page + 1)}
          >
            {t('common.nextPage')}
          </button>
        </div>
      </div>
    </div>
  );
}
