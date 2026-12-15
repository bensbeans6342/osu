# osu! (lazer) for the web

A browser rebuild of **osu!lazer 2026.804.2** (from the `cooker.app` macOS build) that runs as a static site, so it works on **GitHub Pages**. There's no server and no build step.

The original app is compiled .NET with native macOS libraries, so it can't run in a browser. This is an HTML/JavaScript re-implementation that copies lazer's screens from its own source code and uses the game's own files.

## Untouched game files

Everything in `res/` was extracted from the app's `osu.Game.Resources.dll` and `osu.Framework.dll` and is **byte-for-byte identical** to the original, under its original folder and file name:

- textures and icons (`res/Textures`), the classic skin (`res/Skins/Legacy`), all sounds (`res/Samples`)
- the bundled tracks (`res/Tracks/*.osz`), used as-is for the intro/menu music and the built-in beatmap
- lazer's fonts (`res/Fonts`, `res/Framework/Fonts`). These are bitmap atlases; the page traces them into real fonts **in the browser at load time**, so no font file is edited or added.

Nothing was re-encoded, renamed, resized or regenerated. The only new files are the code (`index.html`, `css/`, `js/`, `vendor/jszip.min.js`) and `js/res-manifest.json`, a plain list of the files in `res/`.

## What matches lazer

- Triangles intro, main menu (logo with triangles, beat pulse, visualiser, side flashes, button system, song ticker, tips), toolbar
- Song select (title wedge, details / local ranking, filter bar, carousel, footer with mods / random / options), mod select, player loader
- Gameplay in the **Argon** skin (lazer's default) for osu! and osu!mania, with the Argon HUD; the classic skin and imported `.osk` skins are selectable in settings
- Pause / fail overlay and the results screen (accuracy circle, rank, statistics)
- Settings, notifications and dialogs, in lazer's colour schemes

**Differences:** the beatmap editor is removed. An **import** button sits where "edit" was in the main menu. Online features (browse, multiplayer, playlists, daily challenge, chat, rankings, login) need an osu! account and only show a notice. Taiko and catch maps are listed but can't be played. Star ratings use osu!'s classic strain formula, so they're close to lazer's but not identical. Double/Half Time change pitch.

## Put it on GitHub Pages

Push this folder to a repository, then in **Settings → Pages** choose **Deploy from a branch**, your branch, and `/ (root)`. Every path is relative, so it also works from a subfolder or any static host. To run it locally: `python3 -m http.server` in this folder, then open http://localhost:8000.

## Credits

osu! is © ppy Pty Ltd. The client code is MIT-licensed; the game resources are licensed CC-BY-NC 4.0, so this must stay non-commercial. Fonts: Torus and Venera (see the licence files in `res/Fonts`), Font Awesome 5 Free. Music: "triangles" by cYsmix, "circles!" and "circle the halls" by nekodex. Not affiliated with ppy. `.osz`/`.osk` reading uses [JSZip](https://stuk.github.io/jszip/) (MIT).
