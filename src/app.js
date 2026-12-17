const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const env = require("./config/env");
const routes = require("./routes");
const { notFound, errorHandler } = require("./middleware/errorHandler");
const spanishController = require("./controllers/spanishAssessmentController");

const app = express();

// The Next.js frontend proxies /api from the same host, so the real client address arrives in X-Forwarded-For
// from a loopback peer. Trust only loopback proxies, so rate limits apply per visitor and cannot be spoofed remotely.
app.set("trust proxy", "loopback");

app.use(
  cors({
    origin: env.corsOrigins,
    credentials: true,
  })
);
app.post(
  "/api/spanish/billing/webhook",
  express.raw({ type: "application/json" }),
  spanishController.stripeWebhook
);
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use("/api", routes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
