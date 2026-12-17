// Placement assessment answer keys, sections 01–04 (SkillBridge Placement Assessment Master Spec v4).
// Kept on the server only. The learner's browser never receives these letters.
// Keys are item numbers (1–30) mapped to the correct option letter (A, B or C).

const PLACEMENT_ANSWER_KEYS = Object.freeze({
  // 01 Grammar — 1 point each
  1: "B", 2: "A", 3: "C", 4: "B", 5: "A", 6: "C", 7: "B", 8: "A", 9: "C", 10: "B",
  // 02 Vocabulary — 1 point each
  11: "A", 12: "C", 13: "B", 14: "A", 15: "C", 16: "B", 17: "A", 18: "C", 19: "B", 20: "A",
  // 03 Reading — 2 points each
  21: "B", 22: "C", 23: "A", 24: "B", 25: "C",
  // 04 Listening — 2 points each
  26: "A", 27: "B", 28: "C", 29: "B", 30: "A",
});

const PLACEMENT_SECTIONS = Object.freeze([
  { id: "01", items: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], pointsEach: 1 },
  { id: "02", items: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20], pointsEach: 1 },
  { id: "03", items: [21, 22, 23, 24, 25], pointsEach: 2 },
  { id: "04", items: [26, 27, 28, 29, 30], pointsEach: 2 },
]);

const PLACEMENT_AUTO_MAX = 40;

module.exports = {
  PLACEMENT_ANSWER_KEYS,
  PLACEMENT_SECTIONS,
  PLACEMENT_AUTO_MAX,
};
