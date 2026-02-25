const express = require("express");
const cors = require("cors");
const multer = require("multer");
const { PDFDocument, rgb, StandardFonts } = require("pdf-lib");
const sqlite3 = require("sqlite3").verbose();
const { Pool } = require("pg");
const path = require("path");
const fs = require("fs");

const app = express();
const isVercel = Boolean(process.env.VERCEL);
const usePostgres = Boolean(process.env.DATABASE_URL);
const dataRootDir = isVercel ? "/tmp" : __dirname;

app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(express.static(__dirname));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }
});

let dbSqlite = null;
let dbPostgres = null;

function mapDocRow(row) {
  return {
    id: row.id,
    filename: row.filename,
    original_name: row.original_name || "",
    detail_text: row.detail_text || "",
    reserved_for: row.reserved_for || "",
    status: row.status || "pending",
    recipient_name: row.recipient_name || "",
    motif: row.motif || "",
    timestamp: row.timestamp || ""
  };
}

async function initDb() {
  if (usePostgres) {
    dbPostgres = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_URL.includes("localhost") ? false : { rejectUnauthorized: false }
    });

    await dbPostgres.query(`
      CREATE TABLE IF NOT EXISTS docs (
        id SERIAL PRIMARY KEY,
        filename TEXT UNIQUE NOT NULL,
        original_name TEXT,
        detail_text TEXT,
        reserved_for TEXT,
        status TEXT,
        recipient_name TEXT,
        motif TEXT,
        timestamp TEXT,
        pdf_data BYTEA
      )
    `);

    return;
  }

  const sqlitePath = path.join(dataRootDir, "signatures.db");
  const sqliteDir = path.dirname(sqlitePath);
  if (!fs.existsSync(sqliteDir)) {
    fs.mkdirSync(sqliteDir, { recursive: true });
  }

  dbSqlite = new sqlite3.Database(sqlitePath);

  await new Promise((resolve, reject) => {
    dbSqlite.serialize(() => {
      dbSqlite.run(
        `CREATE TABLE IF NOT EXISTS docs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          filename TEXT UNIQUE,
          original_name TEXT,
          detail_text TEXT,
          reserved_for TEXT,
          status TEXT,
          recipient_name TEXT,
          motif TEXT,
          timestamp TEXT,
          pdf_data BLOB
        )`,
        (err) => {
          if (err) {
            reject(err);
            return;
          }

          const alterStatements = [
            "ALTER TABLE docs ADD COLUMN original_name TEXT",
            "ALTER TABLE docs ADD COLUMN detail_text TEXT",
            "ALTER TABLE docs ADD COLUMN reserved_for TEXT",
            "ALTER TABLE docs ADD COLUMN recipient_name TEXT",
            "ALTER TABLE docs ADD COLUMN motif TEXT",
            "ALTER TABLE docs ADD COLUMN timestamp TEXT",
            "ALTER TABLE docs ADD COLUMN pdf_data BLOB"
          ];

          let pending = alterStatements.length;
          alterStatements.forEach((statement) => {
            dbSqlite.run(statement, () => {
              pending -= 1;
              if (!pending) {
                resolve();
              }
            });
          });
        }
      );
    });
  });
}

function sqliteRun(query, params = []) {
  return new Promise((resolve, reject) => {
    dbSqlite.run(query, params, function onRun(err) {
      if (err) {
        reject(err);
        return;
      }
      resolve({ changes: this.changes, lastID: this.lastID });
    });
  });
}

function sqliteGet(query, params = []) {
  return new Promise((resolve, reject) => {
    dbSqlite.get(query, params, (err, row) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(row || null);
    });
  });
}

function sqliteAll(query, params = []) {
  return new Promise((resolve, reject) => {
    dbSqlite.all(query, params, (err, rows) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(rows || []);
    });
  });
}

async function createDoc(record) {
  if (usePostgres) {
    await dbPostgres.query(
      `INSERT INTO docs (filename, original_name, detail_text, reserved_for, status, pdf_data)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [record.filename, record.originalName, record.detailText, record.reservedFor, "pending", record.pdfData]
    );
    return;
  }

  await sqliteRun(
    `INSERT INTO docs (filename, original_name, detail_text, reserved_for, status, pdf_data)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [record.filename, record.originalName, record.detailText, record.reservedFor, "pending", record.pdfData]
  );
}

async function getDocByFilename(filename) {
  if (usePostgres) {
    const result = await dbPostgres.query(
      `SELECT id, filename, original_name, detail_text, reserved_for, status, recipient_name, motif, timestamp, pdf_data
       FROM docs WHERE filename = $1`,
      [filename]
    );
    return result.rows[0] || null;
  }

  return sqliteGet(
    `SELECT id, filename, original_name, detail_text, reserved_for, status, recipient_name, motif, timestamp, pdf_data
     FROM docs WHERE filename = ?`,
    [filename]
  );
}

async function listDocs(role, userName) {
  if (usePostgres) {
    if (role === "user") {
      if (!userName) {
        return [];
      }
      const result = await dbPostgres.query(
        `SELECT id, filename, original_name, detail_text, reserved_for, status, recipient_name, motif, timestamp
         FROM docs
         WHERE status = 'pending' AND LOWER(reserved_for) = LOWER($1)
         ORDER BY id DESC
         LIMIT 1`,
        [userName]
      );
      return result.rows.map(mapDocRow);
    }

    const result = await dbPostgres.query(
      `SELECT id, filename, original_name, detail_text, reserved_for, status, recipient_name, motif, timestamp
       FROM docs ORDER BY id DESC`
    );
    return result.rows.map(mapDocRow);
  }

  if (role === "user") {
    if (!userName) {
      return [];
    }
    const rows = await sqliteAll(
      `SELECT id, filename, original_name, detail_text, reserved_for, status, recipient_name, motif, timestamp
       FROM docs
       WHERE status = 'pending' AND LOWER(reserved_for) = LOWER(?)
       ORDER BY id DESC
       LIMIT 1`,
      [userName]
    );
    return rows.map(mapDocRow);
  }

  const rows = await sqliteAll(
    `SELECT id, filename, original_name, detail_text, reserved_for, status, recipient_name, motif, timestamp
     FROM docs ORDER BY id DESC`
  );
  return rows.map(mapDocRow);
}

async function markSigned(filename, recipientName, pdfData) {
  const signedAt = new Date().toISOString();

  if (usePostgres) {
    const result = await dbPostgres.query(
      `UPDATE docs
       SET status = $1, recipient_name = $2, timestamp = $3, pdf_data = $4
       WHERE filename = $5`,
      ["signed", recipientName, signedAt, pdfData, filename]
    );
    return result.rowCount;
  }

  const result = await sqliteRun(
    `UPDATE docs
     SET status = ?, recipient_name = ?, timestamp = ?, pdf_data = ?
     WHERE filename = ?`,
    ["signed", recipientName, signedAt, pdfData, filename]
  );
  return result.changes;
}

async function markDeclined(filename, recipientName, motif) {
  const declinedAt = new Date().toISOString();

  if (usePostgres) {
    const result = await dbPostgres.query(
      `UPDATE docs
       SET status = $1, motif = $2, recipient_name = $3, timestamp = $4
       WHERE filename = $5`,
      ["declined", motif, recipientName, declinedAt, filename]
    );
    return result.rowCount;
  }

  const result = await sqliteRun(
    `UPDATE docs
     SET status = ?, motif = ?, recipient_name = ?, timestamp = ?
     WHERE filename = ?`,
    ["declined", motif, recipientName, declinedAt, filename]
  );
  return result.changes;
}

function normalizePdfFilename(originalName) {
  const safeBase = (originalName || "decharge")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

  const unique = Date.now();
  return `${safeBase || "decharge"}-${unique}.pdf`;
}

function toPdfSafeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

app.post("/upload", upload.single("pdf"), async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ success: false, message: "Aucun fichier PDF reçu" });
    }

    const detailText = (req.body.detailText || "").trim();
    const reservedFor = (req.body.reservedFor || "").trim();

    if (!reservedFor) {
      return res.status(400).json({ success: false, message: "Nom user réservé requis" });
    }

    const filename = normalizePdfFilename(req.file.originalname);

    await createDoc({
      filename,
      originalName: req.file.originalname || filename,
      detailText,
      reservedFor,
      pdfData: Buffer.from(req.file.buffer)
    });

    return res.json({ success: true, filename });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Erreur upload", details: error.message });
  }
});

app.get("/download/:filename", async (req, res) => {
  try {
    const doc = await getDocByFilename(req.params.filename);
    if (!doc || !doc.pdf_data) {
      return res.status(404).json({ success: false, message: "Document introuvable" });
    }

    const downloadName = doc.original_name || doc.filename;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename=\"${downloadName}\"`);
    return res.send(Buffer.from(doc.pdf_data));
  } catch (error) {
    return res.status(500).json({ success: false, message: "Erreur téléchargement", details: error.message });
  }
});

app.post("/sign", async (req, res) => {
  try {
    const { filename, userName, recipientName, deliveredProduct, signatureDataUrl } = req.body;

    if (!filename || !userName || !recipientName || !deliveredProduct || !signatureDataUrl) {
      return res.status(400).json({
        success: false,
        message: "Champs requis: filename, userName, recipientName, deliveredProduct, signatureDataUrl"
      });
    }

    const doc = await getDocByFilename(filename);
    if (!doc || !doc.pdf_data) {
      return res.status(404).json({ success: false, message: "Document introuvable" });
    }

    const pdfDoc = await PDFDocument.load(Buffer.from(doc.pdf_data));
    const firstPage = pdfDoc.getPages()[0];

    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const signedAt = toPdfSafeText(new Date().toLocaleString());
    const safeProduct = toPdfSafeText(deliveredProduct);
    const safeRecipient = toPdfSafeText(recipientName);
    const safeUser = toPdfSafeText(userName);

    firstPage.drawText("Decharge compta", {
      x: 50,
      y: 95,
      size: 12,
      font,
      color: rgb(0, 0, 1)
    });

    firstPage.drawText(`Produit livre: ${safeProduct}`, {
      x: 50,
      y: 78,
      size: 11,
      font,
      color: rgb(0, 0, 0)
    });

    firstPage.drawText(`Utilisateur beneficiaire: ${safeRecipient}`, {
      x: 50,
      y: 62,
      size: 11,
      font,
      color: rgb(0, 0, 0)
    });

    firstPage.drawText(`Valide par: ${safeUser} le ${signedAt}`, {
      x: 50,
      y: 46,
      size: 11,
      font,
      color: rgb(0, 0, 0)
    });

    let signatureBase64 = signatureDataUrl;
    if (signatureDataUrl.startsWith("data:image/png;base64,")) {
      signatureBase64 = signatureDataUrl.replace("data:image/png;base64,", "");
    }

    const signatureBytes = Buffer.from(signatureBase64, "base64");
    const signatureImage = await pdfDoc.embedPng(signatureBytes);
    firstPage.drawImage(signatureImage, {
      x: 50,
      y: 120,
      width: 180,
      height: 60
    });

    const updatedPdfBytes = Buffer.from(await pdfDoc.save());
    await markSigned(filename, recipientName, updatedPdfBytes);

    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Erreur signature", details: error.message });
  }
});

app.post("/decline", async (req, res) => {
  try {
    const { filename, motif, recipientName } = req.body;

    if (!filename || !motif || !recipientName) {
      return res.status(400).json({
        success: false,
        message: "Champs requis: filename, motif, recipientName"
      });
    }

    await markDeclined(filename, recipientName, motif);
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Erreur refus", details: error.message });
  }
});

app.get("/docs", async (req, res) => {
  try {
    const role = req.query.role;
    const userName = (req.query.userName || "").trim();
    const rows = await listDocs(role, userName);
    return res.json(rows);
  } catch (error) {
    return res.status(500).json({ success: false, message: "Erreur base de données", details: error.message });
  }
});

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    mode: usePostgres ? "postgres" : "sqlite",
    deployment: isVercel ? "vercel" : "local"
  });
});

async function bootstrap() {
  await initDb();

  if (require.main === module) {
    const port = process.env.PORT || 5000;
    app.listen(port, () => {
      console.log(`Backend running on http://localhost:${port}`);
    });
  }
}

const bootstrapPromise = bootstrap().catch((error) => {
  console.error("Fatal bootstrap error:", error);
  throw error;
});

app.use(async (_req, res, next) => {
  try {
    await bootstrapPromise;
    next();
  } catch (error) {
    res.status(500).json({ success: false, message: "Initialisation backend échouée", details: error.message });
  }
});

module.exports = app;
