import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { DEFAULT_LIMITS, TRAINING_API, comparableContent, isMap, localProblems, normalizeContent } from "./control-utils";

// State and server calls for Admin → AI PM Control: load, autosave of the draft (PUT /draft about
// 1.2 s after the last edit, with expectedUpdatedAt), the server check (POST /check), publish, roll
// back, discard. The editor keeps the content in its own shape; nothing goes live before publish.

const AUTOSAVE_MS = 1200;
const RETRY_MS = 8000;
const CHECK_MS = 800;

const list = (value) => (Array.isArray(value) ? value : []);

export const buildContext = (data) => ({
  catalog: list(data?.catalog),
  groups: list(data?.groups),
  fields: list(data?.settingsFields),
  settingsGroups: list(data?.settingsGroups),
  defaults: isMap(data?.settingsDefaults) ? data.settingsDefaults : {},
  limits: { ...DEFAULT_LIMITS, ...(isMap(data?.limits) ? data.limits : {}) },
  services: list(data?.services),
  samples: isMap(data?.samples) ? data.samples : {},
});

/**
 * reviewed: what only the browser knows for the checklist ({ messages, rules, lab }: tabs the admin
 * looked at), sent with POST /check.
 */
export function useAiPmTraining(authFetch, { reviewed = null } = {}) {
  const api = useCallback(
    async (path, { method = "GET", body, signal, quiet = false } = {}) => {
      const res = await authFetch(`${TRAINING_API}${path}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
        suppressAbortLog: true,
        suppressToast: quiet,
      });
      let json = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      if (!res.ok) {
        const error = new Error(json?.message || `Request failed (${res.status})`);
        error.status = res.status;
        error.code = json?.code || null;
        error.errors = list(json?.errors);
        throw error;
      }
      return json?.data;
    },
    [authFetch],
  );

  // ---------------------------------------------------------------- state
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [available, setAvailable] = useState(true);
  const [content, setContent] = useState(() => normalizeContent(null));
  const [savedKey, setSavedKey] = useState(null);
  const [draftMeta, setDraftMeta] = useState(null); // { updatedAt, createdByName } of the saved draft
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null); // { message, errors, key, network }
  const [conflict, setConflict] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const [check, setCheck] = useState(null); // { key, errors, warnings, stats, checklist }
  const [checkFailed, setCheckFailed] = useState(false);
  const [autosaveTick, setAutosaveTick] = useState(0); // re-arms autosave after a publish or roll back

  const ctx = useMemo(() => buildContext(data), [data]);
  const currentKey = useMemo(() => comparableContent(content, ctx), [content, ctx]);
  const liveContent = useMemo(() => normalizeContent(data?.live?.content), [data]);
  const liveKey = useMemo(() => comparableContent(liveContent, ctx), [liveContent, ctx]);
  const problems = useMemo(() => localProblems(content, ctx), [content, ctx]);
  const dirty = savedKey !== null && currentKey !== savedKey;
  const matchesLive = currentKey === liveKey;
  // The server check of exactly this content found problems (the safety check is server only).
  const checkBlocks = Boolean(check && !checkFailed && check.key === currentKey && check.errors.length);
  const blocked = problems.length > 0 || checkBlocks;

  const contentRef = useRef(content);
  const ctxRef = useRef(ctx);
  const draftMetaRef = useRef(draftMeta);
  const availableRef = useRef(available);
  const savingRef = useRef(false);
  const pausedRef = useRef(false); // no autosave while publishing or rolling back
  const checkedOnce = useRef(false);
  const reviewedRef = useRef(reviewed);
  useEffect(() => {
    reviewedRef.current = reviewed;
  }, [reviewed]);
  useEffect(() => {
    contentRef.current = content;
  }, [content]);
  useEffect(() => {
    ctxRef.current = ctx;
  }, [ctx]);
  useEffect(() => {
    draftMetaRef.current = draftMeta;
  }, [draftMeta]);
  useEffect(() => {
    availableRef.current = available;
  }, [available]);

  // ---------------------------------------------------------------- load
  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) setLoading(true);
      setLoadError("");
      try {
        const next = await api("");
        const nextCtx = buildContext(next);
        const start = normalizeContent(next?.draft?.content || next?.live?.content || null);
        contentRef.current = start;
        ctxRef.current = nextCtx;
        setData(next || {});
        setAvailable(next?.available !== false);
        setContent(start);
        setSavedKey(comparableContent(start, nextCtx));
        setDraftMeta(next?.draft ? { updatedAt: next.draft.updatedAt || null, createdByName: next.draft.createdByName || null } : null);
        setSaveError(null);
        setConflict(false);
        return true;
      } catch (error) {
        setLoadError(error?.message || "Could not load the AI PM training.");
        return false;
      } finally {
        setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // ---------------------------------------------------------------- save
  const saveNow = useCallback(
    async ({ content: explicit = null, overwrite = false } = {}) => {
      if (!availableRef.current || savingRef.current || (pausedRef.current && !explicit)) return false;
      const snapshot = explicit || contentRef.current;
      const key = comparableContent(snapshot, ctxRef.current);
      savingRef.current = true;
      setSaving(true);
      try {
        const result = await api("/draft", {
          method: "PUT",
          body: { content: snapshot, expectedUpdatedAt: overwrite ? null : draftMetaRef.current?.updatedAt || null },
          quiet: true,
        });
        const draft = result?.draft || null;
        const meta = draft ? { updatedAt: draft.updatedAt || null, createdByName: draft.createdByName || null } : null;
        draftMetaRef.current = meta;
        setDraftMeta(meta);
        setSavedKey(key);
        setSaveError(null);
        setConflict(false);
        setLastSavedAt(Date.now());
        return true;
      } catch (error) {
        if (error?.status === 409 || error?.code === "DRAFT_CONFLICT") {
          setConflict(true);
        } else if (error?.status === 503 || error?.code === "TRAINING_UNAVAILABLE") {
          availableRef.current = false;
          setAvailable(false);
          toast.error("Saving is not set up on this server yet. Your edits stay in this tab.");
        } else {
          setSaveError({ message: error?.message || "Could not save the draft.", errors: list(error?.errors), key, network: !error?.status });
        }
        return false;
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [api],
  );

  // Autosave: shortly after the last edit, when nothing local stops it.
  useEffect(() => {
    if (!data || !available || !dirty || saving || conflict || blocked) return undefined;
    if (saveError && !saveError.network && saveError.key === currentKey) return undefined;
    const timer = window.setTimeout(() => void saveNow(), saveError?.network ? RETRY_MS : AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [data, available, dirty, saving, conflict, blocked, saveError, currentKey, saveNow, autosaveTick]);

  // ---------------------------------------------------------------- server check
  useEffect(() => {
    if (!data) return undefined;
    const controller = new AbortController();
    const key = currentKey;
    const timer = window.setTimeout(
      async () => {
        try {
          const result = await api("/check", { method: "POST", body: { content: contentRef.current, reviewed: reviewedRef.current || undefined }, signal: controller.signal, quiet: true });
          if (controller.signal.aborted) return;
          setCheck({
            key,
            errors: list(result?.errors),
            warnings: list(result?.warnings),
            stats: result?.stats || null,
            checklist: Array.isArray(result?.checklist) ? result.checklist : null,
          });
          setCheckFailed(false);
        } catch (error) {
          if (error?.name === "AbortError" || controller.signal.aborted) return;
          setCheckFailed(true);
        }
      },
      checkedOnce.current ? CHECK_MS : 0,
    );
    checkedOnce.current = true;
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [api, currentKey, data]);

  // ---------------------------------------------------------------- actions
  const publish = useCallback(
    async (note) => {
      pausedRef.current = true;
      try {
        const result = await api("/publish", { method: "POST", body: { content: contentRef.current, note: note || null } });
        await load({ silent: true });
        return result?.live || null;
      } finally {
        pausedRef.current = false;
        setAutosaveTick((tick) => tick + 1);
      }
    },
    [api, load],
  );

  const rollback = useCallback(
    async (version) => {
      pausedRef.current = true;
      try {
        const result = await api("/rollback", { method: "POST", body: { version } });
        await load({ silent: true });
        return result?.live || null;
      } finally {
        pausedRef.current = false;
        setAutosaveTick((tick) => tick + 1);
      }
    },
    [api, load],
  );

  const getVersion = useCallback(async (version) => (await api(`/versions/${encodeURIComponent(version)}`))?.version || null, [api]);

  const teach = useCallback((request) => api("/teach", { method: "POST", body: { request, content: contentRef.current } }), [api]);

  const addStarter = useCallback(() => api("/starter", { method: "POST", body: { content: contentRef.current } }), [api]);

  /** Throws the draft away and puts the live version back in the editor. */
  const discard = useCallback(async () => {
    const next = normalizeContent(data?.live?.content);
    if (availableRef.current) {
      try {
        await api("/draft", { method: "DELETE", quiet: true });
      } catch (error) {
        if (error?.status === 503 || error?.code === "TRAINING_UNAVAILABLE") {
          availableRef.current = false;
          setAvailable(false);
        } else {
          toast.error(error?.message || "Could not discard the draft.");
          return false;
        }
      }
    }
    contentRef.current = next;
    draftMetaRef.current = null;
    setContent(next);
    setDraftMeta(null);
    setSaveError(null);
    setConflict(false);
    setSavedKey(comparableContent(next, ctxRef.current));
    return true;
  }, [api, data]);

  const update = useCallback((patch) => setContent((existing) => ({ ...existing, ...(typeof patch === "function" ? patch(existing) : patch) })), []);

  // ---------------------------------------------------------------- derived
  // Local problems show at once; the server check adds what only it finds and lags a moment behind.
  const errors = useMemo(() => {
    const fromCheck = check && !checkFailed ? check.errors : [];
    const fromSave = saveError && saveError.key === currentKey ? saveError.errors : [];
    const seen = new Set();
    const result = [];
    for (const text of [...problems.map((problem) => problem.text), ...fromCheck, ...fromSave]) {
      const key = String(text).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(text);
    }
    return result;
  }, [check, checkFailed, problems, saveError, currentKey]);

  const saveStatus = !available
    ? "unavailable"
    : conflict
      ? "conflict"
      : saving
        ? "saving"
        : saveError && (saveError.network || saveError.key === currentKey)
          ? "error"
          : dirty
            ? blocked
              ? "blocked"
              : "pending"
            : "saved";

  return {
    api,
    data,
    ctx,
    loading,
    loadError,
    available,
    content,
    setContent,
    update,
    dirty,
    matchesLive,
    liveContent,
    draftMeta,
    lastSavedAt,
    saving,
    saveStatus,
    saveError,
    conflict,
    problems,
    blocked,
    errors,
    warnings: check?.warnings || [],
    checklist: check?.checklist || null,
    checking: Boolean(data) && (!check || check.key !== currentKey) && !checkFailed,
    load,
    saveNow,
    publish,
    rollback,
    getVersion,
    teach,
    addStarter,
    discard,
  };
}
