// Read-only line under each phase of the SOP editor: which payment the client makes after this part,
// taken from the service's payment plan (Admin → Services). Changing the plan happens in Services only.
// API: GET /api/ai-pm/payments/plans/:serviceKey (fetched once per service key).

import { useEffect, useState } from "react";
import { useAuth } from "@/shared/context/AuthContext";
import { aiPmApi } from "@/modules/project-manager/services/ai-pm-api";

const SERVICE_KEY_PATTERN = /^[a-z0-9_]{2,60}$/;
const TYPING_DELAY_MS = 400;
const planCache = new Map();

const loadPlan = (authFetch, serviceKey) => {
  if (!planCache.has(serviceKey)) {
    const promise = aiPmApi.getServicePaymentPlan(authFetch, serviceKey).catch((error) => {
      planCache.delete(serviceKey);
      throw error;
    });
    planCache.set(serviceKey, promise);
  }
  return planCache.get(serviceKey);
};

export function SopPhasePaymentNote({ serviceKey, phaseNumber, phaseCount }) {
  const { authFetch } = useAuth();
  const key = String(serviceKey || "").trim().toLowerCase();
  const validKey = SERVICE_KEY_PATTERN.test(key) ? key : "";
  const [loaded, setLoaded] = useState({ key: "", plan: null });

  useEffect(() => {
    if (!validKey) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      loadPlan(authFetch, validKey)
        .then((plan) => {
          if (active) setLoaded({ key: validKey, plan: plan || null });
        })
        .catch(() => {
          if (active) setLoaded({ key: validKey, plan: null });
        });
    }, planCache.has(validKey) ? 0 : TYPING_DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [authFetch, validKey]);

  const plan = loaded.key === validKey ? loaded.plan : null;
  if (!validKey || !plan || !Array.isArray(plan.parts)) return null;

  const count = Math.max(1, Number(phaseCount) || 1);
  const parts = plan.parts.filter((part) => Math.min(Number(part?.dueAfterCompletedPhases) || 0, count) === phaseNumber);
  const percentage = parts.reduce((sum, part) => sum + (Number(part?.percentage) || 0), 0);
  const source = plan.service?.name && !plan.isDefault ? `Services → ${plan.service.name} plan` : "Services → default plan";

  return (
    <p className="text-xs text-muted-foreground" title={parts.map((part) => part?.label).filter(Boolean).join(", ") || undefined}>
      {parts.length ? `Payment after this part: ${percentage}% (from ${source})` : "No payment after this part"}
    </p>
  );
}

export default SopPhasePaymentNote;
