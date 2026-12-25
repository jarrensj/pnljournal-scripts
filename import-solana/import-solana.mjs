#!/usr/bin/env node
// Copies the token trades from your own Solana wallets into pnljournal.
//
// It runs on your computer with your own keys, and needs only Node 20.6 or newer.
// - It reads public wallet history from Helius. It never needs your wallet's
//   private key or seed phrase, so it can't move anything in your wallet.
// - pnljournal: it logs nothing unless you add --log.
// - Your keys are read from environment variables. They're never printed or saved.
//
// Usage: node import-solana.mjs --from 2026-12-01 [--to 2026-12-07] [--log]

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HELIUS = "https://mainnet.helius-rpc.com";
const PNLJOURNAL = "https://www.pnljournal.com";
const TIMEOUT_MS = 30_000;
const MAX_PAGES = 1000;
const DAY = 86_400_000;

const WSOL = "So11111111111111111111111111111111111111112";
// USDC, USDT
const DOLLARS = ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"];
const LAMPORTS = 1_000_000_000;

const HELP = `Copies the token trades from your own Solana wallets into pnljournal.

  node import-solana.mjs --from 2026-12-01 --to 2026-12-07         show them
  node import-solana.mjs --from 2026-12-01 --to 2026-12-07 --log   log them

Options:
  --from DATE           First day the trades closed, as YYYY-MM-DD (required)
  --to DATE             Last day they closed (default: the same as --from)
  --time-zone ZONE      Like America/New_York (default: the one saved in pnljournal)
  --include-possible    Also log trades that might already be in pnljournal
  --log                 Log them. Without it, nothing is saved

Environment variables:
  PNLJOURNAL_API_KEY    from your pnljournal Account page
  HELIUS_API_KEY        from your Helius dashboard
  SOLANA_WALLETS        your wallet addresses, separated by commas

To keep them in a file: node --env-file=FILE import-solana.mjs …`;

/** A problem to show as it is, without a stack trace. */
class UserError extends Error {}

// ---- Requests ----

/** Posts to Helius. The key is in the URL, so errors never quote it. */
async function helius(path, key, body) {
  const url = new URL(path, HELIUS);
  url.searchParams.set("api-key", key);
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new UserError(`Couldn't reach Helius (${error.cause?.code ?? error.name}).`);
    }
    if (response.status === 429 && attempt < 6) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      throw new UserError("Helius didn't accept HELIUS_API_KEY.");
    }
    if (!response.ok) throw new UserError(`Helius answered ${response.status} to ${path}.`);
    const reply = await response.json();
    if (reply.error) throw new UserError(`Helius: ${reply.error.message ?? "error"}`);
    return reply;
  }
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

// ---- Helius ----

/** A wallet's successful transactions, oldest first, up to a time. */
async function readHistory(key, wallet, before) {
  const transactions = [];
  let paginationToken;
  for (let page = 0; ; page++) {
    if (page === MAX_PAGES) throw new UserError("This wallet has too many transactions to read.");
    const reply = await helius("/v1/parsed-events/transaction-history", key, {
      address: wallet,
      limit: 100,
      sortOrder: "asc",
      // Also tokens that arrive in the wallet's token accounts.
      tokenAccounts: "balanceChanged",
      time: { lt: Math.floor(before / 1000) },
      ...(paginationToken && { paginationToken }),
    });
    transactions.push(...(reply.data ?? []));
    paginationToken = reply.paginationToken;
    if (!paginationToken || !reply.data?.length) return transactions;
  }
}

/** Token symbols, by mint. Tokens without one are left out. */
async function readSymbols(key, mints) {
  const symbols = new Map();
  for (let i = 0; i < mints.length; i += 1000) {
    const reply = await helius("/", key, {
      jsonrpc: "2.0",
      id: "1",
      method: "getAssetBatch",
      params: { ids: mints.slice(i, i + 1000) },
    });
    for (const asset of reply.result ?? []) {
      const symbol = asset?.content?.metadata?.symbol;
      if (asset?.id && symbol) symbols.set(asset.id, symbol);
    }
  }
  return symbols;
}

// ---- Working out each trade ----

// Helius sends raw token amounts as JSON numbers.
const raw = (amount) => BigInt(Math.trunc(Number(amount) || 0));

/**
 * What each transaction did to a wallet. SOL and wrapped SOL count as SOL, and
 * USDC and USDT as dollars. A trade buys one other token with one of them, or
 * sells one for it. Every other change to a token is listed as received or
 * sent, so it isn't mistaken for a trade.
 */
export function walletEvents(transactions, wallet) {
  const events = [];
  let unreadable = 0;
  for (const item of transactions) {
    if (item.parserStatus !== "OK" || !item.parsed) {
      unreadable++;
      continue;
    }
    const tx = item.parsed;
    if (tx.transactionStatus === "ERROR") continue;
    const sign = (t) => (t.toUserAccount === wallet ? 1n : 0n) - (t.fromUserAccount === wallet ? 1n : 0n);

    // In lamports, and millionths of a dollar.
    let sol = tx.feePayer === wallet ? -raw(tx.fee) : 0n;
    let dollars = 0n;
    const tokens = new Map();
    for (const t of tx.nativeTransfers ?? []) sol += sign(t) * raw(t.amount);
    for (const t of tx.tokenTransfers ?? []) {
      const amount = sign(t) * raw(t.rawTokenAmount);
      if (amount === 0n) continue;
      if (t.mint === WSOL) {
        sol += amount;
      } else if (DOLLARS.includes(t.mint)) {
        const decimals = Number(t.decimals ?? 6);
        dollars += decimals >= 6 ? amount / 10n ** BigInt(decimals - 6) : amount * 10n ** BigInt(6 - decimals);
      } else {
        tokens.set(t.mint, (tokens.get(t.mint) ?? 0n) + amount);
      }
    }

    const changed = [...tokens].filter(([, amount]) => amount !== 0n);
    const base = { signature: item.signature, at: new Date((tx.blockTime ?? 0) * 1000) };
    // A trade in dollars pays its network fee in SOL, which isn't counted.
    const [currency, quote, scale] = dollars !== 0n ? ["USD", dollars, 1e6] : ["SOL", sol, LAMPORTS];
    if (changed.length === 1 && quote !== 0n) {
      const [mint, amount] = changed[0];
      if ((amount > 0n) !== (quote > 0n)) {
        events.push({
          ...base,
          kind: amount > 0n ? "buy" : "sell",
          token: { key: mint, amount: amount > 0n ? amount : -amount },
          currency,
          value: Number(quote > 0n ? quote : -quote) / scale,
        });
        continue;
      }
    }
    const forToken = changed.some(([, amount]) => amount > 0n);
    for (const [mint, amount] of changed) {
      events.push(
        amount > 0n
          ? { ...base, kind: "received", token: { key: mint, amount } }
          : { ...base, kind: "sent", forToken, token: { key: mint, amount: -amount } },
      );
    }
  }
  return { events: events.sort((a, b) => a.at - b.at), unreadable };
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
    const { key, amount } = event.token;
    if (!lots.has(key)) lots.set(key, []);
    const held = lots.get(key);
    if (event.kind === "buy" || event.kind === "received") {
      held.push({
        amount,
        at: event.at,
        cost: event.kind === "buy" ? event.value : null,
        currency: event.currency ?? null,
      });
      continue;
    }

    let left = amount;
    let cost = 0;
    let known = true;
    let sameCurrency = true;
    let openedAt = null;
    while (left > 0n && held.length) {
      const lot = held[0];
      const take = left < lot.amount ? left : lot.amount;
      openedAt ??= lot.at;
      if (lot.cost === null) {
        known = false;
      } else {
        if (lot.currency !== event.currency) sameCurrency = false;
        const share = (lot.cost * Number(take)) / Number(lot.amount);
        cost += share;
        lot.cost -= share;
      }
      lot.amount -= take;
      left -= take;
      if (lot.amount === 0n) held.shift();
    }
    if (left > 0n) known = false;

    const about = { mint: key, at: event.at, signature: event.signature };
    if (event.kind === "sent") {
      skipped.push({ ...about, reason: event.forToken ? "swapped for another token" : "sent out, not sold" });
    } else if (!known) {
      skipped.push({ ...about, reason: "couldn't find what was paid for all of it" });
    } else if (!sameCurrency) {
      skipped.push({ ...about, reason: "bought and sold in different currencies" });
    } else {
      trades.push({ mint: key, currency: event.currency, openedAt, closedAt: event.at, cost, pnl: event.value - cost });
    }
  }
  return { trades, skipped };
}

// ---- pnljournal ----

/** A token's symbol as pnljournal takes a ticker, or the start of its mint. */
export const tickerFor = (symbol, mint) =>
  (symbol ?? "").replace(/[^A-Za-z0-9./^=-]/g, "").slice(0, 15).toUpperCase() || mint.slice(0, 6).toUpperCase();

const round = (amount, currency) => Number(amount.toFixed(currency === "SOL" ? 9 : 2)) || 0;

/** A trade as pnljournal's POST /trades takes it. */
export function toTrade(trade, symbol) {
  const cost = round(trade.cost, trade.currency);
  return {
    ticker: tickerFor(symbol, trade.mint),
    opened_at: trade.openedAt.toISOString(),
    closed_at: trade.closedAt.toISOString(),
    pnl: round(trade.pnl, trade.currency),
    pnl_currency: trade.currency,
    ...(cost > 0 && { cost }),
    source: "Solana",
  };
}

/**
 * Whether a trade is already in the journal. "yes" if one with the same ticker
 * and currency closed within two minutes of it with the same P&L. "maybe" if
 * there's one that day with the same ticker, such as one logged by hand.
 */
export function alreadyLogged(trade, logged) {
  const same = logged.filter((other) => (other.ticker ?? "").toUpperCase() === trade.ticker);
  const close = trade.pnl_currency === "SOL" ? 2e-9 : 0.015;
  const exact = same.some(
    (other) =>
      (other.pnl_currency ?? "USD") === trade.pnl_currency &&
      Math.abs(Date.parse(other.closed_at) - Date.parse(trade.closed_at)) <= 120_000 &&
      Math.abs(Number(other.pnl) - trade.pnl) < close,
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

const amountIn = (amount, currency) =>
  currency === "SOL" ? `${Math.abs(amount).toFixed(4)} SOL` : `$${Math.abs(amount).toFixed(2)}`;

const describe = (trade, timeZone) =>
  `${dayIn(new Date(trade.closed_at), timeZone)}  ${trade.ticker}  ` +
  `${trade.cost ? `paid ${amountIn(trade.cost, trade.pnl_currency)}  ` : ""}` +
  `${trade.pnl < 0 ? "-" : "+"}${amountIn(trade.pnl, trade.pnl_currency)}`;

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
  return values;
}

function readSetup(env) {
  const missing = ["PNLJOURNAL_API_KEY", "HELIUS_API_KEY", "SOLANA_WALLETS"].filter((name) => !env[name]);
  if (missing.length) throw new UserError(`Set ${missing.join(" and ")} first. See --help.`);
  const wallets = [...new Set(env.SOLANA_WALLETS.split(",").map((a) => a.trim()).filter(Boolean))];
  if (wallets.length === 0 || !wallets.every((a) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a))) {
    throw new UserError("SOLANA_WALLETS takes Solana addresses, separated by commas.");
  }
  return { key: env.PNLJOURNAL_API_KEY, heliusKey: env.HELIUS_API_KEY, wallets };
}

async function main(args, env) {
  const options = readOptions(args);
  if (options.help) return console.log(HELP);
  const { key, heliusKey, wallets } = readSetup(env);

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
  // Two days past --to covers every time zone. Later ones are dropped below.
  const before = Math.min(Date.parse(options.to) + 2 * DAY, Date.now());
  const closed = [];
  const skipped = [];
  let unreadable = 0;
  for (const wallet of wallets) {
    const history = walletEvents(await readHistory(heliusKey, wallet, before), wallet);
    unreadable += history.unreadable;
    const result = closedTrades(history.events.filter((e) => dayIn(e.at, timeZone) <= options.to));
    closed.push(...result.trades.filter((t) => inRange(t.closedAt)));
    skipped.push(...result.skipped.filter((s) => inRange(s.at)));
  }

  const mints = [...new Set([...closed, ...skipped].map((t) => t.mint))];
  const symbols = mints.length ? await readSymbols(heliusKey, mints) : new Map();
  const trades = closed
    .map((t) => toTrade(t, symbols.get(t.mint)))
    .sort((a, b) => Date.parse(a.closed_at) - Date.parse(b.closed_at));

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
    for (const s of skipped) {
      console.log(
        `  ${dayIn(s.at, timeZone)}  ${tickerFor(symbols.get(s.mint), s.mint)}  ${s.signature.slice(0, 10)}…  ${s.reason}`,
      );
    }
  }
  if (unreadable) {
    console.log(`\nHelius couldn't read ${unreadable} transaction(s), so trades that used them may be off or left out.`);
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
