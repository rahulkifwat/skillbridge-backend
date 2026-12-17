// Word count used for the C1 writing task (70–100 words). Matches the learner screen's count.
function countWords(text) {
  return String(text || "").trim().split(/\s+/).filter(Boolean).length;
}

module.exports = { countWords };
