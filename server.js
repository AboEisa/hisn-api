const express = require("express");
const fs = require("fs");
const path = require("path");

const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const compression = require("compression");
require("dotenv").config();

const { z } = require("zod");

const app = express();

// =====================
// ✅ Config
// =====================
const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || "development";
const CORS_ORIGIN = process.env.CORS_ORIGIN || "*";

const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000);
const RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX || 120);

// =====================
// ✅ Middlewares (Prod ready)
// =====================
app.set("trust proxy", 1); // مهم لو هترفعه على Render/NGINX

app.use(helmet());
app.use(compression());
app.use(express.json({ limit: "1mb" }));

app.use(
  cors({
    origin: CORS_ORIGIN === "*" ? true : CORS_ORIGIN.split(",").map((x) => x.trim()),
    credentials: false,
  })
);

app.use(
  rateLimit({
    windowMs: RATE_LIMIT_WINDOW_MS,
    max: RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests. Please try again later." },
  })
);

app.use(morgan(NODE_ENV === "production" ? "combined" : "dev"));

// =====================
// ✅ Load JSON file (safe)
// =====================
const dataPath = path.join(__dirname, "hisn.json");

function loadHisnJson() {
  if (!fs.existsSync(dataPath)) {
    throw new Error(`hisn.json not found at: ${dataPath}`);
  }

  const raw = fs.readFileSync(dataPath, "utf-8").trim();

  if (!raw) {
    throw new Error("hisn.json is empty. Put valid JSON content inside it.");
  }

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      throw new Error("hisn.json must be a JSON object.");
    }
    return parsed;
  } catch (e) {
    throw new Error(`Invalid JSON in hisn.json: ${e.message}`);
  }
}

const hisn = loadHisnJson();

// =====================
// ✅ Helpers
// =====================
const normalize = (s = "") =>
  String(s)
    .trim()
    .replace(/\s+/g, ""); // remove extra spaces (simple search)

const buildIndex = (obj) => {
  const items = [];
  let id = 1;

  for (const [sectionName, sectionObj] of Object.entries(obj)) {
    const texts = Array.isArray(sectionObj?.text) ? sectionObj.text : [];
    const footnotes = Array.isArray(sectionObj?.footnote) ? sectionObj.footnote : [];

    for (const t of texts) {
      if (typeof t !== "string") continue;

      items.push({
        id: id++,
        section: sectionName,
        text: t,
        footnote: footnotes,
      });
    }
  }
  return items;
};

const allItems = buildIndex(hisn);

// =====================
// ✅ Validation (Zod)
// =====================
const duasQuerySchema = z.object({
  section: z.string().optional(),
  q: z.string().optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

// =====================
// ✅ Routes (Versioned: /v1)
// =====================

// Health
app.get("/", (req, res) => {
  res.json({
    message: "Hisn API is running",
    version: "v1",
    endpoints: ["/v1/all", "/v1/sections", "/v1/sections/:name", "/v1/duas", "/v1/random"],
  });
});

// ✅ Return raw full JSON (⚠️ big)
app.get("/v1/all", (req, res) => {
  res.json(hisn);
});

// ✅ 1) Get sections names
app.get("/v1/sections", (req, res) => {
  res.json(Object.keys(hisn));
});

// ✅ 2) Get a section by name (URL encoded)
app.get("/v1/sections/:name", (req, res) => {
  const name = decodeURIComponent(req.params.name);
  const section = hisn[name];
  if (!section) return res.status(404).json({ message: "Section not found" });

  res.json({ name, ...section });
});

// ✅ 3) Search + filter + pagination
// مثال: /v1/duas?section=أذكار%20النوم&q=سبحان&page=1&limit=10
app.get("/v1/duas", (req, res) => {
  const parsed = duasQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({
      message: "Invalid query params",
      errors: parsed.error.issues,
    });
  }

  const { section, q, page, limit } = parsed.data;

  let result = allItems;

  if (section) result = result.filter((x) => x.section === section);

  if (q) {
    const nq = normalize(q);
    result = result.filter((x) => normalize(x.text).includes(nq));
  }

  const total = result.length;
  const start = (page - 1) * limit;
  const items = result.slice(start, start + limit);

  res.json({ page, limit, total, items });
});

// ✅ 4) Random dua/zikr
app.get("/v1/random", (req, res) => {
  if (!allItems.length) return res.status(500).json({ message: "No data loaded" });

  const item = allItems[Math.floor(Math.random() * allItems.length)];
  res.json(item);
});

// =====================
// ✅ 404 + Error handler
// =====================
app.use((req, res) => {
  res.status(404).json({ message: "Not found" });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({
    message: "Server error",
    error: NODE_ENV === "production" ? undefined : String(err.message || err),
  });
});

// =====================
// ✅ Start
// =====================
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
