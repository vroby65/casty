# Casty

**A fork of [Casty by Hironobu Sano](https://github.com/sanohiro/casty).** Casty runs Chrome Headless Shell and renders its pages inside a terminal using the Kitty graphics protocol. It sends keyboard and mouse input to Chrome over the Chrome DevTools Protocol.

[日本語](README.ja.md)

![Casty running in Kitilix with the Bookmarks menu and delete buttons visible](docs/screenshot-kitilix.png)

## What's in this fork

- Tabs with individual close buttons and keyboard shortcuts for switching between them.
- Three toolbar rows for the page title, tabs, and navigation, with a Reload button that becomes Stop while the page loads.
- Bookmark the current page with the star beside the address bar. The browser menu also includes preferences, per-tab history, session downloads, and page search.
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

Long page alerts and confirmations can be read with **← / →** (or **Home / End** for the first and last pages). **Enter** accepts, **Esc** cancels, and either closes an alert.

Open `[⋮]` at the right of the address bar. Click an item or select it with the arrow keys and press Enter. Press Esc or click outside the menu to dismiss it.

Click `[↻]` to reload or Shift-click it to reload without cache. Click `[×]` to stop a page that is loading.

Click `[☆]` to save the current page to bookmarks. A filled star `[★]` indicates that the current address is already saved. In **Bookmarks**, click a name to open it. Click `[D]` on its right or press Delete on the selected bookmark to remove it.

| Shortcut | Action |
| --- | --- |
| Alt+L | Enter a URL or search. Type `/b query` to search bookmarks. |
| Alt+F | Show keyboard hints for clickable elements. |
| Alt+Left / Alt+Right | Go back or forward. |
| Alt+Home | Open Home in the current tab. |
| F5 / Ctrl+R | Reload the current page. |
| Shift+F5 | Reload without using the cache. |
| Esc | Stop loading or dismiss the menu. |
| Alt+E | Open the browser menu. |
| Ctrl+D | Bookmark the current page. |
| Ctrl+F | Find text in the current page. |
| Ctrl+T / Ctrl+W | Open or close a tab. |
| Alt+Up / Alt+Down | Switch to the previous or next tab. |
| Alt+C / Ctrl+V | Copy selected text or paste. |
| Ctrl+Q | Quit. |

Open **Preferences** from `[⋮]` to change the home page, search URL, language, image transport and format, mouse tracking, camera and microphone, or headless shell path. Press Enter to save a text field or Esc to cancel. Home and search changes apply immediately. Restart Casty to apply the other settings.

Preferences are stored in `~/.casty/config.json`. The `--headless-shell` option takes precedence over the stored path. Customize shortcuts in `~/.casty/keys.json`. Bookmarks are saved in `~/.casty/bookmarks.json`, and older files with name–URL pairs remain readable.

## Tests

Run `npm test`. For the browser integration suite, set `CASTY_TEST_HEADLESS_SHELL` to the path of a standalone headless shell. [Test guide](test/README.md)

## Credits and license

Hironobu Sano created [the original Casty](https://github.com/sanohiro/casty). Upstream also credits [jjtseng93](https://github.com/jjtseng93/casty) for input and navigation fixes shared in [Casty issue #5](https://github.com/sanohiro/casty/issues/5).

This fork retains the [MIT license](LICENSE).
