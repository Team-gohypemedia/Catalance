import { asyncHandler } from "../utils/async-handler.js";
import { AppError } from "../utils/app-error.js";
import { sendEmail } from "../lib/email-service.js";
import { prisma } from "../lib/prisma.js";
// Round 4 (E2): the alert inbox is an admin setting (Admin → Contact Inquiries → Settings), starting from
// today's inbox; each new inquiry also raises a team alert.
import { getContactInquiryService } from "../modules/contact/contact-inquiries.js";

const escapeHtml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const extractLegacyPhoneFromMessage = (value = "") => {
  const normalizedValue = String(value || "").trim();
  const match = normalizedValue.match(/(?:^|\n)\s*Phone:\s*([^\n]+)\s*$/i);

  if (!match) {
    return {
      message: normalizedValue,
      phone: "",
    };
  }

  return {
    message: normalizedValue.replace(match[0], "").trim(),
    phone: String(match[1] || "").trim(),
  };
};

export const submitContactInquiryHandler = asyncHandler(async (req, res) => {
  const {
    name = "",
    email = "",
    phone = "",
    subject = "",
    message = ""
  } = req.body || {};

  const normalizedName = String(name).trim();
  const normalizedEmail = String(email).trim().toLowerCase();
  const normalizedPhone = String(phone).trim();
  const normalizedSubject = String(subject).trim();
  const { message: normalizedMessage, phone: extractedPhone } =
    extractLegacyPhoneFromMessage(message);
  const resolvedPhone = normalizedPhone || extractedPhone;

  if (!normalizedName || !normalizedEmail || !normalizedSubject || !normalizedMessage) {
    throw new AppError("All fields are required.", 400);
  }

  const inquiry = await prisma.contactInquiry.create({
    data: {
      name: normalizedName,
      email: normalizedEmail,
      phone: resolvedPhone || null,
      subject: normalizedSubject,
      message: normalizedMessage,
    },
  });

  const safeName = escapeHtml(normalizedName);
  const safeEmail = escapeHtml(normalizedEmail);
  const safePhone = escapeHtml(resolvedPhone);
  const safeSubject = escapeHtml(normalizedSubject);
  const safeMessage = escapeHtml(normalizedMessage).replace(/\n/g, "<br />");
  const submittedAt = new Date().toISOString();

  const emailPayload = {
    subject: `[Catalance Contact] ${normalizedSubject}`,
    title: "New Contact Inquiry",
    html: `
      <p>You have received a new contact inquiry from the website.</p>
      <p><strong>Name:</strong> ${safeName}</p>
      <p><strong>Email:</strong> ${safeEmail}</p>
      ${resolvedPhone ? `<p><strong>Phone:</strong> ${safePhone}</p>` : ""}
      <p><strong>Subject:</strong> ${safeSubject}</p>
      <p><strong>Submitted At (UTC):</strong> ${escapeHtml(submittedAt)}</p>
      <hr />
      <p><strong>Message:</strong></p>
      <p>${safeMessage}</p>
    `,
    text: [
      "New Contact Inquiry",
      `Name: ${normalizedName}`,
      `Email: ${normalizedEmail}`,
      ...(resolvedPhone ? [`Phone: ${resolvedPhone}`] : []),
      `Subject: ${normalizedSubject}`,
      `Submitted At (UTC): ${submittedAt}`,
      "",
      "Message:",
      normalizedMessage
    ].join("\n")
  };

  let sent = false;
  try {
    const service = await getContactInquiryService();
    ({ emailed: sent } = await service.announce(inquiry, { emailPayload }));
  } catch (error) {
    console.warn("[Contact] Inquiry alert failed:", error?.message || error);
  }

  if (!sent) {
    console.warn("[Contact] Inquiry saved but email delivery failed:", inquiry.id);
  }

  res.status(201).json({
    data: {
      inquiry: {
        id: inquiry.id,
        name: inquiry.name,
        email: inquiry.email,
        phone: inquiry.phone,
        subject: inquiry.subject,
        message: inquiry.message,
        createdAt: inquiry.createdAt,
      },
      message: "Message sent successfully."
    }
  });
});

export const subscribeNewsletterHandler = asyncHandler(async (req, res) => {
  const { email = "" } = req.body || {};
  const normalizedEmail = String(email).trim().toLowerCase();

  if (!normalizedEmail) {
    throw new AppError("Email is required.", 400);
  }

  const submittedAt = new Date().toISOString();
  const safeEmail = escapeHtml(normalizedEmail);
  // Round 4 (E2): the same alert inbox setting as contact inquiries.
  const contactSettings = await (await getContactInquiryService()).currentSettings();

  const alertTo = contactSettings.newsletterAlerts ? contactSettings.alertEmails : [];
  const sent = !alertTo.length || await sendEmail({
    to: alertTo,
    emailKey: "team.newsletter_signup",
    subject: "[Catalance Newsletter] New subscription",
    title: "New Newsletter Subscriber",
    html: `
      <p>A new user subscribed to the newsletter.</p>
      <p><strong>Email:</strong> ${safeEmail}</p>
      <p><strong>Subscribed At (UTC):</strong> ${escapeHtml(submittedAt)}</p>
    `,
    text: [
      "New Newsletter Subscriber",
      `Email: ${normalizedEmail}`,
      `Subscribed At (UTC): ${submittedAt}`
    ].join("\n")
  });

  if (!sent) {
    throw new AppError(
      "We could not complete your subscription right now. Please try again in a moment.",
      502
    );
  }

  // Best-effort confirmation email to subscriber.
  const confirmationSent = await sendEmail({
    to: normalizedEmail,
    emailKey: "user.newsletter_confirmation", // round 4 (E2)
    subject: "You are subscribed to Catalance updates",
    title: "Subscription Confirmed",
    html: `
      <p>Thanks for subscribing to Catalance updates.</p>
      <p>We&apos;ll share occasional insights and product updates.</p>
    `,
    text: "Thanks for subscribing to Catalance updates."
  });

  if (!confirmationSent) {
    console.warn("[Newsletter] Failed to send confirmation email:", normalizedEmail);
  }

  res.status(201).json({
    data: {
      message: "Subscribed successfully."
    }
  });
});
