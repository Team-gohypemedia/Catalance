// Round 4 (D): make a project from admin (Admin → Projects → New project).
// POST /api/admin/projects { clientId, serviceId, expertId, price, isInternal, title?, description?, managerId? }
// Internal project: no payment steps, starts at once with the AI project manager, left out of revenue.
// Client project: waits for the client's first payment (the normal payment plan of the service).
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Loader2, Search } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";

const NO_MANAGER = "__auto__";

const useDebounced = (value, delay = 300) => {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
};

const PickList = ({ loading, items, selectedId, onSelect, empty, render }) => (
  <div className="max-h-40 space-y-1 overflow-y-auto pr-1" role="listbox">
    {loading && !items.length ? (
      <div className="flex items-center justify-center py-4 text-xs text-muted-foreground">
        <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> Loading
      </div>
    ) : !items.length ? (
      <p className="py-4 text-center text-xs text-muted-foreground">{empty}</p>
    ) : (
      items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="option"
          aria-selected={item.id === selectedId}
          onClick={() => onSelect(item)}
          className={`w-full rounded-md border p-2 text-left text-sm transition ${item.id === selectedId ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/40"}`}
        >
          {render(item)}
        </button>
      ))
    )}
  </div>
);

const cleanEmail = (email) => (email && !String(email).endsWith("@phone.catalance.local") ? email : "");

const AdminNewProjectDialog = ({ open, onOpenChange, onCreated }) => {
  const { authFetch } = useAuth();
  const navigate = useNavigate();
  const [clientSearch, setClientSearch] = useState("");
  const [expertSearch, setExpertSearch] = useState("");
  const [clients, setClients] = useState([]);
  const [experts, setExperts] = useState([]);
  const [services, setServices] = useState([]);
  const [managers, setManagers] = useState([]);
  const [loadingClients, setLoadingClients] = useState(false);
  const [loadingExperts, setLoadingExperts] = useState(false);
  const [client, setClient] = useState(null);
  const [expert, setExpert] = useState(null);
  const [serviceId, setServiceId] = useState("");
  const [managerId, setManagerId] = useState(NO_MANAGER);
  const [price, setPrice] = useState("");
  const [isInternal, setIsInternal] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const clientQuery = useDebounced(clientSearch);
  const expertQuery = useDebounced(expertSearch);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const [servicesRes, managersRes] = await Promise.all([
          authFetch("/admin/services"),
          authFetch("/admin/users?role=PROJECT_MANAGER&status=ACTIVE&limit=200"),
        ]);
        const [servicesPayload, managersPayload] = await Promise.all([servicesRes.json().catch(() => null), managersRes.json().catch(() => null)]);
        if (cancelled) return;
        setServices((servicesPayload?.data || []).filter((service) => service.active !== false));
        setManagers(managersPayload?.data?.users || []);
      } catch {
        if (!cancelled) toast.error("Could not load the services and managers.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, authFetch]);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    (async () => {
      setLoadingClients(true);
      try {
        const query = new URLSearchParams({ limit: "10", status: "ACTIVE" });
        if (clientQuery.trim()) query.set("search", clientQuery.trim());
        const res = await authFetch(`/admin/users?${query.toString()}`);
        const payload = await res.json().catch(() => null);
        if (!cancelled) setClients((payload?.data?.users || []).filter((user) => user.role !== "ADMIN"));
      } finally {
        if (!cancelled) setLoadingClients(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, clientQuery, authFetch]);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    (async () => {
      setLoadingExperts(true);
      try {
        const query = expertQuery.trim() ? `?search=${encodeURIComponent(expertQuery.trim())}` : "";
        const res = await authFetch(`/admin/projects/expert-options${query}`);
        const payload = await res.json().catch(() => null);
        if (!cancelled) setExperts(payload?.data?.experts || []);
      } finally {
        if (!cancelled) setLoadingExperts(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, expertQuery, authFetch]);

  const priceNumber = Math.round(Number(String(price).replace(/,/g, "")));
  const ready = client && expert && serviceId && Number.isFinite(priceNumber) && priceNumber >= 1;

  const reset = () => {
    setClient(null);
    setExpert(null);
    setServiceId("");
    setManagerId(NO_MANAGER);
    setPrice("");
    setIsInternal(false);
    setTitle("");
    setDescription("");
    setClientSearch("");
    setExpertSearch("");
  };

  const close = () => {
    if (saving) return;
    reset();
    onOpenChange?.(false);
  };

  const submit = async () => {
    if (!ready || saving) return;
    setSaving(true);
    try {
      const res = await authFetch("/admin/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: client.id,
          serviceId,
          expertId: expert.id,
          price: priceNumber,
          isInternal,
          ...(title.trim() ? { title: title.trim() } : {}),
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(managerId !== NO_MANAGER ? { managerId } : {}),
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "The project could not be made.");
      const data = payload?.data || {};
      toast.success(isInternal ? "Internal project made and started." : "Project made. It starts when the client pays.");
      if (isInternal && data.ai && data.ai.started === false) {
        toast.info(data.ai.reason === "ai_pm_off" ? "The AI project manager is off, so it was not started." : "The AI project manager did not start. Start it from the project page.");
      }
      reset();
      onOpenChange?.(false);
      onCreated?.(data);
      if (data.project?.id) navigate(`/admin/projects/${data.project.id}`);
    } catch (error) {
      toast.error(error?.message || "The project could not be made.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange?.(true) : close())}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>Make a project for a client with an expert already chosen. The proposal is accepted at once.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Client</Label>
            {client ? (
              <div className="flex items-center justify-between rounded-md border p-2 text-sm">
                <span>
                  <span className="font-medium">{client.fullName}</span>
                  {cleanEmail(client.email) ? <span className="ml-2 text-xs text-muted-foreground">{cleanEmail(client.email)}</span> : null}
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setClient(null)}>
                  Change
                </Button>
              </div>
            ) : (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input value={clientSearch} onChange={(event) => setClientSearch(event.target.value)} placeholder="Search by name, email or phone" className="pl-8" />
                </div>
                <PickList
                  loading={loadingClients}
                  items={clients}
                  selectedId={client?.id}
                  onSelect={setClient}
                  empty="No account found."
                  render={(user) => (
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        {user.fullName}
                        {cleanEmail(user.email) ? <span className="ml-2 text-xs text-muted-foreground">{cleanEmail(user.email)}</span> : null}
                      </span>
                      <Badge variant="outline" className="text-[10px]">
                        {String(user.role || "").replace("_", " ")}
                      </Badge>
                    </span>
                  )}
                />
              </>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Service</Label>
              <Select value={serviceId} onValueChange={setServiceId}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose a service" />
                </SelectTrigger>
                <SelectContent>
                  {services.map((service) => (
                    <SelectItem key={service.slug || service.id} value={service.slug || service.id}>
                      {service.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-project-price">Price (₹, before GST)</Label>
              <Input id="new-project-price" inputMode="numeric" value={price} onChange={(event) => setPrice(event.target.value.replace(/[^\d,]/g, ""))} placeholder="25,000" />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Expert</Label>
            {expert ? (
              <div className="flex items-center justify-between rounded-md border p-2 text-sm">
                <span className="flex items-center gap-2">
                  <span className="font-medium">{expert.fullName}</span>
                  {expert.isTeam ? <Badge variant="secondary" className="text-[10px]">Team</Badge> : null}
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setExpert(null)}>
                  Change
                </Button>
              </div>
            ) : (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input value={expertSearch} onChange={(event) => setExpertSearch(event.target.value)} placeholder="Team members first, then approved experts" className="pl-8" />
                </div>
                <PickList
                  loading={loadingExperts}
                  items={experts}
                  selectedId={expert?.id}
                  onSelect={setExpert}
                  empty="No approved expert or team member found."
                  render={(item) => (
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        {item.fullName}
                        {cleanEmail(item.email) ? <span className="ml-2 text-xs text-muted-foreground">{cleanEmail(item.email)}</span> : null}
                      </span>
                      {item.isTeam ? <Badge variant="secondary" className="text-[10px]">Team</Badge> : null}
                    </span>
                  )}
                />
              </>
            )}
          </div>

          <div className="space-y-1.5">
            <Label>Project manager</Label>
            <Select value={managerId} onValueChange={setManagerId}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_MANAGER}>Choose automatically</SelectItem>
                {managers.map((manager) => (
                  <SelectItem key={manager.id} value={manager.id}>
                    {manager.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-project-title">Title (optional)</Label>
            <Input id="new-project-title" maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Service for client name" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-project-description">What is to be done (optional)</Label>
            <Textarea id="new-project-description" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
          </div>

          <label className="flex items-start justify-between gap-3 rounded-md border p-3">
            <span className="text-sm">
              <span className="font-medium">Internal project</span>
              <span className="block text-xs text-muted-foreground">
                No payment steps: it starts now with the AI project manager and is left out of revenue. Off: the client pays the first part on the project page to start.
              </span>
            </span>
            <Switch checked={isInternal} onCheckedChange={setIsInternal} />
          </label>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={saving}>
            Back
          </Button>
          <Button type="button" onClick={submit} disabled={!ready || saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Make project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AdminNewProjectDialog;
