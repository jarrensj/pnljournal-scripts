# Import Kalshi and Polymarket US bets

Copies your closed bets into [pnljournal](https://www.pnljournal.com). Your AI agent can do the whole thing for you.

- **It only reads from Kalshi and Polymarket.** The script can't place, change or cancel an order.
- **It shows you the bets first,** and logs them only after you say yes.
- **It skips bets that are already in your journal.**
- **pnljournal never gets your Kalshi or Polymarket keys.** The script uses them on your computer, each with its own service.

> [!IMPORTANT]
> **Check that you're allowed to use it.** Kalshi and Polymarket both limit sharing data from their systems, and it isn't clear that they allow this. Read the [Kalshi Developer Agreement](https://kalshi-public-docs.s3.amazonaws.com/Kalshi-Developer-Agreement.pdf) and the [Polymarket US Participant Agreement](https://polymarketexchange.com/files/legal/latest/participant-agreement), and decide for yourself. It's your account. You can always log a bet by hand instead.

## Run it with your agent

**If you cloned this repo,** open it in your agent and say "import my closed bets from this week". It helps you set up your keys first.

**If you didn't,** paste this prompt. It works with agents that can run commands on your computer, like Claude Code or Codex.

```
Help me import my closed Kalshi and Polymarket US bets into pnljournal, my trading journal. Do the setup for me, one step at a time.

The script: https://raw.githubusercontent.com/jarrensj/pnljournal-scripts/main/import-bets/import-bets.mjs

My keys: never ask me to paste one into this chat, and never open, print or copy the keys file once I've filled it in. Don't use my keys for anything but this script.

1. Check that I have Node 20.6 or newer. If not, help me install it.
2. Download the script and read it. Tell me in a few sentences what it does. Stop if it does anything other than read my bets and log them in pnljournal.
3. Ask if I use Kalshi, Polymarket US or both. Then tell me where to get each key I need:
   - pnljournal: the API key from https://www.pnljournal.com/account
   - Kalshi: a READ-ONLY key under API Keys at https://kalshi.com/account/profile. I need the key ID and the private key file it downloads.
   - Polymarket US: a key from https://polymarket.us/developer. Warn me that this kind of key can also place trades.
4. If it isn't there yet, make the file .pnljournal-keys.env in my home folder, readable only by me, with these lines:
   PNLJOURNAL_API_KEY=
   KALSHI_KEY_ID=
   KALSHI_KEY_FILE=
   POLYMARKET_KEY_ID=
   POLYMARKET_SECRET_KEY=
   Open it in a text editor for me. I'll paste each key after its = sign, leave the ones I don't use blank, save it and tell you when I'm done. KALSHI_KEY_FILE is the path to the private key file, not the key itself.
5. Ask me which days to import, then run this with the full path to the keys file:
   node --env-file=KEYS_FILE import-bets.mjs --from YYYY-MM-DD --to YYYY-MM-DD
   If it says a key is missing, tell me its name.
6. Show me what it found. Nothing is saved yet.
7. Only after I say yes, run the same command again with --log added. Then tell me what it logged and what it skipped.

Don't change the script, and never place, change or cancel a bet.
```

Next time, just say "import this week's bets". Your keys are still in the file.

## Get your keys

You need a pnljournal key, and one for each service you bet on. Both services show the secret part **only once**, so save it before you close the page.

**pnljournal:** generate an API key on your [Account page](https://www.pnljournal.com/account).

**Kalshi**

1. Sign in and open your [profile settings](https://kalshi.com/account/profile).
2. Under **API Keys**, create a new key. Make it **read-only**. Either key type works, Ed25519 or RSA.
3. Copy the key ID, and keep the private key file it downloads somewhere private, outside this repo.

**Polymarket US**

1. Make an account in the Polymarket US app and verify your identity, if you haven't yet.
2. Sign in at [polymarket.us/developer](https://polymarket.us/developer) the same way you do in the app (Apple, Google or email). Switching can break your key.
3. Create an API key, and copy the key ID and the secret key.

This key **can also place trades**, so be extra careful with it.

**Put them in a file** named `.pnljournal-keys.env` in your home folder. Your agent can make it, or run this, which won't replace one you already have:

```sh
(umask 077; set -C; printf '%s=\n' PNLJOURNAL_API_KEY KALSHI_KEY_ID KALSHI_KEY_FILE POLYMARKET_KEY_ID POLYMARKET_SECRET_KEY > "$HOME/.pnljournal-keys.env")
```

Open it in a text editor and paste each key right after its `=`, with no quotes. Leave the ones you don't use blank. `KALSHI_KEY_FILE` is the path to the private key file, not the key itself.

## Or run it yourself

You need [Node](https://nodejs.org) 20.6 or newer, and nothing else. [Get your keys](#get-your-keys), then, from this folder:

```sh
node --env-file="$HOME/.pnljournal-keys.env" import-bets.mjs --from 2026-12-01 --to 2026-12-07
```

That shows the bets. Add `--log` to save them, or use `--help` to see the other options.

## Good to know

- **Keep the keys file private.** Anyone who has it can use your keys, and Polymarket's can place trades. Don't put it in a synced or shared folder.
- **Check what it logged.** Compare a few bets with the app. You can edit or delete any of them on your [dashboard](https://www.pnljournal.com/dashboard).
- **Bets you logged by hand** might be listed as "might already be in pnljournal". Add `--include-possible` if they're new.
- **Open bets are left out.** So are bets whose purchases don't add up to what settled. Kalshi archives older ones, and this doesn't read the archive.
- **To stop,** delete the keys file, and the keys on Kalshi, Polymarket and pnljournal.

This isn't made or endorsed by Kalshi or Polymarket. It comes with no warranty, and nothing here is financial or legal advice.

## Tests

From this folder:

```sh
node --test
```

They use made-up bets and don't contact any service.
