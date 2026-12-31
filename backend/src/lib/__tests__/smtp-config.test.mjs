// Round 6 (R3): the SMTP password lives only in the server environment (SMTP_PASS). Without it SMTP is off
// with one warning (the key name only) and nothing crashes. nodemailer and Resend are fakes: nothing is sent.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as nodeModule from "node:module";

const srcHref = new URL("../../", import.meta.url).href; // backend/src/
const STUB_PREFIX = "stub:smtp-config/";
const STUBS = {
  nodemailer: "export default { createTransport: () => ({ sendMail: async () => ({ messageId: 'x' }) }) };",
  resend: "export const resend = null; export const ensureResendClient = () => null;",
};
nodeModule.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "nodemailer") return { url: `${STUB_PREFIX}nodemailer`, shortCircuit: true };
    if (specifier === "./resend.js" && String(context.parentURL || "").startsWith(srcHref)) return { url: `${STUB_PREFIX}resend`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(STUB_PREFIX)) return { format: "module", source: STUBS[url.slice(STUB_PREFIX.length)], shortCircuit: true };
    return nextLoad(url, context);
  },
});

const { createSmtpTransporter } = await import(new URL("lib/email-service.js", srcHref).href);

const fakeLogger = () => {
  const lines = [];
  return { lines, warn: (...args) => lines.push(args.join(" ")) };
};

test("no SMTP_PASS: SMTP is off, one warning naming the key, no crash", () => {
  const logger = fakeLogger();
  let created = 0;
  const transporter = createSmtpTransporter({
    config: { SMTP_HOST: "smtp.example.test", SMTP_USER: "mailer@example.test", SMTP_PASS: "", SMTP_PORT: 465 },
    createTransport: () => { created += 1; return {}; },
    logger,
  });
  assert.equal(transporter, null);
  assert.equal(created, 0);
  assert.equal(logger.lines.length, 1);
  assert.match(logger.lines[0], /SMTP_PASS is not set/);
});

test("SMTP_PASS set: the transport uses it", () => {
  let options = null;
  const transporter = createSmtpTransporter({
    config: { SMTP_HOST: "smtp.example.test", SMTP_USER: "mailer@example.test", SMTP_PASS: " from-env ", SMTP_PORT: 465 },
    createTransport: (value) => { options = value; return { ok: true }; },
    logger: fakeLogger(),
  });
  assert.deepEqual(transporter, { ok: true });
  assert.equal(options.auth.pass, "from-env");
  assert.equal(options.host, "smtp.example.test");
});

test("no password is written in the code (env.js, email-service.js)", () => {
  for (const file of ["config/env.js", "lib/email-service.js"]) {
    const source = fs.readFileSync(new URL(file, srcHref), "utf8");
    assert.doesNotMatch(source, /SMTP_PASS\s*(\|\||\?\?)\s*["'`][^"'`]+["'`]/, `${file} has a hard-coded SMTP password`);
  }
});
