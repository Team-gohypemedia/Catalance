// round 8 (W2): Admin → Blogs and SEO → Page titles. Each public page's browser title and description,
// with Save, History, Restore and reset to default. API: GET/PUT /admin/page-seo, POST /admin/page-seo/restore.
import React, { useCallback, useEffect, useState } from "react";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";
import { DESCRIPTION_LIMIT, SEO_PAGES, TITLE_LIMIT } from "@/shared/lib/page-seo";
import { setPageSeoOverrides } from "@/shared/lib/page-seo-store";

const API = "/admin/page-seo";
const PAGES = SEO_PAGES.filter((page) => !page.hidden);

const Count = ({ value, limit }) => (
  <span className={`text-[11px] ${value.length > limit ? "text-destructive" : "text-muted-foreground"}`}>
    {value.length} / {limit}
  </span>
);

const AdminPageSeo = () => {
  const { authFetch } = useAuth();
  const [state, setState] = useState(null);
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const call = useCallback(async (path, options) => {
    const response = await authFetch(path, options);
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.message || "Could not load or save the page titles.");
    return body.data;
  }, [authFetch]);

  const apply = useCallback((data) => {
    setState(data);
    setDraft(data.pages || {});
    setPageSeoOverrides(data.pages);
  }, []);

  // Once: authFetch is a new function on every render of the provider.
  const [firstLoad] = useState(() => () => call(API).then(apply).catch((failure) => setError(failure.message)));
  useEffect(() => {
    firstLoad();
  }, [firstLoad]);

  const run = async (question, request, done) => {
    if (!window.confirm(question)) return;
    setSaving(true);
    try {
      apply(await request());
      toast.success(done);
    } catch (failure) {
      toast.error(failure.message);
    } finally {
      setSaving(false);
    }
  };

  const save = () =>
    run(
      "Save the page titles? The current ones are kept in History.",
      () => call(API, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pages: draft }) }),
      "Page titles saved",
    );

  const restore = (version) =>
    run(
      "Restore this copy? The current titles are kept in History first.",
      () => call(`${API}/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId: version.id }) }),
      "Page titles restored",
    );

  const change = (key, field, value) => setDraft((current) => ({ ...current, [key]: { ...current[key], [field]: value } }));
  const reset = (key) => setDraft(({ [key]: _removed, ...rest }) => rest);

  if (error) return <p className="py-10 text-center text-sm text-destructive">{error}</p>;
  if (!state) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-primary" />
        Loading page titles...
      </div>
    );
  }

  const history = Array.isArray(state.history) ? state.history : [];

  return (
    <div className="space-y-6">
      <Card className="rounded-3xl border-border bg-card shadow-sm">
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-xl font-bold">Page titles</CardTitle>
            <CardDescription className="text-xs">
              The browser title and search description of each public page. In a template, {"{name}"} becomes the name of the
              service, category or article. Changes show on the website right after saving. Search results get them after the next website build.
            </CardDescription>
          </div>
          <Button size="sm" className="rounded-full text-xs font-semibold" disabled={saving} onClick={save}>
            {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
            Save
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {PAGES.map((page) => {
            const title = draft[page.key]?.title ?? page.title;
            const description = draft[page.key]?.description ?? page.description;
            return (
              <div key={page.key} className="space-y-3 rounded-2xl border border-border bg-muted/20 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-foreground">
                    {page.label} <span className="font-mono text-xs font-normal text-muted-foreground">{page.path.replace(":name", "name").replace(":id", "id")}</span>
                  </p>
                  <Button variant="outline" size="sm" className="h-8 rounded-full text-xs" disabled={!draft[page.key] || saving} onClick={() => reset(page.key)}>
                    <RotateCcw className="mr-1 h-3.5 w-3.5" />
                    Reset to default
                  </Button>
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between">
                    <Label htmlFor={`seo-title-${page.key}`} className="text-xs">Title</Label>
                    <Count value={title} limit={TITLE_LIMIT} />
                  </div>
                  <Input id={`seo-title-${page.key}`} value={title} maxLength={120} onChange={(event) => change(page.key, "title", event.target.value)} />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between">
                    <Label htmlFor={`seo-description-${page.key}`} className="text-xs">Description</Label>
                    <Count value={description} limit={DESCRIPTION_LIMIT} />
                  </div>
                  <Textarea id={`seo-description-${page.key}`} rows={2} value={description} maxLength={320} onChange={(event) => change(page.key, "description", event.target.value)} />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card className="rounded-3xl border-border bg-card shadow-sm">
        <CardHeader>
          <CardTitle className="text-base font-bold">History</CardTitle>
          <CardDescription className="text-xs">A copy is kept before every save and restore (newest first).</CardDescription>
        </CardHeader>
        <CardContent>
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No copies yet.</p>
          ) : (
            <ul className="max-h-72 divide-y divide-border/60 overflow-y-auto">
              {history.map((version) => (
                <li key={version.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                  <span>{new Date(version.createdAt).toLocaleString("en-IN")}</span>
                  <Button variant="outline" size="sm" className="rounded-lg" disabled={saving} onClick={() => restore(version)}>
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default AdminPageSeo;
