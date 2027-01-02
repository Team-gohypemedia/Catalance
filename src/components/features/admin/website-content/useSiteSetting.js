// One website setting of Admin → Website content (round 8, W1): load, save with a note, restore a copy.
// API: GET/PUT /admin/site-content/settings/:name, POST /admin/site-content/settings/:name/restore
// (backend/src/routes/site-content.routes.js). name = business | switches | legal-<page>.
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/shared/context/AuthContext";

export const useSiteSetting = (name) => {
  const { authFetch } = useAuth();
  const [state, setState] = useState(null); // { value, defaults, limits, isDefault, updatedAt, history }
  const [loading, setLoading] = useState(true);
  const [errors, setErrors] = useState([]);

  const call = useCallback(
    async (path, options = {}) => {
      const response = await authFetch(path, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
      const json = await response.json().catch(() => null);
      if (!response.ok) {
        const error = new Error(json?.message || "Could not load or save this setting.");
        error.errors = Array.isArray(json?.errors) ? json.errors : [];
        throw error;
      }
      return json?.data || null;
    },
    [authFetch],
  );

  const base = `/admin/site-content/settings/${name}`;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setState(await call(base));
      setErrors([]);
    } catch (error) {
      setState(null);
      setErrors(error?.errors || []);
      throw error;
    } finally {
      setLoading(false);
    }
  }, [base, call]);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  const save = useCallback(
    async (value, note = "") => {
      try {
        const next = await call(base, { method: "PUT", body: JSON.stringify({ value, note }) });
        setState(next);
        setErrors([]);
        return next;
      } catch (error) {
        setErrors(error?.errors || []);
        throw error;
      }
    },
    [base, call],
  );

  const restore = useCallback(
    async (versionId) => {
      const next = await call(`${base}/restore`, { method: "POST", body: JSON.stringify({ versionId }) });
      setState(next);
      setErrors([]);
      return next;
    },
    [base, call],
  );

  const errorFor = useCallback((field) => errors.find((entry) => entry.field === field)?.message || "", [errors]);

  return { state, loading, errors, errorFor, load, save, restore };
};

export default useSiteSetting;
