# Casty

**A fork of [Casty by Hironobu Sano](https://github.com/sanohiro/casty).** Casty runs Chrome Headless Shell and renders its pages inside a terminal using the Kitty graphics protocol. It sends keyboard and mouse input to Chrome over the Chrome DevTools Protocol.

[日本語](README.ja.md)

![Casty running in Kitilix with two tabs and the fork's GitHub home page](docs/screenshot-kitilix.png)

## What's in this fork

- Tabs with individual close buttons and keyboard shortcuts for switching between them.
- Three toolbar rows for the page title, tabs, and Back, Forward, Home, and address controls.
- JavaScript `alert()`, `confirm()`, and `prompt()` dialogs handled inside the terminal.
- [This fork](https://github.com/vroby65/casty) as the default start page and Home destination.

## Install from source

You need Node.js 18 or later and a terminal that supports the Kitty graphics protocol, such as [Kitilix](https://github.com/vroby65/kitilix), Kitty, or Ghostty. The automatic Chrome Headless Shell download also requires `unzip`.

```bash
git clone https://github.com/vroby65/casty.git
cd casty
npm install
./bin/casty
```

Casty downloads Chrome Headless Shell to `~/.casty/browsers/` on first run. To use an installed standalone headless shell, supply its executable:

```bash
./bin/casty --headless-shell /usr/bin/chromium-headless-shell https://example.com
```

In tmux, set `set -g allow-passthrough on` to let the terminal receive Kitty graphics commands.

## Use

Run `./bin/casty` to open Home, or pass a URL as the first argument. Click an existing tab to select it, `[+]` to open a tab, or a tab's `[x]` to close it. The `[x]` on the title row quits Casty.

| Shortcut | Action |
| --- | --- |
| Alt+L | Enter a URL or search. Type `/b query` to search bookmarks. |
| Alt+F | Show keyboard hints for clickable elements. |
| Alt+Left / Alt+Right | Go back or forward. |
| Alt+Home | Open Home in the current tab. |
| Ctrl+T / Ctrl+W | Open or close a tab. |
| Alt+Up / Alt+Down | Switch to the previous or next tab. |
| Alt+C / Ctrl+V | Copy selected text or paste. |
| Ctrl+Q | Quit. |

In `~/.casty/config.json`, set `homeUrl` to choose another start page or `headlessShellPath` to select a standalone shell. The `--headless-shell` option takes precedence over that setting. Customize shortcuts in `~/.casty/keys.json` and save bookmarks as name–URL pairs in `~/.casty/bookmarks.json`.

## Tests

Run `npm test`. For the browser integration suite, set `CASTY_TEST_HEADLESS_SHELL` to the path of a standalone headless shell. [Test guide](test/README.md)

## Credits and license

Hironobu Sano created [the original Casty](https://github.com/sanohiro/casty). Upstream also credits [jjtseng93](https://github.com/jjtseng93/casty) for input and navigation fixes shared in [Casty issue #5](https://github.com/sanohiro/casty/issues/5).

This fork retains the [MIT license](LICENSE).
