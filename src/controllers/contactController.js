const contactModel = require("../models/contactModel");
const ApiError = require("../utils/ApiError");
const asyncHandler = require("../utils/asyncHandler");

// A single address may send at most this many messages per window. The form is
// public, so without this a script could fill the table in seconds.
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX = 5;

function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length) return forwarded.split(",")[0].trim();
  return req.ip || null;
}

async function enforceRateLimit(email, ipAddress) {
  const since = new Date(Date.now() - RATE_LIMIT_WINDOW_MS);
  const recent = await contactModel.countRecent({ email, ipAddress, since });
  if (recent >= RATE_LIMIT_MAX) {
    throw new ApiError(429, "Too many messages sent recently. Please try again later.");
  }
}

const submit = asyncHandler(async (req, res) => {
  const { name, email, organization, inquiryType, subject, message, locale, phone } = req.body;
  const normalizedEmail = email.trim().toLowerCase();
  const ipAddress = clientIp(req);

  await enforceRateLimit(normalizedEmail, ipAddress);

  const created = await contactModel.create({
    name: name.trim(),
    email: normalizedEmail,
    organization: organization ? organization.trim() : null,
    inquiryType: inquiryType || "other",
    subject: subject.trim(),
    message: message.trim(),
    phone: phone ? phone.trim() : null,
    locale: locale || "en",
    ipAddress,
    userAgent: (req.headers["user-agent"] || "").slice(0, 255) || null,
  });

  res.status(201).json({
    success: true,
    message: "Thank you — your message has been received.",
    data: { id: created.id },
  });
});

// Partnership form (PDF page 12). Stored in the same inbox as contact messages, as inquiryType "partner".
const submitPartner = asyncHandler(async (req, res) => {
  const { institution, contactName, contactRole, institutionalEmail, groupSize, phone, city, locale } = req.body;
  const normalizedEmail = institutionalEmail.trim().toLowerCase();
  const ipAddress = clientIp(req);

  await enforceRateLimit(normalizedEmail, ipAddress);

  const created = await contactModel.create({
    name: contactName.trim(),
    email: normalizedEmail,
    organization: institution.trim(),
    inquiryType: "partner",
    subject: "Partnership inquiry",
    contactRole: contactRole.trim(),
    groupSize: Number(groupSize),
    phone: phone ? phone.trim() : null,
    city: city ? city.trim() : null,
    locale: locale || "en",
    ipAddress,
    userAgent: (req.headers["user-agent"] || "").slice(0, 255) || null,
  });

  res.status(201).json({
    success: true,
    message: "Thank you — your partnership request has been received.",
    data: { id: created.id },
  });
});

// Admin-only inbox for the messages the public form collects.
const list = asyncHandler(async (req, res) => {
  const { status, limit, offset } = req.query;
  const rows = await contactModel.list({
    status: ["new", "read", "archived"].includes(status) ? status : null,
    limit: Math.min(Number(limit) || 50, 200),
    offset: Number(offset) || 0,
  });

  res.json({ success: true, data: rows.map(contactModel.toPublic) });
});

module.exports = { submit, submitPartner, list };
