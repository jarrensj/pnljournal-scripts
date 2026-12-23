#!/usr/bin/env node
// Copies the token trades from your own wallets on Ethereum and Base into pnljournal.
//
// It runs on your computer with your own keys, and needs only Node 20.6 or newer.
// - It reads public wallet history from Alchemy. It never needs your wallet's
//   private key or seed phrase, so it can't move anything in your wallet.
// - pnljournal: it logs nothing unless you add --log.
// - Your keys are read from environment variables. They're never printed or saved.
//
// Usage: node import-swaps.mjs --from 2026-12-01 [--to 2026-12-07] [--log]

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ALCHEMY_PRICES = "https://api.g.alchemy.com";
const PNLJOURNAL = "https://www.pnljournal.com";
const TIMEOUT_MS = 20_000;
const MAX_PAGES = 200;
const HOUR = 3_600_000;

// Alchemy has internal transfers, which is how a sale's ETH usually comes back,
// only on some chains. These are the ones with it whose gas is paid in ETH.
// Addresses are lowercase.
export const CHAINS = {
  ethereum: {
    name: "Ethereum",
    rpc: "https://eth-mainnet.g.alchemy.com",
    weth: ["0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2"],
    // USDC, USDT, DAI
    dollars: [
      "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
      "0xdac17f958d2ee523a2206206994597c13d831ec7",
      "0x6b175474e89094c44da98b954eedeac495271d0f",
    ],
  },
  base: {
    name: "Base",
    rpc: "https://base-mainnet.g.alchemy.com",
    weth: ["0x4200000000000000000000000000000000000006"],
    // USDC, USDbC, DAI
    dollars: [
      "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
      "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca",
      "0x50c5725949a6f0c72e6c4a641f24049a917db0cb",
    ],
  },
};

const HELP = `Copies the token trades from your own wallets on Ethereum and Base into pnljournal.

  node import-swaps.mjs --from 2026-12-01 --to 2026-12-07         show them
  node import-swaps.mjs --from 2026-12-01 --to 2026-12-07 --log   log them

Options:
  --from DATE           First day the trades closed, as YYYY-MM-DD (required)
  --to DATE             Last day they closed (default: the same as --from)
  --chains NAMES        "ethereum", "base" or "ethereum,base" (default: both)
  --time-zone ZONE      Like America/New_York (default: the one saved in pnljournal)
  --include-possible    Also log trades that might already be in pnljournal
  --log                 Log them. Without it, nothing is saved

Environment variables:
  PNLJOURNAL_API_KEY    from your pnljournal Account page
  ALCHEMY_API_KEY       from your Alchemy dashboard
  WALLET_ADDRESSES      your wallet addresses, separated by commas

To keep them in a file: node --env-file=FILE import-swaps.mjs …`;

/** A problem to show as it is, without a stack trace. */
class UserError extends Error {}

// ---- Requests ----

/** The only JSON-RPC methods this sends. Both only read. */
const READ_METHODS = new Set(["alchemy_getAssetTransfers", "eth_getTransactionReceipt"]);

/** Posts to Alchemy. The key is in the path, so errors never quote the URL. */
async function alchemy(origin, path, body) {
  const host = new URL(origin).host;
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetch(new URL(path, origin), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new UserError(`Couldn't reach ${host} (${error.cause?.code ?? error.name}).`);
    }
    if (response.status === 429 && attempt < 5) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      throw new UserError("Alchemy didn't accept ALCHEMY_API_KEY, or it isn't turned on for this chain or API.");
    }
    if (!response.ok) throw new UserError(`${host} answered ${response.status}.`);
    const reply = await response.json();
    if (reply.error) throw new UserError(`${host}: ${reply.error.message ?? "error"}`);
    return reply;
  }
}

async function rpc(chain, key, method, params) {
  if (!READ_METHODS.has(method)) throw new Error(`${method} isn't a read.`);
  const reply = await alchemy(chain.rpc, `/v2/${encodeURIComponent(key)}`, {
    jsonrpc: "2.0",
    id: 1,
    method,
    params,
  });
  return reply.result;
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

// ---- Alchemy ----

/** Every ETH and token transfer into or out of a wallet, oldest first. */
async function readTransfers(chain, key, wallet) {
  const transfers = new Map();
  for (const direction of ["fromAddress", "toAddress"]) {
    let pageKey;
    for (let page = 0; ; page++) {
      if (page === MAX_PAGES) throw new UserError(`${chain.name} has too many transfers to read.`);
      const result = await rpc(chain, key, "alchemy_getAssetTransfers", [
        {
          fromBlock: "0x0",
          toBlock: "latest",
          [direction]: wallet,
          category: ["external", "internal", "erc20"],
          withMetadata: true,
          excludeZeroValue: true,
          maxCount: "0x3e8",
          order: "asc",
          ...(pageKey && { pageKey }),
        },
      ]);
      for (const transfer of result?.transfers ?? []) transfers.set(transfer.uniqueId, transfer);
      pageKey = result?.pageKey;
      if (!pageKey) break;
    }
  }
  return [...transfers.values()];
}

/** ETH's price in dollars, by the hour, for each time asked about. */
async function ethPrices(key, times) {
  // Alchemy gives hourly prices for at most 30 days at a time.
  const span = 29 * 24 * HOUR;
  const windows = new Set(times.map((time) => Math.floor(time / span)));
  const points = [];
  for (const window of [...windows].sort((a, b) => a - b)) {
    const start = window * span - HOUR;
    const end = Math.min(start + span + 2 * HOUR, Date.now());
    const reply = await alchemy(
      ALCHEMY_PRICES,
      `/prices/v1/${encodeURIComponent(key)}/tokens/historical`,
      {
        symbol: "ETH",
        startTime: new Date(start).toISOString(),
        endTime: new Date(end).toISOString(),
        interval: "1h",
      },
    );
    for (const { value, timestamp } of reply.data ?? []) {
      points.push([Date.parse(timestamp), Number(value)]);
    }
  }
  return (time) => nearestPrice(points, time);
}

/** The price closest to a time, if there's one within two hours of it. */
export function nearestPrice(points, time) {
  let best = null;
  for (const [at, value] of points) {
    if (Number.isFinite(value) && (!best || Math.abs(at - time) < Math.abs(best[0] - time))) {
      best = [at, value];
    }
  }
  return best && Math.abs(best[0] - time) <= 2 * HOUR ? best[1] : null;
}

// ---- Working out each trade ----

const amountOf = (transfer) => {
  const raw = transfer.rawContract?.value;
  return raw ? BigInt(raw) : 0n;
};

/**
 * What each transaction did to a wallet. ETH and WETH count as ETH, and the
 * chain's dollar coins as dollars. A trade buys one other token with them, or
 * sells one for them. Every other change to a token is listed as received or
 * sent, so it isn't mistaken for a trade.
 */
export function walletEvents(transfers, wallet, chain) {
  const me = wallet.toLowerCase();
  const byHash = new Map();
  for (const transfer of transfers) {
    const from = transfer.from?.toLowerCase();
    const to = transfer.to?.toLowerCase();
    const sign = (to === me ? 1n : 0n) - (from === me ? 1n : 0n);
    if (sign === 0n) continue;
    if (!byHash.has(transfer.hash)) {
      byHash.set(transfer.hash, {
        hash: transfer.hash,
        at: new Date(transfer.metadata?.blockTimestamp),
        eth: 0n,
        dollars: 0n,
        tokens: new Map(),
      });
    }
    const tx = byHash.get(transfer.hash);
    const amount = sign * amountOf(transfer);
    const address = transfer.rawContract?.address?.toLowerCase();
    if (transfer.category !== "erc20" || chain.weth.includes(address)) {
      tx.eth += amount;
    } else if (chain.dollars.includes(address)) {
      // In millionths of a dollar.
      const decimals = Number(BigInt(transfer.rawContract.decimal ?? "0x6"));
      tx.dollars += decimals >= 6 ? amount / 10n ** BigInt(decimals - 6) : amount * 10n ** BigInt(6 - decimals);
    } else {
      const token = tx.tokens.get(address) ?? { key: address, symbol: transfer.asset, amount: 0n };
      token.amount += amount;
      tx.tokens.set(address, token);
    }
  }

  const events = [];
  for (const tx of byHash.values()) {
    const tokens = [...tx.tokens.values()].filter((token) => token.amount !== 0n);
    const paid = tx.eth <= 0n && tx.dollars <= 0n && (tx.eth < 0n || tx.dollars < 0n);
    const got = tx.eth >= 0n && tx.dollars >= 0n && (tx.eth > 0n || tx.dollars > 0n);
    const base = { hash: tx.hash, at: tx.at, eth: abs(tx.eth), dollars: abs(tx.dollars), usd: null, gasUsd: 0 };
    if (tokens.length === 1 && tokens[0].amount > 0n && paid) {
      events.push({ ...base, kind: "buy", token: { ...tokens[0] } });
    } else if (tokens.length === 1 && tokens[0].amount < 0n && got) {
      events.push({ ...base, kind: "sell", token: { ...tokens[0], amount: -tokens[0].amount } });
    } else {
      const forToken = tokens.some((token) => token.amount > 0n);
      for (const token of tokens) {
        events.push(
          token.amount > 0n
            ? { ...base, kind: "received", token: { ...token } }
            : { ...base, kind: "sent", forToken, token: { ...token, amount: -token.amount } },
        );
      }
    }
  }
  return events.sort((a, b) => a.at - b.at);
}

const abs = (n) => (n < 0n ? -n : n);

/**
 * Dollars for a trade's ETH and dollar coins, and for its gas. `price` is ETH's
 * price then, or null if there isn't one.
 */
export function priceEvent(event, price, gasWei = 0n) {
  if (price === null && (event.eth > 0n || gasWei > 0n)) return { ...event, usd: null };
  const eth = (wei) => (Number(wei) / 1e18) * (price ?? 0);
  return { ...event, usd: eth(event.eth) + Number(event.dollars) / 1e6, gasUsd: eth(gasWei) };
}

/**
 * Each sale matched to the purchases before it, oldest first. A sale is
 * skipped, not guessed, if what was paid for any of it isn't known.
 */
export function closedTrades(events) {
  const lots = new Map();
  const trades = [];
  const skipped = [];
  for (const event of [...events].sort((a, b) => a.at - b.at)) {
    const { key, symbol, amount } = event.token;
    if (!lots.has(key)) lots.set(key, []);
    const held = lots.get(key);
    if (event.kind === "buy" || event.kind === "received") {
      const cost = event.kind === "buy" && event.usd !== null ? event.usd + event.gasUsd : null;
      held.push({ amount, cost, at: event.at });
      continue;
    }

    let left = amount;
    let cost = 0;
    let known = true;
    let openedAt = null;
    while (left > 0n && held.length) {
      const lot = held[0];
      const take = left < lot.amount ? left : lot.amount;
      openedAt ??= lot.at;
      if (lot.cost === null) {
        known = false;
      } else {
        const share = (lot.cost * Number(take)) / Number(lot.amount);
        cost += share;
        lot.cost -= share;
      }
      lot.amount -= take;
      left -= take;
      if (lot.amount === 0n) held.shift();
    }
    if (left > 0n) known = false;

    const about = { symbol, at: event.at, hash: event.hash };
    if (event.kind === "sent") {
      skipped.push({ ...about, reason: event.forToken ? "swapped for another token" : "sent out, not sold" });
    } else if (event.usd === null) {
      skipped.push({ ...about, reason: "Alchemy had no ETH price for that time" });
    } else if (!known) {
      skipped.push({ ...about, reason: "couldn't find what was paid for all of it" });
    } else {
      trades.push({ symbol, openedAt, closedAt: event.at, cost, pnl: event.usd - event.gasUsd - cost });
    }
  }
  return { trades, skipped };
}

// ---- pnljournal ----

/** A token's symbol as pnljournal takes a ticker. */
export const tickerFor = (symbol) =>
  (symbol ?? "").replace(/[^A-Za-z0-9./^=-]/g, "").slice(0, 15).toUpperCase() || "TOKEN";

/** A trade as pnljournal's POST /trades takes it. */
export function toTrade(source, trade) {
  const cost = Number(trade.cost.toFixed(2));
  return {
    ticker: tickerFor(trade.symbol),
    opened_at: trade.openedAt.toISOString(),
    closed_at: trade.closedAt.toISOString(),
    pnl: Number(trade.pnl.toFixed(2)) || 0,
    ...(cost > 0 && { cost }),
    source,
  };
}

/**
 * Whether a trade is already in the journal. "yes" if one with the same ticker
 * closed within two minutes of it with the same P&L. "maybe" if there's one
 * that day with the same ticker, such as one logged by hand.
 */
export function alreadyLogged(trade, logged) {
  const same = logged.filter((other) => (other.ticker ?? "").toUpperCase() === trade.ticker);
  const exact = same.some(
    (other) =>
      Math.abs(Date.parse(other.closed_at) - Date.parse(trade.closed_at)) <= 120_000 &&
      Math.abs(Number(other.pnl) - trade.pnl) < 0.015,
  );
  if (exact) return "yes";
  return same.length ? "maybe" : "no";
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
        chains: { type: "string", default: "ethereum,base" },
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
  values.chains = [...new Set(values.chains.split(",").map((name) => name.trim().toLowerCase()))];
  for (const name of values.chains) {
    if (!CHAINS[name]) throw new UserError(`--chains takes "ethereum" and "base", not "${name}".`);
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

function readSetup(env) {
  const missing = ["PNLJOURNAL_API_KEY", "ALCHEMY_API_KEY", "WALLET_ADDRESSES"].filter((name) => !env[name]);
  if (missing.length) throw new UserError(`Set ${missing.join(" and ")} first. See --help.`);
  checkKeys(["PNLJOURNAL_API_KEY", "ALCHEMY_API_KEY"], env);
  const wallets = [...new Set(env.WALLET_ADDRESSES.split(",").map((a) => a.trim().toLowerCase()).filter(Boolean))];
  if (wallets.length === 0 || !wallets.every((a) => /^0x[0-9a-f]{40}$/.test(a))) {
    throw new UserError("WALLET_ADDRESSES takes addresses like 0x… (42 characters), separated by commas.");
  }
  return { key: env.PNLJOURNAL_API_KEY, alchemyKey: env.ALCHEMY_API_KEY, wallets };
}

const shortHash = (hash) => `${hash.slice(0, 10)}…`;

async function main(args, env) {
  const options = readOptions(args);
  if (options.help) return console.log(HELP);
  const { key, alchemyKey, wallets } = readSetup(env);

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

  console.log(`Trades that closed from ${options.from} to ${options.to}, in ${timeZone}.`);
  const jobs = [];
  for (const name of options.chains) {
    const chain = CHAINS[name];
    for (const wallet of wallets) {
      const events = walletEvents(await readTransfers(chain, alchemyKey, wallet), wallet, chain).filter(
        (event) => dayIn(event.at, timeZone) <= options.to,
      );
      // Only tokens sold in these days need prices and gas.
      const sold = new Set(events.filter((e) => e.kind === "sell" && inRange(e.at)).map((e) => e.token.key));
      const priced = events.filter((e) => sold.has(e.token.key) && (e.kind === "buy" || e.kind === "sell"));
      const gas = new Map();
      for (const event of priced) {
        const receipt = await rpc(chain, alchemyKey, "eth_getTransactionReceipt", [event.hash]);
        // Gas counts only if this wallet sent the transaction and paid for it.
        if (receipt?.from?.toLowerCase() === wallet) {
          gas.set(
            event.hash,
            BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice ?? "0x0") + BigInt(receipt.l1Fee ?? "0x0"),
          );
        }
      }
      jobs.push({ chain, events, priced: new Set(priced), gas });
    }
  }

  const times = jobs.flatMap(({ priced }) => [...priced].map((event) => event.at.getTime()));
  const priceAt = times.length ? await ethPrices(alchemyKey, times) : () => null;

  const trades = [];
  const skipped = [];
  for (const { chain, events, priced, gas } of jobs) {
    const ready = events.map((event) =>
      priced.has(event) ? priceEvent(event, priceAt(event.at.getTime()), gas.get(event.hash) ?? 0n) : event,
    );
    const closed = closedTrades(ready);
    trades.push(...closed.trades.filter((t) => inRange(t.closedAt)).map((t) => toTrade(chain.name, t)));
    skipped.push(
      ...closed.skipped
        .filter((s) => inRange(s.at))
        .map((s) => `${dayIn(s.at, timeZone)}  ${chain.name}  ${tickerFor(s.symbol)}  ${shortHash(s.hash)}  ${s.reason}`),
    );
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
    console.log(`\nLeft out (${skipped.length}):`);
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
