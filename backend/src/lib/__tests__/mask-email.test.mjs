// Email addresses never appear in full in log lines (lib/mask-email.js, used by lib/email-service.js).
// The mail providers are fakes (module.registerHooks): nothing is sent, nothing leaves the process.
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/
const STUB_PREFIX = "stub:mask-email/";
const STUBS = {
  nodemailer: `
    export default {
      createTransport: () => ({
        sendMail: async (message) => {
          const mode = globalThis.__maskEmailSmtpMode || "ok";
          if (mode === "fail") throw new Error("550 5.1.1 <" + message.to + ">: Recipient address rejected");
          return { messageId: "<id-1@mail.test>" };
        },
      }),
    };`,
  resend: `
    export const resend = {
      emails: {
        send: async ({ to }) => (globalThis.__maskEmailResendMode === "error"
          ? { error: { name: "validation_error", message: "Invalid to: " + to } }
          : { data: { id: "re_1" } }),
      },
    };
    export const ensureResendClient = () => resend;`,
};
nodeModule.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "nodemailer") return { url: `${STUB_PREFIX}nodemailer`, shortCircuit: true };
    if (specifier === "./resend.js" && String(context.parentURL || "").startsWith(srcHref)) {
      return { url: `${STUB_PREFIX}resend`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(STUB_PREFIX)) {
      return { format: "module", source: STUBS[url.slice(STUB_PREFIX.length)], shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

// round 6 (R3): the SMTP password is no longer in the code; the fake SMTP needs one in the environment.
process.env.SMTP_PASS = process.env.SMTP_PASS || "fake-smtp-pass-for-tests";
const { maskEmailAddress, maskEmailsInText, describeMailError } = await import(new URL("lib/mask-email.js", srcHref).href);
const { sendEmail } = await import(new URL("lib/email-service.js", srcHref).href);

const captureConsole = async (run) => {
  const lines = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  for (const level of ["log", "warn", "error"]) {
    console[level] = (...args) => lines.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
  }
  try {
    const result = await run();
    return { result, lines };
  } finally {
    Object.assign(console, original);
  }
};

test("maskEmailAddress: first two letters, then ***@domain", () => {
  assert.equal(maskEmailAddress("ravi.kumar@gmail.com"), "ra***@gmail.com");
  assert.equal(maskEmailAddress("a@b.co"), "a***@b.co");
  assert.equal(maskEmailAddress("Asha <asha@example.com>"), "Asha <as***@example.com>");
  assert.equal(maskEmailAddress(["one@x.com", "two@y.org"]), "on***@x.com, tw***@y.org");
  assert.equal(maskEmailAddress(""), "(no address)");
  assert.equal(maskEmailAddress(null), "(no address)");
  assert.equal(maskEmailAddress("not an address"), "(no address)");
});

test("maskEmailsInText and describeMailError mask every address in a message", () => {
  assert.equal(maskEmailsInText("to foo@bar.com and baz.q@x.io"), "to fo***@bar.com and ba***@x.io");
  assert.equal(describeMailError(new Error("Recipient a.b@c.com rejected")), "Recipient a.***@c.com rejected");
  assert.equal(describeMailError({ name: "x", message: "Invalid to: me@you.dev" }), "Invalid to: me***@you.dev");
  assert.equal(describeMailError(undefined), "unknown error");
});

test("sendEmail logs the recipient masked when it is sent", async () => {
  globalThis.__maskEmailSmtpMode = "ok";
  const { result, lines } = await captureConsole(() =>
    sendEmail({ to: "secret.person@example.com", subject: "Hello", text: "Hi" })
  );
  assert.equal(result, true);
  assert.ok(lines.some((line) => line.includes("se***@example.com")));
  assert.ok(lines.every((line) => !line.includes("secret.person@")));
});

test("sendEmail error lines never carry the full address (SMTP error, Resend error)", async () => {
  globalThis.__maskEmailSmtpMode = "fail";
  globalThis.__maskEmailResendMode = "error";
  const { result, lines } = await captureConsole(() =>
    sendEmail({ to: "secret.person@example.com", subject: "Hello", text: "Hi" })
  );
  assert.equal(result, false);
  assert.ok(lines.length >= 2);
  assert.ok(lines.every((line) => !line.includes("secret.person@")), lines.join("\n"));

  globalThis.__maskEmailResendMode = "ok";
  const fallback = await captureConsole(() => sendEmail({ to: "secret.person@example.com", subject: "Hello", text: "Hi" }));
  assert.equal(fallback.result, true); // the Resend fallback still sends as before
  assert.ok(fallback.lines.every((line) => !line.includes("secret.person@")));
});
