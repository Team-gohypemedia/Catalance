// "Waiting for expert" (WS-E): the AI started at the client's first payment, before an expert was hired.
// No tasks and no expert checks run until the hire; the client already got the welcome.
import { Badge } from "@/components/ui/badge";

export function AiPmExpertWaitingBadge({ waiting }) {
  if (!waiting) return null;
  return (
    <Badge variant="outline" className="bg-violet-100 text-violet-700 border-violet-300" title="Paid before an expert was hired. The AI starts tasks when the expert joins.">
      Waiting for expert
    </Badge>
  );
}

export default AiPmExpertWaitingBadge;
