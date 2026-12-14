# cooker

A browser rebuild of **osu!lazer** (from the `cooker.app` macOS build, osu!lazer 2026.804.2) that runs entirely as a static site, so it works on **GitHub Pages**. There's no server and no build step.

The original app is compiled .NET 8 with native macOS libraries (SDL, BASS audio, Veldrid/Metal, Realm), and none of that can run in a browser. This is a from-scratch HTML/JavaScript re-implementation that reuses the game's own skin, sounds, logo and menu backgrounds, which were pulled out of `osu.Game.Resources.dll` inside the app.

## Put it on GitHub Pages

1. Create a repository (public, or private on a plan that allows Pages for private repos).
2. Upload **everything in this folder** to the root of the repo, including the hidden `.nojekyll` file.
3. In the repo, go to **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, then pick `main` and `/ (root)`, and save.
4. After a minute the game is live at `https://<your-username>.github.io/<repo-name>/`.

Because every path is relative, it also works from a subfolder, from a custom domain, or from any other static host (Cloudflare Pages, Netlify…).

To test locally, serve the folder over http; opening `index.html` straight from disk won't work because ES modules need http:

```
python3 -m http.server 8000
# then open http://localhost:8000
```

## What's in it

- **Intro and main menu.** The "welcome" intro, the pulsing osu! logo with triangles, and "circles!" by nekodex as menu music.
- **Song select.** Rulesets (osu! / osu!mania), search, a carousel, the beatmap info panel, music preview, local leaderboards and mods.
- **osu! (standard).** Hit circles, sliders (bezier, perfect-circle, linear and catmull curves, repeats and ticks), spinners, stacking, follow points, combo colours, hit sounds (including beatmap custom samples), HP drain and failing, classic score, accuracy, pause, quick retry (`` ` ``) and skipping the intro (Space).
- **osu!mania.** 1–10 keys, notes and hold notes, configurable keys and scroll speed.
- **Mods.** Easy, No Fail, Half Time, Hard Rock, Double Time, Hidden and Autoplay.
- **Import.** Drag `.osz` beatmaps or `.osk` skins onto the page, or use the import buttons. Imports are stored in the browser (IndexedDB) on that device only.
- **Results screen** with the rank, judgement counts and saved local scores.
- **Touch input** works on phones and tablets.

## Adding built-in maps

Anything listed in `maps/index.json` is imported automatically the first time someone opens the site. To ship more maps, drop the `.osz` files into `maps/` and add their file names to the list:

```json
["circle-the-halls.osz", "my-map.osz"]
```

Keep each file under 100 MB, which is GitHub's per-file limit.

## Known differences from osu!lazer

- osu!taiko and osu!catch maps show up in the list but can't be played yet. Mania can't convert standard maps (only real mania charts work).
- Star ratings and online features (login, leaderboards, multiplayer, beatmap downloads) aren't there.
- Storyboards and background videos are ignored. The beatmap's background image is used instead.
- Double Time and Half Time change pitch, like Nightcore and Daycore.
- Scoring uses the classic (ScoreV1-style) formula for osu! and a simple 1,000,000-max formula for mania. Ranks use lazer's accuracy thresholds.

## Credits

- osu! is © ppy Pty Ltd. The osu! client code is MIT-licensed; the game resources used here (skin, sounds, textures) are licensed CC-BY-NC 4.0. This project is non-commercial and not affiliated with ppy.
- Music: "circles!" and "circle the halls" by nekodex. The "circle the halls" beatmap is by pishifat.
- `.osz` / `.osk` reading uses [JSZip](https://stuk.github.io/jszip/) (MIT, bundled in `vendor/`).
