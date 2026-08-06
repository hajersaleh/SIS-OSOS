/**
 * AppointmentsPage — Phase 17 Appointment Management UI.
 *
 * Student (APPOINTMENTS.CREATE/READ/UPDATE): browse an advisor's open slots,
 *   book, view own appointments, self-cancel.
 * Faculty/Admin (APPOINTMENTS.*): define recurring schedules, materialize
 *   slots, confirm/cancel/complete the request queue.
 */

import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Swal from 'sweetalert2';
import { CalendarClock, Plus, Video, MapPin, Trash2 } from 'lucide-react';

import useApi from '../../hooks/useApi';
import useAuth from '../../hooks/useAuth';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';

function errText(err, t) {
  const details = (err?.details ?? []).map((d) => d.message).filter(Boolean);
  return details.length ? details.join('\n') : err?.message || t('common.requestFailed');
}

function fmtDate(v) {
  if (!v) return '—';
  return new Date(v).toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
}

function toIsoDate(v) {
  return new Date(v).toISOString().slice(0, 10);
}

/* -------------------------------- Student view -------------------------------- */

function BookingPanel() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const today = toIsoDate(new Date());
  const twoWeeksOut = toIsoDate(new Date(Date.now() + 21 * 86400000));

  const [staffId, setStaffId] = useState('');
  const [purpose, setPurpose] = useState('');
  const [mode, setMode] = useState('InPerson');
  const [pickedSlot, setPickedSlot] = useState(null);

  const { data: advisors = [] } = useQuery({
    queryKey: ['adv-my-advisors'],
    queryFn: async () => (await api.get('/advisory/my/advisors')).data?.data ?? [],
  });

  const { data: slots = [], isLoading } = useQuery({
    queryKey: ['apt-slots', staffId],
    queryFn: async () => (await api.get('/appointments/slots', { params: { staffId, dateFrom: today, dateTo: twoWeeksOut } })).data?.data ?? [],
    enabled: !!staffId,
  });

  const grouped = useMemo(() => {
    const byDate = new Map();
    for (const s of slots) {
      const key = toIsoDate(s.SlotDate);
      if (!byDate.has(key)) byDate.set(key, []);
      byDate.get(key).push(s);
    }
    return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [slots]);

  const book = useMutation({
    mutationFn: async () => (await api.post('/appointments/appointments', { slotId: pickedSlot.SlotId, mode, purpose: purpose || null })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['apt-slots', staffId] });
      queryClient.invalidateQueries({ queryKey: ['apt-my'] });
      setPickedSlot(null);
      setPurpose('');
      Swal.fire({ icon: 'success', title: t('appointments.appointmentRequested'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('appointments.couldNotBook'), text: errText(err, t) }),
  });

  return (
    <div className="card shadow-sm mb-4">
      <div className="card-body">
        <div className="row g-2 align-items-end mb-3">
          <div className="col-md-5">
            <label className="form-label small">{t('appointments.advisor')}</label>
            <select className="form-select form-select-sm" value={staffId} onChange={(e) => { setStaffId(e.target.value); setPickedSlot(null); }}>
              <option value="">{t('appointments.selectAdvisor')}</option>
              {advisors.map((a) => <option key={a.StaffId} value={a.StaffId}>{a.FullName} ({a.Role.replace(/([a-z])([A-Z])/g, '$1 $2')})</option>)}
            </select>
          </div>
        </div>

        {!staffId && <div className="text-muted small">{t('appointments.chooseAdvisorHint')}</div>}
        {staffId && isLoading && <div className="text-muted small">{t('appointments.loadingSlots')}</div>}
        {staffId && !isLoading && grouped.length === 0 && <div className="text-muted small">{t('appointments.noOpenSlots')}</div>}

        {grouped.map(([date, daySlots]) => (
          <div key={date} className="mb-3">
            <div className="fw-semibold small mb-2">{fmtDate(date)}</div>
            <div className="d-flex flex-wrap gap-2">
              {daySlots.map((s) => (
                <button
                  key={s.SlotId}
                  type="button"
                  className={`btn btn-sm ${pickedSlot?.SlotId === s.SlotId ? 'btn-primary' : 'btn-outline-secondary'}`}
                  onClick={() => setPickedSlot(s)}
                >
                  {s.StartTime}–{s.EndTime}
                </button>
              ))}
            </div>
          </div>
        ))}

        {pickedSlot && (
          <div className="border-top pt-3 mt-3 row g-2 align-items-end">
            <div className="col-md-3">
              <label className="form-label small">{t('appointments.mode')}</label>
              <select className="form-select form-select-sm" value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="InPerson">{t('appointments.inPerson')}</option>
                <option value="Online">{t('appointments.online')}</option>
              </select>
            </div>
            <div className="col-md-6">
              <label className="form-label small">{t('appointments.purposeOptional')}</label>
              <input className="form-control form-control-sm" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
            </div>
            <div className="col-md-3">
              <button type="button" className="btn btn-sm btn-primary w-100" disabled={book.isPending} onClick={() => book.mutate()}>
                {t('appointments.book', { start: pickedSlot.StartTime, end: pickedSlot.EndTime })}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function MyAppointmentsList() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const { data: appointments = [], isLoading } = useQuery({
    queryKey: ['apt-my'],
    queryFn: async () => (await api.get('/appointments/my')).data?.data ?? [],
  });

  const cancel = useMutation({
    mutationFn: async (id) => (await api.post(`/appointments/appointments/${id}/cancel`, { reason: 'Cancelled by student' })).data?.data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['apt-my'] }),
    onError: (err) => Swal.fire({ icon: 'error', title: t('appointments.couldNotCancel'), text: errText(err, t) }),
  });

  if (isLoading) return <div className="text-muted text-center py-4">{t('common.loading')}</div>;
  if (appointments.length === 0) return <div className="text-muted text-center py-4">{t('appointments.noAppointmentsYet')}</div>;

  return (
    <div className="row g-3">
      {appointments.map((a) => (
        <div className="col-md-4" key={a.AppointmentId}>
          <div className="card shadow-sm h-100">
            <div className="card-body">
              <div className="d-flex justify-content-between align-items-start mb-2">
                {a.Mode === 'Online' ? <Video size={18} className="text-info" /> : <MapPin size={18} className="text-secondary" />}
                <StatusBadge status={a.Status} />
              </div>
              <div className="fw-semibold">{a.StaffName}</div>
              <div className="text-muted small mb-1">{a.AppointmentNumber}</div>
              <div className="small">{fmtDate(a.AppointmentDate)}, {a.StartTime}–{a.EndTime}</div>
              {a.Purpose && <div className="small text-muted mt-1">{a.Purpose}</div>}
              {(a.Status === 'Pending' || a.Status === 'Confirmed') && (
                <button type="button" className="btn btn-sm btn-outline-danger mt-2" disabled={cancel.isPending} onClick={() => cancel.mutate(a.AppointmentId)}>
                  {t('appointments.cancel')}
                </button>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/* -------------------------------- Faculty/Admin view -------------------------------- */

const DAY_NAMES = { 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday', 7: 'Sunday' };

function ScheduleTab() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [createModal, setCreateModal] = useState(false);
  const [genModal, setGenModal] = useState(null);
  const [form, setForm] = useState({ semesterId: '', dayOfWeek: 1, startTime: '09:00', endTime: '11:00', slotDuration: 30, mode: 'InPerson', location: '', effectiveFrom: toIsoDate(new Date()) });
  const [genRange, setGenRange] = useState({ dateFrom: toIsoDate(new Date()), dateTo: toIsoDate(new Date(Date.now() + 21 * 86400000)) });

  const { data: schedules = [], isLoading } = useQuery({
    queryKey: ['apt-schedules'],
    queryFn: async () => (await api.get('/appointments/schedules')).data?.data ?? [],
  });

  const create = useMutation({
    mutationFn: async () => (await api.post('/appointments/schedules', {
      semesterId: Number(form.semesterId),
      dayOfWeek: Number(form.dayOfWeek),
      startTime: form.startTime,
      endTime: form.endTime,
      slotDuration: Number(form.slotDuration),
      mode: form.mode,
      location: form.location || null,
      effectiveFrom: form.effectiveFrom,
    })).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['apt-schedules'] });
      setCreateModal(false);
      Swal.fire({ icon: 'success', title: t('appointments.scheduleCreated'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('appointments.couldNotCreate'), text: errText(err, t) }),
  });

  const generate = useMutation({
    mutationFn: async () => (await api.post(`/appointments/schedules/${genModal.ScheduleId}/generate-slots`, genRange)).data?.data,
    onSuccess: (data) => {
      setGenModal(null);
      const lines = [t('appointments.slotsProcessed', { count: data.slotsAttempted })];
      if (data.holidaySkipped) lines.push(t('appointments.holidaysSkippedCount', { count: data.holidaySkipped }));
      if (data.commitmentSkipped) lines.push(t('appointments.commitmentsSkippedCount', { count: data.commitmentSkipped }));
      Swal.fire({ icon: 'success', title: t('appointments.slotsGenerated'), text: lines.join('\n'), timer: 2500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('appointments.couldNotGenerateSlots'), text: errText(err, t) }),
  });

  const columns = [
    { key: 'DayOfWeek', label: t('appointments.day'), render: (r) => t(`appointments.weekdays.${DAY_NAMES[r.DayOfWeek]}`) },
    { key: 'StartTime', label: t('appointments.start') },
    { key: 'EndTime', label: t('appointments.end') },
    { key: 'SlotDuration', label: t('appointments.slotMin') },
    { key: 'Mode', label: t('appointments.mode'), render: (r) => (r.Mode === 'InPerson' ? t('appointments.inPerson') : t('appointments.online')) },
    { key: 'Location', label: t('appointments.location') },
  ];

  return (
    <div>
      <div className="d-flex justify-content-end mb-3">
        <button type="button" className="btn btn-sm btn-primary d-flex align-items-center gap-1" onClick={() => setCreateModal(true)}>
          <Plus size={14} /> {t('appointments.newWeeklySchedule')}
        </button>
      </div>

      <DataTable
        columns={columns}
        rows={schedules}
        loading={isLoading}
        total={schedules.length}
        page={1}
        size={schedules.length || 20}
        rowKey="ScheduleId"
        actions={[{ label: t('appointments.generateSlots'), onClick: (row) => setGenModal(row) }]}
      />

      {createModal && (
        <Modal
          title={t('appointments.newWeeklySchedule')}
          onClose={() => setCreateModal(false)}
          footer={<>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateModal(false)}>{t('appointments.cancel')}</button>
            <button type="button" className="btn btn-primary" disabled={!form.semesterId || create.isPending} onClick={() => create.mutate()}>{t('appointments.create')}</button>
          </>}
        >
          <div className="row g-2">
            <div className="col-6"><label className="form-label small">{t('appointments.semesterId')}</label><input className="form-control form-control-sm" value={form.semesterId} onChange={(e) => setForm({ ...form, semesterId: e.target.value })} /></div>
            <div className="col-6">
              <label className="form-label small">{t('appointments.dayOfWeek')}</label>
              <select className="form-select form-select-sm" value={form.dayOfWeek} onChange={(e) => setForm({ ...form, dayOfWeek: e.target.value })}>
                {Object.entries(DAY_NAMES).map(([v, key]) => <option key={v} value={v}>{t(`appointments.weekdays.${key}`)}</option>)}
              </select>
            </div>
            <div className="col-4"><label className="form-label small">{t('appointments.start')}</label><input type="time" className="form-control form-control-sm" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} /></div>
            <div className="col-4"><label className="form-label small">{t('appointments.end')}</label><input type="time" className="form-control form-control-sm" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} /></div>
            <div className="col-4"><label className="form-label small">{t('appointments.slotMin')}</label><input type="number" className="form-control form-control-sm" value={form.slotDuration} onChange={(e) => setForm({ ...form, slotDuration: e.target.value })} /></div>
            <div className="col-6">
              <label className="form-label small">{t('appointments.mode')}</label>
              <select className="form-select form-select-sm" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
                <option value="InPerson">{t('appointments.inPerson')}</option>
                <option value="Online">{t('appointments.online')}</option>
              </select>
            </div>
            <div className="col-6"><label className="form-label small">{t('appointments.location')}</label><input className="form-control form-control-sm" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></div>
            <div className="col-12"><label className="form-label small">{t('appointments.effectiveFrom')}</label><input type="date" className="form-control form-control-sm" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} /></div>
          </div>
        </Modal>
      )}

      {genModal && (
        <Modal
          title={t('appointments.generateSlotsTitle', { day: t(`appointments.weekdays.${DAY_NAMES[genModal.DayOfWeek]}`), start: genModal.StartTime, end: genModal.EndTime })}
          onClose={() => setGenModal(null)}
          footer={<>
            <button type="button" className="btn btn-secondary" onClick={() => setGenModal(null)}>{t('appointments.cancel')}</button>
            <button type="button" className="btn btn-primary" disabled={generate.isPending} onClick={() => generate.mutate()}>{t('appointments.generate')}</button>
          </>}
        >
          <div className="row g-2">
            <div className="col-6"><label className="form-label small">{t('appointments.from')}</label><input type="date" className="form-control form-control-sm" value={genRange.dateFrom} onChange={(e) => setGenRange({ ...genRange, dateFrom: e.target.value })} /></div>
            <div className="col-6"><label className="form-label small">{t('appointments.to')}</label><input type="date" className="form-control form-control-sm" value={genRange.dateTo} onChange={(e) => setGenRange({ ...genRange, dateTo: e.target.value })} /></div>
          </div>
          <div className="text-muted small mt-2">{t('appointments.materializeHint', { day: t(`appointments.weekdays.${DAY_NAMES[genModal.DayOfWeek]}`) })}</div>
        </Modal>
      )}
    </div>
  );
}

function HolidaysTab() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const today = toIsoDate(new Date());
  const oneYearOut = toIsoDate(new Date(Date.now() + 365 * 86400000));
  const [form, setForm] = useState({ holidayDate: today, holidayName: '' });

  const { data: holidays = [], isLoading } = useQuery({
    queryKey: ['apt-holidays'],
    queryFn: async () => (await api.get('/appointments/holidays', { params: { dateFrom: today, dateTo: oneYearOut } })).data?.data ?? [],
  });

  const create = useMutation({
    mutationFn: async () => (await api.post('/appointments/holidays', form)).data?.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['apt-holidays'] });
      setForm({ holidayDate: today, holidayName: '' });
      Swal.fire({ icon: 'success', title: t('appointments.holidayAdded'), timer: 1500, showConfirmButton: false });
    },
    onError: (err) => Swal.fire({ icon: 'error', title: t('appointments.couldNotAddHoliday'), text: errText(err, t) }),
  });

  const remove = useMutation({
    mutationFn: async (id) => (await api.delete(`/appointments/holidays/${id}`)).data?.data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['apt-holidays'] }),
    onError: (err) => Swal.fire({ icon: 'error', title: t('appointments.couldNotRemoveHoliday'), text: errText(err, t) }),
  });

  const columns = [
    { key: 'HolidayDate', label: t('appointments.date'), render: (r) => fmtDate(r.HolidayDate) },
    { key: 'HolidayName', label: t('appointments.holidayName') },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => remove.mutate(r.HolidayId)}>
          <Trash2 size={14} />
        </button>
      ),
    },
  ];

  return (
    <div>
      <div className="text-muted small mb-3">{t('appointments.holidayHint')}</div>
      <div className="card shadow-sm mb-4">
        <div className="card-body">
          <div className="row g-2 align-items-end">
            <div className="col-md-4">
              <label className="form-label small">{t('appointments.date')}</label>
              <input type="date" className="form-control form-control-sm" value={form.holidayDate} onChange={(e) => setForm({ ...form, holidayDate: e.target.value })} />
            </div>
            <div className="col-md-5">
              <label className="form-label small">{t('appointments.holidayName')}</label>
              <input className="form-control form-control-sm" value={form.holidayName} onChange={(e) => setForm({ ...form, holidayName: e.target.value })} />
            </div>
            <div className="col-md-3">
              <button type="button" className="btn btn-sm btn-primary w-100" disabled={!form.holidayName.trim() || create.isPending} onClick={() => create.mutate()}>
                <Plus size={14} /> {t('appointments.addHoliday')}
              </button>
            </div>
          </div>
        </div>
      </div>
      <DataTable
        columns={columns}
        rows={holidays}
        loading={isLoading}
        total={holidays.length}
        page={1}
        size={holidays.length || 20}
        rowKey="HolidayId"
      />
    </div>
  );
}

function RequestsTab() {
  const { t } = useTranslation();
  const api = useApi();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('');

  const { data: appointments = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['apt-queue', statusFilter],
    queryFn: async () => (await api.get('/appointments/appointments', { params: statusFilter ? { status: statusFilter } : {} })).data?.data ?? [],
  });

  const act = useMutation({
    mutationFn: async ({ id, action, body }) => (await api.post(`/appointments/appointments/${id}/${action}`, body ?? {})).data?.data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['apt-queue'] }),
    onError: (err) => Swal.fire({ icon: 'error', title: t('appointments.actionFailed'), text: errText(err, t) }),
  });

  const columns = [
    { key: 'AppointmentNumber', label: t('appointments.number') },
    { key: 'StudentName', label: t('appointments.student') },
    { key: 'AppointmentDate', label: t('appointments.date'), render: (r) => fmtDate(r.AppointmentDate) },
    { key: 'StartTime', label: t('appointments.time'), render: (r) => `${r.StartTime}–${r.EndTime}` },
    { key: 'Mode', label: t('appointments.mode'), render: (r) => (r.Mode === 'InPerson' ? t('appointments.inPerson') : t('appointments.online')) },
    { key: 'Status', label: t('common.statusColumn'), render: (r) => <StatusBadge status={r.Status} /> },
  ];

  if (isError) {
    return (
      <div className="alert alert-danger m-3" role="alert">
        {t('common.failedToLoad')}: {error?.message ?? t('common.requestFailed')}
        <button className="btn btn-sm btn-outline-danger ms-3" onClick={() => refetch()}>
          {t('common.retry')}
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="d-flex justify-content-end mb-3">
        <select className="form-select form-select-sm" style={{ width: 160 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">{t('appointments.allStatuses')}</option>
          {['Pending', 'Confirmed', 'Cancelled', 'Completed', 'NoShow'].map((s) => <option key={s} value={s}>{t(`common.status.${s}`, s)}</option>)}
        </select>
      </div>
      <DataTable
        columns={columns}
        rows={appointments}
        loading={isLoading}
        total={appointments.length}
        page={1}
        size={appointments.length || 20}
        rowKey="AppointmentId"
        actions={[
          { label: t('appointments.confirm'), onClick: (row) => act.mutate({ id: row.AppointmentId, action: 'confirm' }) },
          { label: t('appointments.complete'), onClick: (row) => act.mutate({ id: row.AppointmentId, action: 'complete' }) },
          { label: t('appointments.noShow'), onClick: (row) => act.mutate({ id: row.AppointmentId, action: 'no-show' }) },
          { label: t('appointments.cancel'), onClick: (row) => act.mutate({ id: row.AppointmentId, action: 'cancel', body: { reason: 'Cancelled by staff' } }) },
        ]}
      />
    </div>
  );
}

/* -------------------------------- Page shell -------------------------------- */

export default function AppointmentsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const isStudent = user?.userType === 'Student';
  const [tab, setTab] = useState('requests');

  const STAFF_TABS = [
    { id: 'requests', label: t('appointments.tabRequests') },
    { id: 'schedule', label: t('appointments.tabSchedule') },
    { id: 'holidays', label: t('appointments.tabHolidays') },
  ];

  return (
    <div className="container-fluid py-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center mb-4 gap-2">
        <h4 className="mb-0 d-flex align-items-center gap-2">
          <CalendarClock size={22} /> {t('appointments.title')}
        </h4>
      </div>

      {isStudent ? (
        <>
          <BookingPanel />
          <MyAppointmentsList />
        </>
      ) : (
        <>
          <ul className="nav nav-tabs mb-3">
            {STAFF_TABS.map((tabItem) => (
              <li className="nav-item" key={tabItem.id}>
                <button type="button" className={`nav-link ${tab === tabItem.id ? 'active' : ''}`} onClick={() => setTab(tabItem.id)}>
                  {tabItem.label}
                </button>
              </li>
            ))}
          </ul>
          {tab === 'requests' && <RequestsTab />}
          {tab === 'schedule' && <ScheduleTab />}
          {tab === 'holidays' && <HolidaysTab />}
        </>
      )}
    </div>
  );
}
