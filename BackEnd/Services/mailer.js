// Portal emails: payment reminders and share invitations.
//
// Same Hostinger mailbox and settings as Routes/mail.js (the contact form),
// kept separate so portal email can change without touching that route.
// Sending never throws to the caller: the portal action has already been
// saved, and a mailbox hiccup shouldn't turn it into an error. The result
// says whether it went, so the screen can tell the supervisor.

const nodemailer = require("nodemailer");

// MAIL_TRANSPORT is for tests and local runs only, so nothing reaches a
// real mailbox: "json" accepts every message without sending it (they're
// kept in `outbox` below), "fail" refuses every message. Unset in production.
const TEST_TRANSPORT = process.env.MAIL_TRANSPORT;
const outbox = [];
const transporter =
  TEST_TRANSPORT === "json" || TEST_TRANSPORT === "fail"
    ? nodemailer.createTransport({ jsonTransport: true })
    : nodemailer.createTransport({
        host: "smtp.hostinger.com",
        port: 465,
        secure: true,
        auth: {
          user: process.env.EMAIL_USER,
          pass: process.env.EMAIL_PASS,
        },
      });

const SITE_URL = "https://abavirtual.net";

const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

/** A plain, readable layout: a heading, paragraphs, and one button. */
function layout({ heading, paragraphs, buttonLabel, buttonUrl }) {
  const body = paragraphs
    .map((p) => `<p style="margin:0 0 14px;line-height:1.5">${p}</p>`)
    .join("");
  const button = buttonUrl
    ? `<p style="margin:22px 0 4px"><a href="${buttonUrl}" style="background:#45B4B3;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;display:inline-block">${escapeHtml(buttonLabel)}</a></p>`
    : "";
  return `<div style="max-width:560px;margin:0 auto;font-family:Arial,sans-serif;color:#222;font-size:15px">
  <h2 style="font-size:20px;margin:0 0 16px">${escapeHtml(heading)}</h2>
  ${body}${button}
  <p style="margin:28px 0 0;color:#888;font-size:12px">ABA Virtual · ${SITE_URL}</p>
</div>`;
}

/**
 * Sends one message. Never throws.
 * @returns {Promise<{ ok: boolean, reason?: "not_configured" | "rejected" }>}
 */
async function deliver({ to, subject, html, replyTo, attachments }) {
  const testing = Boolean(TEST_TRANSPORT);
  if (!testing && (!process.env.EMAIL_USER || !process.env.EMAIL_PASS)) {
    console.warn(`[MAIL] not configured; skipped "${subject}"`);
    return { ok: false, reason: "not_configured" };
  }
  try {
    // Read at send time, so a test can switch to a refusing mail server.
    if (testing && process.env.MAIL_TRANSPORT === "fail") throw new Error("test transport refuses all mail");
    const message = {
      from: `"ABA Virtual" <${process.env.EMAIL_USER || "test@abavirtual.test"}>`,
      to,
      subject,
      html,
      ...(replyTo ? { replyTo } : {}),
      ...(attachments?.length ? { attachments } : {}),
    };
    // A copy: sending rewrites attachments in place.
    const kept = testing ? { ...message, attachments: message.attachments?.map((a) => ({ ...a })) } : null;
    await transporter.sendMail(message);
    if (kept) outbox.push(kept);
    // Subject only: never the body, which may be confidential.
    console.log(`[MAIL] sent "${subject}"`);
    return { ok: true };
  } catch (err) {
    console.error(`[MAIL] failed "${subject}":`, err.message);
    return { ok: false, reason: "rejected" };
  }
}

/** @returns {Promise<boolean>} true when the mail server accepted it */
async function send(message) {
  return (await deliver(message)).ok;
}

/**
 * An Observation Supervision Report, as a PDF attachment. The email itself
 * carries no report content, only who it's from and the observation date.
 */
function sendObservationReport({ to, supervisor, observationDateLabel, pdf, fileName }) {
  const who = escapeHtml(supervisor.name || "Your supervisor");
  return deliver({
    to,
    replyTo: supervisor.email,
    subject: `Observation Supervision Report: ${observationDateLabel}`,
    html: layout({
      heading: "Observation Supervision Report",
      paragraphs: [
        `${who} has completed an Observation Supervision Report for the observation on <strong>${escapeHtml(observationDateLabel)}</strong>.`,
        `The report is attached as a PDF. It's confidential and for supervision purposes only, so please don't forward it.`,
        `Questions? Reply to this email to reach ${who}.`,
      ],
    }),
    attachments: [{ filename: fileName, content: pdf, contentType: "application/pdf" }],
  });
}

/** Unpaid supervision fee for one month. Replies go to the supervisor. */
function sendPaymentReminder({ supervisee, supervisor, monthLabel, amount }) {
  const amountLine = amount ? ` The amount due is <strong>${escapeHtml(amount)}</strong>.` : "";
  return send({
    to: supervisee.email,
    replyTo: supervisor.email,
    subject: `Supervision fee reminder — ${monthLabel}`,
    html: layout({
      heading: `Payment reminder for ${monthLabel}`,
      paragraphs: [
        `Hi ${escapeHtml(supervisee.name || "there")},`,
        `This is a reminder that your supervision fee for <strong>${escapeHtml(monthLabel)}</strong> is still unpaid.${amountLine}`,
        `If you've already paid, please reply to this email so ${escapeHtml(supervisor.name || "your supervisor")} can update it.`,
      ],
      buttonLabel: "View my supervision",
      buttonUrl: `${SITE_URL}/portal`,
    }),
  });
}

/** Read-only access to a supervisor's portal was granted to this email. */
function sendShareInvite({ email, supervisor }) {
  const who = escapeHtml(supervisor.name || supervisor.email);
  return send({
    to: email,
    replyTo: supervisor.email,
    subject: `${supervisor.name || "A supervisor"} shared their supervision portal with you`,
    html: layout({
      heading: "You've been given view access",
      paragraphs: [
        `${who} has shared their supervision portal with you on ABA Virtual.`,
        `You can view their supervisees' hours, supervision meetings, assignments and monthly progress. You can't make changes.`,
        `Sign in with <strong>${escapeHtml(email)}</strong> — or create a free account with that address if you don't have one — then open <em>Shared with me</em> from your profile menu.`,
      ],
      buttonLabel: "Open shared portal",
      buttonUrl: `${SITE_URL}/portal/shared`,
    }),
  });
}

/**
 * Sent when a supervisor adds a supervisee. A new account gets its login
 * details, including the temporary password (it must be changed at first
 * sign-in); an existing account is only told it now has the portal.
 */
function sendSuperviseeInvite({ supervisee, supervisor, tempPassword }) {
  const who = escapeHtml(supervisor.name || "Your supervisor");
  const paragraphs = [
    `Hi ${escapeHtml(supervisee.name || "there")},`,
    `${who} has added you as a supervisee on the ABA Virtual supervision portal. You can log your fieldwork hours, see your supervision meetings and assignments, and follow your monthly progress there.`,
  ];
  if (tempPassword) {
    paragraphs.push(
      `Your login details:<br>Email: <strong>${escapeHtml(supervisee.email)}</strong><br>Temporary password: <strong style="font-family:monospace;font-size:16px">${escapeHtml(tempPassword)}</strong>`,
      `You'll be asked to choose your own password the first time you sign in. Please don't share this email.`,
    );
  } else {
    paragraphs.push(
      `Sign in with your existing ABA Virtual account (<strong>${escapeHtml(supervisee.email)}</strong>), then open <em>My supervision</em> from your profile menu.`,
    );
  }
  paragraphs.push(`Questions? Just reply to this email to reach ${who}.`);

  return send({
    to: supervisee.email,
    replyTo: supervisor.email,
    subject: `${supervisor.name || "Your supervisor"} added you to the ABA Virtual supervision portal`,
    html: layout({
      heading: "Welcome to your supervision portal",
      paragraphs,
      buttonLabel: tempPassword ? "Sign in" : "Open my supervision",
      buttonUrl: tempPassword ? `${SITE_URL}/login` : `${SITE_URL}/portal`,
    }),
  });
}

/**
 * Sent when a supervisor adds someone who already has an account. Nothing
 * changes on that account unless its owner signs in and accepts. The token
 * is in the link's #fragment, which browsers never send to a server, so it
 * stays out of web server logs.
 */
function sendSuperviseeLinkInvite({ supervisee, supervisor, token, expiresAt }) {
  const who = escapeHtml(supervisor.name || "A supervisor");
  return send({
    to: supervisee.email,
    replyTo: supervisor.email,
    subject: `${supervisor.name || "A supervisor"} invited you to their ABA Virtual supervision portal`,
    html: layout({
      heading: "Supervision portal invitation",
      paragraphs: [
        `Hi ${escapeHtml(supervisee.name || "there")},`,
        `${who} (${escapeHtml(supervisor.email)}) would like to add your ABA Virtual account as their supervisee. If you accept, they will see the fieldwork hours, meetings and assignments you keep in the supervision portal. They won't see your password, purchases or anything else on your account.`,
        `Nothing changes unless you accept. Sign in with your existing account, then choose Accept or Decline. The invitation expires on ${escapeHtml(new Date(expiresAt).toUTCString().slice(0, 16))}.`,
        `If you weren't expecting this, you can ignore this email or decline.`,
      ],
      buttonLabel: "View invitation",
      buttonUrl: `${SITE_URL}/portal/invite#${encodeURIComponent(token)}`,
    }),
  });
}

/**
 * Forgot password. The link works once, within RESET_MINUTES; the token is
 * in the #fragment so it never reaches a server log.
 */
function sendPasswordReset({ user, token, minutes }) {
  return send({
    to: user.email,
    subject: "Reset your ABA Virtual password",
    html: layout({
      heading: "Reset your password",
      paragraphs: [
        `Hi ${escapeHtml(user.name || "there")},`,
        `Someone asked to reset the password for your ABA Virtual account. If it was you, use the button below within ${Number(minutes)} minutes. The link works once.`,
        `If you didn't ask for this, you can ignore this email: your password stays the same.`,
      ],
      buttonLabel: "Choose a new password",
      buttonUrl: `${SITE_URL}/reset-password#${encodeURIComponent(token)}`,
    }),
  });
}

/**
 * One-time email to Yearly customers after the price cut (§5). The sentence
 * is the spec's, filled from the migration's own numbers.
 */
function migrationCreditEmail({ user, oldPriceEur, newPriceEur, creditDays, newEndDate }) {
  return {
    to: user.email,
    subject: `We've added ${creditDays} days to your supervision portal plan`,
    html: layout({
      heading: "Extra days on your plan",
      paragraphs: [
        `Hi ${escapeHtml(user.name || "there")},`,
        `We've lowered the yearly Professional price to €${newPriceEur}. As you paid €${oldPriceEur}, we've added ${creditDays} days to your access. Your new end date is ${escapeHtml(newEndDate)}.`,
      ],
      buttonLabel: "Open the supervision portal",
      buttonUrl: `${SITE_URL}/portal/supervisees`,
    }),
  };
}

const sendMigrationCreditEmail = (details) => send(migrationCreditEmail(details));

/**
 * A ready-made HTML message (contact form, blog announcements). The caller
 * escapes anything that came from outside. Never throws.
 */
const sendHtml = ({ to, subject, html, replyTo }) => send({ to, subject, html, replyTo });

module.exports = {
  outbox, // test transports only
  escapeHtml,
  sendHtml,
  sendObservationReport,
  sendPaymentReminder,
  sendShareInvite,
  sendSuperviseeInvite,
  sendSuperviseeLinkInvite,
  sendPasswordReset,
  migrationCreditEmail,
  sendMigrationCreditEmail,
};
