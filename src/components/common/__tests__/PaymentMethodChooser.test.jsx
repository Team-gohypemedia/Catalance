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
const CLIENT = { id: "u_client", role: "CLIENT" };

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

// Fake API: the project has the first 20% (₹10,000) due.
const makeAuthFetch = () => {
  const calls = [];
  const authFetch = vi.fn(async (url, options = {}) => {
    calls.push({ url, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    if (url === "/projects/p1" && !options.method) {
      return jsonResponse(200, {
        data: {
          id: "p1",
          title: "Monagrow",
          paymentPlan: {
            nextDueInstallment: { sequence: 1, label: "Initial 20% payment", amount: 10000, percentage: 20 },
          },
        },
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

describe("subadmin payment choice", () => {
  it("only subadmins and admins get the choice", () => {
    expect(canPayWithoutRazorpay({ role: "SUBADMIN" })).toBe(true);
    expect(canPayWithoutRazorpay({ role: "ADMIN" })).toBe(true);
    expect(canPayWithoutRazorpay({ role: "CLIENT", roles: ["CLIENT", "SUBADMIN"] })).toBe(true);
    expect(canPayWithoutRazorpay({ role: "CLIENT" })).toBe(false);
    expect(canPayWithoutRazorpay({ role: "PROJECT_MANAGER" })).toBe(false);
    expect(canPayWithoutRazorpay(null)).toBe(false);
  });

  it("without Razorpay: confirms, then records the shown installment as received", async () => {
    render(<PaymentMethodChooser />);
    const { authFetch, calls } = makeAuthFetch();
    const payment = startPayment(authFetch, SUBADMIN);

    expect(await screen.findByText("How do you want to pay?")).toBeTruthy();
    expect(screen.getByText(/Monagrow · Initial 20% payment/)).toBeTruthy();

    fireEvent.click(screen.getByText("Without Razorpay"));
    expect(await screen.findByText("Mark as received without Razorpay?")).toBeTruthy();
    expect(calls.some((call) => call.url.endsWith("/payments/manual"))).toBe(false);

    fireEvent.click(screen.getByText("Mark as received"));
    await expect(payment).resolves.toMatchObject({ paymentMethod: "WITHOUT_RAZORPAY" });

    const manual = calls.find((call) => call.url === "/projects/p1/payments/manual");
    expect(manual).toMatchObject({ method: "POST", body: { installmentSequence: 1 } });
    expect(calls.some((call) => call.url.includes("/payments/order"))).toBe(false);
  });

  it("with Razorpay: continues to the normal payment", async () => {
    render(<PaymentMethodChooser />);
    const { authFetch, calls } = makeAuthFetch();
    const payment = startPayment(authFetch, SUBADMIN);

    fireEvent.click(await screen.findByText("Pay with Razorpay"));
    await expect(payment).resolves.toMatchObject({ message: "direct payment" });
    expect(calls.map((call) => call.url)).toContain("/projects/p1/payments/order");
    expect(calls.some((call) => call.url.endsWith("/payments/manual"))).toBe(false);
  });

  it("closing the choice takes no payment", async () => {
    render(<PaymentMethodChooser />);
    const { authFetch, calls } = makeAuthFetch();
    const payment = startPayment(authFetch, SUBADMIN);

    fireEvent.click(await screen.findByText("Cancel"));
    await expect(payment).rejects.toThrow("Payment cancelled.");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("a client goes straight to Razorpay, no choice", async () => {
    render(<PaymentMethodChooser />);
    const { authFetch, calls } = makeAuthFetch();

    await act(async () => {
      await startPayment(authFetch, CLIENT);
    });

    expect(screen.queryByText("How do you want to pay?")).toBeNull();
    expect(calls[0].url).toBe("/projects/p1/payments/order");
    expect(calls.some((call) => call.url.endsWith("/payments/manual"))).toBe(false);
  });
});
