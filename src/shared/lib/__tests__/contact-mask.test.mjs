// Contact details typed in the project chat are hidden from the client and the expert (27 Dec fix
// plan). Phone numbers, emails, UPI ids, contact and outside payment links go; prices, dates, counts,
// ids, work links and Catalance's own links stay.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  CONTACT_MASK,
  hasContactDetails,
  isSameSentText,
  maskContactDetails,
} from "../contact-mask.js";

const H = CONTACT_MASK;
const masked = (text) => maskContactDetails(text).text;
const kindsOf = (text) => maskContactDetails(text).kinds.sort();

describe("phone numbers", () => {
  const cases = [
    ["Call me at 9876543210", `Call me at ${H}`],
    ["Call me at 98765 43210", `Call me at ${H}`],
    ["98765-43210 is my number", `${H} is my number`],
    ["987.654.3210", H],
    ["My number: +91-98765-43210", `My number: ${H}`],
    ["+91 98765 43210", H],
    ["+919876543210", H],
    ["(+91) 98765 43210", H],
    ["919876543210", H],
    ["091 98765 43210", H],
    ["0091 98765 43210", H],
    ["09876543210", H],
    ["Mob.9876543210", `Mob.${H}`],
    ["Ph:9876543210", `Ph:${H}`],
    ["9 8 7 6 5 4 3 2 1 0", H],
    ["98 76 54 32 10", H],
    ["two numbers 9876543210 9876543211", `two numbers ${H} ${H}`],
    ["+1 (415) 555-2671", H],
    ["+44 20 7946 0958", H],
    ["+971 50 123 4567", H],
    ["Office 011-23456789", `Office ${H}`],
    ["0120 1234567", H],
    ["(022) 2345 6789", H],
    ["Toll free 1800-123-4567", `Toll free ${H}`],
    ["call 98765-43210.", `call ${H}.`],
    ["Hotel: Taj, Tel: +91 98765 43210", `Hotel: Taj, Tel: ${H}`],
    ["gpay 9876543210", `gpay ${H}`],
    ["मेरा नंबर 9876543210 है", `मेरा नंबर ${H} है`],
    ["[via WhatsApp] mera number 9876543210 hai, call karo", `[via WhatsApp] mera number ${H} hai, call karo`],
  ];
  for (const [input, expected] of cases) {
    it(`hides ${JSON.stringify(input)}`, () => {
      const result = maskContactDetails(input);
      assert.equal(result.text, expected);
      assert.equal(result.masked, true);
      assert.ok(result.kinds.includes("phone"));
    });
  }
});

describe("emails, UPI ids, bank details and handles", () => {
  it("emails, also spelled out", () => {
    assert.equal(masked("mail arjun.dev@gmail.com"), `mail ${H}`);
    assert.equal(masked("Email: ARJUN_99@Company.co.in."), `Email: ${H}.`);
    assert.equal(masked("arjun [at] gmail [dot] com"), H);
    assert.equal(masked("arjun(at)studio(dot)in"), H);
    assert.equal(masked("arjun at gmail dot com"), H);
    assert.equal(masked("arjun @ gmail . com"), H);
    assert.deepEqual(kindsOf("arjun@gmail.com"), ["email"]);
  });

  it("UPI ids (known handles, a phone number at any handle, anything after 'UPI id')", () => {
    assert.equal(masked("pay on arjun@okaxis"), `pay on ${H}`);
    assert.equal(masked("9876543210@ybl"), H);
    assert.equal(masked("arjun.k@paytm please"), `${H} please`);
    assert.equal(masked("UPI id: arjun@abcbank"), `UPI id: ${H}`);
    assert.equal(masked("my upi arjun@icici"), `my upi ${H}`);
    assert.deepEqual(kindsOf("arjun@okaxis"), ["upi"]);
    // An email on a bank's domain is an email, not a UPI id.
    assert.deepEqual(kindsOf("arjun@sbi.co.in"), ["email"]);
  });

  it("bank account numbers and IFSC codes", () => {
    assert.equal(masked("A/c no: 1234 5678 9012, IFSC: SBIN0001234"), `A/c no: ${H}, IFSC: ${H}`);
    assert.equal(masked("account number is 50100123456789"), `account number is ${H}`);
    assert.equal(masked("HDFC0001234 branch"), `${H} branch`);
    assert.equal(masked("ifsc code abcd0123456"), `ifsc code ${H}`);
    assert.deepEqual(kindsOf("Bank account 123456789012"), ["bank"]);
  });

  it("chat app handles", () => {
    assert.equal(masked("my telegram is @arjun_dev"), `my telegram is ${H}`);
    assert.equal(masked("skype live:arjun.dev"), `skype ${H}`);
    assert.equal(masked("discord me @arjun.k"), `discord me ${H}`);
  });
});

describe("links", () => {
  it("hides WhatsApp, Telegram and other contact links", () => {
    for (const link of [
      "https://wa.me/919876543210",
      "wa.me/919876543210",
      "https://api.whatsapp.com/send?phone=919876543210",
      "https://chat.whatsapp.com/AbCdEf",
      "t.me/arjun_dev",
      "https://telegram.me/arjun",
      "https://m.me/arjun",
      "https://discord.gg/abc",
      "https://discord.com/invite/abc",
      "https://join.skype.com/invite/abc",
      "mailto:arjun@gmail.com",
      "tel:+919876543210",
      "whatsapp://send?phone=919876543210",
    ]) {
      const result = maskContactDetails(`see ${link} now`);
      assert.equal(result.text, `see ${H} now`, link);
    }
  });

  it("hides outside payment links", () => {
    for (const link of [
      "upi://pay?pa=arjun@okaxis&pn=Arjun",
      "https://razorpay.me/@arjun",
      "https://pages.razorpay.com/pl_abc/view",
      "paypal.me/arjun",
      "https://www.paypal.com/paypalme/arjun",
      "https://p.paytm.me/xCTH/abc",
      "https://phon.pe/abc",
      "https://www.instamojo.com/@arjun",
      "https://buy.stripe.com/abc",
      "https://payments.cashfree.com/links/abc",
      "https://pmny.in/abc",
      "https://example.com/pay?pa=arjun@okaxis",
    ]) {
      const result = maskContactDetails(`pay here ${link}`);
      assert.equal(result.text, `pay here ${H}`, link);
      assert.ok(result.kinds.includes("payment_link"), link);
    }
  });

  it("keeps work links and Catalance's own links, digits inside them included", () => {
    for (const text of [
      "https://www.figma.com/file/12345678901234567890/home?node-id=1",
      "https://drive.google.com/file/d/9876543210abc/view",
      "staging https://bloom.test/menu?id=9876543210",
      "our insta instagram.com/cafe_xyz and website cafe.in/menu",
      "https://catalance.in/client/projects/9876543210",
      "Your payment link https://rzp.io/i/AbC123",
      "https://rzp.io/rzp/9876543210",
      "write to support@catalance.in",
      "mailto:help@catalance.in",
    ]) {
      const result = maskContactDetails(text);
      assert.equal(result.text, text, text);
      assert.equal(result.masked, false, text);
    }
  });

  it("keeps punctuation after a hidden link", () => {
    assert.equal(masked("Message me (wa.me/919876543210)."), `Message me (${H}).`);
  });
});

describe("things that are not contact details", () => {
  const keep = [
    "Price ₹20,000 for the website",
    "Rs 1,50,000 total, ₹ 25000 now",
    "₹9876543210",
    "Rs.9876543210",
    "5 to 10 photos, 3-5 revisions, 7-10 days",
    "Delivery 30/12/2026 or 2026-12-30 or 30.12.2026 at 10:30",
    "Meeting 9:30 to 10:30 am, timings 6.30-7.30-8.30-9.30",
    "order id 9876543210",
    "Order #9876543210",
    "INV-9876543210",
    "txn 9876543210, UTR: 412345678901",
    "payment id 9876543210",
    "order_9876543210 and pay_N8xYz123",
    "Pin code 110001",
    "1920x1080 banner, 1080 x 1920 story",
    "Sizes 6 7 8 9 10 11 12",
    "Version 2.0.1, years 2019 2020 2021",
    "Card ending 4242, GST 18%",
    "GSTIN 27AAPFU0939F1ZV",
    "We need 12 pages and 40 products",
    "+20% more traffic, 5+ years",
    "Reply in 24 hours",
    "Use @media queries and npm @types/node",
    "",
  ];
  for (const text of keep) {
    it(`keeps ${JSON.stringify(text)}`, () => {
      const result = maskContactDetails(text);
      assert.equal(result.text, text);
      assert.equal(result.masked, false);
      assert.deepEqual(result.kinds, []);
    });
  }

  it("handles non-text input", () => {
    assert.deepEqual(maskContactDetails(null), { text: null, masked: false, kinds: [] });
    assert.deepEqual(maskContactDetails(undefined), { text: undefined, masked: false, kinds: [] });
    assert.equal(hasContactDetails(42), false);
  });
});

describe("mixed messages", () => {
  it("hides every detail and keeps the rest of the sentence", () => {
    const text = "Hi, budget ₹20,000 ok. Call 98765 43210 or mail me arjun@gmail.com, pay arjun@okaxis. Figma: https://www.figma.com/file/123";
    const result = maskContactDetails(text);
    assert.equal(result.text, `Hi, budget ₹20,000 ok. Call ${H} or mail me ${H}, pay ${H}. Figma: https://www.figma.com/file/123`);
    assert.deepEqual(result.kinds.sort(), ["email", "phone", "upi"]);
  });

  it("hasContactDetails", () => {
    assert.equal(hasContactDetails("call 9876543210"), true);
    assert.equal(hasContactDetails("₹20,000 for 5 pages"), false);
  });

  it("a custom mask", () => {
    assert.equal(maskContactDetails("call 9876543210", { mask: "***" }).text, "call ***");
  });
});

describe("isSameSentText (matching a just-sent message with the server's copy)", () => {
  it("same text, or the text with details hidden", () => {
    assert.equal(isSameSentText("hello", "hello"), true);
    assert.equal(isSameSentText(" hello ", "hello"), true);
    assert.equal(isSameSentText("call 9876543210", `call ${H}`), true);
    assert.equal(isSameSentText("call 9876543210", "call 9876543210"), true); // switch off
    assert.equal(isSameSentText("call 9876543210", `call ${H} now`), false);
    assert.equal(isSameSentText("hello", "hello there"), false);
    assert.equal(isSameSentText("", ""), true);
  });
});
