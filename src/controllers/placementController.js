// Learner-facing placement endpoints. Every request for an existing attempt must carry that attempt's token.
// Scores and units are never returned here (Master spec, section 1).
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const env = require("../config/env");
const store = require("../models/placementSubmissionStore");
const { scoreAutoAnswers } = require("../utils/placementScoring");
const { baseMimeType, bytesMatchFormat } = require("../utils/placementAudioFormat");
const { createLocalStorage } = require("../services/placementAudioStorage");
const { C1_CHECK } = require("../data/placementSpeakingBranches");
const { countWords } = require("../utils/placementWords");

const PARTS = ["A", "B", "C"];
const TURNS = [1, 2, 3];
const SPEAKING_CELLS = PARTS.flatMap((part) => TURNS.map((turn) => `${part}${turn}`));
const ALL_TURN_KEYS = new Set(SPEAKING_CELLS);

let storage = null;
function getStorage() {
  if (!storage) {
    if (env.placement.storage !== "local") {
      throw new ApiError(500, `Unknown placement storage provider: ${env.placement.storage}`);
    }
    storage = createLocalStorage({ rootDir: env.placement.uploadDir, minFreeBytes: env.placement.minFreeBytes });
  }
  return storage;
}

// Test hook: lets the suite point storage at a temporary directory.
function setStorage(next) {
  storage = next;
}

// Loads the attempt for the learner. Access is granted to the holder of the attempt token, or to the signed-in
// account that created the attempt (used for the C1 check after the session has been cleared).
// Missing token: 401. Wrong token or unknown id: the same 404, so ids cannot be probed. Expired token: 401.
async function ownedSubmission(req) {
  const submission = await store.getSubmission(req.params.id);
  const isOwner = Boolean(submission && submission.userId && req.user && req.user.id === submission.userId);
  if (isOwner) return submission;

  const token = req.get("X-Placement-Token");
  if (!token) throw ApiError.unauthorized("Missing placement token.");
  if (!submission || !store.tokenMatches(token, submission.tokenHash)) {
    throw ApiError.notFound("Placement attempt not found.");
  }
  if (store.tokenExpired(submission)) {
    throw ApiError.unauthorized("This placement session has expired. Start a new assessment.");
  }
  return submission;
}

function publicView(submission) {
  return {
    id: submission.id,
    status: submission.status,
    reviewStatus: submission.reviewStatus,
  };
}

// Creates the attempt. Sections 01–04 are graded here, on the server. Returns the token once; store it.
const create = asyncHandler(async (req, res) => {
  const { answers, writing = {}, notes = "", name = "", email = "", locale = "" } = req.body;

  let graded;
  try {
    graded = scoreAutoAnswers(answers);
  } catch {
    throw ApiError.badRequest("Revisa tus respuestas. / Check your answers.");
  }

  // Fail before the learner starts the speaking section if recordings cannot be stored.
  await getStorage().check();

  const { record, token } = await store.createSubmission({
    name: String(name).trim(),
    email: String(email).trim().toLowerCase(),
    userId: req.user ? req.user.id : null,
    locale: typeof locale === "string" ? locale : "",
    answers: graded.answers,
    sections: graded.sections,
    autoPoints: graded.points,
    autoMax: graded.max,
    writing: {
      A: typeof writing.A === "string" ? writing.A : "",
      B: typeof writing.B === "string" ? writing.B : "",
    },
    notes: typeof notes === "string" ? notes : "",
  });

  res.status(201).json({ success: true, data: { id: record.id, token, status: record.status } });
});

// Status for resuming after a failed upload: which recordings the server already has.
const status = asyncHandler(async (req, res) => {
  const submission = await ownedSubmission(req);
  const audio = await store.listAudio(submission.id);
  res.json({
    success: true,
    data: {
      ...publicView(submission),
      uploaded: audio.map((a) => ({ part: a.part, turn: a.turn })),
    },
  });
});

// Stores one recording. Idempotent: re-sending the same part and turn replaces the earlier file, which is how
// a retry after a dropped connection stays safe.
const uploadAudio = asyncHandler(async (req, res) => {
  const submission = await ownedSubmission(req);
  const part = String(req.params.part || "");
  const turn = Number(req.params.turn);

  if (![...PARTS, "C1"].includes(part) || !TURNS.includes(turn)) {
    throw ApiError.badRequest("Recording must name a part (A, B, C or C1) and a turn (1–3).");
  }
  if (part === "C1") {
    // The advanced check's follow-up is recorded after the speaking section, once the evaluator opens it.
    if (submission.status !== "complete" || !c1Enabled(submission)) {
      throw ApiError.forbidden("The advanced check is not open for this attempt.");
    }
  } else if (submission.status !== "started") {
    throw ApiError.conflict("This attempt is already complete. Recordings can no longer be added.");
  }
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    throw new ApiError(415, "Send the recording as audio/webm, audio/ogg or audio/mp4.");
  }

  const mimeType = baseMimeType(req.get("Content-Type"));
  if (!mimeType || !bytesMatchFormat(mimeType, req.body)) {
    throw new ApiError(415, "The file is not a supported audio recording (webm, ogg or mp4).");
  }

  const saved = await getStorage().save({ submissionId: submission.id, mimeType, buffer: req.body });
  const previous = await store.getAudio(submission.id, part, turn);

  const originalFilename = String(req.get("X-File-Name") || `${part}${turn}`)
    .replace(/[\\/]/g, "")
    .slice(0, 120);

  await store.upsertAudio({
    submissionId: submission.id,
    part,
    turn,
    studentId: submission.userId || null,
    storageProvider: saved.storageProvider,
    relativePath: saved.relativePath,
    storedFilename: saved.storedFilename,
    originalFilename,
    mimeType: saved.mimeType,
    sizeBytes: saved.sizeBytes,
    uploadedAt: new Date(),
  });

  // Remove the replaced file only after the new metadata is stored, so no recording is ever orphaned silently.
  if (previous && previous.relativePath !== saved.relativePath) {
    await getStorage().remove(previous.relativePath).catch(() => {});
  }

  res.status(201).json({ success: true, data: { part, turn, sizeBytes: saved.sizeBytes } });
});

// Closes the speaking section. Requires a recording for every turn the learner did not skip.
const finalize = asyncHandler(async (req, res) => {
  const submission = await ownedSubmission(req);
  const { speakingLog } = req.body;

  if (submission.status === "complete") {
    return res.json({ success: true, data: publicView(submission) });
  }

  if (!Array.isArray(speakingLog) || speakingLog.length !== SPEAKING_CELLS.length) {
    throw ApiError.badRequest("Send the full speaking log: nine turns across Parts A, B and C.");
  }
  const cleanLog = speakingLog.map((entry) => {
    const key = entry && `${entry.part}${entry.turn}`;
    if (!ALL_TURN_KEYS.has(key)) throw ApiError.badRequest("Speaking log has an invalid part or turn.");
    return {
      part: entry.part,
      turn: entry.turn,
      skipped: entry.skipped === true,
      repeated: entry.repeated === true,
    };
  });
  if (new Set(cleanLog.map((e) => `${e.part}${e.turn}`)).size !== SPEAKING_CELLS.length) {
    throw ApiError.badRequest("Speaking log repeats a turn.");
  }

  const audio = await store.listAudio(submission.id);
  const have = new Set(audio.map((a) => `${a.part}${a.turn}`));
  const missing = cleanLog.filter((e) => !e.skipped && !have.has(`${e.part}${e.turn}`)).map((e) => ({ part: e.part, turn: e.turn }));
  if (missing.length) {
    return res.status(409).json({
      success: false,
      message: "Faltan grabaciones. Vuelve a intentarlo. / Some recordings are missing. Please try again.",
      missing,
    });
  }

  const updated = await store.updateSubmission(submission.id, {
    status: "complete",
    speakingLog: cleanLog,
    completedAt: new Date(),
  });
  res.json({ success: true, data: publicView(updated) });
});

// C1 check: visible only after the evaluator enables it (candidates scoring 85–100 after human review).
function c1Enabled(submission) {
  return Boolean(submission.review && submission.review.c1 && submission.review.c1.enabled);
}

const c1Content = asyncHandler(async (req, res) => {
  const submission = await ownedSubmission(req);
  if (!c1Enabled(submission)) throw ApiError.forbidden("The advanced check is not open for this attempt.");
  res.json({
    success: true,
    data: {
      notes: C1_CHECK.notes,
      task: C1_CHECK.task,
      wordsMin: C1_CHECK.wordsMin,
      wordsMax: C1_CHECK.wordsMax,
      followUps: C1_CHECK.followUps,
      screenMinutes: C1_CHECK.screenMinutes,
      followUpMinutes: C1_CHECK.followUpMinutes,
      submitted: Boolean(submission.c1SubmittedAt),
    },
  });
});

const c1Submit = asyncHandler(async (req, res) => {
  const submission = await ownedSubmission(req);
  if (!c1Enabled(submission)) throw ApiError.forbidden("The advanced check is not open for this attempt.");
  const writing = typeof req.body.writing === "string" ? req.body.writing : "";
  const words = countWords(writing);
  if (words < C1_CHECK.wordsMin || words > C1_CHECK.wordsMax) {
    throw ApiError.badRequest(`Escribe entre ${C1_CHECK.wordsMin} y ${C1_CHECK.wordsMax} palabras. / Write between ${C1_CHECK.wordsMin} and ${C1_CHECK.wordsMax} words.`);
  }
  await store.updateSubmission(submission.id, { c1Writing: writing, c1SubmittedAt: new Date() });
  res.status(201).json({ success: true, data: { words } });
});

module.exports = { create, status, uploadAudio, finalize, c1Content, c1Submit, getStorage, setStorage, SPEAKING_CELLS };
