# Import token trades from your Solana wallets

Copies the tokens you bought and sold from your own Solana wallets into [pnljournal](https://www.pnljournal.com), like memecoins you traded on Jupiter, Raydium or pump.fun. Your AI agent can do the whole thing for you.

- **It only reads public wallet history,** through [Helius](https://www.helius.dev). It never needs your wallet's private key or seed phrase, so it can't move anything. Never give those to it, or to anyone.
- **It shows you the trades first,** and logs them only after you say yes.
- **It skips trades that are already in your journal.**
- **pnljournal never gets your Helius key or your wallet addresses.** Only the trades you log.

## Run it with your agent

Clone this repo, open it in your agent (like Claude Code or Codex) and say "import my Solana trades from this week". It helps you set up your keys first, and shows you what it found before it saves anything.

Next time, just say "import this week's Solana trades". Your keys are still in the file.

## What counts as a trade

A trade is when a wallet buys a token with SOL (or wrapped SOL), USDC or USDT, and later sells it back for the same one.

- **Bought with SOL:** the profit or loss is logged in SOL, as pnljournal shows it, not turned into dollars. It's what came in minus what went out, so network fees, priority fees and tips are included. So is the rent for a new token account, which you get back when that account is closed.
- **Bought with USDC or USDT:** the profit or loss is in dollars. The SOL network fee isn't counted.
- **Each sale is one trade.** It's matched to the oldest purchases of that token first.
- **The ticker** is the token's symbol, or the start of its address if it has none. **The source** is `Solana`.

**Left out, and listed so you can check them:**

- Sales of tokens you got some other way: an airdrop, a transfer in, or a swap for another token. The script can't know what you paid.
- Tokens bought in SOL and sold for dollars, or the other way around. The script doesn't guess the exchange rate.
- Swaps from one token straight to another, and tokens sent out of the wallet.

**Not read at all:** tokens you still hold, SOL you swapped for USDC (SOL counts as cash here), failed transactions, NFTs, liquidity positions, staking, perps and bridges.

## Get your keys

**pnljournal:** generate an API key on your [Account page](https://www.pnljournal.com/account).

**Helius**

1. Make a free account at [dashboard.helius.dev](https://dashboard.helius.dev).
2. Copy the API key it makes for you.

The key can only read from Helius. It can't touch your wallet. The free plan is enough for most wallets.

**Your wallets:** the public addresses, like the one your wallet app shows under Receive. Separate several with commas. `.sol` names don't work.

**Put them in a file** named `.pnljournal-keys.env` in your home folder. Your agent can make it, or run this, which won't replace one you already have:

```sh
(umask 077; set -C; printf '%s=\n' PNLJOURNAL_API_KEY HELIUS_API_KEY SOLANA_WALLETS > "$HOME/.pnljournal-keys.env")
```

If you already have the file from another script, add the two new lines to it instead:

```
HELIUS_API_KEY=
SOLANA_WALLETS=
```

Open it in a text editor and paste each value right after its `=`, with no quotes.

## Or run it yourself

You need [Node](https://nodejs.org) 20.6 or newer, and nothing else. [Get your keys](#get-your-keys), then, from this folder:

```sh
node --env-file="$HOME/.pnljournal-keys.env" import-solana.mjs --from 2026-12-01 --to 2026-12-07
```

That shows the trades. Add `--log` to save them. Other options:

- `--time-zone America/New_York` to count days in another time zone than the one saved in pnljournal
- `--include-possible` to also log trades that might already be in your journal, like ones you logged by hand

## Good to know

- **It reads each wallet's whole history** every time, so it can find what you paid for tokens you bought long ago. A busy wallet can take a few minutes, and uses more of your Helius credits.
- **Check what it logged.** Compare a few trades with a block explorer like Solscan. You can edit or delete any of them on your [dashboard](https://www.pnljournal.com/dashboard).
- **Your wallet addresses are private.** Anyone with one can see everything the wallet holds and did. Keep them in the keys file, not in this repo.
- **To stop,** delete the keys file, and the keys on Helius and pnljournal.
- **Check that you're allowed to use it.** Read Helius's terms on [its website](https://www.helius.dev) and decide for yourself.

This isn't made or endorsed by Helius or Solana. It comes with no warranty, and nothing here is financial or tax advice.

## Tests

From this folder:

```sh
node --test
```

They use made-up wallets and trades, and don't contact any service.
