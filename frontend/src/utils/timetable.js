/**
 * Shared helpers for rendering the packed `SlotSummary` string the backend
 * returns from /registration/catalog and /registration/schedule
 * (registration.repository listCatalog / getStudentSchedule), e.g.
 * `"2 09:00-10:30; 4 09:00-10:30"` — one `<day> <start>-<end>` entry per
 * weekly meeting, semicolon-separated (DayOfWeek is 1=Sun..7=Sat per
 * TimetableSlot's CK_TimetableSlot_DayOfWeek).
 */

export const DAY_NAMES = { 1: 'Sun', 2: 'Mon', 3: 'Tue', 4: 'Wed', 5: 'Thu', 6: 'Fri', 7: 'Sat' };

/** Human-readable one-line rendering, e.g. "Mon 09:00-10:30, Wed 10:00-11:00". */
export function formatSlotSummary(summary) {
  if (!summary) return 'TBA';
  return summary
    .split('; ')
    .map((s) => {
      const [day, ...rest] = s.split(' ');
      return `${DAY_NAMES[day] ?? day} ${rest.join(' ')}`;
    })
    .join(', ');
}

/**
 * Parse into structured entries for grid placement.
 * @returns {Array<{ day: number, start: string, end: string }>}
 */
export function parseSlotSummary(summary) {
  if (!summary) return [];
  return summary
    .split('; ')
    .map((s) => {
      const [day, times] = s.split(' ');
      const [start, end] = (times ?? '').split('-');
      return { day: Number(day), start, end };
    })
    .filter((e) => e.day && e.start && e.end);
}
