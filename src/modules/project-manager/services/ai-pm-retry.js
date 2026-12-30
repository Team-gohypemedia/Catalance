// WS-A: retry one failed AI PM message from the list or project page, with a plain toast.

import { toast } from "sonner";
import { aiPmApi } from "@/modules/project-manager/services/ai-pm-api";

/** Retry one row; plain toast. Returns true when the message now reached everyone. */
export const retryOneDelivery = async (authFetch, row) => {
  try {
    const result = await aiPmApi.retryDelivery(authFetch, row.id);
    if (result?.status === "SENT") toast.success("Sent. It reached everyone this time.");
    else if (result?.status === "PARTIAL") toast.warning(result?.reasons?.[0] || "Sent to some, but not everyone. See the reasons.");
    else toast.error(result?.reasons?.[0] || "It still did not go out. See the reasons.");
    return result?.status === "SENT";
  } catch (error) {
    toast.error(error?.message || "Could not retry this message.");
    return false;
  }
};
