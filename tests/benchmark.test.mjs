import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { benchmark } from "../src/benchmark.mjs";

const FROM = "2024-02-01";
const TO = "2024-03-01";
const CLI = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), "tariff-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function inputs(directory, meterIds, readings) {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "meters.csv"), ["meter_id", ...meterIds, ""].join("\n"));
  await writeFile(join(directory, "readings.csv"), [
    "meter_id,interval_start,watt_hours", ...readings, "",
  ].join("\n"));
}

async function rows(path) {
  const [header, ...lines] = (await readFile(path, "utf8")).trimEnd().split("\n");
  return lines.map(line => Object.fromEntries(header.split(",").map((field, index) => [field, line.split(",")[index]])));
}

test("leap month, tariff boundaries and demand charges reconcile exactly", async t => {
  const root = await workspace(t);
  const charges = new Map([
    ["2024-02-01 06:45:00", 1_000],
    ["2024-02-01 07:00:00", 2_000],
    ["2024-02-01 16:00:00", 3_000],
    ["2024-02-01 21:00:00", 4_000],
    ["2024-02-03 16:00:00", 5_000],
  ]);
  const readings = [];
  for (let slot = Date.parse(FROM); slot < Date.parse(TO); slot += 15 * 60_000) {
    const time = new Date(slot).toISOString().slice(0, 19).replace("T", " ");
    readings.push(`complete,${time},${charges.get(time) ?? 0}`);
  }
  readings.push("complete,2024-03-01 00:00:00,900000");
  await inputs(root, ["complete", "empty"], readings);
  const output = join(root, "report");

  assert.deepEqual(await benchmark(root, output, FROM, TO), { meter_months: 2, complete: 1, incomplete: 1 });
  const [complete, empty] = await rows(join(output, "monthly_comparison.csv"));
  assert.equal(complete.expected_intervals, "2784");
  assert.equal(complete.observed_intervals, "2784");
  assert.equal(complete.observed_kwh, "15.000");
  assert.equal(complete.observed_peak_kw, "20.000");
  assert.equal(complete.flat_energy_eur, "3.150000");
  assert.equal(complete.tou_energy_eur, "2.640000");
  assert.equal(complete.flat_demand_eur, "100.000000");
  assert.equal(complete.tou_demand_eur, "150.000000");
  assert.equal(complete.tou_minus_flat_eur, "49.490000");
  assert.equal(complete.lower_cost_tariff, "flat");
  assert.equal(empty.missing_intervals, "2784");
  assert.equal(empty.observed_peak_kw, "");
  assert.equal(empty.flat_total_eur, "");
  assert.equal(empty.lower_cost_tariff, "");

  const bands = await rows(join(output, "band_usage.csv"));
  assert.deepEqual(bands.map(row => [row.band, row.observed_kwh]),
                   [["off_peak", "6.000"], ["peak", "3.000"], ["standard", "6.000"]]);
});

test("partial data retains observed readings and suppresses estimated charges", async t => {
  const root = await workspace(t);
  await inputs(root, ["site"], ["site,2024-02-02 00:00:00,1250"]);
  await benchmark(root, join(root, "report"), FROM, TO);
  const [row] = await rows(join(root, "report/monthly_comparison.csv"));
  assert.equal(row.coverage, "incomplete");
  assert.equal(row.missing_intervals, "2783");
  assert.equal(row.observed_kwh, "1.250");
  assert.equal(row.observed_peak_kw, "5.000");
  assert.equal(row.flat_energy_eur, "");
  assert.equal(row.tou_total_eur, "");
});

const valid = "site,2024-02-01 00:00:00,1000";
for (const [name, meterIds, readings, error] of [
  ["duplicate reading", ["site"], [valid, valid], /duplicate|primary key/i],
  ["fractional watt-hours", ["site"], ["site,2024-02-01 00:00:00,1.5"], /whole number/i],
  ["negative watt-hours", ["site"], ["site,2024-02-01 00:00:00,-1"], /whole number/i],
  ["unaligned timestamp", ["site"], ["site,2024-02-01 00:04:00,20"], /check constraint/i],
  ["timestamp with timezone suffix", ["site"], ["site,2024-02-01 00:00:00Z,20"], /strptime|parse/i],
  ["unknown meter", ["site"], ["another,2024-02-01 00:00:00,20"], /foreign key/i],
  ["empty meter register", [], [], /at least one meter/i],
]) {
  test(`rejects ${name}`, async t => {
    const root = await workspace(t);
    await inputs(root, meterIds, readings);
    await assert.rejects(benchmark(root, join(root, "report"), FROM, TO), error);
  });
}

test("date windows use complete calendar months", async t => {
  const root = await workspace(t);
  await assert.rejects(benchmark(root, root, "2024-02-02", TO), /first-of-month/i);
  await assert.rejects(benchmark(root, root, FROM, FROM), /one and twelve/i);
  await assert.rejects(benchmark(root, root, FROM, "2025-03-01"), /one and twelve/i);
});

test("CLI demo and replay reproduce the same reports", async t => {
  const root = await workspace(t);
  const base = join(root, "demo");
  const replay = join(root, "replay");
  function run(...args) {
    const output = execFileSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
    return JSON.parse(output);
  }
  assert.deepEqual(run("demo", "--output", base), { meter_months: 6, complete: 5, incomplete: 1 });
  assert.deepEqual(run("run", "--input", join(base, "inputs"), "--from", "2025-04-01",
    "--to", "2025-06-01", "--output", replay), { meter_months: 6, complete: 5, incomplete: 1 });
  for (const filename of ["monthly_comparison.csv", "band_usage.csv"]) {
    assert.deepEqual(await readFile(join(base, "report", filename)),
                     await readFile(join(replay, "report", filename)));
  }
});
