import axios from 'axios';

/**
 * Central Axios instance for all SIS API calls.
 *
 * Backend contract (PRD Phase 12):
 *  - Base path `/api/v1`
 *  - JWT bearer access token (15 min) + rotating refresh token (HttpOnly cookie)
 *  - Standard envelope: { data, error: { code, message, details[] }, meta: { page, size, total } }
 *  - CSRF double-submit for state-changing requests
 */

const ACCESS_TOKEN_KEY = 'sis.accessToken';

export function getAccessToken() {
  return localStorage.getItem(ACCESS_TOKEN_KEY);
}

export function setAccessToken(token) {
  if (token) localStorage.setItem(ACCESS_TOKEN_KEY, token);
  else localStorage.removeItem(ACCESS_TOKEN_KEY);
}

function readCookie(name) {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : null;
}

const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api/v1',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
  timeout: 30000,
});

apiClient.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;

  const method = (config.method || 'get').toLowerCase();
  if (['post', 'put', 'patch', 'delete'].includes(method)) {
    const csrf = readCookie('XSRF-TOKEN');
    if (csrf) config.headers['X-XSRF-TOKEN'] = csrf;
  }
  return config;
});

let isRefreshing = false;
let pendingQueue = [];

function flushQueue(error, token = null) {
  pendingQueue.forEach(({ resolve, reject }) => (error ? reject(error) : resolve(token)));
  pendingQueue = [];
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    const status = error.response?.status;

    // Attempt a single silent token refresh on 401, then replay the request.
    if (status === 401 && original && !original._retried && !original._isAuthCall) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          pendingQueue.push({ resolve, reject });
        }).then((token) => {
          original.headers.Authorization = `Bearer ${token}`;
          original._retried = true;
          return apiClient(original);
        });
      }

      original._retried = true;
      isRefreshing = true;
      try {
        const { data } = await apiClient.post('/auth/refresh', {}, { _isAuthCall: true });
        const newToken = data?.data?.accessToken;
        setAccessToken(newToken);
        flushQueue(null, newToken);
        original.headers.Authorization = `Bearer ${newToken}`;
        return apiClient(original);
      } catch (refreshError) {
        flushQueue(refreshError, null);
        setAccessToken(null);
        // Let the app-level auth guard redirect to login.
        window.dispatchEvent(new CustomEvent('sis:session-expired'));
        return Promise.reject(normalizeError(refreshError));
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(normalizeError(error));
  },
);

/**
 * Normalizes an Axios error into the backend problem envelope so callers always
 * receive `{ code, message, details, status }`.
 */
export function normalizeError(error) {
  const envelope = error.response?.data?.error;
  const normalized = new Error(envelope?.message || error.message || 'Unexpected error');
  normalized.code = envelope?.code || 'NETWORK_ERROR';
  normalized.details = envelope?.details || [];
  normalized.status = error.response?.status || 0;
  return normalized;
}

/** Unwraps the backend envelope to return the `data` payload directly. */
export async function request(config) {
  const response = await apiClient(config);
  return response.data?.data ?? response.data;
}

/** Returns the full envelope (data + meta), useful for paginated list endpoints. */
export async function requestWithMeta(config) {
  const response = await apiClient(config);
  return {
    data: response.data?.data ?? [],
    meta: response.data?.meta ?? { page: 1, size: 0, total: 0 },
  };
}

export default apiClient;
