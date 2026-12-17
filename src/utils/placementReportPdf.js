// Bilingual student report (Master spec v4, section 9). Rendered only from a finalized review.
const PDFDocument = require("pdfkit");
const { PART_B_BRANCHES, PART_B_EVIDENCE, PART_C_ALTERNATIVES } = require("../data/placementSpeakingBranches");

const WRITING_CRITERIA = [
  "Task coverage across both messages",
  "Organization and connections",
  "Vocabulary precision",
  "Grammar control",
  "Spelling and punctuation",
];
const SPEAKING_CRITERIA = [
  "Task completion and response to follow-up questions",
  "Fluency and coherence",
  "Vocabulary range",
  "Grammar control",
  "Intelligibility",
];

function formatDate(value) {
  const date = value ? new Date(value) : new Date();
  return date.toISOString().slice(0, 10);
}

function labelFor(list, id) {
  const hit = list.find((item) => item.id === id);
  return hit ? hit.label : id;
}

// Returns a Buffer with the PDF. Input is the stored submission plus its computed result.
function renderPlacementReport({ submission, result }, options = {}) {
  return new Promise((resolve, reject) => {
    // Compression is on for real reports. Tests turn it off so they can read the text.
    const doc = new PDFDocument({ size: "A4", margin: 50, compress: !options.uncompressed, info: { Title: "SkillBridge Placement Report" } });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const h1 = (text) => doc.font("Helvetica-Bold").fontSize(16).fillColor("#0f766e").text(text).moveDown(0.3);
    const h2 = (text) => {
      doc.moveDown(0.6).font("Helvetica-Bold").fontSize(12).fillColor("#0f172a").text(text).moveDown(0.2);
    };
    const body = (text) => doc.font("Helvetica").fontSize(10.5).fillColor("#1e293b").text(text).moveDown(0.2);
    const row = (label, value) => body(`${label}: ${value}`);

    h1("SkillBridge | ENGLISH ACADEMY — STUDENT REPORT / INFORME DEL ESTUDIANTE");
    row("Name / Nombre", submission.name || "—");
    row("Email / Correo", submission.email || "—");
    row("Assessment date / Fecha de evaluación", formatDate(submission.finalizedAt));

    h2("Your starting level / Tu nivel de inicio");
    row("Start at / Comienza en", `${result.cefr} · Unit ${result.unit}`);
    row("Unit title / Título de la unidad", result.unitTitle);

    h2("Your results / Tus resultados");
    row("Grammar / Gramática", `${result.grammar.points} / ${result.grammar.max}`);
    row("Vocabulary / Vocabulario", `${result.vocabulary.points} / ${result.vocabulary.max}`);
    row("Reading / Lectura", `${result.reading.points} / ${result.reading.max}`);
    row("Listening / Comprensión auditiva", `${result.listening.points} / ${result.listening.max}`);
    row("Writing / Escritura", `${result.writing.points} / ${result.writing.max}`);
    row("Speaking / Expresión oral", `${result.speaking.points} / ${result.speaking.max}`);
    row("Total / Total", `${result.total} / 100`);
    if (result.c1Decision) {
      row("Advanced check / Prueba avanzada", result.c1Decision === "unit_23" ? "Unit 23 confirmed / Unidad 23 confirmada" : "Unit 19 readiness / Preparación para la Unidad 19");
    }

    const review = submission.review || {};
    h2("Writing evaluation / Evaluación de escritura");
    (review.writing?.ratings || []).forEach((rating, index) => body(`• ${WRITING_CRITERIA[index]}: ${rating} / 3`));

    h2("Speaking evaluation / Evaluación de expresión oral");
    (review.speaking?.ratings || []).forEach((rating, index) => body(`• ${SPEAKING_CRITERIA[index]}: ${rating} / 3`));
    const branches = review.speaking?.branches || {};
    if (branches.B) body(`Part B path / Ruta Parte B: ${branches.B.map((id) => labelFor(PART_B_BRANCHES, id)).join("; ")}`);
    if (branches.C) body(`Part C path / Ruta Parte C: ${branches.C.map((id) => labelFor(PART_C_ALTERNATIVES, id)).join("; ")}`);
    const evidence = review.speaking?.partBEvidence || {};
    const checked = PART_B_EVIDENCE.filter((e) => evidence[e.id] === true).map((e) => e.label);
    if (checked.length) body(`Part B evidence / Evidencia Parte B: ${checked.join("; ")}`);

    h2("Evaluator comments / Comentarios del evaluador");
    body(review.comments || "—");

    h2("What you already do well / Lo que ya haces bien");
    body(result.strengths || "—");

    h2("First practice goal / Primer objetivo de práctica");
    body(result.firstGoal || "—");

    h2("Review date / Fecha de seguimiento");
    body(result.reviewDate || "—");

    h2("Recommended English learning level / Nivel recomendado");
    body(`${result.cefr} · Unit ${result.unit} — ${result.unitTitle}`);

    h2("Reviewed by / Revisado por");
    body("SkillBridge evaluation team / Equipo de evaluación SkillBridge");

    doc.moveDown(0.8).font("Helvetica-Oblique").fontSize(9).fillColor("#475569").text(
      "This recommendation identifies where to begin your studies. / Esta recomendación indica dónde comenzar tus estudios. No acredita un nivel oficial de inglés."
    );

    doc.end();
  });
}

module.exports = { renderPlacementReport };
