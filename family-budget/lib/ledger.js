import { sql } from "./db.js";

const CYCLES = ["none", "daily", "weekly", "biweekly", "monthly", "yearly"];
const CURRENCIES = ["KRW", "AUD"];
const MAX_ENTRIES = 2000;
const ID_PATTERN = /^[A-Za-z0-9-]{1,80}$/;

export const STARTER_ENTRIES = [
  {
    id: "seed-aud-grocery-weekly-20261128",
    type: "expense",
    date: "2026-11-28",
    amount: 200,
    category: "식비",
    memo: "장보기",
    cycle: "weekly",
    currency: "AUD",
    createdAt: "2026-11-28T00:00:00.000Z",
  },
  {
    id: "seed-aud-dining-biweekly-20261128",
    type: "expense",
    date: "2026-11-28",
    amount: 100,
    category: "식비",
    memo: "외식",
    cycle: "biweekly",
    currency: "AUD",
    createdAt: "2026-11-28T00:00:01.000Z",
  },
];

export function ledgerStage(identity) {
  return identity?.stage === "preview" ? "preview" : "production";
}

export function entryFromClient(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  if (typeof input.id !== "string" || !ID_PATTERN.test(input.id)) return null;
  if (input.type !== "income" && input.type !== "expense") return null;
  if (!isDate(input.date)) return null;
  if (!Number.isSafeInteger(input.amount) || input.amount < 1 || input.amount > 999_999_999_999) return null;
  if (typeof input.category !== "string" || typeof input.memo !== "string") return null;
  const category = input.category.trim();
  const memo = input.memo.trim();
  if (category.length < 1 || category.length > 20 || memo.length > 80) return null;
  const cycle = input.cycle == null ? "none" : input.cycle;
  const currency = input.currency == null ? "KRW" : input.currency;
  if (!CYCLES.includes(cycle) || !CURRENCIES.includes(currency)) return null;
  return {
    id: input.id,
    type: input.type,
    date: input.date,
    amount: input.amount,
    category,
    memo,
    cycle,
    currency,
    createdAt: createdAtOf(input.createdAt),
  };
}

export async function listEntries(householdId) {
  const rows = await sql(
    `select id, type, entry_date, amount, category, memo, cycle, currency, created_at
     from entries
     where household_id = $1
     order by entry_date desc, created_at desc, id desc`,
    [householdId],
  );
  return rows.map(rowToEntry);
}

export async function addEntries(householdId, stage, items) {
  const counted = await sql("select count(*) as count from entries where household_id = $1", [householdId]);
  let count = Number(counted[0]?.count ?? 0);
  const saved = [];
  for (const item of items) {
    const existing = await sql(
      "select id from entries where household_id = $1 and id = $2",
      [householdId, item.id],
    );
    if (existing.length === 0) {
      if (count >= MAX_ENTRIES) {
        const error = new Error("full");
        error.code = "full";
        throw error;
      }
      await sql(
        `insert into entries
          (stage, household_id, id, type, entry_date, amount, category, memo, cycle, currency, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [stage, householdId, item.id, item.type, item.date, item.amount, item.category, item.memo, item.cycle, item.currency, item.createdAt],
      );
      count += 1;
    }
    const rows = await sql(
      `select id, type, entry_date, amount, category, memo, cycle, currency, created_at
       from entries
       where household_id = $1 and id = $2`,
      [householdId, item.id],
    );
    saved.push(rowToEntry(rows[0]));
  }
  return saved;
}

export async function removeEntry(householdId, id) {
  if (!ID_PATTERN.test(id)) return false;
  const rows = await sql(
    "delete from entries where household_id = $1 and id = $2 returning id",
    [householdId, id],
  );
  return rows.length > 0;
}

function rowToEntry(row) {
  const created = row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at);
  return {
    id: row.id,
    type: row.type,
    date: String(row.entry_date).slice(0, 10),
    amount: Number(row.amount),
    category: row.category,
    memo: row.memo,
    cycle: row.cycle,
    currency: row.currency,
    createdAt: created,
  };
}

function isDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 2000 || year > 2100 || month < 1 || month > 12) return false;
  return day >= 1 && day <= new Date(year, month, 0).getDate();
}

function createdAtOf(value) {
  if (typeof value !== "string" || value.length > 40) return new Date().toISOString();
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return new Date().toISOString();
  if (time < Date.UTC(2000, 0, 1) || time > Date.UTC(2101, 0, 1)) return new Date().toISOString();
  return new Date(time).toISOString();
}
