// Speaking branches and the Advanced (C1) check, copied from SkillBridge Placement Assessment Master Spec v4,
// sections 6 and 8. The learner always hears the standard flow. Branches are recorded by the evaluator after
// reviewing the recording, because no automatic speech analysis is part of this assessment.
// Do not add questions here that are not in the approved spec.

const PART_B_BRANCHES = Object.freeze([
  {
    id: "branch_1",
    label: "Branch 1 · No request / Sin petición",
    alexSays: "What would you like me to do about your booking? (then offer the two times)",
  },
  {
    id: "branch_2",
    label: "Branch 2 · Neither time works / Ninguna hora funciona",
    alexSays: "What day and time would work better? Accept any clear alternative: \"That works. Please confirm the new day and time.\"",
  },
  {
    id: "branch_3",
    label: "Branch 3 · Unclear choice / Elección poco clara",
    alexSays: "Which appointment do you mean? Wait for clarification before confirming.",
  },
  {
    id: "branch_4",
    label: "Branch 4 · Incorrect confirmation / Confirmación incorrecta",
    alexSays: "I heard a different time earlier. Which time should I put on the booking? Accept a clear correction; if still unclear, close with \"Thank you. Let's move on.\"",
  },
]);

// Evidence logged for Part B (Master spec, Part B "Evidence Logged"). Evaluator ticks each item.
const PART_B_EVIDENCE = Object.freeze([
  { id: "conflictExplained", label: "Explained the conflict / Explicó el conflicto" },
  { id: "changeRequested", label: "Requested a change / Pidió un cambio" },
  { id: "optionsUnderstood", label: "Understood the options / Entendió las opciones" },
  { id: "bookingConfirmed", label: "Confirmed a consistent booking / Confirmó una reserva coherente" },
]);

const PART_C_ALTERNATIVES = Object.freeze([
  {
    id: "one_long_class",
    label: "One long class chosen / Eligió una clase larga",
    alexSays: "Some students lose focus after half an hour. How would you keep them involved?",
  },
  {
    id: "no_preference",
    label: "No preference / Sin preferencia",
    alexSays: "Imagine you have to choose today. Which schedule would you try first?",
  },
  {
    id: "hybrid",
    label: "Hybrid proposed / Propuso híbrido",
    alexSays: "Some students have unreliable internet. What would you offer them?",
  },
  {
    id: "time_remains",
    label: "Time remains / Queda tiempo",
    alexSays: "What evidence would make you change your recommendation?",
  },
]);

const BRANCH_IDS = Object.freeze({
  A: [],
  B: ["standard", ...PART_B_BRANCHES.map((b) => b.id)],
  C: ["standard", ...PART_C_ALTERNATIVES.map((a) => a.id)],
});

// Advanced Placement Check (Master spec, section 8). Only for candidates scoring 85–100 after human review.
const C1_CHECK = Object.freeze({
  screenMinutes: 6,
  followUpMinutes: 4,
  wordsMin: 70,
  wordsMax: 100,
  notes: Object.freeze([
    {
      id: "A",
      label: "A · Student survey / Encuesta a estudiantes",
      text: "Of 60 learners invited to complete an online survey, 24 responded. Eighteen respondents preferred three short online classes because they could fit them around work.",
    },
    {
      id: "B",
      label: "B · Attendance record / Registro de asistencia",
      text: "During a four-week trial, 17 of 20 students in the weekly in-person group completed every session. In the online group, 11 of 20 did so. Students chose their own group.",
    },
  ]),
  task: "Read both notes. Write 70–100 words recommending a schedule. Use both sources, identify a limitation and propose a way to test your recommendation. / Lee ambas notas. Escribe de 70 a 100 palabras en inglés. Recomienda un horario, utiliza ambas fuentes, identifica una limitación y propone cómo evaluar tu recomendación.",
  followUps: Object.freeze([
    "Why might the survey and the attendance figures suggest different choices?",
    "Suppose the director says attendance proves which format teaches more. How would you respond?",
    "What would you measure next, and how would it affect your decision?",
  ]),
  decisionRule:
    "Confirm Unit 23 when the learner independently integrates both sources, explains a limitation (such as selection bias), distinguishes attendance from learning, and defends a feasible test in clear, connected English. Otherwise check Unit 19 readiness and record evidence.",
});

module.exports = {
  PART_B_BRANCHES,
  PART_B_EVIDENCE,
  PART_C_ALTERNATIVES,
  BRANCH_IDS,
  C1_CHECK,
};
