# Casty

**A fork of [Casty by Hironobu Sano](https://github.com/sanohiro/casty).** Casty runs Chrome Headless Shell and renders its pages inside a terminal using the Kitty graphics protocol. It sends keyboard and mouse input to Chrome over the Chrome DevTools Protocol.

[日本語](README.ja.md)

![Casty running in Kitilix with the Bookmarks menu open](docs/screenshot-kitilix.png)

## Upstream 1.7.0

Terminal windows share a Chrome profile and keep their own tabs. Cookies and site storage persist between sessions. The address bar handles page dialogs, including warnings about unsaved changes. Downloads are saved under `~/Downloads` and get a numbered filename when the original name is taken.

Image transfer in `auto` mode tries shared memory, files, then inline data. Linux uses memory-backed storage for file transfer when available. The new capture mode improves scrolling and video playback. Over SSH, Casty uses inline transport except in Zellij and Herdr. The [upstream release notes](docs/release-notes/v1.7.0.md) cover transport and playback in more detail.

## What's in this fork

- Tabs with individual close buttons and keyboard shortcuts for switching between them.
- Three toolbar rows for the page title, tabs, and navigation, with a Reload button that becomes Stop while the page loads.
- Bookmark the current page with the star beside the address bar. The browser menu also includes preferences, per-tab history, session downloads, and page search.
- JavaScript `alert()`, `confirm()`, and `prompt()` dialogs handled inside the terminal.
- [This fork](https://github.com/vroby65/casty) as the default start page and Home destination.

## Install from source

You need Node.js 22 or later, Bash, and a terminal with Kitty graphics support such as [Kitilix](https://github.com/vroby65/kitilix), Kitty, or Ghostty. The browser installer uses `curl` and `unzip` on macOS and x64 Linux, or `npx` on ARM64 Linux.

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

After upgrading, close all Casty windows and reopen Casty to start the new shared browser host.

In tmux, set `set -g allow-passthrough on` to let the terminal receive Kitty graphics commands.

## Use

Run `./bin/casty` to open Home, or pass a URL as the first argument. Click a tab to select it, **+** to open a tab, or **×** to close the tab. Use **‹ / ›** to reach hidden tabs. **!** marks a tab waiting for a dialog response. The `[x]` on the title row closes the window.

Long page alerts and confirmations can be read with **← / →** (or **Home / End** for the first and last pages). **Enter** accepts, **Esc** cancels, and either closes an alert.

Open `[⋮]` at the right of the address bar. Click an item or select it with the arrow keys and press Enter. Press Esc or click outside the menu to dismiss it.

Click `[↻]` to reload or Shift-click it to reload without cache. Click `[×]` to stop a page that is loading.

Click `[☆]` to save the current page to bookmarks. A filled star `[★]` indicates that the current address is already saved. In **Bookmarks**, click a name to open it. Click `[D]` on its right or press Delete on the selected bookmark to remove it. Select **Manage bookmarks**, enter `/b`, or open `casty://bookmarks` to edit saved names and addresses.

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

Open **Preferences** from `[⋮]` or enter `casty://settings` to edit browser settings and clear the HTTP cache. Home and search changes apply in open windows. Language, image transfer and format, mouse tracking, and scroll step apply in newly launched windows. Close all Casty windows to apply camera, microphone, or browser executable changes. For sites requesting a camera or microphone, press **F2** to allow or **Esc** to deny.

Preferences are stored in `~/.casty/config.json`. The `--headless-shell` option takes precedence over the stored path. Customize shortcuts in `~/.casty/keys.json`. Bookmarks are saved in `~/.casty/bookmarks.json`, and older files with name–URL pairs remain readable.

## Tests

Run `npm test`. Set `CASTY_TEST_HEADLESS_SHELL` to the path of a standalone headless shell and `CASTY_TEST_KITTY` to the Kitty executable to include the browser and native graphics checks. [Test guide](test/README.md)

## Credits and license

Hironobu Sano created [the original Casty](https://github.com/sanohiro/casty). Upstream also credits [jjtseng93](https://github.com/jjtseng93/casty) for input and navigation fixes shared in [Casty issue #5](https://github.com/sanohiro/casty/issues/5).

This fork retains the [MIT license](LICENSE).
