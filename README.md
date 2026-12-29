# pnljournal scripts

Scripts to help you interface with [pnljournal](https://www.pnljournal.com), the agentic trading journal. Import your Kalshi and Polymarket bets, for example, instead of typing in each one.

> [!CAUTION]
> **Use at your own risk.** These are unofficial community scripts, not affiliated with or endorsed by pnljournal. Some use the keys to your accounts, so read a script before you run it.

## Get started

1. **Make a [pnljournal](https://www.pnljournal.com) account,** then generate an API key on your [Account page](https://www.pnljournal.com/account). Keep it handy: in step 3 your agent makes a file for it and for any other keys a script needs, like Kalshi's, and you paste them there yourself.
2. **Clone this repo** and open the folder in an agent that can run commands on your computer, like Claude Code or Codex:

   ```sh
   git clone https://github.com/jarrensj/pnljournal-scripts.git
   cd pnljournal-scripts
   ```

3. **Tell it what you want,** like "import my closed bets from this week". It helps you set up your keys, and shows you what it found before it saves anything.

Never paste a key into the chat. Your agent makes a file for your keys, and you fill it in yourself. To import bets, you also need [a Kalshi or Polymarket US key](import-bets#get-your-keys).

## Scripts

| Script | What it does |
| --- | --- |
| [import-bets](import-bets) | Imports your closed Kalshi and Polymarket US bets |
| [import-swaps](import-swaps) | Imports token trades from your Ethereum and Base wallets |

Scripts run on your own computer, and your AI agent can run them for you. Open a script's folder to see how. Some people run import-bets [with their own Grok Bot](import-bets#use-it-with-grok-bot-kalshi-only), for Kalshi only. That isn't a recommendation: it puts your keys on Grok Bot's cloud computer, so read the warning there first.

## Guides

No script needed: your agent reads your trades and logs them through pnljournal's MCP server.

| Broker | How your agent gets your trades |
| --- | --- |
| [Webull](guides/webull.md) | Webull's own MCP server |
| [thinkorswim](guides/thinkorswim.md) | A file you export |
| [Robinhood](https://www.pnljournal.com/docs/robinhood) | Robinhood's own MCP server |

Use another broker? Export your trades to a file, and have your agent follow [these rules](guides/importing-trades.md).

## Log trades by asking your agent

The scripts don't need this, but you can also connect your agent to pnljournal's MCP server. Then you can say "log my AAPL trade" or "how did I do today?" from any folder.

For Claude Code, first save your pnljournal key in the [keys file](import-bets#get-your-keys). Then run this in a separate terminal window, not in the chat, because it can print your key:

```sh
claude mcp add --transport http --scope user pnljournal https://www.pnljournal.com/api/mcp \
  --header "Authorization: Bearer $(sed -n 's/^PNLJOURNAL_API_KEY=//p' "$HOME/.pnljournal-keys.env")"
```

Restart Claude Code, and enter `/mcp` to check that it's connected. Claude Code keeps a copy of the key in its own settings, so if you reset the key, run `claude mcp remove --scope user pnljournal` and add it again.

For another agent, add a remote MCP server in its settings with the URL `https://www.pnljournal.com/api/mcp` and the header `Authorization: Bearer YOUR_KEY`.

pnljournal's MCP server can add, change and delete trades in your journal. It can't place trades or bets, and it never needs your Kalshi or Polymarket keys.

## Before you run one

- **Know what it does.** Read it, or have your agent read it and explain it to you.
- **Use read-only keys** wherever you can.
- **Check the rules** of the services it connects to. Some may not allow it, and it's your account.
- **Check your journal afterwards** to make sure everything saved correctly.

## Share your own

Made something useful? See [CONTRIBUTING.md](CONTRIBUTING.md) for how to add it, and the [API docs](https://www.pnljournal.com/docs/api) for what a script can do.

---

No warranty, and not financial or legal advice. Not made or endorsed by the services these scripts connect to.
