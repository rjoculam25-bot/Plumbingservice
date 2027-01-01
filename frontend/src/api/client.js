import axios from "axios";

export const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000/api";

const api = axios.create({ baseURL: API_BASE });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("accessToken");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/**
 * Refresh tokens now ROTATE server-side: each refresh consumes the old token and
 * issues a new one. If we kept reusing the original, the second refresh would be
 * treated as token replay and the server would kill every session on the account.
 * So the new refreshToken must be stored on every refresh.
 *
 * Concurrent 401s are collapsed into a single refresh call via `refreshPromise`.
 * Without that, three parallel requests expiring together would fire three
 * refreshes — the first rotates the token and the other two present a spent one,
 * which reads as replay and logs the user out.
 */
let refreshPromise = null;

function clearSession() {
  localStorage.removeItem("accessToken");
  localStorage.removeItem("refreshToken");
  localStorage.removeItem("user");
}

async function performRefresh() {
  const refreshToken = localStorage.getItem("refreshToken");
  if (!refreshToken) throw new Error("No refresh token");

  // Bare axios, not `api` — using the instance would recurse through this
  // same interceptor if the refresh call itself 401s.
  const { data } = await axios.post(`${API_BASE}/auth/refresh`, { refreshToken });

  localStorage.setItem("accessToken", data.accessToken);
  if (data.refreshToken) localStorage.setItem("refreshToken", data.refreshToken);
  if (data.user) localStorage.setItem("user", JSON.stringify(data.user));

  return data.accessToken;
}

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;

    if (error.response?.status !== 401 || original?._retry) {
      return Promise.reject(error);
    }

    // The refresh endpoint itself failing means the session is genuinely dead.
    if (original?.url?.includes("/auth/refresh")) {
      clearSession();
      return Promise.reject(error);
    }

    original._retry = true;

    try {
      if (!refreshPromise) {
        refreshPromise = performRefresh().finally(() => {
          refreshPromise = null;
        });
      }
      const newToken = await refreshPromise;

      original.headers = original.headers || {};
      original.headers.Authorization = `Bearer ${newToken}`;
      return api(original);
    } catch (refreshErr) {
      clearSession();
      // Don't bounce to /login from public pages — the landing page and the
      // marketing routes make unauthenticated calls quite legitimately.
      const path = window.location.pathname;
      const isProtected = /^\/(customer|operator|plumber|admin|super-admin)/.test(path);
      if (isProtected) window.location.href = "/login";
      return Promise.reject(refreshErr);
    }
  }
);

/**
 * Pulls a readable message out of an axios error, preferring the server's own
 * wording and falling back to the first field-level validation message.
 */
export function errorMessage(err, fallback = "Something went wrong. Please try again.") {
  const data = err?.response?.data;
  if (!data) return err?.message || fallback;
  if (data.error) return data.error;
  if (Array.isArray(data.details) && data.details.length) return data.details[0].message;
  return fallback;
}

/**
 * Downloads a file from an authenticated endpoint.
 * A plain <a href> can't send the Authorization header, so we fetch the blob
 * and hand it to a temporary object URL instead.
 */
export async function downloadFile(url, filename) {
  const res = await api.get(url, { responseType: "blob" });

  const blobUrl = window.URL.createObjectURL(new Blob([res.data]));
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();

  // Give the browser a moment to start the download before revoking.
  setTimeout(() => window.URL.revokeObjectURL(blobUrl), 1000);
}

export default api;
