import { useQuery } from '@tanstack/react-query';
import useApi from './useApi';

/**
 * Fetches a master/lookup list (Campus, Program, Currency, Country, ...) for
 * populating a dropdown instead of leaving a foreign-key field as a raw
 * typed-in ID. `endpoint` doubles as the query key, so passing a different
 * endpoint (e.g. a programId-scoped majors/batches URL) naturally refetches.
 */
export default function useMasterOptions(endpoint, enabled = true) {
  const api = useApi();
  const { data, isLoading } = useQuery({
    queryKey: ['master-options', endpoint],
    queryFn: async () => (await api.get(endpoint)).data?.data ?? [],
    enabled: enabled && Boolean(endpoint),
    staleTime: 60_000,
  });
  return { options: data ?? [], isLoading };
}
