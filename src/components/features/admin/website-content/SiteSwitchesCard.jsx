// Admin → Website content → Pages on or off (round 8, W1): the Marketplace page (on by default, round 8 lead) and
// the Campus page (on). Off = the links leave the menus and the footer, and the page sends visitors on
// (/marketplace → /services, /campus-connect → home). Save, History, Restore (setting "switches").
import { useEffect, useMemo, useState } from "react";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import ToggleRight from "lucide-react/dist/esm/icons/toggle-right";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import SettingSaveBar from "./SettingSaveBar";
import { formatDateTime } from "./format";
import { useSiteSetting } from "./useSiteSetting";

const SWITCHES = [
  {
    name: "marketplacePublic",
    label: "Marketplace page public",
    on: "The Marketplace shows in the top menu and the footer.", // round 8 (lead): the page itself is unchanged
    off: "Hidden from the menus and the footer. /marketplace and its pages go to the services page (/services).",
  },
  {
    name: "campusPublic",
    label: "Campus page public",
    on: "The Campus link shows in the menus and /campus-connect opens Campus.",
    off: "Hidden from the menus and dashboards. Visitors to /campus-connect and the Campus app go to the homepage; admins can still open Campus.",
  },
];

const SiteSwitchesCard = () => {
  const setting = useSiteSetting("switches");
  const { state, loading } = setting;
  const [draft, setDraft] = useState(null);

  useEffect(() => {
    if (state) setDraft({ ...state.value });
  }, [state]);

  const saved = useMemo(() => (state ? JSON.stringify(state.value) : ""), [state]);
  const isChanged = Boolean(draft && state && JSON.stringify(draft) !== saved);

  if (loading && !state) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="size-7 animate-spin text-primary" />
      </div>
    );
  }
  if (!state || !draft) {
    return (
      <Card className="rounded-[24px]">
        <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="text-sm text-muted-foreground">The page switches could not be loaded.</p>
          <Button variant="outline" onClick={() => setting.load().catch(() => {})}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <Card className="rounded-[24px] border-border shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-xl font-bold">
                <ToggleRight className="size-5 text-primary" />
                Pages on or off
              </CardTitle>
              <p className="mt-1 max-w-3xl text-xs text-muted-foreground">
                Which public pages visitors can open. The project manager portal pages are not changed. The Sales Bot setting &quot;marketplace public&quot; is separate: it only decides how bot projects are posted.
              </p>
            </div>
            <Badge variant="outline" className="self-start rounded-full px-3 py-1 text-xs">
              {state.isDefault ? "Using the defaults" : `Last saved ${formatDateTime(state.updatedAt)}`}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {SWITCHES.map((item) => (
            <div key={item.name} className="flex items-start justify-between gap-4 rounded-2xl border border-border bg-muted/10 p-4">
              <div className="space-y-1">
                <Label htmlFor={`site-switch-${item.name}`} className="text-sm font-semibold">
                  {item.label}
                </Label>
                <p className="text-xs text-muted-foreground">{draft[item.name] ? item.on : item.off}</p>
                {setting.errorFor(item.name) ? <p className="text-xs text-destructive">{setting.errorFor(item.name)}</p> : null}
              </div>
              <Switch
                id={`site-switch-${item.name}`}
                checked={Boolean(draft[item.name])}
                onCheckedChange={(checked) => setDraft((current) => ({ ...current, [item.name]: Boolean(checked) }))}
              />
            </div>
          ))}
        </CardContent>
      </Card>

      <SettingSaveBar
        id="site-switches"
        what="page switches"
        isChanged={isChanged}
        history={state.history || []}
        onDiscard={() => setDraft({ ...state.value })}
        onSave={(note) => setting.save(draft, note)}
        onRestore={(versionId) => setting.restore(versionId)}
        saveDescription="Visitors see the change within a minute or two. The current switches are kept in History, so this can be undone."
        notePlaceholder="e.g. Marketplace hidden for launch"
      />
    </div>
  );
};

export default SiteSwitchesCard;
