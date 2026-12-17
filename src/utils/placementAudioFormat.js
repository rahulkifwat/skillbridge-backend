// Accepted speaking recording formats. Browsers produce webm (Chrome, Edge), ogg (Firefox) or mp4 (Safari).
// The declared MIME type must match the file's own signature, so a renamed file is refused.
const FORMATS = {
  "audio/webm": {
    extension: "webm",
    matches: (bytes) => bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3,
  },
  "audio/ogg": {
    extension: "ogg",
    matches: (bytes) => bytes.length >= 4 && bytes.subarray(0, 4).toString("ascii") === "OggS",
  },
  "audio/mp4": {
    extension: "m4a",
    matches: (bytes) => bytes.length >= 8 && bytes.subarray(4, 8).toString("ascii") === "ftyp",
  },
};

const ACCEPTED_TYPES = Object.keys(FORMATS);

// "audio/webm;codecs=opus" -> "audio/webm". Returns null for anything not accepted.
function baseMimeType(header) {
  if (typeof header !== "string") return null;
  const base = header.split(";")[0].trim().toLowerCase();
  return FORMATS[base] ? base : null;
}

// True only when the bytes carry the signature of the declared format.
function bytesMatchFormat(mimeType, bytes) {
  const format = FORMATS[mimeType];
  return Boolean(format && format.matches(bytes));
}

function extensionFor(mimeType) {
  return FORMATS[mimeType].extension;
}

module.exports = { ACCEPTED_TYPES, baseMimeType, bytesMatchFormat, extensionFor };
