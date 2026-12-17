const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { setup, request, addUser, bearer, SAMPLES, perfectAnswers, FULL_LOG } = require("./support/placementHarness");
const { scoreAutoAnswers, normalizeAnswers } = require("../src/utils/placementScoring");
const { PLACEMENT_ANSWER_KEYS } = require("../src/data/placementAnswerKeys");
const env = require("../src/config/env");

const AUDIO_BYTES_LIMIT = env.placement.maxAudioBytes;

function withEnv(fn) {
  return async () => {
    const ctx = await setup();
    try {
      await fn(ctx);
    } finally {
      await ctx.close();
    }
  };
}

const validIntake = (extra = {}) => ({
  answers: perfectAnswers(),
  name: "Ana Pérez",
  email: "ana@example.test",
  writing: { A: "Hello, I am Ana.", B: "I recommend online classes." },
  notes: "notes",
  ...extra,
});

async function createAttempt(ctx, body = validIntake(), headers = {}) {
  const res = await request(ctx.server, { method: "POST", path: "/api/placement/submissions", body, headers });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data; // { id, token, status }
}

async function upload(ctx, id, token, part, turn, buffer, mime = "audio/webm") {
  return request(ctx.server, {
    method: "POST",
    path: `/api/placement/submissions/${id}/audio/${part}/${turn}`,
    headers: { "Content-Type": mime, "X-Placement-Token": token, "X-File-Name": "clip.webm" },
    body: buffer,
  });
}

async function finishSpeakingAudio(ctx, id, token) {
  for (const entry of FULL_LOG) {
    const res = await upload(ctx, id, token, entry.part, entry.turn, SAMPLES.webm);
    assert.equal(res.status, 201);
  }
}

// ----- Server-side scoring -----

test("answer keys cover items 1–30 and the sections total 40 points", () => {
  assert.equal(Object.keys(PLACEMENT_ANSWER_KEYS).length, 30);
  assert.equal(scoreAutoAnswers(perfectAnswers()).points, 40);
});

test("blank answers score zero and unknown letters or numbers are dropped", () => {
  const blank = scoreAutoAnswers({});
  assert.equal(blank.points, 0);
  assert.deepEqual(normalizeAnswers({ 1: "B", 2: "D", 99: "A", 3: 7 }), { 1: "B" });
  assert.throws(() => normalizeAnswers(["B"]), TypeError);
});

// ----- Learner: create, status, token -----

test("creating an attempt returns an id and a one-time token, and never a score", withEnv(async (ctx) => {
  const res = await request(ctx.server, { method: "POST", path: "/api/placement/submissions", body: validIntake() });
  assert.equal(res.status, 201);
  assert.ok(res.body.data.token.length >= 40);
  const text = JSON.stringify(res.body);
  assert.ok(!/autoPoints|points|score|unit|cefr/i.test(text), "response must not reveal a score or unit");
  const stored = await ctx.driver.get(res.body.data.id);
  assert.notEqual(stored.tokenHash, res.body.data.token, "only a hash of the token is stored");
  assert.equal(stored.autoPoints, 40);
}));

test("name and email are required at intake", withEnv(async (ctx) => {
  const res = await request(ctx.server, { method: "POST", path: "/api/placement/submissions", body: validIntake({ name: "A", email: "nope" }) });
  assert.equal(res.status, 400);
}));

test("every attempt endpoint requires the attempt's token", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  const missing = await request(ctx.server, { method: "GET", path: `/api/placement/submissions/${attempt.id}/status` });
  assert.equal(missing.status, 401);
  const wrong = await request(ctx.server, {
    method: "GET",
    path: `/api/placement/submissions/${attempt.id}/status`,
    headers: { "X-Placement-Token": "x".repeat(43) },
  });
  assert.equal(wrong.status, 404, "a wrong token gets the same answer as an unknown id");
  const ok = await request(ctx.server, {
    method: "GET",
    path: `/api/placement/submissions/${attempt.id}/status`,
    headers: { "X-Placement-Token": attempt.token },
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.data.uploaded, []);
}));

test("the database being down gives a 503 and nothing is reported as saved", withEnv(async (ctx) => {
  ctx.driver.ready = () => false;
  const res = await request(ctx.server, { method: "POST", path: "/api/placement/submissions", body: validIntake() });
  assert.equal(res.status, 503);
  assert.equal(res.body.data, undefined);
}));

// ----- Audio upload: validation and failure handling -----

test("a valid webm upload is stored under the submission folder with metadata", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  const res = await upload(ctx, attempt.id, attempt.token, "A", 1, SAMPLES.webm);
  assert.equal(res.status, 201);
  const meta = await ctx.driver.getAudio(attempt.id, "A", 1);
  assert.equal(meta.mimeType, "audio/webm");
  assert.equal(meta.sizeBytes, SAMPLES.webm.length);
  assert.equal(meta.originalFilename, "clip.webm");
  assert.match(meta.relativePath, new RegExp(`^${attempt.id}/[0-9a-f-]{36}\\.webm$`));
  assert.ok(fs.existsSync(path.join(ctx.storage.root, meta.relativePath)));
  assert.ok(!meta.storedFilename.includes("clip"), "the browser's filename is never used on disk");
}));

test("ogg and mp4 recordings are accepted when the bytes match", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  assert.equal((await upload(ctx, attempt.id, attempt.token, "A", 1, SAMPLES.ogg, "audio/ogg;codecs=opus")).status, 201);
  assert.equal((await upload(ctx, attempt.id, attempt.token, "A", 2, SAMPLES.mp4, "audio/mp4")).status, 201);
}));

test("a file whose bytes do not match its declared type is refused", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  const res = await upload(ctx, attempt.id, attempt.token, "A", 1, Buffer.from("this is not audio at all"), "audio/webm");
  assert.equal(res.status, 415);
  assert.equal(await ctx.driver.getAudio(attempt.id, "A", 1), null);
}));

test("unsupported content types and empty bodies are refused", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  const wrongType = await upload(ctx, attempt.id, attempt.token, "A", 1, SAMPLES.webm, "image/png");
  assert.equal(wrongType.status, 415);
  const empty = await request(ctx.server, {
    method: "POST",
    path: `/api/placement/submissions/${attempt.id}/audio/A/1`,
    headers: { "Content-Type": "audio/webm", "X-Placement-Token": attempt.token },
    body: Buffer.alloc(0),
  });
  assert.equal(empty.status, 415);
}));

test("a recording over the configured size limit is refused with 413", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  const tooBig = Buffer.concat([SAMPLES.webm, Buffer.alloc(AUDIO_BYTES_LIMIT)]);
  const res = await upload(ctx, attempt.id, attempt.token, "A", 1, tooBig);
  assert.equal(res.status, 413);
  assert.equal(await ctx.driver.getAudio(attempt.id, "A", 1), null);
}));

test("part and turn must be valid", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  assert.equal((await upload(ctx, attempt.id, attempt.token, "D", 1, SAMPLES.webm)).status, 400);
  assert.equal((await upload(ctx, attempt.id, attempt.token, "A", 4, SAMPLES.webm)).status, 400);
  assert.equal((await upload(ctx, attempt.id, attempt.token, "A", 0, SAMPLES.webm)).status, 400);
}));

test("retrying the same turn replaces the earlier file and leaves no orphan behind", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  await upload(ctx, attempt.id, attempt.token, "B", 2, SAMPLES.webm);
  const first = await ctx.driver.getAudio(attempt.id, "B", 2);
  await upload(ctx, attempt.id, attempt.token, "B", 2, SAMPLES.ogg, "audio/ogg");
  const second = await ctx.driver.getAudio(attempt.id, "B", 2);
  assert.notEqual(first.relativePath, second.relativePath);
  assert.ok(!fs.existsSync(path.join(ctx.storage.root, first.relativePath)), "the replaced file must be removed");
  assert.ok(fs.existsSync(path.join(ctx.storage.root, second.relativePath)));
  const folder = fs.readdirSync(path.join(ctx.storage.root, attempt.id));
  assert.equal(folder.length, 1);
}));

test("when storage fails the learner gets an error and no metadata is written", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  ctx.storage.save = async () => {
    const error = new Error("disk gone");
    error.status = 503;
    throw error;
  };
  const res = await upload(ctx, attempt.id, attempt.token, "C", 3, SAMPLES.webm);
  assert.equal(res.status, 503);
  assert.equal(await ctx.driver.getAudio(attempt.id, "C", 3), null);
}));

// ----- Finalize: the exam cannot report success while required audio is missing -----

test("finalize is refused and lists missing recordings", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  await upload(ctx, attempt.id, attempt.token, "A", 1, SAMPLES.webm);
  const res = await request(ctx.server, {
    method: "POST",
    path: `/api/placement/submissions/${attempt.id}/finalize`,
    headers: { "X-Placement-Token": attempt.token },
    body: { speakingLog: FULL_LOG },
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.missing.length, 8);
  const stored = await ctx.driver.get(attempt.id);
  assert.equal(stored.status, "started", "the attempt must not be marked complete");
}));

test("skipped turns do not need a recording", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  const log = FULL_LOG.map((e) => ({ ...e, skipped: e.part === "B" && e.turn === 2 }));
  for (const entry of log) {
    if (!entry.skipped) await upload(ctx, attempt.id, attempt.token, entry.part, entry.turn, SAMPLES.webm);
  }
  const res = await request(ctx.server, {
    method: "POST",
    path: `/api/placement/submissions/${attempt.id}/finalize`,
    headers: { "X-Placement-Token": attempt.token },
    body: { speakingLog: log },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, "complete");
}));

test("a complete attempt finalizes once and is idempotent", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  await finishSpeakingAudio(ctx, attempt.id, attempt.token);
  const body = { speakingLog: FULL_LOG };
  const headers = { "X-Placement-Token": attempt.token };
  assert.equal((await request(ctx.server, { method: "POST", path: `/api/placement/submissions/${attempt.id}/finalize`, headers, body })).status, 200);
  assert.equal((await request(ctx.server, { method: "POST", path: `/api/placement/submissions/${attempt.id}/finalize`, headers, body })).status, 200);
  const late = await upload(ctx, attempt.id, attempt.token, "A", 1, SAMPLES.webm);
  assert.equal(late.status, 409, "no new recordings after completion");
}));

test("a speaking log with a missing or repeated turn is refused", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  const short = FULL_LOG.slice(0, 8).concat(FULL_LOG[0]);
  const res = await request(ctx.server, {
    method: "POST",
    path: `/api/placement/submissions/${attempt.id}/finalize`,
    headers: { "X-Placement-Token": attempt.token },
    body: { speakingLog: short },
  });
  assert.equal(res.status, 400);
}));

// ----- C1 extension: closed until the evaluator opens it -----

test("the advanced check is closed until the evaluator enables it", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  const res = await request(ctx.server, {
    method: "GET",
    path: `/api/placement/submissions/${attempt.id}/c1`,
    headers: { "X-Placement-Token": attempt.token },
  });
  assert.equal(res.status, 403);
}));

test("once enabled, the C1 writing is word-checked and stored", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  await finishSpeakingAudio(ctx, attempt.id, attempt.token);
  await request(ctx.server, { method: "POST", path: `/api/placement/submissions/${attempt.id}/finalize`, headers: { "X-Placement-Token": attempt.token }, body: { speakingLog: FULL_LOG } });
  await ctx.driver.update(attempt.id, { review: { c1: { enabled: true } } });

  const headers = { "X-Placement-Token": attempt.token };
  const content = await request(ctx.server, { method: "GET", path: `/api/placement/submissions/${attempt.id}/c1`, headers });
  assert.equal(content.status, 200);
  assert.equal(content.body.data.followUps.length, 3);
  assert.equal(content.body.data.notes.length, 2);

  const short = await request(ctx.server, { method: "POST", path: `/api/placement/submissions/${attempt.id}/c1`, headers, body: { writing: "too short" } });
  assert.equal(short.status, 400);

  const words = Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ");
  const ok = await request(ctx.server, { method: "POST", path: `/api/placement/submissions/${attempt.id}/c1`, headers, body: { writing: words } });
  assert.equal(ok.status, 201);
  const stored = await ctx.driver.get(attempt.id);
  assert.equal(stored.c1Writing, words);
}));

// ----- Evaluator and administrator permissions -----

test("evaluator routes require a signed-in reviewer", withEnv(async (ctx) => {
  const anonymous = await request(ctx.server, { method: "GET", path: "/api/placement/admin/submissions" });
  assert.equal(anonymous.status, 401);

  const student = addUser("student");
  const denied = await request(ctx.server, { method: "GET", path: "/api/placement/admin/submissions", headers: { Authorization: bearer(student) } });
  assert.equal(denied.status, 403);

  const evaluator = addUser("evaluator");
  const allowed = await request(ctx.server, { method: "GET", path: "/api/placement/admin/submissions", headers: { Authorization: bearer(evaluator) } });
  assert.equal(allowed.status, 200);
}));

test("students and anonymous learners cannot read recordings through the evaluator route", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  await upload(ctx, attempt.id, attempt.token, "A", 1, SAMPLES.webm);
  const url = `/api/placement/admin/submissions/${attempt.id}/audio/A/1`;
  assert.equal((await request(ctx.server, { method: "GET", path: url })).status, 401);
  const student = addUser("student");
  assert.equal((await request(ctx.server, { method: "GET", path: url, headers: { Authorization: bearer(student) } })).status, 403);
}));

test("an evaluator can stream a recording with private, non-sniffable headers", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  await upload(ctx, attempt.id, attempt.token, "A", 1, SAMPLES.webm);
  const evaluator = addUser("evaluator");
  const res = await request(ctx.server, {
    method: "GET",
    path: `/api/placement/admin/submissions/${attempt.id}/audio/A/1`,
    headers: { Authorization: bearer(evaluator) },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers["content-type"], "audio/webm");
  assert.equal(res.headers["cache-control"], "private, no-store");
  assert.equal(res.headers["x-content-type-options"], "nosniff");
  assert.deepEqual(res.raw, SAMPLES.webm);
}));

test("the evaluator detail view hides the token hash and file paths", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  await upload(ctx, attempt.id, attempt.token, "A", 1, SAMPLES.webm);
  const evaluator = addUser("evaluator");
  const res = await request(ctx.server, { method: "GET", path: `/api/placement/admin/submissions/${attempt.id}`, headers: { Authorization: bearer(evaluator) } });
  assert.equal(res.status, 200);
  const text = JSON.stringify(res.body);
  assert.ok(!text.includes("tokenHash"));
  assert.ok(!text.includes("relativePath"));
  assert.equal(res.body.data.audio[0].part, "A");
  assert.equal(res.body.data.guide.partB.branches.length, 4);
}));

test("the admin list supports search and filters, and a page size cap", withEnv(async (ctx) => {
  await createAttempt(ctx, validIntake({ name: "Maria Lopez", email: "maria@example.test" }));
  await createAttempt(ctx, validIntake({ name: "Juan Ruiz", email: "juan@example.test" }));
  const evaluator = addUser("evaluator");
  const auth = { Authorization: bearer(evaluator) };
  const search = await request(ctx.server, { method: "GET", path: "/api/placement/admin/submissions?q=maria", headers: auth });
  assert.equal(search.body.data.total, 1);
  assert.equal(search.body.data.items[0].name, "Maria Lopez");
  const complete = await request(ctx.server, { method: "GET", path: "/api/placement/admin/submissions?status=complete", headers: auth });
  assert.equal(complete.body.data.total, 0);
  const capped = await request(ctx.server, { method: "GET", path: "/api/placement/admin/submissions?limit=9999", headers: auth });
  assert.equal(capped.body.data.limit, 100);
}));

test("the review rejects invalid ratings and is locked once final", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  await finishSpeakingAudio(ctx, attempt.id, attempt.token);
  await request(ctx.server, { method: "POST", path: `/api/placement/submissions/${attempt.id}/finalize`, headers: { "X-Placement-Token": attempt.token }, body: { speakingLog: FULL_LOG } });
  const evaluator = addUser("evaluator");
  const auth = { Authorization: bearer(evaluator) };
  const url = `/api/placement/admin/submissions/${attempt.id}/review`;

  const bad = await request(ctx.server, { method: "PATCH", path: url, headers: auth, body: { writing: { ratings: [5, 0, 0, 0, 0] } } });
  assert.equal(bad.status, 400);

  const saved = await request(ctx.server, {
    method: "PATCH",
    path: url,
    headers: auth,
    body: { writing: { ratings: [3, 2, 2, 2, 2] }, speaking: { ratings: [2, 2, 2, 2, 2], branches: { B: ["branch_2"], C: ["hybrid"] }, partBEvidence: { changeRequested: true } }, comments: "Clear and organised.", c1: { enabled: false }, report: { strengths: "Keeps a clear structure.", firstGoal: "Practise past tense in short stories." } },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.data.reviewStatus, "draft");
  assert.deepEqual(saved.body.data.missing, []);

  const finalized = await request(ctx.server, { method: "POST", path: `/api/placement/admin/submissions/${attempt.id}/finalize`, headers: auth });
  assert.equal(finalized.status, 200);
  assert.equal(finalized.body.data.result.total, 40 + 22 + 20);
  assert.equal(finalized.body.data.result.unit, 19);

  const locked = await request(ctx.server, { method: "PATCH", path: url, headers: auth, body: { comments: "changed" } });
  assert.equal(locked.status, 409);
}));

test("finalizing a review is refused while required items are missing", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  await finishSpeakingAudio(ctx, attempt.id, attempt.token);
  await request(ctx.server, { method: "POST", path: `/api/placement/submissions/${attempt.id}/finalize`, headers: { "X-Placement-Token": attempt.token }, body: { speakingLog: FULL_LOG } });
  const evaluator = addUser("evaluator");
  const res = await request(ctx.server, { method: "POST", path: `/api/placement/admin/submissions/${attempt.id}/finalize`, headers: { Authorization: bearer(evaluator) } });
  assert.equal(res.status, 409);
  assert.ok(res.body.missing.includes("writing ratings"));
}));

// ----- Report -----

test("the PDF report is refused until the review is final", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  const evaluator = addUser("evaluator");
  const res = await request(ctx.server, { method: "GET", path: `/api/placement/admin/submissions/${attempt.id}/report.pdf`, headers: { Authorization: bearer(evaluator) } });
  assert.equal(res.status, 409);
}));

test("a final report downloads as a PDF for evaluators, and students see only their own", withEnv(async (ctx) => {
  const student = addUser("student");
  const attempt = await createAttempt(ctx, validIntake(), { Authorization: bearer(student) });
  await finishSpeakingAudio(ctx, attempt.id, attempt.token);
  await request(ctx.server, { method: "POST", path: `/api/placement/submissions/${attempt.id}/finalize`, headers: { "X-Placement-Token": attempt.token }, body: { speakingLog: FULL_LOG } });
  const evaluator = addUser("evaluator");
  const reviewerAuth = { Authorization: bearer(evaluator) };
  await request(ctx.server, {
    method: "PATCH",
    path: `/api/placement/admin/submissions/${attempt.id}/review`,
    headers: reviewerAuth,
    body: {
      writing: { ratings: [3, 3, 3, 3, 3] },
      speaking: { ratings: [3, 3, 3, 3, 3], branches: { B: ["standard"], C: ["one_long_class"] }, partBEvidence: { conflictExplained: true } },
      comments: "Excellent progress.",
      c1: { enabled: true, decision: "unit_23", evidence: "Integrated both sources." },
      report: { strengths: "Keeps a clear structure.", firstGoal: "Practise past tense in short stories." },
      
    },
  });
  const final = await request(ctx.server, { method: "POST", path: `/api/placement/admin/submissions/${attempt.id}/finalize`, headers: reviewerAuth });
  assert.equal(final.status, 200);

  const pdf = await request(ctx.server, { method: "GET", path: `/api/placement/admin/submissions/${attempt.id}/report.pdf`, headers: reviewerAuth });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers["content-type"], "application/pdf");
  assert.equal(pdf.raw.subarray(0, 5).toString("ascii"), "%PDF-");

  const own = await request(ctx.server, { method: "GET", path: `/api/placement/reports/${attempt.id}/pdf`, headers: { Authorization: bearer(student) } });
  assert.equal(own.status, 200);
  assert.equal(own.raw.subarray(0, 5).toString("ascii"), "%PDF-");

  const other = addUser("student");
  const denied = await request(ctx.server, { method: "GET", path: `/api/placement/reports/${attempt.id}/pdf`, headers: { Authorization: bearer(other) } });
  assert.equal(denied.status, 404);

  const list = await request(ctx.server, { method: "GET", path: "/api/placement/reports/mine", headers: { Authorization: bearer(student) } });
  assert.equal(list.body.data.items.length, 1);
  assert.equal(list.body.data.items[0].id, attempt.id);
}));

test("learner status responses never reveal a score or unit", withEnv(async (ctx) => {
  const attempt = await createAttempt(ctx);
  const res = await request(ctx.server, { method: "GET", path: `/api/placement/submissions/${attempt.id}/status`, headers: { "X-Placement-Token": attempt.token } });
  const text = JSON.stringify(res.body);
  assert.ok(!/points|score|unit|cefr|total/i.test(text));
}));
