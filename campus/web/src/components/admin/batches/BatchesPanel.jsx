/**
 * Course batches (dated intakes with seats) for the admin course editor.
 * Changes save straight to the API (not part of the course draft):
 *   GET/POST /api/admin/courses/:id/batches · PUT/DELETE /api/admin/batches/:id · GET /api/admin/batches/:id/students
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Ban, CalendarDays, CalendarPlus, Download, Lock, LockOpen, MoreHorizontal, Pencil, Trash2, Users } from "lucide-react";
import { api } from "@/lib/api/client";
import { cn, formatDate, formatINR, formatNumber } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Skeleton } from "@/components/ui/primitives";
import { Dialog, DialogContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/overlays";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { ConfirmDialog, Drawer, Panel, Status } from "@/components/admin/kit";
import { saveCsv, toCsv } from "@/components/admin/csv-download";
import { BATCH_STATUS, EDITABLE_BATCH_STATUSES, batchDisplayStatus, fromDateInput, seatsLeftOf, slugPart, toDateInput } from "./meta";

const DAY = { day: "numeric", month: "short", year: "numeric" };

export function BatchStatus({ batch }) {
  const s = BATCH_STATUS[batchDisplayStatus(batch)] || BATCH_STATUS.OPEN;
  return <Status tone={s.tone}>{s.label}</Status>;
}

/** "12 / 30" with a hairline bar. */
export function SeatsMeter({ taken = 0, seats = 0, className }) {
  const pct = seats ? Math.min(100, Math.round((taken / seats) * 100)) : 0;
  return (
    <div className={cn("min-w-20", className)}>
      <p className="text-sm text-fg tabular-nums">
        {formatNumber(taken)} <span className="text-subtle">/ {formatNumber(seats)}</span>
      </p>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
        <div className={cn("h-full rounded-full", pct >= 100 ? "bg-warning" : "bg-primary")} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/* ── create / edit ── */
function BatchDialog({ courseId, batch, open, onOpenChange }) {
  const qc = useQueryClient();
  const editing = Boolean(batch?.id);
  const [form, setForm] = useState(() => ({
    name: batch?.name || "",
    startDate: toDateInput(batch?.startDate),
    endDate: toDateInput(batch?.endDate),
    seats: batch?.seats ? String(batch.seats) : "30",
    status: batch?.status || "OPEN",
  }));
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState("");
  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setServerError("");
  };

  const taken = batch?.seatsTaken || 0;
  const seatsNum = Number(form.seats);
  const errors = {
    name: form.name.trim().length < 2 ? "Give the batch a name, e.g. January 2027." : null,
    startDate: !form.startDate ? "Pick a start date." : null,
    endDate: form.endDate && form.startDate && form.endDate < form.startDate ? "Must be on or after the start date." : null,
    seats: !Number.isInteger(seatsNum) || seatsNum < 1 ? "Enter a whole number of seats (1 or more)." : seatsNum < taken ? `${taken} seats are already paid for. Seats can't go below that.` : null,
  };
  const invalid = Object.values(errors).some(Boolean);
  const show = (k) => (touched ? errors[k] : null);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name.trim(),
        startDate: fromDateInput(form.startDate),
        endDate: form.endDate ? fromDateInput(form.endDate, true) : null,
        seats: seatsNum,
        status: form.status,
      };
      return editing ? api.put(`/api/admin/batches/${batch.id}`, body) : api.post(`/api/admin/courses/${courseId}/batches`, body);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "batches", courseId] });
      qc.invalidateQueries({ queryKey: ["admin", "upcoming-batches"] });
      qc.invalidateQueries({ queryKey: ["course", courseId] });
      toast.success(editing ? "Batch updated" : "Batch created. Students can pick it now.");
      onOpenChange(false);
    },
    onError: (e) => {
      // 409 / 400 messages come from the API (e.g. seats below seats taken) — show them in the form
      setServerError(e.message);
      toast.error(e.message);
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={editing ? "Edit batch" : "New batch"} description="A dated intake with a fixed number of seats. A batch is full when paid seats reach the limit." size="sm">
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (!invalid) save.mutate();
          }}
        >
          <Field label="Batch name" htmlFor="batch-name" error={show("name")}>
            <Input id="batch-name" value={form.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} placeholder="January 2027" autoFocus />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Starts" htmlFor="batch-start" error={show("startDate")}>
              <Input id="batch-start" type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} />
            </Field>
            <Field label="Ends (optional)" htmlFor="batch-end" error={show("endDate")}>
              <Input id="batch-end" type="date" min={form.startDate || undefined} value={form.endDate} onChange={(e) => set({ endDate: e.target.value })} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Seats" htmlFor="batch-seats" hint={editing ? `${taken} taken` : undefined} error={show("seats")}>
              <Input id="batch-seats" inputMode="numeric" value={form.seats} onChange={(e) => set({ seats: e.target.value.replace(/[^\d]/g, "") })} />
            </Field>
            <Field label="Status" htmlFor="batch-status">
              <Select id="batch-status" value={form.status} onChange={(e) => set({ status: e.target.value })}>
                {EDITABLE_BATCH_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {serverError && (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {serverError}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending} disabled={touched && invalid}>
              {editing ? "Save batch" : "Create batch"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ── roster ── */
function RosterDrawer({ batch, courseTitle, open, onOpenChange }) {
  const roster = useQuery({
    queryKey: ["admin", "batch-roster", batch?.id],
    queryFn: () => api.get(`/api/admin/batches/${batch.id}/students`),
    enabled: Boolean(open && batch?.id),
  });
  const rows = roster.data || [];

  const exportCsv = () => {
    const csv = toCsv([
      ["Name", "Email", "Username", "Receipt", "Amount (INR)", "Paid at", "Enrolled at", "Course", "Batch"],
      ...rows.map((r) => [
        r.user?.name,
        r.user?.email,
        r.user?.username,
        r.order?.receiptNo,
        r.order?.totalINR,
        r.order?.paidAt ? new Date(r.order.paidAt).toISOString() : "",
        r.enrolledAt ? new Date(r.enrolledAt).toISOString() : "",
        courseTitle,
        batch?.name,
      ]),
    ]);
    saveCsv(csv, `campus-roster-${slugPart(courseTitle)}-${slugPart(batch?.name)}.csv`);
  };

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={batch ? `${batch.name} · students` : "Students"}
      description={batch ? `${courseTitle} · starts ${formatDate(batch.startDate, DAY)} · ${batch.seatsTaken || 0} of ${batch.seats} seats taken` : undefined}
      footer={
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted">{roster.data ? `${rows.length} paid ${rows.length === 1 ? "student" : "students"}` : ""}</p>
          <Button size="sm" variant="outline" leftIcon={Download} disabled={!rows.length} onClick={exportCsv}>
            Export CSV
          </Button>
        </div>
      }
    >
      {roster.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-12 rounded-xl" />
          ))}
        </div>
      ) : roster.error ? (
        <ErrorState error={roster.error} onRetry={roster.refetch} />
      ) : !rows.length ? (
        <EmptyState icon={Users} title="No students yet" description="Students appear here as soon as they pay for this batch." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[560px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th scope="col" className="h-9 px-3 font-medium first:pl-4">Student</th>
                <th scope="col" className="h-9 px-3 font-medium">Receipt</th>
                <th scope="col" className="h-9 px-3 text-right font-medium">Amount</th>
                <th scope="col" className="h-9 px-3 pr-4 text-right font-medium">Paid</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.order?.id || r.user?.id} className="border-b border-line last:border-0">
                  <td className="px-3 py-2.5 first:pl-4">
                    <p className="font-medium text-fg">{r.user?.name || "Unknown"}</p>
                    <p className="text-xs break-all text-muted">{r.user?.email}</p>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-muted tabular-nums">
                    {r.order?.id ? (
                      <Link to={`/admin/payments?order=${r.order.id}`} className="transition-colors hover:text-primary">
                        {r.order?.receiptNo || "View payment"}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.order?.totalINR != null ? formatINR(r.order.totalINR) : "—"}</td>
                  <td className="px-3 py-2.5 pr-4 text-right whitespace-nowrap text-muted tabular-nums">{r.order?.paidAt ? formatDate(r.order.paidAt, DAY) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Drawer>
  );
}

/* ── row actions ── */
function BatchActions({ batch, onEdit, onRoster, onStatus, onDelete }) {
  const st = batch.status;
  return (
    <div className="flex items-center justify-end gap-1">
      <Button size="sm" variant="ghost" leftIcon={Users} onClick={onRoster}>
        <span className="hidden sm:inline">Students</span>
        <span className="sr-only sm:hidden">View students</span>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          className="flex size-8 cursor-pointer items-center justify-center rounded-lg text-subtle transition-colors hover:bg-surface-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:outline-none"
          aria-label={`Actions for ${batch.name}`}
        >
          <MoreHorizontal className="size-4" strokeWidth={1.75} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onEdit}>
            <Pencil className="size-4 text-muted" /> Edit
          </DropdownMenuItem>
          {st === "OPEN" && (
            <DropdownMenuItem onSelect={() => onStatus("CLOSED")}>
              <Lock className="size-4 text-muted" /> Close to new payments
            </DropdownMenuItem>
          )}
          {st !== "OPEN" && (
            <DropdownMenuItem onSelect={() => onStatus("OPEN")}>
              <LockOpen className="size-4 text-muted" /> Reopen
            </DropdownMenuItem>
          )}
          {st !== "CANCELLED" && (
            <DropdownMenuItem onSelect={() => onStatus("CANCELLED")}>
              <Ban className="size-4 text-muted" /> Cancel batch
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onDelete} className="text-danger">
            <Trash2 className="size-4" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function BatchesPanel({ courseId, courseTitle }) {
  const qc = useQueryClient();
  const batches = useQuery({ queryKey: ["admin", "batches", courseId], queryFn: () => api.get(`/api/admin/courses/${courseId}/batches`) });
  const [dialog, setDialog] = useState(null); // { batch? }
  const [roster, setRoster] = useState(null);
  const [confirm, setConfirm] = useState(null); // { kind: "cancel" | "delete", batch }

  const rows = useMemo(() => [...(batches.data || [])].sort((a, b) => new Date(a.startDate) - new Date(b.startDate)), [batches.data]);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["admin", "batches", courseId] });
    qc.invalidateQueries({ queryKey: ["admin", "upcoming-batches"] });
    qc.invalidateQueries({ queryKey: ["course", courseId] });
  };

  const setStatus = useMutation({
    mutationFn: ({ batch, status }) => api.put(`/api/admin/batches/${batch.id}`, { status }),
    onSuccess: (_, { status }) => {
      refresh();
      setConfirm(null);
      toast.success({ OPEN: "Batch reopened", CLOSED: "Batch closed to new payments", CANCELLED: "Batch cancelled" }[status]);
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (batch) => api.delete(`/api/admin/batches/${batch.id}`),
    onSuccess: () => {
      refresh();
      setConfirm(null);
      toast.success("Batch deleted");
    },
    // 409: the batch has orders — the API says to cancel instead
    onError: (e) => toast.error(e.status === 409 ? `${e.message || "This batch has orders."} Cancel it instead.` : e.message),
  });

  const totals = rows.reduce((t, b) => (b.status === "CANCELLED" ? t : { seats: t.seats + (b.seats || 0), taken: t.taken + (b.seatsTaken || 0) }), { seats: 0, taken: 0 });

  return (
    <Panel
      id="batches"
      className="scroll-mt-24"
      title="Batches"
      description={rows.length ? `${rows.length} ${rows.length === 1 ? "batch" : "batches"} · ${totals.taken} of ${totals.seats} seats taken. Changes here save at once.` : "Dated intakes with seats. Students pick a batch, add it to the cart and pay."}
      action={
        <Button size="sm" variant="outline" leftIcon={CalendarPlus} onClick={() => setDialog({})}>
          New batch
        </Button>
      }
      flush
    >
      {batches.isLoading ? (
        <div className="space-y-2 p-5">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-12 rounded-xl" />
          ))}
        </div>
      ) : batches.error ? (
        <div className="p-5">
          <ErrorState error={batches.error} onRetry={batches.refetch} />
        </div>
      ) : !rows.length ? (
        <div className="p-5">
          <EmptyState
            icon={CalendarDays}
            title="No batches yet"
            description="Add the first intake so students can pick a start date and pay."
            className="border-0 py-8"
            action={
              <Button leftIcon={CalendarPlus} onClick={() => setDialog({})}>
                Add first batch
              </Button>
            }
          />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th scope="col" className="h-10 px-3 pl-5 font-medium">Batch</th>
                <th scope="col" className="h-10 px-3 font-medium">Dates</th>
                <th scope="col" className="h-10 px-3 font-medium">Seats</th>
                <th scope="col" className="h-10 px-3 font-medium">Status</th>
                <th scope="col" className="h-10 px-3 pr-5 text-right font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id} className={cn("border-b border-line last:border-0", b.status === "CANCELLED" && "text-muted")}>
                  <td className="px-3 py-3 pl-5">
                    <p className="font-medium text-fg">{b.name}</p>
                    <p className="text-xs text-subtle">{seatsLeftOf(b)} seats left</p>
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap text-muted tabular-nums">
                    {formatDate(b.startDate, DAY)}
                    {b.endDate ? ` to ${formatDate(b.endDate, DAY)}` : ""}
                  </td>
                  <td className="px-3 py-3">
                    <SeatsMeter taken={b.seatsTaken || 0} seats={b.seats} />
                  </td>
                  <td className="px-3 py-3">
                    <BatchStatus batch={b} />
                  </td>
                  <td className="px-3 py-3 pr-5">
                    <BatchActions
                      batch={b}
                      onEdit={() => setDialog({ batch: b })}
                      onRoster={() => setRoster(b)}
                      onStatus={(status) => (status === "CANCELLED" ? setConfirm({ kind: "cancel", batch: b }) : setStatus.mutate({ batch: b, status }))}
                      onDelete={() => setConfirm({ kind: "delete", batch: b })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dialog && <BatchDialog key={dialog.batch?.id || "new"} courseId={courseId} batch={dialog.batch} open onOpenChange={(o) => !o && setDialog(null)} />}

      <RosterDrawer batch={roster} courseTitle={courseTitle} open={Boolean(roster)} onOpenChange={(o) => !o && setRoster(null)} />

      <ConfirmDialog
        open={confirm?.kind === "cancel"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Cancel ${confirm?.batch?.name || "batch"}?`}
        description={
          confirm?.batch?.seatsTaken
            ? `${confirm.batch.seatsTaken} students have paid for this batch. Cancelling stops new payments; move or refund those students from Course payments.`
            : "Students can no longer pick or pay for it. You can reopen it later."
        }
        confirmLabel="Cancel batch"
        loading={setStatus.isPending}
        onConfirm={() => setStatus.mutate({ batch: confirm.batch, status: "CANCELLED" })}
      />
      <ConfirmDialog
        open={confirm?.kind === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Delete ${confirm?.batch?.name || "batch"}?`}
        description="Only batches with no orders can be deleted. If anyone has checked out for it, cancel it instead."
        confirmLabel="Delete batch"
        loading={remove.isPending}
        onConfirm={() => remove.mutate(confirm.batch)}
      />
    </Panel>
  );
}
