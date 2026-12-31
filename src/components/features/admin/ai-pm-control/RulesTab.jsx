import { useMemo, useState } from "react";
import { BellRing, BrainCircuit, CalendarClock, Lock, MessagesSquare, RotateCcw, Siren, SlidersHorizontal, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { changedSettingFields, errorTab, resolveSettings, sameValue, settingDefault, settingValue, settingsProblems, withSetting } from "./control-utils";
import { Callout, EmptyState, SectionHeading } from "./parts";
import DayTimeline from "./DayTimeline";
import SettingControl from "./SettingControl";
import AlertContactsTools from "./AlertContactsTools"; // WS-A

const GROUP_ICONS = { schedule: CalendarClock, messages: MessagesSquare, ai: BrainCircuit, escalations: Siren, who: UserCheck, alerts: BellRing };

export default function RulesTab({ settings, liveSettings, setContent, ctx, errors }) {
  const { fields, settingsGroups, defaults } = ctx;
  const [confirmReset, setConfirmReset] = useState(false);

  const resolved = useMemo(() => resolveSettings(settings, fields, defaults), [settings, fields, defaults]);
  const changed = useMemo(() => changedSettingFields(settings, fields, defaults), [settings, fields, defaults]);
  const timeProblems = useMemo(() => settingsProblems(resolved).filter((problem) => /^The times/.test(problem)), [resolved]);
  const otherProblems = useMemo(() => {
    const local = settingsProblems(resolved).filter((problem) => !/^The times/.test(problem));
    const server = errors.filter((error) => errorTab(error, ctx) === "rules" && !/^The times/.test(error));
    return [...new Set([...local, ...server])];
  }, [resolved, errors, ctx]);

  const groups = useMemo(() => {
    const known = settingsGroups.length ? settingsGroups : [{ id: "all", title: "Rules", description: "" }];
    const list = known.map((group) => ({ ...group, fields: fields.filter((field) => (settingsGroups.length ? field.group === group.id : true)) }));
    const orphans = settingsGroups.length ? fields.filter((field) => !settingsGroups.some((group) => group.id === field.group)) : [];
    if (orphans.length) list.push({ id: "other", title: "Other rules", description: "", fields: orphans });
    return list.filter((group) => group.fields.length);
  }, [fields, settingsGroups]);

  if (!fields.length) {
    return (
      <EmptyState icon={SlidersHorizontal} title="The rules did not load">
        The server may need the latest backend update.
      </EmptyState>
    );
  }

  const set = (field, value) => setContent((existing) => ({ ...existing, settings: withSetting(existing.settings, field, value, defaults) }));
  const reset = (field) => set(field, settingDefault(field, defaults));

  return (
    <div className="space-y-6">
      <SectionHeading
        icon={SlidersHorizontal}
        title="Rules"
        description="Timings and limits the AI PM works with. Only the rules you change are stored; the rest follow the built-in values."
        actions={
          changed.length ? (
            <Button variant="outline" size="sm" className="rounded-full" onClick={() => setConfirmReset(true)}>
              <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Reset all ({changed.length})
            </Button>
          ) : null
        }
      />

      {otherProblems.length ? (
        <Callout tone="danger" title="Fix these rules before saving">
          <ul className="list-disc space-y-0.5 pl-5">
            {otherProblems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </Callout>
      ) : null}

      {groups.map((group) => {
        const Icon = GROUP_ICONS[group.id] || SlidersHorizontal;
        const changedHere = group.fields.filter((field) => changed.includes(field)).length;
        return (
          <Card key={group.id} className="rounded-3xl border-border/60 shadow-xs">
            <CardHeader className="pb-3">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                {group.title}
                {changedHere ? <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">{changedHere} changed</span> : null}
              </CardTitle>
              {group.description ? <CardDescription>{group.description}</CardDescription> : null}
            </CardHeader>
            <CardContent className="space-y-4">
              {group.id === "schedule" && ["workStartHour", "workEndHour", "dailyRunHour", "followupHour"].every((key) => typeof resolved[key] === "number") ? (
                <DayTimeline settings={resolved} problems={timeProblems} />
              ) : null}
              <div className="divide-y">
                {group.fields.map((field) => {
                  const value = settingValue(settings, field, defaults);
                  return (
                    <SettingControl
                      key={field.key}
                      field={field}
                      value={value}
                      defaultValue={settingDefault(field, defaults)}
                      changed={changed.includes(field)}
                      unpublished={!sameValue(value, settingValue(liveSettings, field, defaults))}
                      onChange={(next) => set(field, next)}
                      onReset={() => reset(field)}
                    />
                  );
                })}
              </div>
              {group.id === "alerts" ? <AlertContactsTools settings={resolved} /> : null}
            </CardContent>
          </Card>
        );
      })}

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Not settings, on purpose: working days (Monday to Saturday), the time zone and messages to the Catalance team. At each payment point the AI
        sends the client the payment link with fixed texts (Messages) and never discusses discounts, price changes or refunds. A client&apos;s approval
        completes a part unless &quot;Project manager confirms each approval&quot; is on.
      </p>

      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset all rules to the built-in values?</AlertDialogTitle>
            <AlertDialogDescription>
              {changed.length === 1 ? "1 rule goes" : `${changed.length} rules go`} back to the built-in value in your draft. Nothing changes for real
              projects until you publish.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setContent((existing) => ({ ...existing, settings: {} }));
                setConfirmReset(false);
              }}
            >
              Reset all
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
