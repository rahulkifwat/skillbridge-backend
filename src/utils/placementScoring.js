// Auto-grading for placement sections 01–04 (40 points). Human rubric scoring for 05–06 happens later.
const {
  PLACEMENT_ANSWER_KEYS,
  PLACEMENT_SECTIONS,
  PLACEMENT_AUTO_MAX,
} = require("../data/placementAnswerKeys");

const LETTERS = ["A", "B", "C"];
const ITEM_NUMBERS = Object.keys(PLACEMENT_ANSWER_KEYS).map(Number);

// Accepts { "1": "B", ... } from the browser. Unknown item numbers and letters outside A–C are dropped,
// so a blank or malformed answer scores zero for that item. Throws if the payload is not an object.
function normalizeAnswers(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TypeError("answers must be an object keyed by item number");
  }
  const clean = {};
  for (const n of ITEM_NUMBERS) {
    const letter = raw[n];
    if (typeof letter === "string" && LETTERS.includes(letter)) clean[n] = letter;
  }
  return clean;
}

function scoreAutoAnswers(answers) {
  const clean = normalizeAnswers(answers);
  const sections = {};
  let points = 0;

  for (const section of PLACEMENT_SECTIONS) {
    let correct = 0;
    for (const n of section.items) {
      if (clean[n] === PLACEMENT_ANSWER_KEYS[n]) correct += 1;
    }
    const sectionPoints = correct * section.pointsEach;
    sections[section.id] = { correct, points: sectionPoints, max: section.items.length * section.pointsEach };
    points += sectionPoints;
  }

  return { points, max: PLACEMENT_AUTO_MAX, sections, answers: clean };
}

module.exports = { normalizeAnswers, scoreAutoAnswers };
