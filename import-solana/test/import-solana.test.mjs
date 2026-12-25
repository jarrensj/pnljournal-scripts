// All made-up wallets, trades and keys.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { alreadyLogged, closedTrades, tickerFor, toTrade, walletEvents } from "../import-solana.mjs";

const ME = `Me${"1".repeat(40)}`;
const POOL = `Poo${"1".repeat(39)}`;
const MINT = `Mint${"1".repeat(39)}`;
const OTHER = `Other${"1".repeat(38)}`;
const WSOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL = 1_000_000_000;

const tx = (signature, hour, { native = [], tokens = [], fee = 5000, feePayer = ME, status = "OK" } = {}) => ({
  signature,
  parserStatus: "OK",
  parsed: {
    blockTime: Date.parse(`2026-12-01T${hour}:00:00Z`) / 1000,
    fee,
    feePayer,
    transactionStatus: status,
    nativeTransfers: native.map(([from, to, amount]) => ({ fromUserAccount: from, toUserAccount: to, amount })),
    tokenTransfers: tokens.map(([from, to, mint, rawTokenAmount, decimals = 6]) => ({ fromUserAccount: from, toUserAccount: to, mint, rawTokenAmount, decimals })),
  },
});
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test("SOL for a token is a buy, and the token for wrapped SOL is a sale, fees included", () => {
  const { events } = walletEvents(
    [
      tx("a", "18", { native: [[ME, POOL, 1.5 * SOL]], tokens: [[POOL, ME, MINT, 1000]] }),
      tx("b", "20", { tokens: [[ME, POOL, MINT, 1000], [POOL, ME, WSOL, 2 * SOL, 9]] }),
    ],
    ME,
  );
  assert.deepEqual(events.map((e) => [e.kind, e.currency]), [["buy", "SOL"], ["sell", "SOL"]]);
  near(events[0].value, 1.500005);
  near(events[1].value, 1.999995);
  const { trades } = closedTrades(events);
  near(trades[0].pnl, 0.49999);
});

test("USDC trades are in dollars, and leave out the SOL fee", () => {
  const { events } = walletEvents(
    [
      tx("a", "18", { tokens: [[ME, POOL, USDC, 100_000000], [POOL, ME, MINT, 50]] }),
      tx("b", "20", { tokens: [[ME, POOL, MINT, 50], [POOL, ME, USDC, 150_000000]] }),
    ],
    ME,
  );
  const { trades } = closedTrades(events);
  assert.equal(trades[0].currency, "USD");
  near(trades[0].cost, 100);
  near(trades[0].pnl, 50);
});

test("bought in SOL and sold for USDC is skipped, not converted", () => {
  const { events } = walletEvents(
    [
      tx("a", "18", { native: [[ME, POOL, SOL]], tokens: [[POOL, ME, MINT, 10]] }),
      tx("b", "20", { tokens: [[ME, POOL, MINT, 10], [POOL, ME, USDC, 300_000000]] }),
    ],
    ME,
  );
  const { trades, skipped } = closedTrades(events);
  assert.equal(trades.length, 0);
  assert.equal(skipped[0].reason, "bought and sold in different currencies");
});

test("token for token, airdrops, failed and unreadable transactions aren't trades", () => {
  const { events, unreadable } = walletEvents(
    [
      tx("a", "18", { tokens: [[ME, POOL, MINT, 5], [POOL, ME, OTHER, 9]] }),
      tx("b", "19", { tokens: [[POOL, ME, MINT, 7]], feePayer: POOL }),
      tx("c", "20", { native: [[ME, POOL, SOL]], tokens: [[POOL, ME, MINT, 3]], status: "ERROR" }),
      { signature: "d", parserStatus: "ERROR" },
    ],
    ME,
  );
  assert.equal(unreadable, 1);
  assert.deepEqual(
    events.map((e) => [e.kind, e.token.key, e.forToken ?? null]),
    [["sent", MINT, true], ["received", OTHER, null], ["received", MINT, null]],
  );
});

const event = (kind, hour, amount, value, currency = "SOL") => ({
  kind, signature: `s${hour}`, at: new Date(`2026-12-01T${hour}:00:00Z`), token: { key: MINT, amount }, value, currency,
});

test("sales are matched to the oldest purchases first", () => {
  const { trades } = closedTrades([event("buy", "10", 100n, 1), event("buy", "11", 100n, 3), event("sell", "12", 150n, 4.5)]);
  near(trades[0].cost, 2.5);
  near(trades[0].pnl, 2);
  assert.equal(trades[0].openedAt.toISOString(), "2026-12-01T10:00:00.000Z");
});

test("a sale is skipped, not guessed, if what was paid isn't known", () => {
  const { trades, skipped } = closedTrades([
    { ...event("received", "10", 50n), currency: undefined },
    event("buy", "11", 50n, 1),
    event("sell", "12", 100n, 3),
  ]);
  assert.equal(trades.length, 0);
  assert.equal(skipped[0].reason, "couldn't find what was paid for all of it");
});

test("a trade has the fields pnljournal takes", () => {
  const trade = { mint: MINT, currency: "SOL", openedAt: new Date("2026-12-01T10:00:00Z"), closedAt: new Date("2026-12-01T12:00:00Z"), cost: 1.5000050001, pnl: 0.4999899999 };
  assert.deepEqual(toTrade(trade, "$BONK"), {
    ticker: "BONK", opened_at: "2026-12-01T10:00:00.000Z", closed_at: "2026-12-01T12:00:00.000Z",
    pnl: 0.49999, pnl_currency: "SOL", cost: 1.500005, source: "Solana",
  });
  assert.equal(tickerFor(undefined, MINT), "MINT11");
});

test("a trade already in the journal is found, in the same currency", () => {
  const trade = { ticker: "TEST", closed_at: "2026-12-01T20:00:00Z", pnl: 0.49999, pnl_currency: "SOL" };
  assert.equal(alreadyLogged(trade, [{ ...trade, closed_at: "2026-12-01T20:01:00Z" }]), "yes");
  assert.equal(alreadyLogged(trade, [{ ...trade, pnl_currency: "USD" }]), "maybe");
  assert.equal(alreadyLogged(trade, [{ ...trade, ticker: "OTHER" }]), "no");
});

test("the whole command: shows first, logs with --log, and only reads from Helius", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "import-solana-"));
  t.after(() => rmSync(folder, { recursive: true }));
  writeFileSync(join(folder, "keys.env"), `PNLJOURNAL_API_KEY=pnl_secret\nHELIUS_API_KEY=hel_secret\nSOLANA_WALLETS=${ME}\n`);
  const run = (...args) =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        ["--env-file", join(folder, "keys.env"), "--import", new URL("./fake-fetch.mjs", import.meta.url).href, fileURLToPath(new URL("../import-solana.mjs", import.meta.url)), ...args],
        { env: { PATH: process.env.PATH, HOME: folder } },
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr, requests: stderr.split("\n").filter((l) => l.startsWith("REQUEST ")).map((l) => l.slice(8)) }),
      );
    });

  const shown = await run("--from", "2026-12-01");
  assert.equal(shown.code, 0, shown.stderr);
  assert.match(shown.stdout, /Would log \(1\):\n  2026-12-01  TEST  paid 1\.5000 SOL  \+0\.5000 SOL/);
  const helius = new Set(shown.requests.filter((r) => r.includes("helius")).map((r) => r.split(" ").slice(0, 3).join(" ")));
  assert.deepEqual([...helius].sort(), ["POST mainnet.helius-rpc.com /v1/parsed-events/transaction-history", "POST mainnet.helius-rpc.com getAssetBatch"]);
  assert.ok(!shown.requests.some((r) => r.startsWith("POST www.pnljournal.com")));

  const logged = await run("--from", "2026-12-01", "--log");
  assert.match(logged.stdout, /Logged 1 of 1\./);
  assert.equal(logged.requests.filter((r) => r.startsWith("POST www.pnljournal.com")).length, 1);
  for (const text of ["pnl_secret", "hel_secret"]) assert.ok(!shown.stdout.includes(text) && !logged.stdout.includes(text));
});
