# Import token trades from your Ethereum and Base wallets

Copies the tokens you bought and sold from your own wallets into [pnljournal](https://www.pnljournal.com). Your AI agent can do the whole thing for you.

- **It only reads public wallet history,** through [Alchemy](https://www.alchemy.com). It never needs your wallet's private key or seed phrase, so it can't move anything. Never give those to it, or to anyone.
- **It shows you the trades first,** and logs them only after you say yes.
- **It skips trades that are already in your journal.**
- **pnljournal never gets your Alchemy key or your wallet addresses.** Only the trades you log.

## Run it with your agent

Clone this repo, open it in your agent (like Claude Code or Codex) and say "import my wallet trades from this week". It helps you set up your keys first, and shows you what it found before it saves anything.

Next time, just say "import this week's wallet trades". Your keys are still in the file.

## What counts as a trade

A trade is when a wallet buys a token with ETH, WETH or a dollar coin (USDC, USDT, DAI, and USDbC on Base), and later sells it back for one of them.

- **Profit or loss** is what came in, minus what was paid, minus gas, in dollars. ETH is priced at the nearest hour, from Alchemy. Dollar coins count as exactly $1.
- **Each sale is one trade.** It's matched to the oldest purchases of that token first.
- **The cost** is what was paid for the tokens that were sold, gas included.
- **The source** is the chain, `Ethereum` or `Base`, so your dashboard splits them.

**Left out, and listed so you can check them:**

- Sales of tokens you got some other way: an airdrop, a transfer in, or a swap for another token. The script can't know what you paid.
- Swaps from one token straight to another.
- Tokens sent out of the wallet.

**Not read at all:** tokens you still hold, ETH you swapped for dollar coins (ETH counts as cash here), NFTs, liquidity positions, bridges, and other chains. On Base, gas leaves out the small fee for posting to Ethereum if Alchemy doesn't report it. Gas paid by someone else, like a smart wallet's sponsor, isn't counted.

## Get your keys

**pnljournal:** generate an API key on your [Account page](https://www.pnljournal.com/account).

**Alchemy**

1. Make a free account at [alchemy.com](https://www.alchemy.com).
2. Create an app, and turn on **Ethereum** and **Base** for it.
3. Copy its API key.

The key can only read from Alchemy. It can't touch your wallet.

**Your wallets:** the public addresses that start with `0x`. Separate several with commas. ENS names like `name.eth` don't work.

**Put them in a file** named `.pnljournal-keys.env` in your home folder. Your agent can make it, or run this, which won't replace one you already have:

```sh
(umask 077; set -C; printf '%s=\n' PNLJOURNAL_API_KEY ALCHEMY_API_KEY WALLET_ADDRESSES > "$HOME/.pnljournal-keys.env")
```

If you already have the file from another script, add the two new lines to it instead:

```
ALCHEMY_API_KEY=
WALLET_ADDRESSES=
```

Open it in a text editor and paste each value right after its `=`, with no quotes.

## Or run it yourself

You need [Node](https://nodejs.org) 20.6 or newer, and nothing else. [Get your keys](#get-your-keys), then, from this folder:

```sh
node --env-file="$HOME/.pnljournal-keys.env" import-swaps.mjs --from 2026-12-01 --to 2026-12-07
```

That shows the trades. Add `--log` to save them. Other options:

- `--chains ethereum` or `--chains base` to read only one
- `--time-zone America/New_York` to count days in another time zone than the one saved in pnljournal
- `--include-possible` to also log trades that might already be in your journal, like ones you logged by hand

## Good to know

- **It reads each wallet's whole history** every time, so it can find what you paid for tokens you bought long ago. A busy wallet can take a minute.
- **Check what it logged.** Compare a few trades with a block explorer. You can edit or delete any of them on your [dashboard](https://www.pnljournal.com/dashboard).
- **Your wallet addresses are private.** Anyone with one can see everything the wallet holds and did. Keep them in the keys file, not in this repo.
- **To stop,** delete the keys file, and the keys on Alchemy and pnljournal.
- **Check that you're allowed to use it.** Read [Alchemy's terms](https://www.alchemy.com/terms-conditions/terms) and decide for yourself.

This isn't made or endorsed by Alchemy. It comes with no warranty, and nothing here is financial or tax advice.

## Tests

From this folder:

```sh
node --test
```

They use made-up wallets and trades, and don't contact any service.
