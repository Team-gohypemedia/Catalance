import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/shared/context/AuthContext";
import { exchangeWhatsappAgentLink } from "@/shared/lib/api-client";
import {
  ACCOUNT_ONBOARDING_PATH,
  resolveFreelancerPath,
  resolveWorkspaceHomePath,
} from "@/shared/lib/dashboard-preference";
import logo from "@/assets/logos/logo.svg";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import MessageCircle from "lucide-react/dist/esm/icons/message-circle";

const EXPIRED_MESSAGE =
  "This link has expired — send 'menu' on WhatsApp to get a new one.";

// Only same-site relative paths: "/x" but never "//host" or "/\host".
const isSafeRelativePath = (value) =>
  typeof value === "string" &&
  value.startsWith("/") &&
  !value.startsWith("//") &&
  !value.startsWith("/\\");

const getDefaultPath = (user) => {
  const role = String(user?.role || "").toUpperCase();
  if (role === "FREELANCER") return resolveFreelancerPath(user, "/freelancer");
  if (role === "CLIENT") return "/client";
  return resolveWorkspaceHomePath(user) || "/";
};

function WhatsappContinue() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { login: setAuthSession } = useAuth();
  const [status, setStatus] = useState("loading");
  const [errorMessage, setErrorMessage] = useState("");
  // The token is single-use: never exchange it twice (e.g. React StrictMode re-runs effects).
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const token = String(searchParams.get("token") || "").trim();
    if (!token) {
      setErrorMessage(EXPIRED_MESSAGE);
      setStatus("error");
      return;
    }

    (async () => {
      try {
        const payload = await exchangeWhatsappAgentLink(token);
        if (!payload?.user || !payload?.accessToken) {
          throw new Error("Invalid login payload received.");
        }

        const sessionUser = payload.requiresAccountOnboarding
          ? { ...payload.user, accountOnboardingPending: true }
          : payload.user;

        setAuthSession(sessionUser, payload.accessToken);
        toast.success("Signed in from WhatsApp.");

        if (payload.requiresAccountOnboarding) {
          navigate(ACCOUNT_ONBOARDING_PATH, { replace: true });
          return;
        }

        const target = isSafeRelativePath(payload.redirectTo)
          ? resolveFreelancerPath(sessionUser, payload.redirectTo)
          : getDefaultPath(sessionUser);
        navigate(target, { replace: true });
      } catch (error) {
        const statusCode = Number(error?.status);
        setErrorMessage(
          statusCode >= 400 && statusCode < 500
            ? EXPIRED_MESSAGE
            : error?.message || "Something went wrong. Please try again."
        );
        setStatus("error");
      }
    })();
  }, [navigate, searchParams, setAuthSession]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-4 py-10 text-black dark:bg-[#0a0a0a] dark:text-white">
      <Card className="w-full max-w-md border-black/10 bg-white p-8 text-center shadow-xl dark:border-white/10 dark:bg-[#121212]">
        <img src={logo} alt="Catalance" className="mx-auto mb-6 h-10 w-auto" />

        {status === "loading" ? (
          <div className="flex flex-col items-center gap-3" role="status" aria-live="polite">
            <Loader2 className="h-8 w-8 animate-spin text-primary" aria-hidden="true" />
            <h1 className="text-lg font-semibold">Signing you in…</h1>
            <p className="text-sm text-black/60 dark:text-white/60">
              Continuing from your WhatsApp chat with Catalance.
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4" role="alert">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#25D366]/15">
              <MessageCircle className="h-6 w-6 text-[#25D366]" aria-hidden="true" />
            </div>
            <h1 className="text-lg font-semibold">We couldn&apos;t sign you in</h1>
            <p className="text-sm text-black/70 dark:text-white/70">{errorMessage}</p>
            <div className="mt-2 flex w-full flex-col gap-2 sm:flex-row">
              <Button asChild className="flex-1">
                <Link to="/signin/phone">Sign in</Link>
              </Button>
              <Button asChild variant="outline" className="flex-1">
                <Link to="/">Go home</Link>
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

export default WhatsappContinue;
