const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const http = require("http");

const { setup, request, addUser, bearer, SAMPLES, perfectAnswers, FULL_LOG } = require("./support/placementHarness");
const { createPlacementLimiter } = require("../src/middleware/placementRateLimit");
const { renderPlacementReport } = require("../src/utils/placementReportPdf");

function withCtx(fn) {
  return async () => {
    const ctx = await setup();
    try {
      await fn(ctx);
    } finally {
      await ctx.close();
    }
  };
}

async function signedInAttempt(ctx, user) {
  const res = await request(ctx.server, {
    method: "POST",
    path: "/api/placement/submissions",
    headers: { Authorization: bearer(user) },
    body: { answers: perfectAnswers(), name: "Student Name", email: user.email },
  });
  assert.equal(res.status, 201);
  return res.body.data;
}

async function completeAttempt(ctx, id, token) {
  for (const e of FULL_LOG) {
    const res = await request(ctx.server, {
      method: "POST",
      path: `/api/placement/submissions/${id}/audio/${e.part}/${e.turn}`,
      headers: { "Content-Type": "audio/webm", "X-Placement-Token": token },
      body: SAMPLES.webm,
    });
    assert.equal(res.status, 201);
  }
  const res = await request(ctx.server, {
    method: "POST",
    path: `/api/placement/submissions/${id}/finalize`,
    headers: { "X-Placement-Token": token },
    body: { speakingLog: FULL_LOG },
  });
  assert.equal(res.status, 200);
}

const FINAL_REVIEW = {
  writing: { ratings: [3, 3, 3, 3, 3] },
  speaking: { ratings: [3, 3, 3, 3, 3], branches: { B: ["standard"], C: ["standard"] }, partBEvidence: { conflictExplained: true } },
  comments: "Clear and organised.",
  report: { strengths: "Keeps a clear structure.", firstGoal: "Practise past tense in short stories.", reviewDate: "2027-02-01" },
  c1: { enabled: false },
};

// ----- Owner access -----

test("the signed-in owner can read their attempt status without the token", withCtx(async (ctx) => {
  const owner = addUser("student");
  const attempt = await signedInAttempt(ctx, owner);
  const res = await request(ctx.server, { method: "GET", path: `/api/placement/submissions/${attempt.id}/status`, headers: { Authorization: bearer(owner) } });
  assert.equal(res.status, 200);
}));

test("another signed-in student cannot use the owner path, and anonymous access needs the token", withCtx(async (ctx) => {
  const owner = addUser("student");
  const stranger = addUser("student");
  const attempt = await signedInAttempt(ctx, owner);
  const asStranger = await request(ctx.server, { method: "GET", path: `/api/placement/submissions/${attempt.id}/status`, headers: { Authorization: bearer(stranger) } });
  assert.equal(asStranger.status, 401);
  const anonymous = await request(ctx.server, { method: "GET", path: `/api/placement/submissions/${attempt.id}/status` });
  assert.equal(anonymous.status, 401);
}));

test("an expired token gets a clear 401, and a valid one still works", withCtx(async (ctx) => {
  const res = await request(ctx.server, { method: "POST", path: "/api/placement/submissions", body: { answers: perfectAnswers(), name: "Ana Pérez", email: "ana@example.test" } });
  const { id, token } = res.body.data;
  await ctx.driver.update(id, { tokenExpiresAt: new Date(Date.now() - 1000) });
  const expired = await request(ctx.server, { method: "GET", path: `/api/placement/submissions/${id}/status`, headers: { "X-Placement-Token": token } });
  assert.equal(expired.status, 401);
  assert.match(expired.body.message, /expired/);
  await ctx.driver.update(id, { tokenExpiresAt: new Date(Date.now() + 60_000) });
  const valid = await request(ctx.server, { method: "GET", path: `/api/placement/submissions/${id}/status`, headers: { "X-Placement-Token": token } });
  assert.equal(valid.status, 200);
}));

test("the owner reaches the C1 check after the session is gone, and only once it is open", withCtx(async (ctx) => {
  const owner = addUser("student");
  const attempt = await signedInAttempt(ctx, owner);
  await completeAttempt(ctx, attempt.id, attempt.token);
  const headers = { Authorization: bearer(owner) };
  const closed = await request(ctx.server, { method: "GET", path: `/api/placement/submissions/${attempt.id}/c1`, headers });
  assert.equal(closed.status, 403);
  await ctx.driver.update(attempt.id, { review: { c1: { enabled: true } } });
  const open = await request(ctx.server, { method: "GET", path: `/api/placement/submissions/${attempt.id}/c1`, headers });
  assert.equal(open.status, 200);
  const json = JSON.stringify(open.body);
  assert.ok(!/"(decisionRule|c1Decision|score|points|total|unit)"/.test(json), "C1 content must not carry evaluator fields");
}));

// ----- Report fields -----

test("finalization needs the strengths and first goal, and defaults the review date", withCtx(async (ctx) => {
  const attempt = await signedInAttempt(ctx, addUser("student"));
  await completeAttempt(ctx, attempt.id, attempt.token);
  const evaluator = addUser("evaluator");
  const auth = { Authorization: bearer(evaluator) };
  const base = { ...FINAL_REVIEW, c1: { enabled: true, decision: "unit_23" }, report: { strengths: "Good", firstGoal: "" } };
  await request(ctx.server, { method: "PATCH", path: `/api/placement/admin/submissions/${attempt.id}/review`, headers: auth, body: base });
  const blocked = await request(ctx.server, { method: "POST", path: `/api/placement/admin/submissions/${attempt.id}/finalize`, headers: auth });
  assert.equal(blocked.status, 409);
  assert.ok(blocked.body.missing.includes("first practice goal"));

  await request(ctx.server, { method: "PATCH", path: `/api/placement/admin/submissions/${attempt.id}/review`, headers: auth, body: { report: { firstGoal: "Read one page a day." } } });
  const ok = await request(ctx.server, { method: "POST", path: `/api/placement/admin/submissions/${attempt.id}/finalize`, headers: auth });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.result.firstGoal, "Read one page a day.");
  assert.match(ok.body.data.result.reviewDate, /^\d{4}-\d{2}-\d{2}$/);
}));

test("the report fields are validated and saved", withCtx(async (ctx) => {
  const attempt = await signedInAttempt(ctx, addUser("student"));
  const evaluator = addUser("evaluator");
  const auth = { Authorization: bearer(evaluator) };
  const bad = await request(ctx.server, { method: "PATCH", path: `/api/placement/admin/submissions/${attempt.id}/review`, headers: auth, body: { report: { reviewDate: "next week" } } });
  assert.equal(bad.status, 400);
  const good = await request(ctx.server, { method: "PATCH", path: `/api/placement/admin/submissions/${attempt.id}/review`, headers: auth, body: { report: { strengths: "Clear", reviewDate: "2027-03-01" } } });
  assert.equal(good.status, 200);
  const stored = await ctx.driver.get(attempt.id);
  assert.equal(stored.review.report.strengths, "Clear");
  assert.equal(stored.review.report.reviewDate, "2027-03-01");
}));

test("the PDF includes the three Master v4 template fields in both languages", async () => {
  const pdf = await renderPlacementReport(
    {
      submission: { name: "Ana", email: "ana@example.test", finalizedAt: new Date("2026-12-17"), review: { comments: "Good" } },
      result: {
        grammar: { points: 8, max: 10 }, vocabulary: { points: 7, max: 10 }, reading: { points: 6, max: 10 }, listening: { points: 5, max: 10 },
        writing: { points: 22, max: 30 }, speaking: { points: 20, max: 30 }, total: 68, cefr: "B1", unit: 14, unitTitle: "Telling stories",
        strengths: "Keeps a clear structure.", firstGoal: "Practise past tense.", reviewDate: "2027-02-01",
      },
    },
    { uncompressed: true }
  );
  // pdfkit writes Helvetica text as hex strings inside TJ arrays. Decode them before searching.
  const raw = pdf.toString("latin1");
  const text = [...raw.matchAll(/<([0-9a-fA-F]+)>/g)].map((m) => Buffer.from(m[1], "hex").toString("latin1")).join("");
  assert.match(text, /What you already do well/);
  assert.match(text, /Lo que ya haces bien/);
  assert.match(text, /First practice goal/);
  assert.match(text, /Primer objetivo de pr/);
  assert.match(text, /Review date/);
  assert.match(text, /Fecha de seguimiento/);
  assert.match(text, /Keeps a clear structure/);
  assert.match(text, /2027-02-01/);
});

// ----- Student list: visibility before and after finalization -----

test("the student list hides scores until the review is final", withCtx(async (ctx) => {
  const owner = addUser("student");
  const attempt = await signedInAttempt(ctx, owner);
  const headers = { Authorization: bearer(owner) };
  const before = await request(ctx.server, { method: "GET", path: "/api/placement/reports/mine", headers });
  assert.equal(before.status, 200);
  const item = before.body.data.items.find((i) => i.id === attempt.id);
  assert.equal(item.status, "started");
  assert.equal(item.total, null);
  assert.equal(item.cefr, null);
  assert.ok(!JSON.stringify(before.body).includes("autoPoints"));
  assert.deepEqual(item.c1, { open: false, submitted: false });
}));

// ----- Rate limiting -----

test("the placement limiter returns 429 with a JSON body once the limit is reached", async () => {
  const limited = express();
  limited.use(createPlacementLimiter({ windowMs: 60_000, max: 2, message: "slow down", enforceInTests: true }));
  limited.get("/", (_req, res) => res.json({ ok: true }));
  const server = http.createServer(limited);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const statuses = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await request(server, { method: "GET", path: "/" });
      statuses.push(res.status);
      if (res.status === 429) assert.equal(res.body.message, "slow down");
    }
    assert.deepEqual(statuses, [200, 200, 429]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the production limiters are configured for each learner endpoint", () => {
  const limits = require("../src/middleware/placementRateLimit");
  for (const name of ["createLimiter", "uploadLimiter", "finalizeLimiter", "c1Limiter"]) {
    assert.equal(typeof limits[name], "function", `${name} must exist`);
  }
});
