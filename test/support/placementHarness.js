// Functional tests disable rate limiting; the limiter has its own test.
process.env.PLACEMENT_RATE_LIMIT_DISABLED = "true";

// Shared test harness for the placement suites. Uses an in-memory store driver and a temporary upload folder,
// so tests never touch MongoDB or the real uploads directory.
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const jwt = require("jsonwebtoken");

const env = require("../../src/config/env");
const app = require("../../src/app");
const store = require("../../src/models/placementSubmissionStore");
const userModel = require("../../src/models/userModel");
const placementController = require("../../src/controllers/placementController");
const { createLocalStorage } = require("../../src/services/placementAudioStorage");

function memoryDriver() {
  const submissions = new Map();
  const audio = new Map();
  const clone = (value) => (value ? JSON.parse(JSON.stringify(value)) : null);
  const revive = (doc) => {
    if (!doc) return null;
    const copy = { ...doc };
    for (const key of ["createdAt", "updatedAt", "completedAt", "finalizedAt", "submittedAt", "c1SubmittedAt", "uploadedAt", "tokenExpiresAt"]) {
      if (copy[key]) copy[key] = new Date(copy[key]);
    }
    return copy;
  };
  return {
    name: "memory",
    submissions,
    audio,
    ready: () => true,
    async create(record) {
      const doc = { ...record, createdAt: new Date(), updatedAt: new Date() };
      submissions.set(doc.id, clone(doc));
      return revive(clone(doc));
    },
    async get(id) {
      return revive(clone(submissions.get(id)));
    },
    async update(id, patch) {
      const current = submissions.get(id);
      if (!current) return null;
      const next = { ...current, ...clone(patch), updatedAt: new Date().toISOString() };
      submissions.set(id, next);
      return revive(clone(next));
    },
    async list({ q, status, reviewStatus, userId, page, limit }) {
      let items = [...submissions.values()].filter((s) => {
        if (status && s.status !== status) return false;
        if (reviewStatus && s.reviewStatus !== reviewStatus) return false;
        if (userId && s.userId !== userId) return false;
        if (q) {
          const needle = q.toLowerCase();
          return [s.name, s.email, s.id].some((v) => String(v || "").toLowerCase().includes(needle));
        }
        return true;
      });
      items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      const total = items.length;
      items = items.slice((page - 1) * limit, page * limit);
      return { items: items.map((s) => revive(clone(s))), total };
    },
    async upsertAudio(meta) {
      const key = `${meta.submissionId}|${meta.part}|${meta.turn}`;
      const next = { ...(audio.get(key) || {}), ...clone(meta) };
      audio.set(key, next);
      return revive(clone(next));
    },
    async getAudio(submissionId, part, turn) {
      return revive(clone(audio.get(`${submissionId}|${part}|${turn}`)));
    },
    async listAudio(submissionId) {
      return [...audio.values()].filter((a) => a.submissionId === submissionId).map((a) => revive(clone(a)));
    },
  };
}

// Sample recording headers. Only the first bytes matter for format detection.
const SAMPLES = {
  webm: Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(256, 7)]),
  ogg: Buffer.concat([Buffer.from("OggS"), Buffer.alloc(256, 5)]),
  mp4: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftyp"), Buffer.alloc(256, 3)]),
};

const users = new Map();
function addUser(role, id = crypto.randomUUID()) {
  const user = { id, fullName: `${role} user`, email: `${id.slice(0, 6)}@example.test`, role, isActive: true };
  users.set(id, user);
  return user;
}

function bearer(user) {
  return `Bearer ${jwt.sign({ sub: user.id }, env.jwtSecret)}`;
}

// Replaces the user lookup used by requireAuth/optionalAuth with the in-memory users above.
const originalFindById = userModel.findById;
function installUserLookup() {
  userModel.findById = async (id) => {
    const user = users.get(id);
    return user ? { ...user, id: user.id } : null;
  };
  // toPublic expects a document-like object; the stub already has the fields it reads.
}

function restoreUserLookup() {
  userModel.findById = originalFindById;
}

// Creates an isolated environment: memory store, temp storage root, stubbed users.
async function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sb-placement-"));
  const storage = createLocalStorage({ rootDir: path.join(root, "speaking"), minFreeBytes: 0 });
  const driver = memoryDriver();
  store.setDriver(driver);
  placementController.setStorage(storage);
  installUserLookup();
  users.clear();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    root,
    storage,
    driver,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      store.setDriver(null);
      placementController.setStorage(null);
      restoreUserLookup();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

// Minimal HTTP client. `body` may be a Buffer (sent raw), a string, or a JSON-serialisable value.
function request(server, { method = "GET", path: urlPath, headers = {}, body } = {}) {
  const { port } = server.address();
  let payload = null;
  const finalHeaders = { ...headers };
  if (Buffer.isBuffer(body)) {
    payload = body;
  } else if (body !== undefined) {
    payload = Buffer.from(JSON.stringify(body));
    finalHeaders["Content-Type"] = finalHeaders["Content-Type"] || "application/json";
  }
  if (payload) finalHeaders["Content-Length"] = Buffer.byteLength(payload);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: urlPath, method, headers: finalHeaders }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const buffer = Buffer.concat(chunks);
        const type = res.headers["content-type"] || "";
        let parsed = buffer;
        if (type.includes("application/json")) parsed = JSON.parse(buffer.toString("utf8") || "null");
        resolve({ status: res.statusCode, headers: res.headers, body: parsed, raw: buffer });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// A complete, valid answer sheet built from the server's own keys (test-only access to the keys).
function perfectAnswers() {
  const { PLACEMENT_ANSWER_KEYS } = require("../../src/data/placementAnswerKeys");
  return { ...PLACEMENT_ANSWER_KEYS };
}

const FULL_LOG = ["A", "B", "C"].flatMap((part) => [1, 2, 3].map((turn) => ({ part, turn, skipped: false, repeated: false })));

module.exports = { setup, request, addUser, bearer, SAMPLES, perfectAnswers, FULL_LOG, users };
