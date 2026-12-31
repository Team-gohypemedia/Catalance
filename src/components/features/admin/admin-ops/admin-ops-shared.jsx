// Round 4 (E2): small shared parts of the new admin screens (Emails, Problems, AI cost, Contact settings):
// the History / Restore list every admin setting has (helpers are in admin-ops-api.js).

import React, { useState } from "react";
import History from "lucide-react/dist/esm/icons/history";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "./admin-ops-api";

/** The saved copies of a setting, newest first, each with Restore (asks once before restoring). */
export const SettingHistory = ({ history = [], onRestore, busy = false }) => {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(null);
  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen((value) => !value)}>
        <History className="mr-2 h-4 w-4" />
        History ({history.length})
      </Button>
      {open ? (
        history.length === 0 ? (
          <p className="text-sm text-muted-foreground">No saved copies yet. A copy is kept each time you save.</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {history.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span>
                  {formatDateTime(entry.createdAt)}
                  {entry.note ? <span className="ml-2 text-muted-foreground">{entry.note}</span> : null}
                </span>
                {asking === entry.id ? (
                  <span className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={async () => {
                        await onRestore(entry.id);
                        setAsking(null);
                      }}
                    >
                      Yes, restore
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(null)}>
                      Cancel
                    </Button>
                  </span>
                ) : (
                  <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(entry.id)}>
                    <RotateCcw className="mr-1 h-4 w-4" />
                    Restore
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
};
