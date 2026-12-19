import { mkdir, mkdtemp, open, readFile, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";

const DEMO_FROM = "2025-04-01";
const DEMO_TO = "2025-06-01";
const SQL = new URL("../sql/", import.meta.url);

const sql = (name) => readFile(new URL(name, SQL), "utf8");
const literal = (value) => `'${value.replaceAll("'", "''")}'`;

function monthIndex(date) {
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(date) || date.startsWith("0000")) {
    throw new Error("Use a first-of-month date in YYYY-MM-01 format.");
  }
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
}

async function withDatabase(operation) {
  const database = await DuckDBInstance.create(":memory:", { threads: "2" });
  try {
    const connection = await database.connect();
    try {
      await connection.run(await sql("schema.sql"));
      return await operation(connection);
    } finally {
      connection.closeSync();
    }
  } finally {
    database.closeSync();
  }
}

async function requireHeader(path, expected) {
  const stream = await open(path);
  try {
    const buffer = Buffer.alloc(256);
    const { bytesRead } = await stream.read(buffer);
    const header = buffer.subarray(0, bytesRead).toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0];
    if (header !== expected) throw new Error(`Expected header "${expected}" in ${path}.`);
  } finally {
    await stream.close();
  }
}

async function importInputs(connection, directory) {
  const meters = resolve(directory, "meters.csv");
  const readings = resolve(directory, "readings.csv");
  await requireHeader(meters, "meter_id");
  await requireHeader(readings, "meter_id,interval_start,watt_hours");

  await connection.run(`
    INSERT INTO meters
    SELECT meter_id FROM read_csv(${literal(meters)}, columns={'meter_id': 'VARCHAR'},
                                 auto_detect=false, header=true, delim=',', strict_mode=true)
  `);
  const result = await connection.runAndReadAll("SELECT count(*)::INTEGER AS meters FROM meters");
  if (result.getRowObjectsJson()[0].meters === 0) throw new Error("meters.csv needs at least one meter.");
  await connection.run(`
    INSERT INTO readings
    SELECT meter_id, strptime(interval_start, '%Y-%m-%d %H:%M:%S'),
           CASE WHEN regexp_full_match(watt_hours, '[0-9]{1,10}') THEN watt_hours::INTEGER
                ELSE error('watt_hours must be a nonnegative whole number') END
    FROM read_csv(${literal(readings)},
                  columns={'meter_id': 'VARCHAR', 'interval_start': 'VARCHAR', 'watt_hours': 'VARCHAR'},
                  auto_detect=false, header=true, delim=',', strict_mode=true)
  `);
}

async function exportReports(connection, directory) {
  const output = resolve(directory);
  await mkdir(output, { recursive: true });
  const scratch = await mkdtemp(join(output, ".report-"));
  const reports = [
    ["monthly_comparison.csv", "SELECT * FROM monthly_comparison ORDER BY meter_id, month_start"],
    ["band_usage.csv", "SELECT * FROM band_usage ORDER BY meter_id, month_start, band"],
  ];
  try {
    for (const [filename, query] of reports) {
      await connection.run(`COPY (${query}) TO ${literal(join(scratch, filename))} (HEADER, DELIMITER ',')`);
    }
    for (const [filename] of reports) {
      await rename(join(scratch, filename), join(output, filename));
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function benchmark(input, output, from, to) {
  const months = monthIndex(to) - monthIndex(from);
  if (months < 1 || months > 12) throw new Error("Select between one and twelve consecutive months.");
  return withDatabase(async (connection) => {
    await importInputs(connection, input);
    await connection.run("CREATE TEMP TABLE report_window (start_month DATE, end_month DATE)");
    await connection.run("INSERT INTO report_window VALUES (?, ?)", [from, to]);
    await connection.run(await sql("tariffs.sql"));
    await connection.run(await sql("analysis.sql"));
    await exportReports(connection, output);
    const result = await connection.runAndReadAll(`
      SELECT count(*)::INTEGER AS meter_months,
             count(*) FILTER (WHERE coverage = 'complete')::INTEGER AS complete,
             count(*) FILTER (WHERE coverage = 'incomplete')::INTEGER AS incomplete
      FROM monthly_comparison
    `);
    return result.getRowObjectsJson()[0];
  });
}

export async function demo(output) {
  const input = resolve(output, "inputs");
  await mkdir(input, { recursive: true });
  await withDatabase(async (connection) => {
    await connection.run(await sql("demo.sql"));
    await connection.run(`
      COPY (SELECT * FROM meters ORDER BY meter_id) TO ${literal(join(input, "meters.csv"))}
      (HEADER, DELIMITER ',')
    `);
    await connection.run(`
      COPY (SELECT * FROM readings ORDER BY meter_id, interval_start) TO ${literal(join(input, "readings.csv"))}
      (HEADER, DELIMITER ',', TIMESTAMPFORMAT '%Y-%m-%d %H:%M:%S')
    `);
  });
  return benchmark(input, resolve(output, "report"), DEMO_FROM, DEMO_TO);
}
