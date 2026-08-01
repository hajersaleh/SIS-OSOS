import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { parseSlotSummary } from '../../utils/timetable';

const DAY_COLUMNS = [
  { day: 1, key: 'Sun' },
  { day: 2, key: 'Mon' },
  { day: 3, key: 'Tue' },
  { day: 4, key: 'Wed' },
  { day: 5, key: 'Thu' },
  { day: 6, key: 'Fri' },
  { day: 7, key: 'Sat' },
];

const SLOT_MIN = 30; // 30-minute rows
const ROW_PX = 26;
const HEADER_PX = 40;

const BLOCK_COLORS = [
  'bg-primary-subtle border-primary text-primary-emphasis',
  'bg-success-subtle border-success text-success-emphasis',
  'bg-warning-subtle border-warning text-warning-emphasis',
  'bg-info-subtle border-info text-info-emphasis',
  'bg-danger-subtle border-danger text-danger-emphasis',
  'bg-secondary-subtle border-secondary text-secondary-emphasis',
];

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Course identity = first token of the label ("CS101 S1" → "CS101"), so all
 *  sections of one course share a color across Master and My views. */
function courseKeyOf(label) {
  return String(label ?? '').split(' ')[0];
}

function colorForKey(key) {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) % BLOCK_COLORS.length;
  return BLOCK_COLORS[hash];
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Interval-partition one day's blocks into side-by-side lanes so overlapping
 * meetings never hide each other. Mutates each block with laneIndex/laneCount.
 */
function packLanes(dayBlocks) {
  const sorted = [...dayBlocks].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const laneEnds = []; // per-lane last end time
  let cluster = []; // blocks in the current connected overlap group
  let clusterEnd = -1;
  let clusterLanes = 0;

  const closeCluster = () => {
    for (const blk of cluster) blk.laneCount = clusterLanes;
    cluster = [];
    clusterLanes = 0;
  };

  for (const blk of sorted) {
    if (cluster.length && blk.startMin >= clusterEnd) {
      closeCluster();
      laneEnds.length = 0;
    }
    let lane = laneEnds.findIndex((end) => end <= blk.startMin);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(blk.endMin);
    } else {
      laneEnds[lane] = blk.endMin;
    }
    blk.laneIndex = lane;
    cluster.push(blk);
    clusterEnd = Math.max(clusterEnd, blk.endMin);
    clusterLanes = Math.max(clusterLanes, lane + 1);
  }
  closeCluster();
  return sorted;
}

/**
 * Weekly timetable grid: day columns x half-hour rows. Overlapping meetings
 * pack into side-by-side lanes; colors follow the course (not the section);
 * the time window stretches to fit the data (06:00-21:00 bounds, 08:00-18:00
 * default); Fri/Sat columns appear only when something meets on them; the
 * current day is highlighted with a live now-line.
 * @param {{ entries: Array<{ key: string, label: string, sub?: string, slotSummary: string }> }} props
 */
export default function WeeklyTimetableGrid({ entries }) {
  const { t } = useTranslation();
  const { blocks, visibleDays, gridStartMin, rowCount, legend } = useMemo(() => {
    const raw = [];
    for (const entry of entries) {
      for (const slot of parseSlotSummary(entry.slotSummary)) {
        const startMin = toMinutes(slot.start);
        const endMin = toMinutes(slot.end);
        if (!(endMin > startMin)) continue;
        raw.push({
          ...entry,
          day: slot.day,
          start: slot.start,
          end: slot.end,
          startMin,
          endMin,
          color: colorForKey(courseKeyOf(entry.label)),
        });
      }
    }

    // Time window: fit the data, floor/ceil to the hour, keep sane bounds.
    let startMin = 8 * 60;
    let endMin = 18 * 60;
    if (raw.length) {
      startMin = clamp(Math.floor(Math.min(...raw.map((b) => b.startMin)) / 60) * 60, 6 * 60, 8 * 60);
      endMin = clamp(Math.ceil(Math.max(...raw.map((b) => b.endMin)) / 60) * 60, 18 * 60, 21 * 60);
    }

    const days = DAY_COLUMNS.filter((c) => c.day <= 5 || raw.some((b) => b.day === c.day));

    const packed = [];
    for (const col of days) {
      packed.push(...packLanes(raw.filter((b) => b.day === col.day)));
    }

    const courses = [...new Map(packed.map((b) => [courseKeyOf(b.label), b.color])).entries()]
      .sort(([a], [b]) => a.localeCompare(b));

    return {
      blocks: packed,
      visibleDays: days,
      gridStartMin: startMin,
      rowCount: (endMin - startMin) / SLOT_MIN,
      legend: courses,
    };
  }, [entries]);

  const timeLabels = Array.from({ length: rowCount / 2 }, (_, i) => {
    const min = gridStartMin + i * 60;
    return `${String(Math.floor(min / 60)).padStart(2, '0')}:00`;
  });

  const now = new Date();
  const todayDay = now.getDay() + 1; // JS 0=Sun → schema 1=Sun
  const todayColIdx = visibleDays.findIndex((c) => c.day === todayDay);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const nowVisible = todayColIdx !== -1 && nowMin > gridStartMin && nowMin < gridStartMin + rowCount * SLOT_MIN;
  const nowRow = Math.floor((nowMin - gridStartMin) / SLOT_MIN);
  const nowOffsetPx = ((nowMin - gridStartMin) % SLOT_MIN) / SLOT_MIN * ROW_PX;

  return (
    <div>
      <style>{`
        .ttg-block { transition: box-shadow .12s ease, transform .12s ease; cursor: default; }
        .ttg-block:hover { box-shadow: 0 2px 10px rgba(0,0,0,.18); transform: translateY(-1px); z-index: 3 !important; }
      `}</style>

      {legend.length > 1 && (
        <div className="d-flex flex-wrap gap-2 mb-2" aria-label={t('academic.timetable.courseLegend')}>
          {legend.map(([code, color]) => (
            <span key={code} className={`badge border ${color}`}>{code}</span>
          ))}
        </div>
      )}

      <div className="table-responsive border rounded">
        <div
          className="d-grid"
          style={{
            gridTemplateColumns: `70px repeat(${visibleDays.length}, minmax(150px, 1fr))`,
            gridTemplateRows: `${HEADER_PX}px repeat(${rowCount}, ${ROW_PX}px)`,
            minWidth: `${70 + visibleDays.length * 150}px`,
          }}
        >
          <div className="border-bottom border-end bg-body-secondary" style={{ gridColumn: 1, gridRow: 1 }} />
          {visibleDays.map((col, idx) => {
            const isToday = col.day === todayDay;
            return (
              <div
                key={col.day}
                className={`border-bottom border-end d-flex align-items-center justify-content-center gap-1 small ${isToday ? 'fw-bold' : 'fw-semibold bg-body-secondary'}`}
                style={isToday ? { background: 'var(--sis-primary-soft)', color: 'var(--sis-primary)' } : undefined}
                aria-current={isToday ? 'date' : undefined}
              >
                {t(`common.days.${col.key}`)}
                {isToday && <span className="rounded-circle d-inline-block" style={{ width: 6, height: 6, background: 'var(--sis-secondary)' }} />}
              </div>
            );
          })}

          {timeLabels.map((label, i) => (
            <div
              key={label}
              className="border-end text-end pe-1 small text-body-secondary"
              style={{ gridColumn: 1, gridRow: `${i * 2 + 2} / span 2`, paddingTop: 2 }}
            >
              {label}
            </div>
          ))}

          {Array.from({ length: rowCount }, (_, r) =>
            visibleDays.map((col, idx) => (
              <div
                key={`${r}-${col.day}`}
                style={{
                  gridColumn: idx + 2,
                  gridRow: r + 2,
                  borderRight: '1px solid var(--bs-border-color)',
                  borderBottom: r % 2 === 0
                    ? '1px dashed var(--bs-border-color-translucent)'
                    : '1px solid var(--bs-border-color)',
                  background: col.day === todayDay ? 'var(--sis-primary-soft)' : undefined,
                  opacity: col.day === todayDay ? 0.99 : undefined,
                }}
              />
            ))
          )}

          {blocks.map((b, i) => {
            const colIdx = visibleDays.findIndex((c) => c.day === b.day);
            if (colIdx === -1) return null;
            const rowStart = clamp(Math.round((b.startMin - gridStartMin) / SLOT_MIN), 0, rowCount - 1) + 2;
            const rowEnd = clamp(Math.round((b.endMin - gridStartMin) / SLOT_MIN), 1, rowCount) + 2;
            const rowSpan = Math.max(1, rowEnd - rowStart);
            const laneCount = b.laneCount ?? 1;
            const laneIndex = b.laneIndex ?? 0;
            const compact = rowSpan === 1;
            // Below ~55px a lane can't hold horizontal text at all — rotate it
            // instead of truncating to one illegible character.
            const vertical = laneCount >= 3;
            return (
              <div
                key={`${b.key}-${i}`}
                className={`ttg-block rounded border overflow-hidden ${vertical ? '' : 'px-2 py-1 small'} ${b.color}`}
                style={{
                  gridColumn: colIdx + 2,
                  gridRow: `${rowStart} / span ${rowSpan}`,
                  width: `calc(${100 / laneCount}% - 4px)`,
                  marginLeft: `calc(${(100 * laneIndex) / laneCount}% + 2px)`,
                  marginTop: 1,
                  marginBottom: 1,
                  zIndex: 1,
                  display: vertical ? 'flex' : undefined,
                  alignItems: vertical ? 'center' : undefined,
                  justifyContent: vertical ? 'center' : undefined,
                  padding: vertical ? '2px 1px' : undefined,
                }}
                title={`${b.label}${b.sub ? ` — ${b.sub}` : ''} (${b.start}-${b.end})`}
                aria-label={`${b.label}${b.sub ? `, ${b.sub}` : ''}, ${t(`common.days.${visibleDays[colIdx].key}`)} ${b.start} to ${b.end}`}
              >
                {vertical ? (
                  <div
                    className="text-truncate fw-semibold"
                    style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', fontSize: '0.68rem', maxHeight: '100%', lineHeight: 1.1 }}
                  >
                    {b.label} · {b.start}
                  </div>
                ) : compact ? (
                  <div className="text-truncate" style={{ fontSize: '0.72rem' }}>
                    <span className="fw-semibold">{b.label}</span> · {b.start}
                  </div>
                ) : (
                  <>
                    <div className="fw-semibold text-truncate">{b.label}</div>
                    {rowSpan >= 3 && b.sub && <div className="text-truncate" style={{ fontSize: '0.75rem' }}>{b.sub}</div>}
                    <div style={{ fontSize: '0.7rem' }}>{b.start}–{b.end}</div>
                  </>
                )}
              </div>
            );
          })}

          {nowVisible && (
            <div
              style={{
                gridColumn: todayColIdx + 2,
                gridRow: nowRow + 2,
                marginTop: nowOffsetPx,
                height: 0,
                borderTop: '2px solid var(--sis-danger, #dc3545)',
                zIndex: 2,
                pointerEvents: 'none',
                position: 'relative',
              }}
              aria-hidden="true"
            >
              <span
                className="rounded-circle d-inline-block position-absolute"
                style={{ width: 8, height: 8, background: 'var(--sis-danger, #dc3545)', left: -4, top: -5 }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
