# Wurlitzer 153 Studio MIDI Mapper

A copy of [MIDIMapper166](https://github.com/NathanielLions/MIDIMapper166) for the Wurlitzer 153, with one extra tab that makes the paper roll pictures and the song string.

It has to be opened as a web page (for example with GitHub Pages), because the page loads `Wurlitzer153.sf2` and its libraries. `node build-single.js` makes one big file that opens with a double click and works offline.

## What is different from MIDIMapper166

- The divisions, ranks, note ranges, pistons and sounds are the 153's.
- The registers are the roll's three stop holes. Every other rank, and the drums, are always on, because the real organ has no stop for them. There is no tremulant and no accordion.
- Hole 1 also works the swell shutters, so they follow the Cello Register.
- The routing list makes a first choice from the track names. A MIDI with one track per rank also gets its stops written for it.
- Notes without a pipe are silent, or move to the nearest pipe (Settings).
- The register switches follow the song while it plays.
- Tab 3, Export box: roll pictures (1024 x 4096) with optional logo stamps, the Roblox paper roll, MIDI to string, string to MIDI, the song as a Roblox module, and the decoder.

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

## Joins and label

The blank start is made up to a second longer so that as few holes as possible fall where two pictures meet. No hole is cut there: a long note gets one of its usual paper bridges, and the start of a short one moves by at most 11 pixels in the picture. The string keeps the exact times. The PNGs keep the paper's color under the holes, so smoothing in Roblox doesn't draw dark edges.

The label is printed before the first hole, and the song waits until it has passed. The string and the pictures both include that leader. In the Roblox song, `Leader` is its length in seconds and `Label` is the list of printed lines, song name first.

## In Roblox

"Download Roblox Song" gives one ModuleScript. Put it in `Wurlitzer 153 > OrganMusic > Songs` of the Roblox organ, whose player already includes the decoder and draws the paper. Players can also paste the bare string in the game. For another game, "Download Roblox Decoder" gives `OrganPlayer` (string to notes) and `RollDisplay` (moving paper).

## Paper speed

The default is 243 pixels a second, which is the real roll's 8.3 feet a minute at 1024 pixels wide. In Roblox, `RollDisplay` moves the paper and `RollDisplay.Spools(roll, time, length)` gives both spools' angles and thicknesses. If the holes jump or run upwards there, set `RollDisplay.Direction = -1`. Use image ids, not decal ids.

## Credits

The soundfont is built from samples in the w165RO, w150RO, PellOrgan, Gio Organ and Virtual166 soundfonts, by Rich Olsen, David Back and others.

## Sources

Hole order, spacing (0.1227"), paper width (7"), punch (0.07") and speed (8.3 ft/min): [midimusic, Wurlitzer 150 tracker](https://midimusic.github.io/tech/w150tracker.html). Picture limits: [Roblox asset guide](https://create.roblox.com/docs/cloud/guides/usage-assets) and [4K texture announcement](https://devforum.roblox.com/t/4k-texture-rendering/4316229).

## Tests

- `node test/round.js song.mid` checks that a saved MIDI and a string open again as the same roll.
- `node test/luau.js path/to/luau song.mid` runs the Roblox decoder in real Luau and compares every pipe note.
- `node test/fix.js path/to/luau` runs the picture script on a pretend game that makes scripts wait, as Studio does.
- `node test/roll.js path/to/luau` checks the moving paper and the spools.
- `node test/ui.js libs MIDIMapper166 outfolder song.mid` drives this page and the original in a browser (needs Playwright).

## Paper rolls

"Download Paper Roll" (tab 3) makes a Roblox model with one song in it, sized from the length of its paper. The model has the tag `Wurlitzer153Roll` and holds only data, no scripts. `roblox/RollReader.lua` is the server-side ModuleScript that finds the rolls and checks what is in them; the format is described at its top. Paper thickness (0.0025 inch, give or take 0.0005) and the look of the roll come from a video of an original roll.

Roblox can only show Image IDs on the paper, and an uploaded decal gives a Decal ID. `roblox/FixRollPictures.lua` (the page's "Copy Picture Script" button) changes the IDs in every roll in the place. Paste it into the Command Bar while the game is stopped. It is the same script as in the organ's `setup.lua`.

`node test/model.js path/to/luau roll.rbxmx ...` reads roll files back and runs RollReader on them.

A roll can hold 30 minutes of music (one song: 10 minutes at most) and up to 20 songs: open one song, then add the paper roll files of the others under "More Songs on This Roll". Such a roll has `RollFormat` 2 and a `Songs` folder. With "In a Closed Cardboard Box" on, the roll comes in a closed black box like the original one, with the label on its end. That is 3 parts: the box, its label and the roll in it. A loose roll is about 28 parts, because its leader lies open. `roblox/FewerRollParts.lua` does the same to rolls from before, that had about 220 parts.

`node test/fewer.js path/to/luau out.json roll.rbxmx ...` runs `roblox/FewerRollParts.lua` on a pretend place with these rolls.
