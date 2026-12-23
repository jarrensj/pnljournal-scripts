// All made-up wallets, trades and keys.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  CHAINS,
  alreadyLogged,
  closedTrades,
  nearestPrice,
  priceEvent,
  tickerFor,
  toTrade,
  walletEvents,
} from "../import-swaps.mjs";

const ME = "0x1111111111111111111111111111111111111111";
const POOL = "0x3333333333333333333333333333333333333333";
const TOKEN = "0x2222222222222222222222222222222222222222";
const OTHER = "0x4444444444444444444444444444444444444444";
const WETH = CHAINS.base.weth[0];
const USDC = CHAINS.base.dollars[0];
const E18 = 10n ** 18n;
const hex = (n) => `0x${n.toString(16)}`;

const move = (hash, hour, from, to, { category = "erc20", address = null, asset = "ETH", value, decimal = 18 }) => ({
  uniqueId: `${hash}-${from}-${address}`,
  hash,
  category,
  from,
  to,
  asset,
  rawContract: { value: hex(value), address, decimal: hex(decimal) },
  metadata: { blockTimestamp: `2026-12-01T${hour}:00:00.000Z` },
});
const eth = (hash, hour, from, to, value, category = "external") => move(hash, hour, from, to, { category, value });
const token = (hash, hour, from, to, value, address = TOKEN, asset = "TEST") => move(hash, hour, from, to, { address, asset, value });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);

test("ETH for a token is a buy, and a token for ETH back is a sale", () => {
  const events = walletEvents(
    [
      eth("0xa", "18", ME, POOL, E18 / 2n),
      token("0xa", "18", POOL, ME, 1000n * E18),
      token("0xb", "20", ME, POOL, 1000n * E18),
      eth("0xb", "20", POOL, ME, E18, "internal"),
    ],
    ME,
    CHAINS.base,
  );
  assert.deepEqual(events.map((e) => e.kind), ["buy", "sell"]);
  assert.equal(events[0].eth, E18 / 2n);
  assert.equal(events[1].token.amount, 1000n * E18);
});

test("WETH counts as ETH, and dollar coins as dollars", () => {
  const events = walletEvents(
    [
      move("0xa", "18", ME, POOL, { address: WETH, asset: "WETH", value: E18 }),
      token("0xa", "18", POOL, ME, 5n),
      token("0xb", "19", ME, POOL, 5n),
      move("0xb", "19", POOL, ME, { address: USDC, asset: "USDC", value: 2500_000000n, decimal: 6 }),
    ],
    ME,
    CHAINS.base,
  );
  assert.deepEqual(events.map((e) => e.kind), ["buy", "sell"]);
  assert.equal(events[0].eth, E18);
  assert.equal(events[1].dollars, 2500_000000n);
});

test("token for token, airdrops and transfers aren't trades", () => {
  const events = walletEvents(
    [
      token("0xa", "18", ME, POOL, 5n),
      token("0xa", "18", POOL, ME, 9n, OTHER, "OTHER"),
      token("0xb", "19", POOL, ME, 7n),
      token("0xc", "20", ME, POOL, 3n),
    ],
    ME,
    CHAINS.base,
  );
  assert.deepEqual(
    events.map((e) => [e.kind, e.token.symbol, e.forToken ?? null]),
    [["sent", "TEST", true], ["received", "OTHER", null], ["received", "TEST", null], ["sent", "TEST", false]],
  );
});

const event = (kind, hour, amount, usd, gasUsd = 0) => ({
  kind, hash: `0x${hour}`, at: new Date(`2026-12-01T${hour}:00:00Z`), token: { key: TOKEN, symbol: "TEST", amount }, usd, gasUsd,
});

test("sales are matched to the oldest purchases first, with gas", () => {
  const { trades, skipped } = closedTrades([
    event("buy", "10", 100n, 100, 1),
    event("buy", "11", 100n, 300, 1),
    event("sell", "12", 150n, 450, 2),
  ]);
  assert.equal(skipped.length, 0);
  // Paid 101 for the first 100, and half of 301 for the next 50.
  near(trades[0].cost, 251.5);
  near(trades[0].pnl, 450 - 2 - 251.5);
  assert.equal(trades[0].openedAt.toISOString(), "2026-12-01T10:00:00.000Z");
});

test("a sale is skipped, not guessed, if what was paid isn't known", () => {
  const { trades, skipped } = closedTrades([
    event("received", "10", 50n, null),
    event("buy", "11", 50n, 100),
    event("sell", "12", 100n, 300),
    event("sell", "13", 10n, 30),
  ]);
  assert.equal(trades.length, 0);
  assert.deepEqual(skipped.map((s) => s.reason), [
    "couldn't find what was paid for all of it",
    "couldn't find what was paid for all of it",
  ]);
});

test("tokens sent away leave the wallet's purchases", () => {
  const { trades, skipped } = closedTrades([
    event("buy", "10", 100n, 100),
    { ...event("sent", "11", 60n, null), forToken: false },
    event("sell", "12", 40n, 80),
  ]);
  assert.equal(skipped[0].reason, "sent out, not sold");
  near(trades[0].cost, 40);
  near(trades[0].pnl, 40);
});

test("ETH is priced at the nearest hour, and not at all if none is close", () => {
  const points = [[Date.parse("2026-12-01T18:00:00Z"), 3000], [Date.parse("2026-12-01T19:00:00Z"), 3100]];
  assert.equal(nearestPrice(points, Date.parse("2026-12-01T18:40:00Z")), 3100);
  assert.equal(nearestPrice(points, Date.parse("2026-12-02T18:00:00Z")), null);
  const priced = priceEvent({ eth: E18 / 2n, dollars: 10_000000n }, 3000, 10n ** 15n);
  near(priced.usd, 1510);
  near(priced.gasUsd, 3);
  assert.equal(priceEvent({ eth: E18, dollars: 0n }, null).usd, null);
});

test("a trade has the fields pnljournal takes", () => {
  const trade = { symbol: "$PEPE 🐸", openedAt: new Date("2026-12-01T10:00:00Z"), closedAt: new Date("2026-12-01T12:00:00Z"), cost: 252.004, pnl: -0.001 };
  assert.deepEqual(toTrade("Base", trade), {
    ticker: "PEPE", opened_at: "2026-12-01T10:00:00.000Z", closed_at: "2026-12-01T12:00:00.000Z", pnl: 0, cost: 252, source: "Base",
  });
  assert.equal(tickerFor(null), "TOKEN");
});

test("a trade already in the journal is found", () => {
  const trade = { ticker: "TEST", closed_at: "2026-12-01T20:00:00Z", pnl: 494 };
  assert.equal(alreadyLogged(trade, [{ ...trade, closed_at: "2026-12-01T20:01:00Z" }]), "yes");
  assert.equal(alreadyLogged(trade, [{ ...trade, pnl: 490 }]), "maybe");
  assert.equal(alreadyLogged(trade, [{ ...trade, ticker: "OTHER" }]), "no");
});

test("the whole command: shows first, logs with --log, and only reads from Alchemy", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "import-swaps-"));
  t.after(() => rmSync(folder, { recursive: true }));
  writeFileSync(join(folder, "keys.env"), `PNLJOURNAL_API_KEY=pnl_secret\nALCHEMY_API_KEY=alc_secret\nWALLET_ADDRESSES=${ME}\n`);
  const run = (...args) =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        ["--env-file", join(folder, "keys.env"), "--import", new URL("./fake-fetch.mjs", import.meta.url).href, fileURLToPath(new URL("../import-swaps.mjs", import.meta.url)), ...args],
        { env: { PATH: process.env.PATH, HOME: folder } },
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr, requests: stderr.split("\n").filter((l) => l.startsWith("REQUEST ")).map((l) => l.slice(8)) }),
      );
    });

  const shown = await run("--from", "2026-12-01", "--chains", "base");
  assert.equal(shown.code, 0, shown.stderr);
  // Paid 0.5 ETH plus 0.001 in gas at $3,000, and sold for $2,000 less $3 in gas.
  assert.match(shown.stdout, /Would log \(1\):\n  2026-12-01  Base  TEST  paid \$1503\.00  \+\$494\.00/);
  const methods = new Set(shown.requests.filter((r) => r.startsWith("POST ")).map((r) => r.split(" ")[2]));
  assert.deepEqual([...methods].sort(), ["/prices/v1/alc_secret/tokens/historical", "alchemy_getAssetTransfers", "eth_getTransactionReceipt"]);

  const logged = await run("--from", "2026-12-01", "--chains", "base", "--log");
  assert.match(logged.stdout, /Logged 1 of 1\./);
  assert.equal(logged.requests.filter((r) => r.startsWith("POST www.pnljournal.com")).length, 1);
  for (const text of ["pnl_secret", "alc_secret"]) assert.ok(!shown.stdout.includes(text) && !logged.stdout.includes(text));
});

test("a key pasted with a line break in it is never printed", async () => {
  const { code, output } = await new Promise((resolve) => {
    execFile(
      process.execPath,
      ["--import", new URL("./fake-fetch.mjs", import.meta.url).href, fileURLToPath(new URL("../import-swaps.mjs", import.meta.url)), "--from", "2026-12-01"],
      { env: { PATH: process.env.PATH, PNLJOURNAL_API_KEY: "pnl_secret\nmore", ALCHEMY_API_KEY: "alc_secret", WALLET_ADDRESSES: ME } },
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, output: stdout + stderr }),
    );
  });
  assert.equal(code, 1);
  assert.match(output, /^PNLJOURNAL_API_KEY has a space, line break/);
  assert.ok(!output.includes("pnl_secret"));
});
