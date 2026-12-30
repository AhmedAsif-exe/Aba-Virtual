const express = require("express");
// @sanity/webhook signs with the global Web Crypto API, which Node 18 only
// exposes on require("crypto"). Harmless on newer Node, where it exists.
if (!globalThis.crypto?.subtle) globalThis.crypto = require("crypto").webcrypto;
const router = express.Router();
const Subscriber = require("../Schema/Subscriber");
const AnnouncedPost = require("../Schema/AnnouncedPost");
const { createClient } = require("@sanity/client");
const imageUrlBuilder = require("@sanity/image-url");
const { isValidSignature, decodeSignatureHeader, SIGNATURE_HEADER_NAME } = require("@sanity/webhook");
const { sendHtml, escapeHtml } = require("../Services/mailer");
const { securityLog } = require("../Services/securityLog");

// Sanity is only used to build image URLs here; nothing is fetched.
const client = createClient({
  projectId: process.env.SANITY_PROJECT_ID,
  dataset: process.env.SANITY_DATASET,
  apiVersion: "2025-09-04",
  useCdn: false,
});
const builder = imageUrlBuilder(client);
const urlFor = (source) => builder.image(source);

const CONTACT_INBOX = "contact@abavirtual.net";
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/** A trimmed string no longer than `max`, or null. */
function field(value, max, { required = true } = {}) {
  if (value === undefined || value === null || value === "") return required ? null : "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed && required) return null;
  return trimmed.length <= max ? trimmed : null;
}

/* ------------------------------------------------------------------ *
 * Contact form
 * ------------------------------------------------------------------ */

router.post("/send", async (req, res) => {
  const body = req.body || {};
  const firstName = field(body.firstName, 100);
  const lastName = field(body.lastName, 100, { required: false });
  const email = field(body.email, 254);
  const phone = field(body.phone, 40, { required: false });
  const enquiryType = field(body.enquiryType, 100, { required: false });
  const message = field(body.message, 5000);
  if (firstName === null || lastName === null || phone === null || enquiryType === null || message === null) {
    return res.status(400).json({ success: false, error: "Please fill in your name and message" });
  }
  if (!email || !EMAIL_RE.test(email)) {
    return res.status(400).json({ success: false, error: "Please enter a valid email address" });
  }

  const sent = await sendHtml({
    to: CONTACT_INBOX,
    replyTo: email,
    // Subject lines can't carry new lines (nodemailer also strips them).
    subject: `Website enquiry: ${(enquiryType || "General").replace(/[\r\n]+/g, " ")}`,
    html: `
    <div style="font-family: Arial, sans-serif; padding: 20px; color: #333;">
      <h2 style="color: #4BB7BA; margin-bottom: 10px;">New Contact Form Submission</h2>
      <p style="margin: 5px 0;"><strong>Name:</strong> ${escapeHtml(firstName)} ${escapeHtml(lastName)}</p>
      <p style="margin: 5px 0;"><strong>Email:</strong> ${escapeHtml(email)}</p>
      <p style="margin: 5px 0;"><strong>Phone:</strong> ${escapeHtml(phone)}</p>
      <p style="margin: 5px 0;"><strong>Enquiry:</strong> ${escapeHtml(enquiryType)}</p>
      <h3 style="margin-top: 20px; color: #F97544;">Message</h3>
      <p style="background:#f9f9f9; padding: 15px; border-left: 4px solid #4BB7BA;">
        ${escapeHtml(message).replace(/\n/g, "<br>")}
      </p>
      <hr style="margin: 20px 0; border: none; border-top: 1px solid #ddd;">
      <p style="font-size: 12px; color: #888;">
        This email was automatically sent from the ABA Virtual contact form.
      </p>
    </div>`,
  });

  if (!sent) return res.status(500).json({ success: false, error: "Failed to send email" });
  return res.status(200).json({ success: true, message: "Email sent successfully" });
});

/* ------------------------------------------------------------------ *
 * New blog post → newsletter (Sanity webhook)
 * ------------------------------------------------------------------ */

// Signatures older than this are refused, so a captured request can't be
// replayed later. Announcements are also recorded per post (AnnouncedPost),
// so even a fresh replay never emails anyone twice.
const MAX_SIGNATURE_AGE_MS = 10 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

async function verifySanityWebhook(req) {
  const secret = process.env.SANITY_WEBHOOK_SECRET;
  if (!secret) return { ok: false, status: 503, reason: "secret_not_configured" };

  const signature = req.get(SIGNATURE_HEADER_NAME);
  if (!signature) return { ok: false, status: 401, reason: "missing_signature" };
  // The signature covers the exact bytes Sanity sent (captured in app.js),
  // never a re-serialised copy of the parsed body.
  if (!Buffer.isBuffer(req.rawBody) || !req.rawBody.length) {
    return { ok: false, status: 400, reason: "missing_raw_body" };
  }

  let timestamp;
  try {
    ({ timestamp } = decodeSignatureHeader(signature));
  } catch {
    return { ok: false, status: 401, reason: "malformed_signature" };
  }
  const valid = await isValidSignature(req.rawBody.toString("utf8"), signature, secret);
  if (!valid) return { ok: false, status: 401, reason: "invalid_signature" };

  const age = Date.now() - timestamp;
  if (age > MAX_SIGNATURE_AGE_MS || age < -MAX_CLOCK_SKEW_MS) {
    return { ok: false, status: 401, reason: "stale_signature" };
  }
  return { ok: true };
}

function announcementHtml({ _id, title, description, categories, createdAt, mainImageUrl, author }) {
  const site = String(process.env.FRONTEND_URL || "https://abavirtual.net").replace(/\/+$/, "");
  const postUrl = `${site}/blogs/${encodeURIComponent(_id)}`;
  return `
 <div style="max-width:600px;margin:20px auto;border:1px solid #ddd;border-radius:8px;overflow:hidden;font-family:Arial, sans-serif;background:#ffffff;">
  <img src="${escapeHtml(mainImageUrl)}" alt="" width="600" style="display:block;width:100%;height:auto;" />
  <div style="padding:16px;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:8px;">
      <tr>
        <td align="left">
          <span style="display:inline-block;background:#10B981;color:#fff;padding:4px 12px;border-radius:9999px;font-size:12px;font-weight:bold;text-align:center;">
            ${escapeHtml(categories)}
          </span>
        </td>
        <td align="right">
          <span style="font-size:12px;color:#555;">${escapeHtml(createdAt)}</span>
        </td>
      </tr>
    </table>
    <h2 style="font-size:22px;font-weight:700;color:#f97544;margin:0 0 8px 0;text-align:left;">
      ${escapeHtml(title)}
    </h2>
    <p style="font-size:14px;color:#555;line-height:1.5;margin:0 0 16px 0;text-align:left;">
      ${escapeHtml(description)}
    </p>
  </div>
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="padding:16px;color:#265c7e;">
    <tr>
      <td align="left" style="vertical-align:middle;">
        <table cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td style="vertical-align:middle;">
              <img src="${escapeHtml(author.imageUrl)}" alt="${escapeHtml(author.name)}" width="24" height="24"
                   style="border-radius:50%;background:#265c7e;display:block;" />
            </td>
            <td style="padding-left:8px;vertical-align:middle;">
              <span style="font-size:12px;line-height:1.4;">${escapeHtml(author.name)}</span>
            </td>
          </tr>
        </table>
      </td>
      <td align="right" style="vertical-align:middle;">
        <a href="${escapeHtml(postUrl)}"
           style="display:inline-block;border-radius:9999px;padding:8px 16px;background:#10B981;color:#fff;text-decoration:none;font-size:14px;font-family:Arial, sans-serif;">
          Read More
        </a>
      </td>
    </tr>
  </table>
</div>`;
}

const safeImageUrl = (source, build) => {
  try {
    return source ? build(urlFor(source)).url() : "";
  } catch {
    return "";
  }
};

router.post("/announce", async (req, res) => {
  const check = await verifySanityWebhook(req);
  if (!check.ok) {
    securityLog("webhook_rejected", req, { reason: check.reason });
    return res.status(check.status).json({ error: "Unauthorized" });
  }

  const body = req.body || {};
  const { _type, _id } = body;
  // Published blog posts only.
  if (_type !== "blog") return res.status(202).json({ skipped: "not a blog post" });
  if (typeof _id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(_id) || _id.startsWith("drafts.")) {
    return res.status(400).json({ error: "Invalid document id" });
  }
  const title = field(body.title, 300);
  if (!title) return res.status(400).json({ error: "Missing title" });

  // Claim the post first: only the request that inserts the row sends.
  try {
    await AnnouncedPost.create({ postId: _id, title });
  } catch (err) {
    if (err?.code === 11000) return res.status(200).json({ success: true, message: "Already announced" });
    console.error("[NEWSLETTER] could not record announcement:", err.message);
    return res.status(500).json({ error: "Failed to send newsletter" });
  }

  try {
    const categories = Array.isArray(body.categories)
      ? body.categories.filter((c) => typeof c === "string").join(", ")
      : typeof body.categories === "string"
        ? body.categories
        : "";
    const created = new Date(body._createdAt);
    const html = announcementHtml({
      _id,
      title,
      description: typeof body.description === "string" ? body.description.slice(0, 2000) : "",
      categories: categories.slice(0, 200),
      createdAt: Number.isNaN(created.getTime())
        ? ""
        : created.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
      mainImageUrl: safeImageUrl(body.mainImage, (b) => b.width(800)),
      author: {
        name: typeof body.authors?.[0]?.name === "string" ? body.authors[0].name.slice(0, 100) : "ABA Virtual",
        imageUrl: safeImageUrl(body.authors?.[0]?.image, (b) => b.width(100).height(100)),
      },
    });

    const subscribers = await Subscriber.find().select("email").lean();
    let sent = 0;
    for (const sub of subscribers) {
      if (await sendHtml({ to: sub.email, subject: `New on the ABA Virtual blog: ${title}`, html })) sent += 1;
    }
    await AnnouncedPost.updateOne({ postId: _id }, { $set: { recipients: subscribers.length, sent } });
    console.log(`[NEWSLETTER] post ${_id} sent to ${sent}/${subscribers.length}`);
    return res.json({ success: true, sent, recipients: subscribers.length });
  } catch (err) {
    console.error("[NEWSLETTER] failed:", err.message);
    return res.status(500).json({ error: "Failed to send newsletter" });
  }
});

module.exports = router;
module.exports.verifySanityWebhook = verifySanityWebhook;
