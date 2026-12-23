#!/usr/bin/env node
// Copies your closed Kalshi and Polymarket US bets into pnljournal.
//
// It runs on your computer with your own keys, and needs only Node 20.6 or newer.
// - Kalshi and Polymarket: it only sends GET requests, so it can't place, change
//   or cancel an order.
// - pnljournal: it logs nothing unless you add --log.
// - Your keys are read from environment variables. They're never printed or saved.
//
// Usage: node import-bets.mjs --from 2026-12-01 [--to 2026-12-07] [--log]

import { constants, createPrivateKey, sign } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const KALSHI = "https://api.elections.kalshi.com";
const POLYMARKET = "https://api.polymarket.us";
const POLYMARKET_PUBLIC = "https://gateway.polymarket.us";
const PNLJOURNAL = "https://www.pnljournal.com";
const TIMEOUT_MS = 20_000;
const MAX_PAGES = 200;

const HELP = `Copies your closed Kalshi and Polymarket US bets into pnljournal.

  node import-bets.mjs --from 2026-12-01 --to 2026-12-07         show them
  node import-bets.mjs --from 2026-12-01 --to 2026-12-07 --log   log them

Options:
  --from DATE           First day the bets closed, as YYYY-MM-DD (required)
  --to DATE             Last day they closed (default: the same as --from)
  --only NAME           Read just "kalshi" or "polymarket"
  --time-zone ZONE      Like America/New_York (default: the one saved in pnljournal)
  --include-possible    Also log bets that might already be in pnljournal
  --log                 Log them. Without it, nothing is saved

Environment variables:
  PNLJOURNAL_API_KEY                             from your pnljournal Account page
  KALSHI_KEY_ID, KALSHI_KEY_FILE                 the key ID, and the path to its private key file
  POLYMARKET_KEY_ID, POLYMARKET_SECRET_KEY

To keep them in a file: node --env-file=FILE import-bets.mjs …`;

/** A problem to show as it is, without a stack trace. */
class UserError extends Error {}

// ---- Requests ----

/** Reads JSON from Kalshi or Polymarket. There is no way to send anything else. */
async function readJson(origin, path, query = [], headers = {}) {
  const url = new URL(path, origin);
  url.search = new URLSearchParams(query).toString();
  const response = await fetch(url, {
    method: "GET",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    const error = new UserError(`${url.host} answered ${response.status} to GET ${url.pathname}.`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function pnljournal(path, { key, method = "GET", body } = {}) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(new URL(`/api/v1${path}`, PNLJOURNAL), {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return response.json();
    const wait = Number(response.headers.get("Retry-After")) || 60;
    if (response.status === 429 && wait <= 120 && attempt < 5) {
      console.log(`pnljournal's request limit was reached. Waiting ${wait} seconds…`);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      continue;
    }
    if (response.status === 401) throw new UserError("pnljournal didn't accept PNLJOURNAL_API_KEY.");
    const reply = await response.json().catch(() => null);
    throw new UserError(`pnljournal: ${reply?.error?.message ?? `error ${response.status}`}`);
  }
}

// ---- Kalshi ----

const KALSHI_LEAGUES = {
  "Pro Basketball (M)": "NBA",
  "Pro Basketball (W)": "WNBA",
  "Pro Football": "NFL",
  "Pro Baseball": "MLB",
  "Pro Hockey": "NHL",
};

export function kalshiHeaders(keyId, privateKey, path, timestamp = String(Date.now())) {
  const message = Buffer.from(`${timestamp}GET${path}`);
  const signature =
    privateKey.asymmetricKeyType === "rsa"
      ? sign("sha256", message, {
          key: privateKey,
          padding: constants.RSA_PKCS1_PSS_PADDING,
          saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
        })
      : sign(null, message, privateKey);
  return {
    "KALSHI-ACCESS-KEY": keyId,
    "KALSHI-ACCESS-TIMESTAMP": timestamp,
    "KALSHI-ACCESS-SIGNATURE": signature.toString("base64"),
  };
}

async function readKalshi({ keyId, keyFile }) {
  let privateKey;
  try {
    privateKey = createPrivateKey(readFileSync(keyFile.replace(/^~(?=[/\\])/, homedir())));
  } catch {
    // Not the original error, which could quote the key.
    throw new UserError("Couldn't read a private key from the file in KALSHI_KEY_FILE.");
  }
  const listAll = async (name) => {
    const path = `/trade-api/v2/portfolio/${name}`;
    const rows = [];
    let cursor = "";
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = [["limit", "1000"], ...(cursor ? [["cursor", cursor]] : [])];
      const body = await readJson(KALSHI, path, query, kalshiHeaders(keyId, privateKey, path));
      rows.push(...(body[name] ?? []));
      cursor = body.cursor ?? "";
      if (!cursor) return rows;
    }
    throw new UserError(`Kalshi has too many ${name} to read.`);
  };
  const fills = await listAll("fills");
  const settlements = await listAll("settlements");
  return {
    fills: fills.map((fill) => ({
      id: fill.fill_id,
      market: fill.ticker,
      side: fill.outcome_side,
      count: fill.count_fp,
      yesPrice: fill.yes_price_dollars,
      fee: fill.fee_cost,
      at: fill.created_time,
    })),
    settlements: settlements.map((s) => ({
      market: s.ticker,
      held: Number(s.yes_count_fp) - Number(s.no_count_fp),
      value: s.value_dollars
        ? Number(s.value_dollars)
        : ({ yes: 1, no: 0 }[s.market_result] ?? null),
      at: s.settled_time,
    })),
    describe: describeKalshi,
  };
}

/** Names for markets, by ticker. Anyone can read these, so no key is sent. */
async function describeKalshi(tickers) {
  const lookUp = async (kind, all) => {
    const unique = [...new Set(all)];
    const rows = [];
    for (let i = 0; i < unique.length; i += 100) {
      const query = [["tickers", unique.slice(i, i + 100).join(",")], ["limit", "100"]];
      rows.push(...(await readJson(KALSHI, `/trade-api/v2/${kind}`, query))[kind]);
    }
    return rows;
  };
  const markets = await lookUp("markets", tickers);
  const events = new Map(
    (await lookUp("events", markets.map((m) => m.event_ticker))).map((e) => [e.event_ticker, e]),
  );
  return new Map(
    markets.map((market) => {
      const event = events.get(market.event_ticker);
      const name = market.yes_sub_title || market.title;
      return [
        market.ticker,
        {
          ticker:
            KALSHI_LEAGUES[event?.product_metadata?.competition] ?? event?.category ?? "Kalshi",
          title: event?.title ?? market.title,
          yes: name,
          no: `No on ${name}`,
        },
      ];
    }),
  );
}

// ---- Polymarket US ----

export function polymarketKey(secret) {
  const bytes = Buffer.from(secret, "base64");
  if (bytes.length !== 32 && bytes.length !== 64) {
    throw new UserError("POLYMARKET_SECRET_KEY isn't a whole Polymarket secret key.");
  }
  // What comes before an Ed25519 key's 32 bytes in PKCS #8.
  const prefix = Buffer.from("302e020100300506032b657004220420", "hex");
  return createPrivateKey({
    key: Buffer.concat([prefix, bytes.subarray(0, 32)]),
    format: "der",
    type: "pkcs8",
  });
}

async function readPolymarket({ keyId, secretKey }) {
  const privateKey = polymarketKey(secretKey);
  const path = "/v1/portfolio/activities";
  const activities = [];
  let cursor = "";
  for (let page = 0; ; page++) {
    if (page === MAX_PAGES) throw new UserError("Polymarket has too much activity to read.");
    const timestamp = String(Date.now());
    const body = await readJson(
      POLYMARKET,
      path,
      [
        ["types", "ACTIVITY_TYPE_TRADE"],
        ["types", "ACTIVITY_TYPE_POSITION_RESOLUTION"],
        ["limit", "100"],
        ...(cursor ? [["cursor", cursor]] : []),
      ],
      {
        "X-PM-Access-Key": keyId,
        "X-PM-Timestamp": timestamp,
        "X-PM-Signature": sign(null, Buffer.from(`${timestamp}GET${path}`), privateKey).toString("base64"),
      },
    );
    activities.push(...(body.activities ?? []));
    cursor = body.nextCursor ?? "";
    if (body.eof || !cursor) break;
  }
  const { fills, settlements, markets } = polymarketActivities(activities);
  for (const settlement of settlements) {
    if (settlement.value !== null) continue;
    // Settled somewhere between Yes and No. Anyone can read the price.
    try {
      const market = encodeURIComponent(settlement.market);
      const reply = await readJson(POLYMARKET_PUBLIC, `/v1/markets/${market}/settlement`);
      settlement.value = reply.settlement ?? null;
    } catch (error) {
      if (error.status !== 404) throw error;
    }
  }
  return { fills, settlements, describe: async () => markets };
}

export function polymarketActivities(activities) {
  const fills = [];
  const settlements = [];
  const markets = new Map();
  for (const { trade, positionResolution: settled } of activities) {
    if (trade && !["TRADE_STATE_BUSTED", "TRADE_STATE_REJECTED"].includes(trade.state)) {
      // The other execution is a stranger's.
      const mine = trade.isAggressor ? trade.aggressorExecution : trade.passiveExecution;
      if (!mine) throw new UserError("Polymarket sent a trade without its details.");
      fills.push({
        id: trade.id,
        market: trade.marketSlug,
        // Buying No is a sale of Yes, and the price is always Yes's.
        side: mine.order.side === "ORDER_SIDE_BUY" ? "yes" : "no",
        count: trade.qtyDecimal,
        yesPrice: mine.lastPx.value,
        fee: mine.commissionNotionalCollected?.value ?? "0",
        at: trade.createTime,
      });
      const { title: name, category, marketSides = [] } = trade.market ?? {};
      const side = (long) => marketSides.find((s) => s.long === long)?.description;
      const yes = side(true) ?? "Yes";
      const no = side(false) ?? "No";
      markets.set(trade.marketSlug, {
        ticker: marketSides.find((s) => s.team?.league)?.team.league ?? category ?? "Polymarket",
        title: mine.order.marketMetadata?.title || trade.marketSlug,
        yes: yes === "Yes" && name ? name : yes,
        no: no === "No" && name ? `No on ${name}` : no,
      });
    }
    if (settled) {
      settlements.push({
        market: settled.marketSlug,
        held: Number(settled.beforePosition?.netPositionDecimal),
        value:
          { POSITION_RESOLUTION_SIDE_LONG: 1, POSITION_RESOLUTION_SIDE_SHORT: 0 }[settled.side] ??
          null,
        at: settled.updateTime,
      });
    }
  }
  return { fills, settlements, markets };
}

// ---- Working out each bet ----

// Sums are kept in whole units so rounding doesn't build up: hundredths of a
// contract, and millionths of a dollar.
const COUNT = 100;
const DOLLAR = 1_000_000;

/**
 * Every bet that has closed, from its first contract until it was sold off or
 * settled. `fills` are listed newest first. `unmatched` has the settled markets
 * whose fills don't add up to what was held.
 */
export function closedBets(fills, settlements) {
  const bets = [];
  const unmatched = [];
  const settled = new Map(settlements.map((s) => [s.market, s]));
  const byMarket = new Map();
  for (const fill of [...fills].reverse()) {
    if (!byMarket.has(fill.market)) byMarket.set(fill.market, []);
    byMarket.get(fill.market).push(fill);
  }

  for (const [market, marketFills] of byMarket) {
    marketFills.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const closed = [];
    let position = null;

    for (const fill of marketFills) {
      const at = new Date(fill.at);
      const price = Math.round(Number(fill.yesPrice) * (DOLLAR / COUNT));
      const total = Math.round(Number(fill.count) * COUNT);
      const fee = Math.round(Number(fill.fee) * DOLLAR);
      const direction = fill.side === "yes" ? 1 : -1;

      let left = total;
      if (position && Math.sign(position.held) !== direction) {
        const count = Math.min(left, Math.abs(position.held));
        position.held += direction * count;
        position.cash -= direction * count * price;
        position.fees += (fee * count) / total;
        left -= count;
        if (position.held === 0) {
          closed.push(closeBet(market, position, at, 0));
          position = null;
        }
      }
      // What's left opens a position or adds to it.
      if (left > 0) {
        position ??= {
          openedAt: at,
          side: fill.side,
          held: 0,
          bought: 0,
          paid: 0,
          cash: 0,
          openingFees: 0,
          fees: 0,
        };
        const share = (fee * left) / total;
        position.held += direction * left;
        position.bought += left;
        position.paid += left * (direction === 1 ? price : DOLLAR / COUNT - price);
        position.cash -= direction * left * price;
        position.openingFees += share;
        position.fees += share;
      }
    }

    const settlement = settled.get(market);
    if (settlement) {
      const held = Math.round(settlement.held * COUNT);
      if (held !== (position?.held ?? 0) || (position && settlement.value === null)) {
        unmatched.push({ market, at: new Date(settlement.at) });
        continue;
      }
      if (position) {
        closed.push(closeBet(market, position, new Date(settlement.at), settlement.value));
      }
    }
    bets.push(...closed);
  }

  for (const s of settlements) {
    if (!byMarket.has(s.market)) unmatched.push({ market: s.market, at: new Date(s.at) });
  }
  return { bets: bets.sort((a, b) => a.closedAt - b.closedAt), unmatched };
}

/** `value` is what each Yes contract still held paid out. */
function closeBet(market, position, closedAt, value) {
  const payout = position.held * Math.round(value * (DOLLAR / COUNT));
  return {
    market,
    side: position.side,
    openedAt: position.openedAt,
    closedAt,
    pnl: (position.cash + payout - position.fees) / DOLLAR,
    cost: (position.paid + position.openingFees) / DOLLAR,
    price: position.paid / position.bought / (DOLLAR / COUNT),
  };
}

// ---- pnljournal ----

const shorten = (text, length) => {
  const characters = Array.from(text);
  return characters.length > length ? `${characters.slice(0, length - 1).join("")}…` : text;
};

/** A bet as pnljournal's POST /trades takes it. */
export function toTrade(source, bet, names) {
  const { ticker, title, yes, no } = names ?? {
    ticker: source,
    title: bet.market,
    yes: "Yes",
    no: "No",
  };
  const cost = Number(bet.cost.toFixed(2));
  const price = Number(bet.price.toFixed(4));
  return {
    ticker: (ticker.match(/[A-Za-z0-9]+/)?.[0] ?? source).slice(0, 15).toUpperCase(),
    opened_at: bet.openedAt.toISOString(),
    closed_at: bet.closedAt.toISOString(),
    pnl: Number(bet.pnl.toFixed(2)) || 0,
    ...(cost > 0 && { cost }),
    market: shorten(title, 200),
    outcome: shorten({ yes, no }[bet.side], 100),
    ...(price > 0 && price < 1 && { price }),
    source,
  };
}

/**
 * Whether a bet is already in the journal. "yes" if a trade closed within two
 * minutes of it with the same P&L. "maybe" if there's one that day on the same
 * market and side, such as one logged by hand.
 */
export function alreadyLogged(trade, logged) {
  const same = (a, b) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
  const exact = logged.some(
    (other) =>
      Math.abs(Date.parse(other.closed_at) - Date.parse(trade.closed_at)) <= 120_000 &&
      Math.abs(Number(other.pnl) - trade.pnl) < 0.015 &&
      (!other.outcome || same(other.outcome, trade.outcome)),
  );
  if (exact) return "yes";
  return logged.some((o) => same(o.market, trade.market) && same(o.outcome, trade.outcome))
    ? "maybe"
    : "no";
}

/** The day (YYYY-MM-DD) a time falls on in a time zone. */
export function dayIn(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type) => parts.find((p) => p.type === type).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const isDay = (text) =>
  /^\d{4}-\d{2}-\d{2}$/.test(text) &&
  !Number.isNaN(Date.parse(text)) &&
  new Date(text).toISOString().startsWith(text);

const money = (amount) => `${amount < 0 ? "-" : "+"}$${Math.abs(amount).toFixed(2)}`;

const describe = (trade, timeZone) =>
  `${dayIn(new Date(trade.closed_at), timeZone)}  ${trade.source}  ${trade.ticker}  ` +
  `${trade.market}: ${trade.outcome}  ` +
  `${trade.cost ? `paid $${trade.cost.toFixed(2)}  ` : ""}${money(trade.pnl)}`;

function printList(title, trades, timeZone) {
  if (trades.length === 0) return;
  console.log(`\n${title} (${trades.length}):`);
  for (const trade of trades) console.log(`  ${describe(trade, timeZone)}`);
}

// ---- The command ----

function readOptions(args) {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        from: { type: "string" },
        to: { type: "string" },
        only: { type: "string" },
        "time-zone": { type: "string" },
        "include-possible": { type: "boolean", default: false },
        log: { type: "boolean", default: false },
        help: { type: "boolean", default: false },
      },
    }));
  } catch (error) {
    throw new UserError(`${error.message}\n\n${HELP}`);
  }
  if (values.help) return values;
  if (!values.from) throw new UserError(`Say which day to start from, with --from.\n\n${HELP}`);
  values.to ??= values.from;
  if (!isDay(values.from) || !isDay(values.to)) {
    throw new UserError("Write dates as YYYY-MM-DD, like 2026-12-01.");
  }
  if (values.to < values.from) throw new UserError("--to can't be before --from.");
  if (values.only && !["kalshi", "polymarket"].includes(values.only)) {
    throw new UserError('--only takes "kalshi" or "polymarket".');
  }
  return values;
}

/**
 * Stops at a key that can't be sent in a header, like one pasted with a line
 * break in it. fetch would refuse it with an error that quotes the key.
 */
function checkKeys(names, env) {
  const broken = names.filter((name) => /[^\x21-\x7e]/.test(env[name].trim()));
  if (broken.length) {
    throw new UserError(`${broken.join(" and ")} has a space, line break or symbol that isn't part of a key. Paste it again.`);
  }
}

/** The services to read: those with keys set, or the one asked for. */
function readServices(only, env) {
  const services = [
    {
      name: "Kalshi",
      variables: ["KALSHI_KEY_ID", "KALSHI_KEY_FILE"],
      read: () => readKalshi({ keyId: env.KALSHI_KEY_ID, keyFile: env.KALSHI_KEY_FILE }),
    },
    {
      name: "Polymarket",
      variables: ["POLYMARKET_KEY_ID", "POLYMARKET_SECRET_KEY"],
      read: () =>
        readPolymarket({ keyId: env.POLYMARKET_KEY_ID, secretKey: env.POLYMARKET_SECRET_KEY }),
    },
  ].filter(({ name }) => !only || name.toLowerCase() === only);
  const chosen = services.filter(({ variables }) => only || variables.some((name) => env[name]));
  if (chosen.length === 0) {
    throw new UserError("Set the Kalshi or Polymarket environment variables first. See --help.");
  }
  const missing = chosen.flatMap(({ variables }) => variables.filter((name) => !env[name]));
  if (!env.PNLJOURNAL_API_KEY) missing.push("PNLJOURNAL_API_KEY");
  if (missing.length) throw new UserError(`Set ${missing.join(" and ")} first.`);
  const keyIds = chosen.flatMap(({ variables }) => variables.filter((name) => name.endsWith("_KEY_ID")));
  checkKeys(["PNLJOURNAL_API_KEY", ...keyIds], env);
  return chosen;
}

async function main(args, env) {
  const options = readOptions(args);
  if (options.help) return console.log(HELP);
  const services = readServices(options.only, env);
  const key = env.PNLJOURNAL_API_KEY;

  const me = await pnljournal("/me", { key });
  const timeZone =
    options["time-zone"] ?? me.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    dayIn(new Date(), timeZone);
  } catch {
    throw new UserError(`"${timeZone}" isn't a time zone. Use one like America/New_York.`);
  }
  const inRange = (date) => {
    const day = dayIn(date, timeZone);
    return day >= options.from && day <= options.to;
  };

  console.log(`Bets that closed from ${options.from} to ${options.to}, in ${timeZone}.`);
  const trades = [];
  const skipped = [];
  for (const { name, read } of services) {
    const account = await read();
    const closed = closedBets(account.fills, account.settlements);
    const bets = closed.bets.filter((bet) => inRange(bet.closedAt));
    const names = bets.length ? await account.describe(bets.map((bet) => bet.market)) : new Map();
    trades.push(...bets.map((bet) => toTrade(name, bet, names.get(bet.market))));
    skipped.push(...closed.unmatched.filter(({ at }) => inRange(at)).map((u) => `${name}  ${u.market}`));
  }
  trades.sort((a, b) => Date.parse(a.closed_at) - Date.parse(b.closed_at));

  const logged = new Map();
  for (const day of new Set(trades.map((trade) => dayIn(new Date(trade.closed_at), timeZone)))) {
    const query = new URLSearchParams({ date: day, time_zone: timeZone });
    logged.set(day, (await pnljournal(`/trades?${query}`, { key })).trades);
  }
  const found = { yes: [], maybe: [], no: [] };
  for (const trade of trades) {
    const day = dayIn(new Date(trade.closed_at), timeZone);
    found[alreadyLogged(trade, logged.get(day))].push(trade);
  }
  const toLog = options["include-possible"] ? [...found.no, ...found.maybe] : found.no;

  printList("Already in pnljournal, skipped", found.yes, timeZone);
  if (!options["include-possible"]) {
    printList(
      "Might already be in pnljournal, skipped. Add --include-possible to log them",
      found.maybe,
      timeZone,
    );
  }
  if (skipped.length) {
    console.log(`\nLeft out, because the purchases don't add up to what settled (${skipped.length}):`);
    for (const line of skipped) console.log(`  ${line}`);
  }
  printList(options.log ? "Logging" : "Would log", toLog, timeZone);
  if (toLog.length === 0) return console.log("\nNothing new to log.");
  if (!options.log) return console.log("\nNothing was saved. Run it again with --log to log these.");

  let count = 0;
  try {
    for (const trade of toLog) {
      await pnljournal("/trades", { key, method: "POST", body: trade });
      count++;
    }
  } finally {
    console.log(`\nLogged ${count} of ${toLog.length}.`);
  }
}

// Runs only as a command, not when the tests import it.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2), process.env).catch((error) => {
    const reason = error.cause?.code ?? error.name;
    console.error(error instanceof UserError ? error.message : `Something went wrong (${reason}): ${error.message}`);
    process.exitCode = 1;
  });
}
