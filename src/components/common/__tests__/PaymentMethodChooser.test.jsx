import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import PaymentMethodChooser from "../PaymentMethodChooser";
import { processProjectInstallmentPayment } from "@/shared/lib/project-payment";
import { canPayWithoutRazorpay } from "@/shared/lib/payment-method-choice";

vi.mock("@/components/features/client/ProjectManagerWelcomeCard", () => ({
  showProjectManagerWelcome: vi.fn(),
}));

afterEach(cleanup);

const SUBADMIN = { id: "u_sub", role: "SUBADMIN" };
// What the browser saves after a subadmin signs in on the client side: the
// active role, not the account role.
const SUBADMIN_SIGNED_IN_AS_CLIENT = { id: "u_sub", role: "CLIENT", roles: ["CLIENT"] };
const CLIENT = { id: "u_client", role: "CLIENT" };

const DUE = { sequence: 1, label: "Initial 20% payment", amount: 10000, percentage: 20 };

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

// Fake API. `serverSaysSubadmin`: true / false, or "missing" for a backend
// without /payments/options.
const makeAuthFetch = ({ serverSaysSubadmin }) => {
  const calls = [];
  const authFetch = vi.fn(async (url, options = {}) => {
    calls.push({ url, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    if (url === "/projects/p1/payments/options") {
      if (serverSaysSubadmin === "missing") return jsonResponse(404, { message: "Not found" });
      return jsonResponse(200, {
        data: { canRecordWithoutRazorpay: serverSaysSubadmin, projectTitle: "Monagrow", installment: DUE },
      });
    }
    if (url === "/projects/p1" && !options.method) {
      return jsonResponse(200, {
        data: { id: "p1", title: "Monagrow", paymentPlan: { nextDueInstallment: DUE } },
      });
    }
    if (url === "/projects/p1/payments/manual") {
      return jsonResponse(200, { data: { message: "marked as received", paymentMethod: "WITHOUT_RAZORPAY" } });
    }
    if (url === "/projects/p1/payments/order") {
      return jsonResponse(503, { message: "Razorpay is not configured" });
    }
    if (url === "/projects/p1/payments/direct") {
      return jsonResponse(200, { data: { message: "direct payment" } });
    }
    return jsonResponse(404, { message: "not found" });
  });
  return { authFetch, calls };
};

const startPayment = (authFetch, user) => {
  const result = processProjectInstallmentPayment({ authFetch, projectId: "p1", user });
  result.catch(() => {});
  return result;
};

const usedManual = (calls) => calls.some((call) => call.url.endsWith("/payments/manual"));

describe("subadmin payment choice", () => {
  it("only subadmins and admins get the choice (session fallback)", () => {
    expect(canPayWithoutRazorpay({ role: "SUBADMIN" })).toBe(true);
    expect(canPayWithoutRazorpay({ role: "ADMIN" })).toBe(true);
    expect(canPayWithoutRazorpay({ role: "CLIENT", roles: ["CLIENT", "SUBADMIN"] })).toBe(true);
    expect(canPayWithoutRazorpay({ role: "CLIENT" })).toBe(false);
    expect(canPayWithoutRazorpay({ role: "PROJECT_MANAGER" })).toBe(false);
    expect(canPayWithoutRazorpay(null)).toBe(false);
  });

  it("the server decides: a subadmin signed in as client still gets the choice", async () => {
    render(<PaymentMethodChooser />);
    const { authFetch, calls } = makeAuthFetch({ serverSaysSubadmin: true });
    const payment = startPayment(authFetch, SUBADMIN_SIGNED_IN_AS_CLIENT);

    expect(await screen.findByText("How do you want to pay?")).toBeTruthy();
    expect(screen.getByText(/Monagrow · Initial 20% payment/)).toBeTruthy();

    fireEvent.click(screen.getByText("Without Razorpay"));
    expect(await screen.findByText("Mark as received without Razorpay?")).toBeTruthy();
    expect(usedManual(calls)).toBe(false);

    fireEvent.click(screen.getByText("Mark as received"));
    await expect(payment).resolves.toMatchObject({ paymentMethod: "WITHOUT_RAZORPAY" });

    const manual = calls.find((call) => call.url === "/projects/p1/payments/manual");
    expect(manual).toMatchObject({ method: "POST", body: { installmentSequence: 1 } });
    expect(calls.some((call) => call.url.includes("/payments/order"))).toBe(false);
  });

  it("with Razorpay: continues to the normal payment", async () => {
    render(<PaymentMethodChooser />);
    const { authFetch, calls } = makeAuthFetch({ serverSaysSubadmin: true });
    const payment = startPayment(authFetch, SUBADMIN);

    fireEvent.click(await screen.findByText("Pay with Razorpay"));
    await expect(payment).resolves.toMatchObject({ message: "direct payment" });
    expect(calls.map((call) => call.url)).toContain("/projects/p1/payments/order");
    expect(usedManual(calls)).toBe(false);
  });

  it("closing the choice takes no payment", async () => {
    render(<PaymentMethodChooser />);
    const { authFetch, calls } = makeAuthFetch({ serverSaysSubadmin: true });
    const payment = startPayment(authFetch, SUBADMIN);

    fireEvent.click(await screen.findByText("Cancel"));
    await expect(payment).rejects.toThrow("Payment cancelled.");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("a client goes straight to Razorpay, no choice", async () => {
    render(<PaymentMethodChooser />);
    const { authFetch, calls } = makeAuthFetch({ serverSaysSubadmin: false });

    await act(async () => {
      await startPayment(authFetch, CLIENT);
    });

    expect(screen.queryByText("How do you want to pay?")).toBeNull();
    expect(calls.map((call) => call.url)).toContain("/projects/p1/payments/order");
    expect(usedManual(calls)).toBe(false);
  });

  it("the server wins over a session that claims subadmin", async () => {
    render(<PaymentMethodChooser />);
    const { authFetch, calls } = makeAuthFetch({ serverSaysSubadmin: false });

    await act(async () => {
      await startPayment(authFetch, SUBADMIN);
    });

    expect(screen.queryByText("How do you want to pay?")).toBeNull();
    expect(usedManual(calls)).toBe(false);
  });

  it("older backend without /payments/options: falls back to the session role", async () => {
    render(<PaymentMethodChooser />);
    const { authFetch, calls } = makeAuthFetch({ serverSaysSubadmin: "missing" });
    const payment = startPayment(authFetch, SUBADMIN);

    expect(await screen.findByText("How do you want to pay?")).toBeTruthy();
    expect(screen.getByText(/Monagrow · Initial 20% payment/)).toBeTruthy();
    expect(calls.map((call) => call.url)).toContain("/projects/p1");

    fireEvent.click(screen.getByText("Cancel"));
    await expect(payment).rejects.toThrow("Payment cancelled.");
  });
});
