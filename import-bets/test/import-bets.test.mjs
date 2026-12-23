// All made-up bets and keys.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  alreadyLogged,
  closedBets,
  dayIn,
  kalshiHeaders,
  polymarketActivities,
  polymarketKey,
  toTrade,
} from "../import-bets.mjs";

const fill = (id, side, count, yesPrice, fee, hour, market = "GAME") => ({
  id, market, side, count, yesPrice, fee, at: `2026-12-01T${hour}:00:00Z`,
});
const settle = (held, value, market = "GAME") => ({ market, held, value, at: "2026-12-01T23:00:00Z" });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);

test("a Yes bet that wins", () => {
  const { bets, unmatched } = closedBets([fill("a", "yes", "100", "0.74", "1.35", "18")], [settle(100, 1)]);
  assert.equal(bets.length, 1);
  assert.equal(unmatched.length, 0);
  near(bets[0].pnl, 24.65);
  near(bets[0].cost, 75.35);
  near(bets[0].price, 0.74);
});

test("a No bet costs 1 minus the Yes price, and loses if Yes wins", () => {
  const { bets } = closedBets([fill("a", "no", "10", "0.7", "0", "18")], [settle(-10, 1)]);
  assert.equal(bets[0].side, "no");
  near(bets[0].price, 0.3);
  near(bets[0].cost, 3);
  near(bets[0].pnl, -3);
});

test("selling everything closes a bet, and buying again starts another", () => {
  const fills = [
    fill("c", "yes", "10", "0.5", "0", "20"),
    fill("b", "no", "10", "0.6", "0", "19"),
    fill("a", "yes", "10", "0.4", "0", "18"),
  ];
  const { bets } = closedBets(fills, [settle(10, 0)]);
  assert.equal(bets.length, 2);
  near(bets[0].pnl, 2);
  near(bets[1].pnl, -5);
});

test("a bet that's still open is left out", () => {
  assert.deepEqual(closedBets([fill("a", "yes", "10", "0.4", "0", "18")], []), { bets: [], unmatched: [] });
});

test("bets whose purchases don't add up are reported, not guessed", () => {
  const { bets, unmatched } = closedBets([fill("a", "yes", "10", "0.4", "0", "18")], [settle(20, 1), settle(5, 1, "OLD")]);
  assert.equal(bets.length, 0);
  assert.deepEqual(unmatched.map((u) => u.market), ["GAME", "OLD"]);
});

test("Polymarket: only the user's own side of a trade counts", () => {
  const execution = (side, price) => ({ order: { side, marketMetadata: { title: "Bucks at Mavericks" } }, lastPx: { value: price } });
  const trade = {
    id: "1", marketSlug: "g", state: "TRADE_STATE_CLEARED", createTime: "2026-12-01T18:00:00Z", qtyDecimal: "5", isAggressor: false,
    aggressorExecution: execution("ORDER_SIDE_BUY", "0.9"), passiveExecution: execution("ORDER_SIDE_SELL", "0.6"),
    market: { marketSides: [{ description: "Mavericks", long: true, team: { league: "nba" } }, { description: "Bucks", long: false }] },
  };
  const { fills, markets } = polymarketActivities([{ trade }, { trade: { ...trade, id: "2", state: "TRADE_STATE_BUSTED" } }]);
  assert.equal(fills.length, 1);
  assert.equal(fills[0].side, "no");
  assert.equal(fills[0].yesPrice, "0.6");
  assert.deepEqual(markets.get("g"), { ticker: "nba", title: "Bucks at Mavericks", yes: "Mavericks", no: "Bucks" });
});

test("a bet already in the journal is found", () => {
  const trade = { closed_at: "2026-12-01T23:00:00Z", pnl: 25.5, market: "Bucks at Mavericks", outcome: "Mavericks" };
  assert.equal(alreadyLogged(trade, [{ ...trade, closed_at: "2026-12-01T23:01:00Z" }]), "yes");
  assert.equal(alreadyLogged(trade, [{ ...trade, closed_at: "2026-12-01T20:00:00Z", pnl: 25 }]), "maybe");
  assert.equal(alreadyLogged(trade, [{ ...trade, outcome: "Bucks" }]), "no");
  assert.equal(alreadyLogged(trade, []), "no");
});

test("days follow the time zone", () => {
  assert.equal(dayIn(new Date("2026-12-02T03:00:00Z"), "America/New_York"), "2026-12-01");
});

test("a trade has the fields pnljournal takes", () => {
  const { bets } = closedBets([fill("a", "yes", "100", "0.74", "1.35", "18")], [settle(100, 1)]);
  assert.deepEqual(toTrade("Kalshi", bets[0], { ticker: "Science and Technology", title: "T", yes: "Y", no: "N" }), {
    ticker: "SCIENCE", opened_at: "2026-12-01T18:00:00.000Z", closed_at: "2026-12-01T23:00:00.000Z",
    pnl: 24.65, cost: 75.35, market: "T", outcome: "Y", price: 0.74, source: "Kalshi",
  });
});

test("Ed25519 signatures cover the time, method and path", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const headers = kalshiHeaders("id", privateKey, "/trade-api/v2/portfolio/fills", "123");
  const message = Buffer.from("123GET/trade-api/v2/portfolio/fills");
  assert.ok(verify(null, message, publicKey, Buffer.from(headers["KALSHI-ACCESS-SIGNATURE"], "base64")));
});

test("the whole command: shows first, logs with --log, and only reads from the exchanges", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "import-bets-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const { privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(join(folder, "key.txt"), privateKey.export({ type: "pkcs8", format: "pem" }));
  const secret = Buffer.concat([privateKey.export({ type: "pkcs8", format: "der" }).subarray(-32), Buffer.alloc(32)]).toString("base64");
  assert.equal(createPublicKey(polymarketKey(secret)).asymmetricKeyType, "ed25519");
  // Laid out like the keys file in the README.
  writeFileSync(
    join(folder, "keys.env"),
    `PNLJOURNAL_API_KEY=pnl_secret\nKALSHI_KEY_ID=kid-secret\nKALSHI_KEY_FILE=~/key.txt\nPOLYMARKET_KEY_ID=pid-secret\nPOLYMARKET_SECRET_KEY=${secret}\n`,
  );
  const run = (...args) =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        ["--env-file", join(folder, "keys.env"), "--import", new URL("./fake-fetch.mjs", import.meta.url).href, fileURLToPath(new URL("../import-bets.mjs", import.meta.url)), ...args],
        { env: { PATH: process.env.PATH, HOME: folder, USERPROFILE: folder } },
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, requests: stderr.split("\n").filter((l) => l.startsWith("REQUEST ")).map((l) => l.slice(8)) }),
      );
    });

  const shown = await run("--from", "2026-12-01");
  assert.equal(shown.code, 0);
  assert.match(shown.stdout, /Already in pnljournal, skipped \(1\)/);
  assert.match(shown.stdout, /Would log \(1\):\n.*Polymarket  NBA  Bucks at Mavericks: Bucks  paid \$2\.00  \+\$3\.00/);
  assert.ok(shown.requests.every((request) => request.startsWith("GET ")));

  const logged = await run("--from", "2026-12-01", "--log");
  assert.match(logged.stdout, /Logged 1 of 1\./);
  const posts = logged.requests.filter((request) => !request.startsWith("GET "));
  assert.equal(posts.length, 1);
  assert.ok(posts[0].startsWith("POST www.pnljournal.com/api/v1/trades "));
  for (const text of ["secret", secret]) assert.ok(!shown.stdout.includes(text) && !logged.stdout.includes(text));
});

test("a key pasted with a line break in it is never printed", async () => {
  const { code, output } = await new Promise((resolve) => {
    execFile(
      process.execPath,
      ["--import", new URL("./fake-fetch.mjs", import.meta.url).href, fileURLToPath(new URL("../import-bets.mjs", import.meta.url)), "--from", "2026-12-01"],
      { env: { PATH: process.env.PATH, PNLJOURNAL_API_KEY: "pnl_secret\nmore", KALSHI_KEY_ID: "made-up", KALSHI_KEY_FILE: "made-up.key" } },
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, output: stdout + stderr }),
    );
  });
  assert.equal(code, 1);
  assert.match(output, /^PNLJOURNAL_API_KEY has a space, line break/);
  assert.ok(!output.includes("pnl_secret"));
});
