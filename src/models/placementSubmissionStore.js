// Storage for placement submissions and their speaking-recording metadata.
// Production uses MongoDB. When the database is not connected every call fails with 503, so nothing is lost
// silently. Tests swap in an in-memory driver with setDriver().
const crypto = require("crypto");
const mongoose = require("mongoose");
const ApiError = require("../utils/ApiError");

// Learner session tokens last 60 days. Signed-in owners can still reach their attempt after that.
const TOKEN_TTL_MS = 60 * 24 * 60 * 60 * 1000;

const { Schema } = mongoose;

const placementSubmissionSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    status: { type: String, enum: ["started", "complete"], default: "started", index: true },
    reviewStatus: { type: String, enum: ["unreviewed", "draft", "final"], default: "unreviewed", index: true },
    name: { type: String, default: "", maxlength: 120 },
    email: { type: String, default: "", maxlength: 190, index: true },
    userId: { type: String, default: null, index: true },
    locale: { type: String, default: "" },
    tokenHash: { type: String, required: true },
    tokenExpiresAt: { type: Date, default: null },
    answers: { type: Schema.Types.Mixed, default: {} },
    sections: { type: Schema.Types.Mixed, default: {} },
    autoPoints: { type: Number, default: 0 },
    autoMax: { type: Number, default: 40 },
    writing: {
      A: { type: String, default: "" },
      B: { type: String, default: "" },
    },
    notes: { type: String, default: "" },
    speakingLog: { type: [Schema.Types.Mixed], default: [] },
    c1Writing: { type: String, default: "" },
    c1SubmittedAt: { type: Date, default: null },
    review: { type: Schema.Types.Mixed, default: {} },
    result: { type: Schema.Types.Mixed, default: null },
    reviewedBy: { type: String, default: null },
    completedAt: { type: Date, default: null },
    finalizedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const placementAudioSchema = new Schema(
  {
    submissionId: { type: String, required: true, index: true },
    part: { type: String, enum: ["A", "B", "C", "C1"], required: true },
    turn: { type: Number, required: true, min: 1, max: 3 },
    studentId: { type: String, default: null },
    storageProvider: { type: String, required: true },
    relativePath: { type: String, required: true },
    storedFilename: { type: String, required: true },
    originalFilename: { type: String, default: "" },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    uploadedAt: { type: Date, required: true },
  },
  { timestamps: false }
);
placementAudioSchema.index({ submissionId: 1, part: 1, turn: 1 }, { unique: true });

const PlacementSubmission =
  mongoose.models.PlacementSubmission || mongoose.model("PlacementSubmission", placementSubmissionSchema);
const PlacementAudio = mongoose.models.PlacementAudio || mongoose.model("PlacementAudio", placementAudioSchema);

function plain(doc) {
  if (!doc) return null;
  const { _id, __v, ...rest } = doc;
  return rest;
}

const mongoDriver = {
  name: "mongo",
  ready() {
    return mongoose.connection.readyState === 1;
  },
  async create(record) {
    return plain((await PlacementSubmission.create(record)).toObject());
  },
  async get(id) {
    return plain(await PlacementSubmission.findOne({ id }).lean());
  },
  async update(id, patch) {
    return plain(await PlacementSubmission.findOneAndUpdate({ id }, { $set: patch }, { new: true }).lean());
  },
  async list({ q, status, reviewStatus, userId, page, limit }) {
    const filter = {};
    if (userId) filter.userId = userId;
    if (status) filter.status = status;
    if (reviewStatus) filter.reviewStatus = reviewStatus;
    if (q) {
      const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ name: pattern }, { email: pattern }, { id: pattern }];
    }
    const [items, total] = await Promise.all([
      PlacementSubmission.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      PlacementSubmission.countDocuments(filter),
    ]);
    return { items: items.map(plain), total };
  },
  async upsertAudio(meta) {
    return plain(
      await PlacementAudio.findOneAndUpdate(
        { submissionId: meta.submissionId, part: meta.part, turn: meta.turn },
        { $set: meta },
        { upsert: true, new: true }
      ).lean()
    );
  },
  async getAudio(submissionId, part, turn) {
    return plain(await PlacementAudio.findOne({ submissionId, part, turn }).lean());
  },
  async listAudio(submissionId) {
    const items = await PlacementAudio.find({ submissionId }).sort({ part: 1, turn: 1 }).lean();
    return items.map(plain);
  },
};

let driver = mongoDriver;

function setDriver(next) {
  driver = next || mongoDriver;
}

function assertReady() {
  if (!driver.ready()) {
    throw new ApiError(503, "La evaluación no está disponible en este momento. Intenta de nuevo más tarde. / The assessment is unavailable right now. Please try again later.");
  }
}

// Tokens are random per submission. Only their SHA-256 hash is stored, so a database leak cannot be used
// to upload or read recordings.
function newToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function tokenMatches(token, storedHash) {
  if (typeof token !== "string" || !storedHash) return false;
  const a = Buffer.from(hashToken(token), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function createSubmission(fields) {
  assertReady();
  const id = crypto.randomUUID();
  const token = newToken();
  const tokenExpiresAt = new Date(Date.now() + TOKEN_TTL_MS);
  const created = await driver.create({ ...fields, id, tokenHash: hashToken(token), tokenExpiresAt, status: "started" });
  return { record: created, token };
}

async function getSubmission(id) {
  assertReady();
  return driver.get(id);
}

async function updateSubmission(id, patch) {
  assertReady();
  return driver.update(id, { ...patch });
}

async function listSubmissions(query) {
  assertReady();
  return driver.list(query);
}

async function upsertAudio(meta) {
  assertReady();
  return driver.upsertAudio(meta);
}

async function getAudio(submissionId, part, turn) {
  assertReady();
  return driver.getAudio(submissionId, part, turn);
}

async function listAudio(submissionId) {
  assertReady();
  return driver.listAudio(submissionId);
}

function tokenExpired(submission, now = new Date()) {
  return Boolean(submission && submission.tokenExpiresAt && new Date(submission.tokenExpiresAt) < now);
}

module.exports = {
  tokenExpired,
  createSubmission,
  getSubmission,
  updateSubmission,
  listSubmissions,
  upsertAudio,
  getAudio,
  listAudio,
  tokenMatches,
  setDriver,
  PlacementSubmission,
  PlacementAudio,
};
