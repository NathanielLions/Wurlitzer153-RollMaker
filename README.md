# Wurlitzer 153 Roll Maker

Turns a MIDI file into a punched paper roll for the Wurlitzer 153 band organ (the 54-hole Style 150 roll), and into a song string that Roblox can play.

Open `index.html` in a browser. There is nothing to install. It also works as a web page with GitHub Pages: Settings > Pages > Deploy from a branch > `main`. On a free GitHub account the repository has to be public for that.

## What it does

- **Song:** opens a MIDI with one track per rank, or any other MIDI after you choose what each track plays. It lists what the real organ can't do.
- **Stops:** drag to switch the stops on and off, listen, then save the MIDI.
- **Paper roll:** draws the roll as PNG pictures that join end to end.
- **Roblox:** gives you the song string, and a `.rbxmx` file with the song, the decoder, the moving paper and a script that plays the organ.

## The string

`milliseconds since the last event,numbers|...` where `+hole` opens a hole and `-hole` closes it.

| Hole | Does |
|---|---|
| 1 | Swell shutters, cellos and counter-melody stopped flutes on |
| 2 | Bells on |
| 3 | Open flutes, flageolets and accompaniment violin celestes on |
| 4 | All of those off |
| 5 | Coin trip (not used) |
| 6 | Snare drum |
| 7-9 | Trombones G C D |
| 10-12 | Bass G C D |
| 13-21 | Accompaniment G A B C D E F F# G |
| 22-37 | Melody G A B C C# D E F F# G A B C C# D E |
| 38-52 | Counter-melody C D E F F# G A B C C# D E F F# G |
| 53 | Bass drum and cymbal |
| 54 | Rewind |

Stops stay on after their hole passes. Only hole 4 switches them off, and it switches off all three, so the app punches the others again. A stop drops 0.2 seconds after hole 4 opens unless its hole is punched first; that delay is this app's choice.

## Paper speed and spools

The default is 8.3 feet of paper a minute, which is about 243 pixels a second at 1024 pixels wide. You can type either number. On the real organ the take-up spool turns at one speed, so the paper gets faster as the spool fills. Here the paper keeps one speed and the spools change instead: `RollDisplay.Spools(roll, time, length)` gives both angles and thicknesses. The paper thickness (0.003") is an estimate.

## Showing the paper in Roblox

`RollDisplay` uses `Texture` objects, because Roblox names textures and decals, not screen images, as able to show 4096 pixel pictures. Use image ids, not decal ids. "Save a sharpness test picture" makes a picture that shows whether an upload was shrunk. If the holes jump or run upwards, set `RollDisplay.Direction = -1`.

## Sources

Hole order, spacing (0.1227"), paper width (7"), punch (0.07") and speed (8.3 ft/min): [midimusic, Wurlitzer 150 tracker](https://midimusic.github.io/tech/w150tracker.html). Picture limits: [Roblox asset guide](https://create.roblox.com/docs/cloud/guides/usage-assets) and [4K texture announcement](https://devforum.roblox.com/t/4k-texture-rendering/4316229).

## Tests

- `node test/round.js song.mid` checks that a saved MIDI and a string open again as the same roll.
- `node test/luau.js path/to/luau song.mid` runs the Roblox decoder in real Luau and compares every pipe note.
- `node test/roll.js path/to/luau` checks the moving paper and the spools.
- `node test/ui.js song.mid font.sf2 outfolder` drives the page in a browser (needs Playwright).
