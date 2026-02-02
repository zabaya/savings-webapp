require("dotenv").config({ path: __dirname + "/.env" });

console.log("SHEET_ID =", process.env.SHEET_ID);
console.log("SHEET_RANGE =", process.env.SHEET_RANGE);

const express = require("express");
const cors = require("cors");
const { google } = require("googleapis");

const app = express();
app.use(cors());

const PORT = process.env.PORT || 3001;

function parseNumber(x) {
  if (x == null) return 0;
  return Number(String(x).replace(/[^\d.-]/g, "")) || 0;
}

async function getRows() {
  const auth = new google.auth.GoogleAuth({
    keyFile: process.env.GOOGLE_APPLICATION_CREDENTIALS,
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });

  const sheets = google.sheets({ version: "v4", auth });
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: process.env.SHEET_ID,
    range: process.env.SHEET_RANGE,
  });

  const values = res.data.values || [];
  if (values.length < 2) return [];

  const headers = values[0];
  return values.slice(1).map((row) => {
    const obj = {};
    headers.forEach((h, i) => (obj[h] = row[i] ?? ""));
    return obj;
  });
}

function normalize(x) {
  return String(x || "").trim().toLowerCase();
}

function groupSum(rows, keyFn) {
  const out = {};
  for (const r of rows) {
    const k = keyFn(r);
    if (!k) continue;
    out[k] = (out[k] || 0) + parseNumber(r["Balance"]);
  }
  return out;
}

function sharesFromTotals(obj) {
  const total = Object.values(obj).reduce((a, b) => a + b, 0);
  const shares = {};
  for (const [k, v] of Object.entries(obj)) {
    shares[k] = total === 0 ? 0 : v / total;
  }
  return { total, shares };
}

app.get("/health", (req, res) => res.json({ ok: true }));

app.get("/api/savings", async (req, res) => {
  try {
    const rows = await getRows();

    // 1) Total Savings: User1 / User2 / Joint(Samen)
    const byOwner = groupSum(rows, (r) => {
      const o = normalize(r["Owner"]);
      if (o === "User1" || o === "User2" || o === "samen") return o;
      return "other";
    });

    // 2) Joint Savings breakdown: any account that is joint + owned by Samen
    // (Adjust this if your joint rows use something else.)
    const jointRows = rows.filter(
      (r) => normalize(r["Owner"]) === "samen" || normalize(r["Account"]).includes("joint")
    );
    const jointByName = groupSum(jointRows, (r) => r["Name"] || "Unnamed");

    // 3) User1 Savings breakdown: any savings account owned by User1
    const User1Rows = rows.filter(
      (r) => normalize(r["Owner"]) === "User1" && normalize(r["Account"]).includes("savings")
    );
    const User1ByName = groupSum(User1Rows, (r) => r["Name"] || "Unnamed");

    // 4) User2 Savings breakdown: any savings account owned by User2
    const User2Rows = rows.filter(
      (r) => normalize(r["Owner"]) === "User2" && normalize(r["Account"]).includes("savings")
    );
    const User2ByName = groupSum(User2Rows, (r) => r["Name"] || "Unnamed");

    // Turn totals into donut-friendly payloads (amount + share)
    const donutTotalSavings = {
      totals: byOwner,
      ...sharesFromTotals(byOwner),
    };

    const donutJoint = {
      totals: jointByName,
      ...sharesFromTotals(jointByName),
    };

    const donutUser1 = {
      totals: User1ByName,
      ...sharesFromTotals(User1ByName),
    };

    const donutUser2 = {
      totals: User2ByName,
      ...sharesFromTotals(User2ByName),
    };

    res.json({
      donuts: {
        totalSavings_byOwner: donutTotalSavings,
        jointSavings_breakdown: donutJoint,
        User1Savings_breakdown: donutUser1,
        User2Savings_breakdown: donutUser2,
      },
      rows,
      currencyNote:
        "If you have multiple currencies, totals/shares are only valid after conversion.",
    });
  } catch (err) {
    res.status(500).json({ error: err.message || String(err) });
  }
});

app.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
});
