import apiClient from '../api/client.js';

/**
 * Hook accessor for the shared Axios instance (`src/api/client.js`). A hook
 * wrapper (rather than importing the client directly) keeps call sites
 * consistent with the rest of the hooks layer and leaves room for a
 * request-scoped client (e.g. per-tenant baseURL) without touching callers.
 */
export default function useApi() {
  return apiClient;
}
