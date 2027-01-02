import { useEffect, useState } from "react";
import { IS_DEMO } from "@/lib/api/client";
import { campusMayOpen } from "@/lib/site-switch";
import { CATALANCE_URL } from "@/lib/utils";

/**
 * Round 9 (2 Jan): Campus opens only while the main site's "Campus page public" switch is on, or for a Catalance
 * admin (lib/site-switch.js). Anyone else goes to the Catalance homepage. Demo mode and the dev server are never
 * gated. Nothing of Campus is shown while the switch is read (a fraction of a second).
 */
export default function CampusSwitchGate({ children }) {
  const skip = IS_DEMO || import.meta.env.DEV;
  const [open, setOpen] = useState(skip);

  useEffect(() => {
    if (skip) return undefined;
    let active = true;
    campusMayOpen({ baseUrl: CATALANCE_URL }).then((may) => {
      if (!active) return;
      if (may) setOpen(true);
      else window.location.replace(`${CATALANCE_URL}/`);
    });
    return () => {
      active = false;
    };
  }, [skip]);

  return open ? children : null;
}
