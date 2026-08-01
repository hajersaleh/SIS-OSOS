import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import useApi from './useApi';

/**
 * Shared semester/campus picker state used by every academic-term screen
 * (Registration, Timetable). Defaults to the current semester once it loads.
 */
export default function useTermContext() {
  const api = useApi();
  const [semesterId, setSemesterId] = useState('');
  const [campusId, setCampusId] = useState('');

  const { data: semesters = [] } = useQuery({
    queryKey: ['semesters'],
    queryFn: async () => (await api.get('/masters/semesters')).data?.data ?? [],
  });
  const { data: campuses = [] } = useQuery({
    queryKey: ['campuses-lite'],
    queryFn: async () => (await api.get('/masters/campuses?size=200')).data?.data ?? [],
  });

  useMemo(() => {
    if (!semesterId && semesters.length) {
      const current = semesters.find((s) => s.IsCurrent) ?? semesters[0];
      setSemesterId(String(current.SemesterId));
    }
  }, [semesters, semesterId]);

  return { semesterId, setSemesterId, campusId, setCampusId, semesters, campuses };
}
