# Add a script

1. Make a folder named for what the script does, like `import-bets`.
2. Put the script, its tests and a `README.md` in it.
3. Add a line for it to the table in the main [README](README.md).
4. Open a pull request. Say what the script does and how you tested it.

## Rules for every script

People run these with keys to their own accounts, so:

- **Never print, save or send a key** anywhere except to the service it belongs to. Read keys from environment variables or a file the user names, not from the command line.
- **Never place, change or cancel a trade or bet.** Only read from trading accounts.
- **Show what will change in pnljournal first.** Save only when the user asks for it, like with `--log`.
- **Don't log anything twice.** Check what's already in the journal.
- **Keep it easy to read.** No minified or hidden code, nothing downloaded and run, and as few dependencies as you can.

## What its README needs

- What it does, and every service it contacts
- Which keys it needs, and what those keys can do
- How to run it
- Links to the rules of the services it uses, if it isn't clear they allow it

## Never include

Real keys, account numbers, emails or trades, including in tests and screenshots. Use made-up ones. Check your diff before you commit. If you do push a key, delete it at the service right away and make a new one: removing it from the repo isn't enough.

Using an AI agent? It should follow [AGENTS.md](AGENTS.md).
