import { createContext, useContext, useEffect, useState, useCallback } from "react";
import api from "../api/client";

const AuthContext = createContext(null);

function persist(data) {
  localStorage.setItem("accessToken", data.accessToken);
  localStorage.setItem("refreshToken", data.refreshToken);
  localStorage.setItem("user", JSON.stringify(data.user));
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    const stored = localStorage.getItem("user");
    try {
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(false);

  /**
   * Re-reads the profile on mount so flags that can change server-side —
   * emailVerified after clicking the link in another tab, twoFactorEnabled,
   * notification preferences — don't stay stale in localStorage.
   */
  useEffect(() => {
    if (!localStorage.getItem("accessToken")) return;
    api
      .get("/auth/me")
      .then(({ data }) => {
        setUser(data);
        localStorage.setItem("user", JSON.stringify(data));
      })
      .catch(() => {
        // The interceptor already handles a dead session; nothing to do here.
      });
  }, []);

  /**
   * Returns either the signed-in user, or { twoFactorRequired: true } when the
   * password was right but a second factor is still needed. The Login page
   * branches on that rather than treating it as an error.
   */
  const login = useCallback(async (email, password, twoFactorCode) => {
    setLoading(true);
    try {
      const { data } = await api.post("/auth/login", {
        email,
        password,
        ...(twoFactorCode ? { twoFactorCode } : {}),
      });

      if (data.twoFactorRequired) return { twoFactorRequired: true };

      persist(data);
      setUser(data.user);
      return data.user;
    } finally {
      setLoading(false);
    }
  }, []);

  const register = useCallback(async (payload) => {
    setLoading(true);
    try {
      const { data } = await api.post("/auth/register", payload);
      persist(data);
      setUser(data.user);
      return {
        user: data.user,
        verificationEmailSent: data.verificationEmailSent,
      };
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Logout now tells the server to revoke the refresh token, so the session is
   * genuinely dead rather than just forgotten by this browser. The local state
   * is cleared regardless of whether that call succeeds — a network failure
   * shouldn't leave someone apparently still logged in.
   */
  const logout = useCallback(async () => {
    const refreshToken = localStorage.getItem("refreshToken");
    try {
      if (refreshToken) await api.post("/auth/logout", { refreshToken });
    } catch {
      // Ignored on purpose; see above.
    } finally {
      localStorage.removeItem("accessToken");
      localStorage.removeItem("refreshToken");
      localStorage.removeItem("user");
      setUser(null);
    }
  }, []);

  /** Merges partial updates (e.g. after enabling 2FA) into the cached user. */
  const updateUser = useCallback((patch) => {
    setUser((prev) => {
      const next = { ...prev, ...patch };
      localStorage.setItem("user", JSON.stringify(next));
      return next;
    });
  }, []);

  const refreshUser = useCallback(async () => {
    const { data } = await api.get("/auth/me");
    setUser(data);
    localStorage.setItem("user", JSON.stringify(data));
    return data;
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, login, register, logout, updateUser, refreshUser, loading }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
