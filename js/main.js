// ==========================================
// 1. AUDIO ENGINE  (SpessaSynth + Wurlitzer153.sf2)
//
//  - Every stop gets its own private synth channel, so stops never
//    interfere with each other (no program-change juggling).
//  - Which stops sound is read straight from the MIDI registration
//    events (CC 80 = stop off, CC 81 = stop on) at the exact tick of
//    each note, instead of waiting for the on-screen switches.
//  - Output goes through a volume stage + limiter so a full
//    registration never clips.
// ==========================================

const SOUNDFONT_URL      = "Wurlitzer153.sf2";
const SPESSA_LIB_URL     = "https://cdn.jsdelivr.net/npm/spessasynth_lib@4.4.1/+esm";
const SPESSA_WORKLET_URL = "https://cdn.jsdelivr.net/npm/spessasynth_lib@4.4.1/dist/spessasynth_processor.min.js";

const NOTE_VELOCITY      = 127;  // every note plays at the maximum velocity
const FIRST_STOP_CHANNEL = 16;   // synth channels 0-15 stay as normal MIDI channels
const STOP_CHANNELS      = 48;   // private channels, one per stop
const PERCUSSION_CHANNEL = 9;    // MIDI channel 10 (drums)

// Kept from MIDIMapper166. The 153 has no accordion or tremulant, so with no
// "Accordion" stops below and no tremulantInstrument, that code does nothing here.
//
// Accordion registers (Bandoneon, Musette, Clarinet, Bassoon, Master).
//  - Each register is TWO real stops in the organ setup: one in the Swell
//    (melody, Ch 3) and one in the Great (countermelody, Ch 4).
//      "val"        = the Swell stop number   (63-67)
//      "counterVal" = the Great stop number   (51-55)
//    The editor shows ONE switch per register and writes both stops for you.
//  - Only ONE register can be on at a time (all of its stops go off when another
//    register is switched on), so the Swell and the Great can never end up on
//    different registers.
//  - "Plays in" chooses which of the register's stops are written:
//    both (default), melody (Swell) only, or countermelody (Great) only.
const ACCORDION_KEY       = "Accordion (Ch 3+4)";
const MELODY_CHANNEL      = 2;   // synth channel index of Trumpetmelody / Swell (Ch 3)
const COUNTER_CHANNEL     = 3;   // synth channel index of Countermelody / Bass (Ch 4)
const COUNTER_RANGE_LOW   = 60;  // countermelody note range (Bass is 36-43)
const COUNTER_RANGE_HIGH  = 79;
let accordionDivisionMode = "both";   // "both" | "melody" | "counter"

const MASTER_GAIN        = 0.35; // volume before the limiter
const MAKEUP_GAIN        = 2.0;  // volume after the limiter (keep at 3 or below)

let audioCtx = null;
let rawSynth = null;             // the real SpessaSynth synthesizer
let synth = null;                // same object, kept under the old name
let synthReady = null;
let useDedicatedChannels = false;
let stopChannelLimit = FIRST_STOP_CHANNEL;

let isPlaying = false;
let isStarting = false;
let startTimeMs = 0;
let startMidiSeconds = 0;
let scheduledNotes = new Set();

let schedulerTimer = null;
let lastUiUpdate = 0;
let registrationTimeline = [];

const pendingTimers = new Set();
const noteGeneration = new Map();
const stopChannelMap = new Map();   // stop CC value -> synth channel
const channelProgram = new Map();   // synth channel -> program currently loaded
const channelVolume = new Map();    // synth channel -> CC7 value currently set
let nextStopChannel = FIRST_STOP_CHANNEL;

function setAudioStatus(text) {
    const el = document.getElementById('audio-status');
    if (el) el.innerText = text;
}

function later(fn, delayMs) {
    const id = setTimeout(() => {
        pendingTimers.delete(id);
        fn();
    }, Math.max(0, delayMs));
    pendingTimers.add(id);
    return id;
}

// ------------------------------------------
// Start-up
// ------------------------------------------
function initAudio() {
    if (synthReady) return synthReady;

    synthReady = (async () => {
        try {
            setAudioStatus("⏳ Loading Wurlitzer153.sf2...");

            audioCtx = new AudioContext();

            const { WorkletSynthesizer } = await import(SPESSA_LIB_URL);
            await audioCtx.audioWorklet.addModule(SPESSA_WORKLET_URL);

            const engine = new WorkletSynthesizer(audioCtx);

            // The library can announce a new channel's settings a moment before it
            // announces the channel itself. That harmless ordering hiccup is ignored.
            const originalReceive = engine.receiveEventCallback.bind(engine);
            engine.receiveEventCallback = (event) => {
                try {
                    originalReceive(event);
                } catch (err) {
                    if (!(err instanceof TypeError)) throw err;
                }
            };

            // Volume stage -> limiter -> speakers
            const inGain = audioCtx.createGain();
            inGain.gain.value = MASTER_GAIN;

            const limiter = audioCtx.createDynamicsCompressor();
            limiter.threshold.value = -24;
            limiter.knee.value = 12;
            limiter.ratio.value = 12;
            limiter.attack.value = 0.003;
            limiter.release.value = 0.2;

            const makeup = audioCtx.createGain();
            makeup.gain.value = MAKEUP_GAIN;

            engine.connect(inGain);
            inGain.connect(limiter);
            limiter.connect(makeup);
            makeup.connect(audioCtx.destination);

            // Soundfont
            const response = await fetch(SOUNDFONT_URL);
            if (!response.ok) {
                throw new Error("could not download " + SOUNDFONT_URL + " (HTTP " + response.status + ")");
            }
            await engine.soundBankManager.addSoundBank(await response.arrayBuffer(), "main");
            await engine.isReady;

            // One private channel per stop (created one at a time so the
            // library always knows a channel before it is used)
            for (let i = 0; i < STOP_CHANNELS; i++) {
                const before = engine.midiChannels.length;
                engine.addNewChannel();
                const waitStart = performance.now();
                while (engine.midiChannels.length <= before && performance.now() - waitStart < 1500) {
                    await new Promise(r => setTimeout(r, 10));
                }
                if (engine.midiChannels.length <= before) break;
            }
            stopChannelLimit = engine.midiChannels.length;
            useDedicatedChannels = stopChannelLimit > FIRST_STOP_CHANNEL;

            rawSynth = engine;
            synth = engine;

            setAudioStatus("🔊 Wurlitzer153 Ready");
        } catch (err) {
            console.error("Audio engine failed:", err);
            synthReady = null;
            rawSynth = null;
            synth = null;
            setAudioStatus("❌ Audio failed: " + err.message);
        }
    })();

    return synthReady;
}

// ------------------------------------------
// Transport
// ------------------------------------------
async function togglePlay() {
    if (isPlaying) {
        isPlaying = false;
        if (schedulerTimer) { clearTimeout(schedulerTimer); schedulerTimer = null; }
        document.getElementById('play-btn').innerText = "▶ Play";
        killAllNotes();
        return;
    }

    if (isStarting) return;
    isStarting = true;

    try {
        await initAudio();
        if (!synth) {
            alert("The soundfont didn't load. Press F12 and check the Console for the error.");
            return;
        }
        if (audioCtx.state === "suspended") await audioCtx.resume();

        if (!currentMidi) {
            alert("Please import a MIDI file first!");
            return;
        }

        isPlaying = true;
        document.getElementById('play-btn').innerText = "⏸ Pause";

        const currentTick = parseInt(document.getElementById('tick-slider').value);
        startMidiSeconds = currentMidi.header.ticksToSeconds(currentTick);
        startTimeMs = performance.now();
        lastUiUpdate = 0;
        killAllNotes();

        if (schedulerTimer) clearTimeout(schedulerTimer);
        scheduler();
    } finally {
        isStarting = false;
    }
}

function stopPlayback() {
    isPlaying = false;
    if (schedulerTimer) { clearTimeout(schedulerTimer); schedulerTimer = null; }

    document.getElementById('play-btn').innerText = "▶ Play";
    document.getElementById('tick-slider').value = 0;
    updateDisplays(0);
    syncSwitchesToTimeline(0);
    draw();
    killAllNotes();
}

function killAllNotes() {
    pendingTimers.forEach(id => clearTimeout(id));
    pendingTimers.clear();
    scheduledNotes.clear();
    noteGeneration.clear();

    if (rawSynth) {
        const total = Math.max(16, rawSynth.midiChannels.length);
        for (let ch = 0; ch < total; ch++) {
            rawSynth.controllerChange(ch, 123, 0);   // all notes off
        }
    }
}

// ------------------------------------------
// Scheduler: runs every 25 ms, plays notes slightly ahead of time
// ------------------------------------------
function scheduler() {
    schedulerTimer = null;
    if (!isPlaying || !currentMidi) return;

    const nowMs = performance.now();
    const currentMidiSeconds = startMidiSeconds + (nowMs - startTimeMs) / 1000;
    const newTick = Math.round(currentMidi.header.secondsToTicks(currentMidiSeconds));
    const slider = document.getElementById('tick-slider');

    if (newTick > parseInt(slider.max)) {
        stopPlayback();
        return;
    }

    // Screen update (switches, slider, piano roll) about 30 times a second
    if (nowMs - lastUiUpdate >= 33) {
        lastUiUpdate = nowMs;
        slider.value = newTick;
        updateDisplays(newTick);
        syncSwitchesToTimeline(newTick);
        draw();
    }

    // Notes: look ahead a little (more when the tab is in the background,
    // because browsers slow timers down there).
    const lookahead = document.hidden ? 1.5 : 0.25;
    const horizon = currentMidiSeconds + lookahead;

    refreshRegistrationTimeline();

    currentMidi.tracks.forEach(track => {
        if (hiddenChannels.has(track.channel)) return;

        track.notes.forEach(note => {
            if (note.time < currentMidiSeconds - 0.05 || note.time >= horizon) return;

            const noteId = `${track.channel}-${note.midi}-${note.ticks}`;
            if (scheduledNotes.has(noteId)) return;
            scheduledNotes.add(noteId);

            scheduleNotePlay(note, track.channel, Math.max(0, note.time - currentMidiSeconds));
        });
    });

    schedulerTimer = setTimeout(scheduler, 25);
}

// ------------------------------------------
// Registration (which stops are on) read from the MIDI itself
// ------------------------------------------
function refreshRegistrationTimeline() {
    registrationTimeline = [];

    const track = getSystemTrack();
    if (!track) return;

    // CC 80 = stop OFF, CC 81 = stop ON (value = the stop's number).
    // OFF is added first so that ON wins when both happen on the same tick.
    [80, 81].forEach(cc => {
        (track.controlChanges[cc] || []).forEach(e => {
            registrationTimeline.push({
                cc: cc,
                val: Math.round(e.value * 127),
                ticks: e.ticks
            });
        });
    });

    registrationTimeline.sort((a, b) => a.ticks - b.ticks);
}

// ------------------------------------------
// Accordion helpers
// ------------------------------------------
function getAccordionStops() {
    return organStructure[ACCORDION_KEY] || [];
}

// The accordion register that owns this stop number (Swell OR Great stop).
function getAccordionRegisterByVal(val) {
    return getAccordionStops().find(s => s.val === val || s.counterVal === val);
}

function isAccordionVal(val) {
    return !!getAccordionRegisterByVal(val);
}

// Sets one stop on/off in a states object. Turning an accordion stop ON turns
// every stop of every OTHER accordion register OFF (only one register at a time).
function setStopState(states, val, on) {
    states[val] = on;
    if (!on) return;

    const owner = getAccordionRegisterByVal(val);
    if (!owner) return;

    getAccordionStops().forEach(other => {
        if (other === owner) return;
        states[other.val] = false;
        if (other.counterVal !== undefined) states[other.counterVal] = false;
    });
}

function getRegistrationAtTick(tick) {
    const states = {};

    for (const e of registrationTimeline) {
        if (e.ticks > tick) break;
        setStopState(states, e.val, e.cc === 81);
    }

    // Tremulant is on whenever one of the "Tr..." versions is registered.
    let tremulant = false;
    const counterStops = organStructure["Countermelody (Ch 4)"] || [];
    counterStops.forEach(s => {
        if (s.tremulantInstrument !== undefined &&
            s.tremulantInstrument !== null &&
            states[s.tremulantInstrument]) {
            tremulant = true;
        }
    });

    return { states, tremulant, percussion: true };   // the drums have no off switch on a 153
}

// The 153 only has pipes for some notes (43 in all), so every note is checked first.
// Returns the note that sounds, or 0 when the organ has no pipe for it.
let missingNotes = "skip";   // "skip" = leave them out, "near" = use the nearest pipe

function getPipeNote(division, midiNote) {
    if ((division === "Bass" && midiNote > 48) ||
        (division === "Countermelody" && midiNote <= 48)) return 0;   // both are on Ch 4

    const section = DIVISION_SECTION[division];
    if (!section) return 0;
    if (Organ.SECTIONS[section].keys.includes(midiNote)) return midiNote;
    return missingNotes === "near" ? Organ.placeKey(section, midiNote, "near").key : 0;
}

// Two drum holes: bass drum with cymbal (35), and the snare roll (38).
function getDrumNote(midi) {
    if ([35, 36, 41, 49, 57].includes(midi)) return 35;
    if ([37, 38, 39, 40].includes(midi)) return 38;
    return 0;
}

function getActiveStopsForNote(channel, midiNote, reg) {
    const result = [];

    for (const [manual, stops] of Object.entries(organStructure)) {
        // The accordion group spans two channels, so it is handled separately below.
        if (manual === ACCORDION_KEY) continue;

        const match = manual.match(/Ch (\d+)/);
        if (!match) continue;
        if (parseInt(match[1]) - 1 !== channel) continue;

        // Only the notes this division has pipes for
        const key = getPipeNote(manual.split(' ')[0], midiNote);
        if (!key) continue;

        stops.forEach(s => {
            if (s.visible === false) return;

            const hasTrem = s.tremulantInstrument !== undefined &&
                            s.tremulantInstrument !== null;

            const on = s.fixed || !!reg.states[s.val] ||
                       (reg.tremulant && hasTrem && !!reg.states[s.tremulantInstrument]);
            if (!on) return;

            result.push({
                stop: s,
                midi: key,
                program: (reg.tremulant && hasTrem) ? s.tremulantInstrument : (s.instrument || 0)
            });
        });
    }

    // Accordion: the Swell stop of the register that is on sounds in the melody,
    // its Great stop sounds in the countermelody. The register is always the same
    // one in both; only the soundfont program differs.
    getAccordionStops().forEach(s => {
        if (s.visible === false) return;

        if (channel === MELODY_CHANNEL && reg.states[s.val]) {
            result.push({ stop: s, program: s.melodyInstrument || 0 });
        } else if (channel === COUNTER_CHANNEL && reg.states[s.counterVal] &&
                   midiNote >= COUNTER_RANGE_LOW && midiNote <= COUNTER_RANGE_HIGH) {
            result.push({ stop: s, program: s.counterInstrument || 0 });
        }
    });

    return result;
}

// Kept for compatibility with older code
function getInstrumentForStop(stop) {
    if (tremulantActive &&
        stop.tremulantInstrument !== undefined &&
        stop.tremulantInstrument !== null) {
        return stop.tremulantInstrument;
    }
    return stop.instrument || 0;
}

// ------------------------------------------
// Sounding notes
// ------------------------------------------
function getStopChannel(stop, manualChannel) {
    if (!useDedicatedChannels) return manualChannel;

    // An accordion register plays in two divisions with two different programs,
    // so it gets one private channel per division.
    const key = getAccordionStops().includes(stop)
        ? stop.val + "@" + manualChannel
        : stop.val;

    let ch = stopChannelMap.get(key);
    if (ch === undefined) {
        if (nextStopChannel >= stopChannelLimit) {
            return manualChannel;            // out of private channels
        }
        ch = nextStopChannel++;
        stopChannelMap.set(key, ch);
    }
    return ch;
}

function triggerStopNote(stop, manualChannel, midi, program, durationMs) {
    if (!rawSynth) return;

    const ch = getStopChannel(stop, manualChannel);
    const shared = ch < FIRST_STOP_CHANNEL;

    // A shared channel must reload its program before every note;
    // a private channel only when the program really changes (tremulant).
    if (shared || channelProgram.get(ch) !== program) {
        rawSynth.programChange(ch, program);
        channelProgram.set(ch, program);
    }

    if (!shared) {
        const vol = Math.max(0, Math.min(127, Math.round(100 * (stop.volume !== undefined ? stop.volume : 1))));
        if (channelVolume.get(ch) !== vol) {
            rawSynth.controllerChange(ch, 7, vol);
            channelVolume.set(ch, vol);
        }
    }

    // If the same key is struck again before the first note ended, only the
    // newest note is allowed to release it.
    const key = ch * 128 + midi;
    const generation = (noteGeneration.get(key) || 0) + 1;
    noteGeneration.set(key, generation);

    rawSynth.noteOn(ch, midi, NOTE_VELOCITY);

    later(() => {
        if (noteGeneration.get(key) === generation) {
            rawSynth.noteOff(ch, midi);
            noteGeneration.delete(key);
        }
    }, Math.max(durationMs, 30));
}

function triggerPercussionNote(midi, durationMs) {
    if (!rawSynth) return;

    rawSynth.noteOn(PERCUSSION_CHANNEL, midi, NOTE_VELOCITY);
    later(() => rawSynth.noteOff(PERCUSSION_CHANNEL, midi), Math.max(durationMs, 30));
}

function scheduleNotePlay(note, channel, delaySeconds) {
    const delayMs = delaySeconds * 1000;
    const durationMs = note.duration * 1000;
    const reg = getRegistrationAtTick(note.ticks);

    // Percussion (MIDI channel 10) follows the Percussion Master switch
    if (channel === PERCUSSION_CHANNEL) {
        const drum = getDrumNote(note.midi);
        if (reg.percussion && drum) {
            later(() => triggerPercussionNote(drum, durationMs), delayMs);
        }
        return;
    }

    getActiveStopsForNote(channel, note.midi, reg).forEach(({ stop, midi, program }) => {
        later(() => triggerStopNote(stop, channel, midi, program, durationMs), delayMs);
    });
}

// Type organDebug() in the browser console to see the engine's state.
window.organDebug = function () {
    console.log({
        ready: !!rawSynth,
        privateChannels: useDedicatedChannels,
        channelsInSynth: rawSynth ? rawSynth.midiChannels.length : 0,
        audioState: audioCtx ? audioCtx.state : "none",
        playing: isPlaying,
        stopChannels: Object.fromEntries(stopChannelMap),
        pendingNotes: pendingTimers.size
    });
};

// ==========================================
// TIME & DISPLAY ENGINE
// ==========================================
let timeDisplayFormat = 'ticks'; 

window.updateTimeFormat = function(format) {
    timeDisplayFormat = format;
    let lbl = "Tick";
    if (format === 'time') lbl = "Time";
    if (format === 'measures') lbl = "Meas";
    
    document.getElementById('time-label').innerText = lbl;
    document.getElementById('log-time-header').innerText = lbl;
    
    let currentTick = parseInt(document.getElementById('tick-slider').value) || 0;
    updateDisplays(currentTick);
    renderLog(); 
};

function formatTimeDisplay(ticks) {
    if (!currentMidi) return ticks;
    if (timeDisplayFormat === 'time') {
        let sec = currentMidi.header.ticksToSeconds(ticks);
        let mins = Math.floor(sec / 60);
        let remSec = (sec % 60).toFixed(2);
        return `${mins}:${remSec.padStart(5, '0')}`;
    } else if (timeDisplayFormat === 'measures') {
        let bar = Math.floor(ticks / (ppq * 4)) + 1;
        let beat = Math.floor((ticks % (ppq * 4)) / ppq) + 1;
        let t = Math.round(ticks % ppq);
        return `${bar}:${beat}:${t.toString().padStart(3, '0')}`;
    }
    return ticks;
}

function updateDisplays(tickValue) {
    document.getElementById('current-tick').innerText = formatTimeDisplay(tickValue);
}

window.nudgeTicks = function(amount) { nudge(amount); };
window.nudgeBeats = function(amount) { nudge(amount * ppq); };

window.nudgeSeconds = function(amountSec) {
    if (!currentMidi || document.getElementById('tick-slider').disabled) return;
    let currentTick = parseInt(document.getElementById('tick-slider').value);
    let currentSec = currentMidi.header.ticksToSeconds(currentTick);
    let targetSec = Math.max(0, currentSec + amountSec);
    let targetTick = Math.round(currentMidi.header.secondsToTicks(targetSec));
    let diff = targetTick - currentTick;
    nudge(diff);
};

// ==========================================
// 2. CORE EDITOR LOGIC & STATE
// ==========================================
let currentMidi = null;
let fileName = "wurlitzer153_output";
let ppq = 384; 
let minMidiNote = 127;
let maxMidiNote = 0;
let isUpdatingSwitches = false; 

let hiddenChannels = new Set();

const channelColors = [
    '#e74c3c', '#2ecc71', '#f1c40f', '#3498db', '#9b59b6', '#e67e22', '#1abc9c', '#34495e',
    '#ff9ff3', '#8e44ad', '#48dbfb', '#1dd1a1', '#f368e0', '#ff9f43', '#0abde3', '#10ac84'
];

const groupColors = { "Accordion": "#e67e22", "Countermelody": "#3498db", "Accompaniment": "#2ecc71", "Melody": "#d4ac0d", "Bass": "#e74c3c", "Trombone": "#1abc9c", "Expression": "#8e44ad", "Presets": "#f39c12" };

const DEFAULT_SWELL_CC = 4;
const DEFAULT_PERC_CC = 10;

// "fixed" ranks have no stop on a real 153: they always play.
// Stop numbers are the same as MIDIMapper166's where that organ has the same rank.
// "instrument" is the program in Wurlitzer153.sf2.
const DEFAULT_ORGAN_STRUCTURE = {

    "Accompaniment (Ch 2)": [

        {
            val: 11,
            name: "Accomp Flute",
            visible: true,
            instrument: 4,
            fixed: true,
            octave: 0,
            volume: 1.0
        },

        {
            val: 42,
            name: "Accomp Violins",
            visible: true,
            instrument: 14,
            fixed: true,
            octave: 0,
            volume: 1.0
        },

        {
            val: 46,
            name: "Accomp Celeste",
            visible: true,
            instrument: 15,
            octave: 0,
            volume: 1.0
        }
    ],

    "Melody (Ch 3)": [

        {
            val: 40,
            name: "Violins",
            visible: true,
            instrument: 6,
            fixed: true,
            octave: 0,
            volume: 1.0
        },

        {
            val: 19,
            name: "Stopped Flute",
            visible: true,
            instrument: 7,
            fixed: true,
            octave: 0,
            volume: 1.0
        },

        {
            val: 73,
            name: "Open Flute",
            visible: true,
            instrument: 8,
            octave: 0,
            volume: 1.0
        },

        {
            val: 75,
            name: "Flageolet",
            visible: true,
            instrument: 9,
            octave: 0,
            volume: 1.0
        },

        {
            val: 8,
            name: "Bells",
            visible: true,
            instrument: 13,
            octave: 0,
            volume: 1.0
        }
    ],

    "Countermelody (Ch 4)": [

        {
            val: 56,
            name: "Wooden Trumpet",
            visible: true,
            instrument: 10,
            fixed: true,
            octave: 0,
            volume: 1.0
        },

        {
            val: 44,
            name: "Cello",
            visible: true,
            instrument: 11,
            octave: 0,
            volume: 1.0
        },

        {
            val: 20,
            name: "Counter Flute",
            visible: true,
            instrument: 12,
            octave: 0,
            volume: 1.0
        }
    ],

    "Bass (Ch 4)": [

        {
            val: 58,
            name: "Stopped Bass 8",
            visible: true,
            instrument: 1,
            fixed: true,
            octave: 0,
            volume: 1.0
        },

        {
            val: 50,
            name: "Open Bass 4",
            visible: true,
            instrument: 2,
            fixed: true,
            octave: 0,
            volume: 1.0
        },

        {
            val: 59,
            name: "Stopped Bass 2",
            visible: true,
            instrument: 3,
            fixed: true,
            octave: 0,
            volume: 1.0
        }
    ],

    "Trombone (Ch 5)": [

        {
            val: 43,
            name: "Trombone",
            visible: true,
            instrument: 0,
            fixed: true,
            octave: 0,
            volume: 1.0
        }
    ]
};

// Which part of the 54-hole roll each division is punched in (js/core.js).
const DIVISION_SECTION = {
    "Accompaniment": "Accomp", "Melody": "Melody", "Countermelody": "Counter", "Bass": "Bass", "Trombone": "Trombone"
};

// The programs in Wurlitzer153.sf2
const SOUNDFONT_PROGRAMS = [
    "Trombone", "Stopped Bass 8", "Open Bass 4", "Stopped Bass 2",
    "Accomp Flute", "Accomp Violins + Celeste", "Melody Violins", "Melody Stopped Flute",
    "Open Flute", "Flageolet", "Wooden Trumpet", "Cello", "Counter Flute", "Bells",
    "Accomp Violins", "Accomp Celeste", "Melody Violins 1", "Melody Violins 2"
];

const DEFAULT_PISTONS = [
    { name: "Pianissimo", activeStops: [], swell: 64 },
    { name: "Forte", activeStops: [44, 20, 8, 73, 75, 46], swell: 127 },
    { name: "Piston Default 1", activeStops: [73, 75, 46], swell: 64 },
    { name: "Piston Default 2", activeStops: [8, 73, 75, 46], swell: 64 },
    { name: "Piston Default 3", activeStops: [44, 20], swell: 127 },
    { name: "Piston Default 4", activeStops: [44, 20, 73, 75, 46], swell: 127 },
    { name: "General Cancel", activeStops: [], swell: 64 }
];

let swellCC = DEFAULT_SWELL_CC;
let percCC = DEFAULT_PERC_CC;

let tremulantActive = false;
let applyCoupledRegisters = true;

// The three stop holes of the roll. Each one works several ranks at once.
const DEFAULT_COUPLED_REGISTERS = {

    "Cello Register": [
        "Cello",
        "Counter Flute"
    ],

    "Bell Register": [
        "Bells"
    ],

    "Flute Register": [
        "Open Flute",
        "Flageolet",
        "Accomp Celeste"
    ]
};
const REGISTER_HOLES = { "Cello Register": 1, "Bell Register": 2, "Flute Register": 3 };
const SWELL_REGISTER = "Cello Register";   // hole 1 also opens the swell shutters

let COUPLED_REGISTERS = JSON.parse(JSON.stringify(DEFAULT_COUPLED_REGISTERS));

let organStructure = JSON.parse(JSON.stringify(DEFAULT_ORGAN_STRUCTURE));
let pistons = JSON.parse(JSON.stringify(DEFAULT_PISTONS));

function updateGlobalStopList() {
    let newAllStops = Object.values(organStructure).flat().map(s => s.val).concat([percCC]);
    pistons.forEach(p => {
        if (!p.offStops) p.offStops = [];
        newAllStops.forEach(cc => { if (!p.activeStops.includes(cc) && !p.offStops.includes(cc)) p.offStops.push(cc); });
        p.activeStops = p.activeStops.filter(cc => newAllStops.includes(cc));
        p.offStops = p.offStops.filter(cc => newAllStops.includes(cc));
        if (p.swellState === undefined) p.swellState = p.swell >= 127 ? 1 : -1;
    });
}
updateGlobalStopList();

let editingPistonIndex = 0;

window.resetToDefaults = function() {
    if (confirm("⚠️ Are you sure you want to restore the default Wurlitzer 153 settings? \n\nThis will erase any custom stops, remappings, and piston modifications you have made!")) {
        swellCC = DEFAULT_SWELL_CC;
        percCC = DEFAULT_PERC_CC;
        tremulantActive = false;

        organStructure = JSON.parse(JSON.stringify(DEFAULT_ORGAN_STRUCTURE));
        pistons = JSON.parse(JSON.stringify(DEFAULT_PISTONS));
        COUPLED_REGISTERS = JSON.parse(JSON.stringify(DEFAULT_COUPLED_REGISTERS));
        editingPistonIndex = 0;
        
        updateGlobalStopList();
        buildSettingsUI();
        buildEditorUI();
        
        if (currentMidi) {
            let currentTick = parseInt(document.getElementById('tick-slider').value);
            syncSwitchesToTimeline(currentTick);
            renderLog();
            draw();
        }
        alert("Success: Factory settings have been restored.");
    }
};

function toggleDarkMode(isDark) {
    if (isDark) document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
    draw(); 
}

window.toggleCoupledRegisters = function(isEnabled) {

    applyCoupledRegisters = isEnabled;

    if (applyCoupledRegisters) {

        // The register system takes control of the
        // eleven coupled stops.

        Object.keys(COUPLED_REGISTERS).forEach(registerName => {

            const stops = getCoupledStops(registerName);

            const firstStop = getStopByName(stops[0]);

            if (!firstStop) return;

            const checkbox =
                document.getElementById(`stop-${firstStop.val}`);

            const state =
                checkbox ? checkbox.checked : false;

            setCoupledRegisterState(
                registerName,
                state
            );
        });
    }

    buildEditorUI();
    if (currentMidi) syncSwitchesToTimeline(parseInt(document.getElementById('tick-slider').value));
};

function toggleMidiVals(show) {
    if (show) document.body.classList.remove('hide-midi-vals');
    else document.body.classList.add('hide-midi-vals');
}

function getSystemTrack() {
    if (!currentMidi) return null;
    return currentMidi.tracks.find(t => 
        (t.channel === 15 && t.notes.length === 0) ||   // Ch 16 can also be a normal part
        (t.controlChanges[80] && t.controlChanges[80].length > 0) || 
        (t.controlChanges[81] && t.controlChanges[81].length > 0)
    );
}

function getOrCreateSystemTrack() {
    let trk = getSystemTrack();
    if (!trk) {
        trk = currentMidi.addTrack();
        trk.channel = 15;
    }
    return trk;
}

window.addRank = function(manualKey) {
    let usedCCs = Object.values(organStructure).flat().map(s => s.val).concat([percCC, swellCC, 80, 81])
        .concat(getAccordionStops().map(s => s.counterVal).filter(v => v !== undefined));
    let newVal = 21; 
    while (usedCCs.includes(newVal) && newVal < 120) { newVal++; }
    
    if (manualKey === ACCORDION_KEY) {
        let counterVal = newVal + 1;
        while (usedCCs.includes(counterVal) && counterVal < 120) { counterVal++; }
        organStructure[manualKey].push({ val: newVal, counterVal: counterVal, name: "New Accordion Register",
                                         visible: true, melodyInstrument: newVal, counterInstrument: counterVal,
                                         octave: 0, volume: 1.0 });
    } else {
        organStructure[manualKey].push({ val: newVal, name: "New Stop", visible: true });
    }
    updateGlobalStopList();
    buildSettingsUI();
    buildEditorUI();
};

window.deleteRank = function(manualKey, index) {
    if (confirm(`Are you sure you want to delete ${organStructure[manualKey][index].name}?`)) {
        organStructure[manualKey].splice(index, 1);
        updateGlobalStopList();
        buildSettingsUI();
        buildEditorUI();
    }
};

// Settings row for an accordion register. The main number box is the Swell stop;
// here: soundfont programs for melody / countermelody and the Great stop number.
function accordionProgramInputs(manual, i, s) {
    return `<span style="display:flex; align-items:center; gap:4px; font-size:0.75em;">
        Mel
        <input type="number" min="0" max="127" class="mapping-input" style="width:50px;"
            value="${s.melodyInstrument || 0}"
            onchange="updateMapping('${manual}', ${i}, 'melodyInstrument', this.value)"
            title="Soundfont program used for melody notes (Swell)">
        Ctr
        <input type="number" min="0" max="127" class="mapping-input" style="width:50px;"
            value="${s.counterInstrument || 0}"
            onchange="updateMapping('${manual}', ${i}, 'counterInstrument', this.value)"
            title="Soundfont program used for countermelody notes (Great)">
        Great stop
        <input type="number" min="0" max="127" class="mapping-input" style="width:50px;"
            value="${s.counterVal !== undefined ? s.counterVal : ''}"
            onchange="updateMapping('${manual}', ${i}, 'counterVal', this.value)"
            title="Stop number of this register in the Great (the main number box is its Swell stop)">
    </span>`;
}

function buildSettingsUI() {
    const container = document.getElementById('settings-mapping-container');
    container.innerHTML = '';

    let globalHtml = `<div class="panel"><h3>Global Setup (Ranks & Channels)</h3>
        <div style="display: flex; flex-wrap: wrap; gap: 10px;">`;
    
    for (const [manual, stops] of Object.entries(organStructure)) {
        let color = groupColors[manual.split(' ')[0]] || "#3498db";
        globalHtml += `<div style="border-left: 3px solid ${color}; padding-left: 8px; background: var(--manual-bg); border-radius: 4px; padding-right:8px; padding-bottom:10px;">
            <h4 style="margin: 5px 0; color: ${color}; font-size: 0.85em;">${manual.split(' ')[0]}</h4>`;
        
        stops.forEach((s, i) => {
            let isVis = s.visible !== false;
            let eyeOp = isVis ? "1" : "0.3";
            let textDecor = isVis ? "none" : "line-through";
            let rowOp = isVis ? "1" : "0.6";

            globalHtml += `<div style="display:flex; align-items:center; gap: 5px; margin-bottom: 5px; opacity: ${rowOp};">
                <button style="background:#e74c3c; border:none; border-radius: 3px; cursor:pointer; font-size:0.7em; color: white; padding:2px 5px; margin-right: 5px;" onclick="deleteRank('${manual}', ${i})" title="Delete Stop">🗑️</button>
                <button style="background:transparent; border:none; cursor:pointer; font-size:1em; opacity:${eyeOp}; padding:0;" onclick="toggleRankVisibility('${manual}', ${i})" title="Toggle Visibility">👁️</button>
               <input type="number"
class="mapping-input"
style="width: 40px; padding: 2px;"
value="${s.val}"
onchange="updateMapping('${manual}', ${i}, 'val', this.value)"
title="MIDI CC">

<input type="text"
style="background:transparent; border:none; border-bottom:1px dashed var(--border-color); color:var(--text-color); font-size:0.8em; outline:none; text-decoration:${textDecor}; width: 120px;"
value="${s.name}"
onchange="updateMapping('${manual}', ${i}, 'name', this.value)">

${manual === ACCORDION_KEY ? accordionProgramInputs(manual, i, s) : `<select
class="mapping-input"
style="width: 180px;"
onchange="updateMapping('${manual}', ${i}, 'instrument', this.value)"

>

${SOUNDFONT_PROGRAMS.map((n, p) => `<option value="${p}" ${s.instrument == p ? 'selected' : ''}>${n}</option>`).join('')}

</select>`}

<input
type="number"
step="0.1"
min="0"
max="3"
class="mapping-input"
style="width: 60px;"
value="${s.volume || 1}"
onchange="updateMapping('${manual}', ${i}, 'volume', this.value)"
title="Volume"
>

<input
type="number"
class="mapping-input"
style="width: 60px;"
value="${s.octave || 0}"
onchange="updateMapping('${manual}', ${i}, 'octave', this.value)"
title="Octave"
>
            </div>`;
        });
        
        globalHtml += `<button class="nudge-btn" style="width:100%; margin-top:5px; font-size:0.8em; padding: 5px; background: rgba(52, 152, 219, 0.1); border: 1px dashed ${color}; color: ${color};" onclick="addRank('${manual}')">➕ Add Stop</button>`;
        globalHtml += `</div>`;
    }
    
    globalHtml += `<div style="border-left: 3px solid #8e44ad; padding-left: 8px; background: var(--manual-bg); border-radius: 4px; padding-right:8px; padding-bottom:10px;">
    <h4 style="margin: 5px 0; color: #8e44ad; font-size: 0.85em;">Expression & Percussion</h4>

    <div style="display:flex; align-items:center; gap:5px; margin-bottom:3px;">
        <input
            type="number"
            class="mapping-input"
            style="width:40px; padding:2px;"
            value="${swellCC}"
            onchange="updateExpMapping('swell', this.value)"
        >
        <span style="font-size:0.8em;">Swell</span>
    </div>

    <div style="display:flex; align-items:center; gap:5px; margin-bottom:3px;">
        <input
            type="number"
            class="mapping-input"
            style="width:40px; padding:2px;"
            value="${percCC}"
            onchange="updateExpMapping('perc', this.value)"
        >
        <span style="font-size:0.8em;">Percussion</span>
    </div>
</div></div></div>`;
    
    container.innerHTML += globalHtml;

    let piston = pistons[editingPistonIndex];
    
    let pistonHtml = `<div class="panel"><h3>Piston Configuration</h3>
        <div style="display: flex; gap: 5px; margin-bottom: 15px; flex-wrap: wrap; border-bottom: 1px solid var(--border-color); padding-bottom: 10px;">`;
    
    pistons.forEach((p, i) => {
        let activeClass = i === editingPistonIndex ? "background: #f39c12; color: white; border-color: #f39c12;" : "";
        pistonHtml += `<button class="nudge-btn" style="${activeClass}" onclick="switchPistonTab(${i})">${p.name}</button>`;
    });
    
    pistonHtml += `</div>
        <div style="display: flex; align-items: center; gap: 15px; margin-bottom: 15px; background: var(--stop-row-bg); padding: 10px; border-radius: 5px; border: 1px solid var(--border-color);">
            <input type="text" class="mapping-input" style="width: 250px; text-align: left; font-size: 1em;" value="${piston.name}" onchange="updatePistonName(${editingPistonIndex}, this.value)" title="Rename Piston">
        </div>
        
        <div style="display: flex; flex-wrap: wrap; gap: 8px;">`;

    for (const [manual, stops] of Object.entries(organStructure)) {
        stops.forEach(s => {
            if (s.visible === false || s.fixed) return;
            let state = piston.activeStops.includes(s.val) ? 1 : (piston.offStops.includes(s.val) ? -1 : 0);
            pistonHtml += buildTriStateBox(s.name, s.val, state, 'stop');
        });
    }
    
    pistonHtml += buildTriStateBox("Swell Shutters", swellCC, piston.swellState, 'swell');

    pistonHtml += `</div></div>`;
    container.innerHTML += pistonHtml;

    container.innerHTML += `<div style="margin-top: 25px; text-align: center; border-top: 1px solid var(--border-color); padding-top: 25px;">
        <button class="nudge-btn" style="background: #c0392b; color: white; padding: 12px 24px; font-size: 1.1em; font-weight: bold; border: none; border-radius: 5px;" onclick="resetToDefaults()">⚠️ Reset to Default Wurlitzer 153 Settings</button>
        <p style="color: #7f8c8d; font-size: 0.85em; margin-top: 10px;">This will safely restore all original ranks, CC values, and piston configurations.</p>
    </div>`;
}

function buildTriStateBox(name, val, state, type = 'stop') {
    let offOp = state === -1 ? '1' : '0.3';
    let neutOp = state === 0 ? '1' : '0.3';
    let onOp = state === 1 ? '1' : '0.3';

    return `<div style="background: var(--stop-row-bg); padding: 8px; border: 1px solid var(--border-color); border-radius: 5px; display: flex; flex-direction: column; gap: 6px; min-width: 140px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
        <div style="font-size: 0.85em; font-weight: bold; text-align: center; color: var(--text-color);">${name}</div>
        <div style="display: flex; gap: 4px;">
            <button style="flex:1; border:none; border-radius:3px; color:white; font-weight:bold; cursor:pointer; padding:6px 0; background:#e74c3c; opacity:${offOp}; transition:0.2s;" onclick="setTriState(${val}, -1, '${type}')">✖</button>
            <button style="flex:1; border:none; border-radius:3px; color:white; font-weight:bold; cursor:pointer; padding:6px 0; background:#95a5a6; opacity:${neutOp}; transition:0.2s;" onclick="setTriState(${val}, 0, '${type}')">/</button>
            <button style="flex:1; border:none; border-radius:3px; color:white; font-weight:bold; cursor:pointer; padding:6px 0; background:#2ecc71; opacity:${onOp}; transition:0.2s;" onclick="setTriState(${val}, 1, '${type}')">✔</button>
        </div>
    </div>`;
}

window.toggleRankVisibility = function(manualKey, index) {
    let stop = organStructure[manualKey][index];
    stop.visible = stop.visible === false ? true : false;
    buildSettingsUI();
    buildEditorUI();
};

window.switchPistonTab = function(index) {
    editingPistonIndex = index;
    buildSettingsUI();
};

window.updatePistonName = function(index, newName) {
    pistons[index].name = newName;
    buildSettingsUI();
    buildEditorUI();
};

window.setTriState = function(val, targetState, type) {
    let p = pistons[editingPistonIndex];
    if (type === 'swell') { p.swellState = targetState; } 
    else {
        p.activeStops = p.activeStops.filter(v => v !== val);
        p.offStops = p.offStops.filter(v => v !== val);
        if (targetState === 1) {
            p.activeStops.push(val);

            // A piston can only switch ONE accordion register on.
            if (getAccordionStops().some(s => s.val === val)) {
                getAccordionStops().forEach(other => {
                    if (other.val === val) return;
                    if (p.activeStops.includes(other.val)) {
                        p.activeStops = p.activeStops.filter(v => v !== other.val);
                        if (!p.offStops.includes(other.val)) p.offStops.push(other.val);
                    }
                });
            }
        }
        else if (targetState === -1) p.offStops.push(val);
    }
    buildSettingsUI(); 
};

window.updateMapping = function(manual, index, field, value) {

    if (field === 'val') {
        organStructure[manual][index][field] = parseInt(value);
    }

    else if (field === 'instrument' ||
             field === 'melodyInstrument' ||
             field === 'counterInstrument' ||
             field === 'counterVal') {
        organStructure[manual][index][field] = parseInt(value);
    }

    else if (field === 'octave') {
        organStructure[manual][index][field] = parseInt(value);
    }

    else if (field === 'volume') {
        organStructure[manual][index][field] = parseFloat(value);
    }

    else {
        // A renamed stop stays in its register.
        const oldName = organStructure[manual][index].name;
        Object.values(COUPLED_REGISTERS).forEach(names => {
            if (field === 'name' && names.includes(oldName)) names[names.indexOf(oldName)] = value;
        });
        organStructure[manual][index][field] = value;
    }

    buildSettingsUI();
    buildEditorUI();

    if(currentMidi) {
        syncSwitchesToTimeline(
            document.getElementById('tick-slider').value
        );

        renderLog();
    }
};

function updateTremulantVisuals() {
    const tremulantSwitch = document.getElementById('tremulant-switch');

    if (tremulantSwitch) {
        tremulantSwitch.checked = tremulantActive;

        const tremSlider =
            tremulantSwitch.parentElement.querySelector('.slider-switch');

        if (tremSlider) {
            tremSlider.style.backgroundColor =
                tremulantActive ? '#2ecc71' : '#e74c3c';
        }
    }

    document.querySelectorAll('.stop-row[data-tremulant-stop="true"]').forEach(row => {
        const checkbox = row.querySelector('input[type="checkbox"]');
        const slider = row.querySelector('.slider-switch');

        if (!checkbox || !slider) return;

        // These stops are visually lighter ONLY when Tremulant is active.
        row.style.backgroundColor = tremulantActive
            ? 'rgba(255, 255, 255, 0.10)'
            : '';

        // The switch itself must still show its actual ON/OFF state.
       slider.style.backgroundColor =
    checkbox.checked ? '#2ecc71' : '#e74c3c';
    });
}

function getCoupledRegisterForStop(stopName) {
    if (!applyCoupledRegisters) return null;

    for (const [registerName, stops] of Object.entries(COUPLED_REGISTERS)) {
        if (stops.includes(stopName)) {
            return registerName;
        }
    }

    return null;
}

function getCoupledStops(registerName) {
    return COUPLED_REGISTERS[registerName] || [];
}

function getStopByName(stopName) {
    for (const stops of Object.values(organStructure)) {
        const stop = stops.find(s => s.name === stopName);
        if (stop) return stop;
    }

    return null;
}

function getCoupledRegisterState(registerName) {
    const stops = getCoupledStops(registerName);

    if (!stops.length) return false;

    const firstStop = getStopByName(stops[0]);

    if (!firstStop) return false;

    const checkbox = document.getElementById(`stop-${firstStop.val}`);

    return checkbox ? checkbox.checked : false;
}

function setCoupledRegisterState(registerName, isChecked) {
    if (!applyCoupledRegisters) return;

    const stopNames = getCoupledStops(registerName);

    stopNames.forEach(stopName => {
        const stop = getStopByName(stopName);

        if (!stop) return;

        const checkbox = document.getElementById(`stop-${stop.val}`);

        if (checkbox) {
            checkbox.checked = isChecked;
        }
    });
}

window.toggleCoupledRegister = function(registerName, isChecked) {
    if (!applyCoupledRegisters) return;

    const stopNames = getCoupledStops(registerName);

    stopNames.forEach(stopName => {
        const stop = getStopByName(stopName);

        if (!stop) return;

        // Update the physical stop checkbox.
        const checkbox =
            document.getElementById(`stop-${stop.val}`);

        if (checkbox) {
            checkbox.checked = isChecked;
        }

        // Find the manual this stop belongs to.
        const manual =
            Object.keys(organStructure).find(
                manual =>
                    organStructure[manual].some(
                        s => s.val === stop.val
                    )
            );

        if (!manual) return;

        const shortManual = manual.split(' ')[0];

        // Write the actual MIDI registration event.
        handleStopToggle(
            stop.val,
            stop.name,
            shortManual,
            isChecked
        );
    });

    // Hole 1 works the swell shutters too.
    if (registerName === SWELL_REGISTER) {
        document.getElementById('swell-switch').checked = isChecked;
        handleSwellToggle(isChecked);
    }

    updateCoupledRegisterVisuals();
    renderLog();
    draw();
};

function updateCoupledRegisterVisuals() {
    if (!applyCoupledRegisters) return;

    Object.keys(COUPLED_REGISTERS).forEach(registerName => {
        const stops = getCoupledStops(registerName);

        const firstStop = getStopByName(stops[0]);

        if (!firstStop) return;

        const checkbox = document.getElementById(
            `stop-${firstStop.val}`
        );

        const registerSwitch = document.getElementById(
            `coupled-register-${registerName}`
        );

        if (registerSwitch) {
            registerSwitch.checked = checkbox ? checkbox.checked : false;
        }

        stops.forEach(stopName => {
            const stop = getStopByName(stopName);

            if (!stop) return;

            const stopCheckbox =
                document.getElementById(`stop-${stop.val}`);

            if (!stopCheckbox) return;

            stopCheckbox.disabled = true;

            const row = stopCheckbox.closest('.stop-row');

            if (row) {
                row.style.opacity = "0.45";
            }
        });
    });
}

function buildEditorUI() {
    document.getElementById('col-countermelody').innerHTML = '';
    document.getElementById('col-accomp-trumpet').innerHTML = '';
    document.getElementById('col-bass-exp').innerHTML = '';
    document.getElementById('col-pistons').innerHTML = '';

    const tremulantStops = [
        "Tibia",
        "Bourdon",
        "Flute",
        "Undamaris",
        "Flageolet",
        "Piccolo"
    ];

    for (const [manual, stops] of Object.entries(organStructure)) {
        let shortMan = manual.split(' ')[0];
        let color = groupColors[shortMan] || "#3498db";

        if (stops.every(s => s.visible === false)) continue;

        const groupDiv = document.createElement('div');
        groupDiv.className = 'manual-group';
        groupDiv.style.borderLeftColor = color;

        groupDiv.innerHTML = `
            <h4 style="color: ${color};">
                ${shortMan}
                <span class="midi-val"
                      style="color: var(--text-color); font-weight: normal; font-size: 0.8em;">
                    ${manual.replace(shortMan, '').trim()}
                </span>
            </h4>
            <div class="stop-grid"></div>
        `;

        const grid = groupDiv.querySelector('.stop-grid');

        stops.forEach(s => {
            if (s.visible === false) return;

            const isTremulantStop =
                shortMan === "Countermelody" &&
                tremulantStops.includes(s.name);

            const row = document.createElement('div');

            row.className = 'stop-row';

            if (s.fixed) {
                row.style.opacity = "0.45";
                row.title = "Always on: a real 153 has no stop for this rank";
            }

if (isTremulantStop) {
    row.dataset.tremulantStop = "true";
}

            const coupledRegister = getCoupledRegisterForStop(s.name);

row.innerHTML = `
    <span class="stop-name">
        ${s.name}
        <span class="midi-val"
              style="color: #7f8c8d; font-weight: normal;">
            (${s.val})
        </span>
    </span>

    <label class="switch">
        <input
            type="checkbox"
            id="stop-${s.val}"
            ${s.fixed ? 'checked' : ''}
            ${s.fixed || (coupledRegister && applyCoupledRegisters) ? 'disabled' : ''}
            onchange="handleStopToggle(
                ${s.val},
                '${s.name}',
                '${shortMan}',
                this.checked
            )"
        >

        <span class="slider-switch"></span>
    </label>
`;

            grid.appendChild(row);
        });

        // Accordion: choose where the register plays (written as real stops).
        if (shortMan === "Accordion") {
            const modeRow = document.createElement('div');
            modeRow.className = 'stop-row';
            modeRow.innerHTML = `
                <span class="stop-name">Plays in</span>
                <select id="accordion-division" class="mapping-input"
                        style="width: 200px; cursor: pointer;"
                        onchange="handleAccordionDivisionChange(this.value)">
                    <option value="both" ${accordionDivisionMode === 'both' ? 'selected' : ''}>Melody + Countermelody</option>
                    <option value="melody" ${accordionDivisionMode === 'melody' ? 'selected' : ''}>Melody (Swell) only</option>
                    <option value="counter" ${accordionDivisionMode === 'counter' ? 'selected' : ''}>Countermelody (Great) only</option>
                </select>
            `;
            groupDiv.appendChild(modeRow);
        }

        if (shortMan === "Countermelody") {
            document.getElementById('col-countermelody').appendChild(groupDiv);
        }
        else if (
            shortMan === "Accompaniment" ||
            shortMan === "Melody" ||
            shortMan === "Accordion"
        ) {
            document.getElementById('col-accomp-trumpet').appendChild(groupDiv);
        }
        else if (shortMan === "Bass" || shortMan === "Trombone") {
            document.getElementById('col-bass-exp').appendChild(groupDiv);
        }
    }

    // ==========================================
// COUPLED REGISTERS
// ==========================================

if (applyCoupledRegisters) {

    const registerDiv = document.createElement('div');

    registerDiv.className = 'manual-group';
    registerDiv.style.borderLeftColor = '#f39c12';

    let registerHtml = `
        <h4 style="color:#f39c12;">
            REGISTERS
        </h4>

        <div class="stop-grid">
    `;

    Object.keys(COUPLED_REGISTERS).forEach(registerName => {

        const stops = getCoupledStops(registerName);
        const firstStop = getStopByName(stops[0]);

        if (!firstStop) return;

        const currentCheckbox =
            document.getElementById(`stop-${firstStop.val}`);

        const checked =
            currentCheckbox ? currentCheckbox.checked : false;

        registerHtml += `
            <div class="stop-row">

                <span class="stop-name">
                    ${registerName}
                    <span class="midi-val"
                          style="color: #7f8c8d; font-weight: normal;">
                        (Hole ${REGISTER_HOLES[registerName]})
                    </span>
                </span>

                <label class="switch">

                    <input
                        type="checkbox"
                        id="coupled-register-${registerName}"
                        ${checked ? 'checked' : ''}
                        onchange="toggleCoupledRegister(
                            '${registerName}',
                            this.checked
                        )"
                    >

                    <span class="slider-switch"></span>

                </label>

            </div>
        `;
    });

    registerHtml += `
        </div>
    `;

    registerDiv.innerHTML = registerHtml;

    document
        .getElementById('col-countermelody')
        .prepend(registerDiv);
}
    
    // ==========================================
    // EXPRESSION & PERCUSSION
    // ==========================================

    const expDiv = document.createElement('div');
    expDiv.className = 'manual-group';
    expDiv.style.borderLeftColor = "#8e44ad";

    expDiv.innerHTML = `
        <h4 style="color: #8e44ad;">
            Expression & Percussion
        </h4>

        <div class="stop-grid">

            <!-- SWELL -->
            <div class="stop-row" style="opacity: ${applyCoupledRegisters ? '0.45' : '1'};">
                <span
                    class="stop-name"
                    style="color: #8e44ad;"
                >
                    Swell Shutters

                    <span
                        class="midi-val"
                        style="color: #7f8c8d; font-weight: normal;"
                    >
                        (CC ${swellCC})
                    </span>
                </span>

                <label class="switch">
                    <input
                        type="checkbox"
                        id="swell-switch"
                        ${applyCoupledRegisters ? 'disabled' : ''}
                        onchange="handleSwellToggle(this.checked)"
                    >
                    <span class="slider-switch swell-bg"></span>
                </label>
            </div>


            <!-- PERCUSSION -->
            <div class="stop-row" style="opacity: 0.45;" title="Always on: a real 153 has no stop for the drums">
                <span class="stop-name">
                    Percussion Master

                    <span
                        class="midi-val"
                        style="color: #7f8c8d; font-weight: normal;"
                    >
                        (CC ${percCC})
                    </span>
                </span>

                <label class="switch">
                    <input
                        type="checkbox"
                        id="stop-${percCC}"
                        checked disabled
                        onchange="handleStopToggle(
                            ${percCC},
                            'Percussion Master',
                            'Perc',
                            this.checked
                        )"
                    >
                    <span class="slider-switch percussion-bg"></span>
                </label>
            </div>


        </div>
    `;

    document.getElementById('col-bass-exp').appendChild(expDiv);
    
    // ==========================================
    // SAVED PISTONS
    // ==========================================

    let pistonsHtml = `
        <div
            class="manual-group"
            style="border-left-color: #f39c12; flex: 1;"
        >
            <h4 style="color: #f39c12;">
                Saved Pistons
            </h4>

            <div
                class="stop-grid"
                style="gap: 5px;"
            >
    `;

    pistons.forEach((p, i) => {
        let extraStyle =
            i === pistons.length - 1
                ? "margin-top: 15px; border-color: #e74c3c; color: #e74c3c;"
                : "";

        pistonsHtml += `
            <button
                class="nudge-btn"
                style="
                    width: 100%;
                    text-align: left;
                    padding: 10px;
                    font-size: 1em;
                    ${extraStyle}
                "
                onclick="applyRegistrationState(${i})"
            >
                ${p.name}
            </button>
        `;
    });

    pistonsHtml += `
            </div>
        </div>
    `;

    document.getElementById('col-pistons').innerHTML = pistonsHtml;
    updateCoupledRegisterVisuals();

    // Apply the current Tremulant appearance
    updateTremulantVisuals();
}

// ==========================================
// 3. IMPORT INTERCEPTOR & ROUTING ENGINE
// ==========================================
function getUnknownStops(track) {
    if (!track) return [];
    let knownVals = Object.values(organStructure).flat().map(s => s.val).concat([percCC])
        .concat(getAccordionStops().map(s => s.counterVal).filter(v => v !== undefined));
    let foundVals = new Set();
    [80, 81].forEach(cc => {
        if (track.controlChanges[cc]) {
            track.controlChanges[cc].forEach(e => {
                let val = Math.round(e.value * 127);
                if (!knownVals.includes(val)) foundVals.add(val);
            });
        }
    });
    return Array.from(foundVals);
}

function createImportModal() {
    if(document.getElementById('import-modal')) return;
    const modal = document.createElement('div');
    modal.id = 'import-modal';
    modal.style.cssText = "display:none; position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.8); z-index:9999; justify-content:center; align-items:center; backdrop-filter: blur(3px);";
    modal.innerHTML = `
        <div style="background:var(--manual-bg, #222); padding:25px; border-radius:8px; max-width:400px; text-align:center; border: 1px solid var(--border-color, #444); box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
            <h3 style="margin-top:0; color:#f39c12; font-size:1.4em;">Organ Data Detected</h3>
            <p style="font-size:0.95em; color:var(--text-color, #eee); margin-bottom:20px; line-height:1.4;">This MIDI file already contains Wurlitzer 153 registration data. How would you like to proceed?</p>
            <div style="display:flex; flex-direction:column; gap:12px;">
                <button class="nudge-btn" style="background:#3498db; color:white; border:none; padding:12px; font-size:1em;" onclick="handleImportChoice('modify')">Modify Existing Mappings</button>
                <button class="nudge-btn" style="background:#e74c3c; color:white; border:none; padding:12px; font-size:1em;" onclick="handleImportChoice('clear')">Start Over (Clear Mappings)</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
}

window.toggleRemapRow = function(val) {
    let act = document.getElementById(`action-${val}`).value;
    document.getElementById(`target-${val}`).style.display = act === 'replace' ? 'block' : 'none';
    document.getElementById(`name-${val}`).style.display = act === 'add' ? 'block' : 'none';
    document.getElementById(`manual-${val}`).style.display = act === 'add' ? 'block' : 'none';
};

function showRemapModal(unknowns) {
    if(!document.getElementById('remap-modal')) {
        const modal = document.createElement('div');
        modal.id = 'remap-modal';
        modal.style.cssText = "display:none; position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.8); z-index:9999; justify-content:center; align-items:center; backdrop-filter: blur(3px);";
        document.body.appendChild(modal);
    }
    const modal = document.getElementById('remap-modal');
    
    let manualOptions = Object.keys(organStructure).map(k => `<option value="${k}">${k.split(' ')[0]}</option>`).join('');
    
    let stopOptions = '';
    for (const [man, stops] of Object.entries(organStructure)) {
        let shortMan = man.split(' ')[0];
        stops.forEach(s => {
            stopOptions += `<option value="${s.val}">${s.name} (${shortMan})</option>`;
        });
    }

    let html = `<div style="background:var(--manual-bg, #222); padding:25px; border-radius:8px; max-width:650px; width: 100%; text-align:left; border: 1px solid var(--border-color, #444); box-shadow: 0 10px 30px rgba(0,0,0,0.5); max-height: 85vh; overflow-y: auto;">
        <h3 style="margin-top:0; color:#e74c3c; font-size:1.4em; text-align:center;">Unknown Stops Detected</h3>
        <p style="font-size:0.95em; color:var(--text-color, #eee); margin-bottom:20px; line-height:1.4; text-align:center;">Choose how you want to handle these unrecognized CC signals.</p>
        <div id="remap-list" style="display:flex; flex-direction:column; gap:10px; margin-bottom: 25px;">`;

    unknowns.forEach(val => {
        html += `<div style="display:flex; gap: 8px; align-items:center; background: var(--stop-row-bg); padding: 12px; border-radius: 5px; border: 1px solid var(--border-color); flex-wrap: wrap;">
            <span style="font-weight:bold; color:#f1c40f; width: 60px; font-size: 1.1em;">CC ${val}</span>
            
            <select id="action-${val}" class="mapping-input" style="flex: 1; min-width: 130px; cursor:pointer;" onchange="toggleRemapRow(${val})">
                <option value="ignore" selected>Ignore (Keep in File)</option>
                <option value="replace">Replace Existing Stop</option>
                <option value="add">Add as New Stop</option>
                <option value="delete">Delete from MIDI</option>
            </select>

            <select id="target-${val}" class="mapping-input" style="flex: 2; display:none; cursor:pointer;">
                ${stopOptions}
            </select>

            <input type="text" id="name-${val}" class="mapping-input" placeholder="New Stop Name" style="flex: 1.5; display:none;">
            <select id="manual-${val}" class="mapping-input" style="flex: 1; display:none; cursor:pointer;">
                ${manualOptions}
            </select>
        </div>`;
    });

    html += `</div>
        <div style="display:flex; justify-content:center; gap: 10px; flex-wrap: wrap;">
            <button class="nudge-btn" style="background:#95a5a6; color:white; border:none; padding:10px 15px; font-size:0.9em;" onclick="ignoreAllRemap()">Ignore All</button>
            <button class="nudge-btn" style="background:#c0392b; color:white; border:none; padding:10px 15px; font-size:0.9em;" onclick="deleteAllRemap([${unknowns.join(',')}])">Delete All Unknowns</button>
            <button class="nudge-btn" style="background:#2ecc71; color:white; border:none; padding:10px 20px; font-size:1em; font-weight:bold;" onclick="processRemap([${unknowns.join(',')}])">Process Mappings</button>
        </div>
    </div>`;
    modal.innerHTML = html;
    modal.style.display = 'flex';
}

// Not in window.onload: in the single-file version that has already happened by now.
createImportModal();

document.getElementById('midi-upload').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    fileName = file.name.replace(/\.midi?$/i, ""); const arrayBuffer = await file.arrayBuffer();
    currentMidi = new Midi(arrayBuffer);
    readParts(arrayBuffer);
    ppq = currentMidi.header.ppq || 384;

    // Start initializing the audio engine as soon as the MIDI is loaded.
    initAudio();
    
    let systemTrack = getSystemTrack();
    
    if (systemTrack) {
        document.getElementById('import-modal').style.display = 'flex';
    } else {
        buildRoutingUI(); 
    }
});

window.handleImportChoice = function(choice) {
    document.getElementById('import-modal').style.display = 'none';
    let sysTrack = getSystemTrack();

    if (choice === 'clear') {
        if (sysTrack) {
            [swellCC, 80, 81].forEach(cc => delete sysTrack.controlChanges[cc]);
            if (!sysTrack.notes.length) currentMidi.tracks = currentMidi.tracks.filter(t => t !== sysTrack);
        }
        buildRoutingUI();
    } else {
        let unknowns = getUnknownStops(sysTrack);
        if (unknowns.length > 0) {
            showRemapModal(unknowns);
        } else {
            buildRoutingUI();
        }
    }
};

window.processRemap = function(unknowns) {
    let sysTrack = getSystemTrack();
    let oldToNewCCs = {};

    unknowns.forEach(val => {
        let act = document.getElementById(`action-${val}`).value;

        if (act === 'ignore') {
            return; 
        } 
        else if (act === 'delete') {
            if (sysTrack) {
                [80, 81].forEach(cc => {
                    if(sysTrack.controlChanges[cc]) {
                        sysTrack.controlChanges[cc] = sysTrack.controlChanges[cc].filter(e => Math.round(e.value * 127) !== val);
                    }
                });
            }
        } 
        else if (act === 'replace') {
            let oldCC = parseInt(document.getElementById(`target-${val}`).value);
            let existingStop = null;
            for (const [man, stops] of Object.entries(organStructure)) {
                let found = stops.find(s => s.val === oldCC);
                if (found) { existingStop = found; break; }
            }
            if (existingStop) {
                existingStop.val = val;
                oldToNewCCs[oldCC] = val; 
            }
        } 
        else if (act === 'add') {
            let name = document.getElementById(`name-${val}`).value.trim() || `Recovered CC ${val}`;
            let manualKey = document.getElementById(`manual-${val}`).value;
            organStructure[manualKey].push({ val: val, name: name, visible: true });
        }
    });

    updateGlobalStopList();

    pistons.forEach(p => {
        for (let oldCC in oldToNewCCs) {
            let oldInt = parseInt(oldCC);
            let newInt = oldToNewCCs[oldCC];

            if (p.activeStops.includes(oldInt)) {
                p.activeStops = p.activeStops.filter(c => c !== oldInt);
                p.activeStops.push(newInt);
            }
            if (p.offStops.includes(oldInt)) {
                p.offStops = p.offStops.filter(c => c !== oldInt);
                p.offStops.push(newInt);
            }
        }
    });

    document.getElementById('remap-modal').style.display = 'none';
    buildSettingsUI();
    buildEditorUI();
    buildRoutingUI();
};

window.ignoreAllRemap = function() {
    document.getElementById('remap-modal').style.display = 'none';
    buildRoutingUI();
};

window.deleteAllRemap = function(unknowns) {
    let sysTrack = getSystemTrack();
    if (sysTrack) {
        unknowns.forEach(val => {
            [80, 81].forEach(cc => {
                if(sysTrack.controlChanges[cc]) {
                    sysTrack.controlChanges[cc] = sysTrack.controlChanges[cc].filter(e => Math.round(e.value * 127) !== val);
                }
            });
        });
    }
    document.getElementById('remap-modal').style.display = 'none';
    buildRoutingUI();
};

// ==========================================
// 4. NEW: PRE-EDITOR ROUTING ENGINE
// ==========================================
window.buildRoutingUI = function() {
    let activeChannels = new Set();
    let channelNames = {};
    
    currentMidi.tracks.forEach(t => {
        if (t.notes.length > 0) {
            activeChannels.add(t.channel);
            if (!channelNames[t.channel] && t.name) channelNames[t.channel] = t.name;
        }
    });

    // Some files only show their track names to js/core.js.
    if (importParts) importParts.parts.forEach(p => { if (!channelNames[p.ch] && p.name) channelNames[p.ch] = p.name; });

    let routingHtml = '';
    Array.from(activeChannels).sort((a,b)=>a-b).forEach(ch => {
        let chNameExt = channelNames[ch] ? ` (${channelNames[ch]})` : '';
        let color = channelColors[ch % 16];
        
        let guess = guessDivision(ch);
        let sel = value => value === guess ? 'selected' : '';
        
        routingHtml += `<div style="display:flex; justify-content:space-between; align-items:center; background:var(--stop-row-bg); padding:12px; border-radius:5px; border-left: 5px solid ${color}; border-top: 1px solid var(--border-color); border-bottom: 1px solid var(--border-color); border-right: 1px solid var(--border-color);">
            <span style="font-weight:bold; color: var(--text-color);">Incoming Channel ${ch + 1}${chNameExt}</span>
            <select id="route-ch-${ch}" class="mapping-input" style="width: 250px; cursor: pointer; font-size: 0.95em;">
                <option value="1" ${sel('1')}>Percussion (Out Ch 10 - Rhythm)</option>
                <option value="2" ${sel('2')}>Accompaniment (Out Ch 2)</option>
                <option value="3" ${sel('3')}>Melody (Out Ch 3)</option>
                <option value="4-counter" ${sel('4-counter')}>Countermelody (Out Ch 4)</option>
                <option value="4-bass" ${sel('4-bass')}>Bass (Out Ch 4)</option>
                <option value="5" ${sel('5')}>Trombone (Out Ch 5)</option>
                <option value="ignore" ${sel('ignore')}>🗑️ Ignore / Mute Track</option>
            </select>
        </div>`;
    });

    document.getElementById('routing-list').innerHTML = routingHtml;
    document.getElementById('upload-panel').style.display = 'none';
    document.getElementById('routing-panel').style.display = 'block';
};

// Reads the tracks once more with js/core.js, which knows the names used in the 153 MIDIs.
let importParts = null;
let importRoles = [];

function readParts(arrayBuffer) {
    try {
        importParts = Organ.parseMidi(arrayBuffer);
        importRoles = Organ.guessRoles(importParts);
    } catch (err) {
        importParts = null;
        importRoles = [];
    }
}

// The first choice in the routing list, from the track's name or how high it plays.
function guessDivision(ch) {
    const i = importParts ? importParts.parts.findIndex(p => p.ch === ch && p.notes.length) : -1;
    let role = i < 0 ? "Melody" : importRoles[i];
    if (role.startsWith("rank:")) role = Organ.RANKS.find(r => r.id === role.slice(5)).section;
    return { Drums: "1", Accomp: "2", Counter: "4-counter", Bass: "4-bass", Trombone: "5" }[role] || "3";
}

// Several tracks can play the same division (one track per rank). On the roll they share the
// same holes, so they become one track and doubled notes are dropped.
function mergeDivisions() {
    const divisions = new Map();

    currentMidi.tracks.forEach(t => {
        if (!t.notes.length) return;
        const first = divisions.get(t.name + t.channel);
        if (first) first.notes.push(...t.notes.splice(0));
        else divisions.set(t.name + t.channel, t);
    });

    divisions.forEach(t => {
        const last = {};
        t.notes.sort((a, b) => a.ticks - b.ticks);
        t.notes = t.notes.filter(n => {
            const l = last[n.midi];
            if (l && n.time - l.time < 0.02) {
                l.durationTicks = Math.max(l.durationTicks, n.durationTicks);
                return false;
            }
            last[n.midi] = n;
            return true;
        });
    });

    const keep = [...divisions.values()];
    currentMidi.tracks = currentMidi.tracks.filter(t => keep.includes(t) || t === getSystemTrack());
}

// A MIDI with one track per rank already shows which stops are on, so they are written for you.
function writeStopsFromRanks() {
    if (getSystemTrack() || !importRoles.some(r => r.startsWith("rank:"))) return;
    writeStopSpans(Organ.buildSong(importParts, importRoles, {}).stops);
}

// spans = { hole: [[seconds on, seconds off], ...] }
function writeStopSpans(spans) {
    for (const [registerName, hole] of Object.entries(REGISTER_HOLES)) {
        spans[hole].forEach(([on, off]) => {
            [[on, true], [off, false]].forEach(([seconds, isOn]) => {
                const tick = Math.round(currentMidi.header.secondsToTicks(seconds));
                getCoupledStops(registerName).map(getStopByName).filter(Boolean).forEach(stop => {
                    addRegistrationEvent(isOn ? 81 : 80, stop.val, tick);
                });
                if (registerName === SWELL_REGISTER) addRegistrationEvent(swellCC, isOn ? 127 : 64, tick);
            });
        });
    }
}

window.applyRoutingAndStart = function() {
    let activeChannels = new Set();
    currentMidi.tracks.forEach(t => {
        if (t.notes.length > 0) activeChannels.add(t.channel);
    });

    let channelMap = {};
    Array.from(activeChannels).forEach(ch => {
        let select = document.getElementById(`route-ch-${ch}`);
        if(select) channelMap[ch] = select.value;
    });

    // GENERAL MIDI (GM) DESCRIPTIVE INSTRUMENT MAP
    const targetMap = {
        "1": { ch: 9, name: "Percussion (Rhythm)", gm: 115 }, // 115 = Woodblock / Trap Drums, Ch 9 = MIDI Ch 10 Rhythm
        "2": { ch: 1, name: "Accompaniment", gm: 4 }, // 4 = Electric Piano 1
        "3": { ch: 2, name: "Melody", gm: 40 }, // 40 = Violin
        "4-counter": { ch: 3, name: "Countermelody", gm: 56 }, // 56 = Trumpet
        "4-bass": { ch: 3, name: "Bass", gm: 32 }, // 32 = Acoustic Bass
        "5": { ch: 4, name: "Trombone", gm: 57 } // 57 = Trombone
    };

    let tracksToRemove = [];
    currentMidi.tracks.forEach(t => {
        if (t.notes.length > 0 && channelMap[t.channel] !== undefined) {
            let mapped = channelMap[t.channel];
            if (mapped === 'ignore') {
                tracksToRemove.push(t);
            } else if (targetMap[mapped]) {
                let dest = targetMap[mapped];
                
                // Update Track Logic
                t.channel = dest.ch;
                t.name = dest.name;
                
                // Inject General MIDI descriptives
                if (!t.instrument) t.instrument = {};
                t.instrument.number = dest.gm; 
                t.instrument.name = dest.name;
            }
        }
    });

    currentMidi.tracks = currentMidi.tracks.filter(t => !tracksToRemove.includes(t));
    fillLabel(songTitle());
    mergeDivisions();
    writeStopsFromRanks();
    
    finalizeImport();
};

window.openTab = function(pageId, tabButton) {
    // Hide every tab page
    document.querySelectorAll('.tab-content').forEach(page => {
        page.classList.remove('active');
    });

    // Remove active state from every tab button
    document.querySelectorAll('.tab-btn').forEach(button => {
        button.classList.remove('active');
    });

    // Show the selected page
    const page = document.getElementById(pageId);
    if (page) {
        page.classList.add('active');
    }

    if (pageId === 'page-export') buildRollPage();

    // Highlight the selected tab
    if (tabButton) {
        tabButton.classList.add('active');
    }
};

function finalizeImport() {
    let maxTicks = 0; minMidiNote = 127; maxMidiNote = 0; let activeChannels = new Set(); hiddenChannels.clear();
    currentMidi.tracks.forEach(t => {
        if (t.notes.length > 0) activeChannels.add(t.channel);
        t.notes.forEach(n => { if(n.ticks + n.durationTicks > maxTicks) maxTicks = n.ticks + n.durationTicks; if(n.midi < minMidiNote) minMidiNote = n.midi; if(n.midi > maxMidiNote) maxMidiNote = n.midi; });
    });
    
    const filtersDiv = document.getElementById('channel-filters');
    filtersDiv.innerHTML = '<strong style="display:flex; align-items:center; margin-right:10px; font-size:0.9em;">Tracks:</strong>';
    Array.from(activeChannels).sort((a,b)=>a-b).forEach(ch => {
        const btn = document.createElement('button'); btn.className = 'filter-btn'; btn.style.backgroundColor = channelColors[ch % 16]; btn.innerText = `Ch ${ch + 1}`; 
        btn.onclick = () => { if (hiddenChannels.has(ch)) { hiddenChannels.delete(ch); btn.classList.remove('inactive'); } else { hiddenChannels.add(ch); btn.classList.add('inactive'); } draw(); };
        filtersDiv.appendChild(btn);
    });
    
    const slider = document.getElementById('tick-slider'); slider.max = maxTicks + ppq; slider.value = 0; slider.disabled = false;
    document.getElementById('zoom-slider').disabled = false; 
    
    updateDisplays(0);
document.getElementById('export-btn').style.display = 'block';
document.getElementById('roll-btn').style.display = 'block';

renderLog();
syncSwitchesToTimeline(0);

// Open the Editor first so the canvas has a real size.
openTab('page-editor', document.getElementById('tab-editor'));

// Draw the MIDI immediately after the Editor becomes visible.
requestAnimationFrame(() => {
    draw();
});
}

window.addEventListener('resize', () => { if (currentMidi) draw(); });

document.getElementById('tick-slider').addEventListener('input', (e) => {
    const newTick = parseInt(e.target.value); 
    updateDisplays(newTick);
    syncSwitchesToTimeline(newTick); draw();
    if (isPlaying) { killAllNotes(); startMidiSeconds = currentMidi.header.ticksToSeconds(newTick); startTimeMs = performance.now(); }
});

document.getElementById('zoom-slider').addEventListener('input', (e) => { document.getElementById('zoom-level').innerText = e.target.value + 'x'; draw(); });

function nudge(amount) {
    const slider = document.getElementById('tick-slider'); if (slider.disabled) return;
    let newVal = Math.max(0, Math.min(parseInt(slider.max), parseInt(slider.value) + amount));
    slider.value = newVal; 
    updateDisplays(newVal);
    syncSwitchesToTimeline(newVal); draw();
    if (isPlaying) { killAllNotes(); startMidiSeconds = currentMidi.header.ticksToSeconds(newVal); startTimeMs = performance.now(); }
}

window.handleSwellToggle = function(isChecked) {
    if (isUpdatingSwitches) return;

    if (isChecked) {
        addEvent(swellCC, 127, 'Swell OPEN', 'Exp');
    } else {
        addEvent(swellCC, 64, 'Swell CLOSED', 'Exp');
    }
};

window.handleTremulantToggle = function(isChecked) {
    if (isUpdatingSwitches) return;
    if (!currentMidi) {
        tremulantActive = isChecked;
        return;
    }

    const baseTick = parseInt(
        document.getElementById('tick-slider').value
    );

    const track = getOrCreateSystemTrack();

    // Only Countermelody stops can be Tremulanted.
    const counterStops = organStructure["Countermelody (Ch 4)"] || [];

    // The six stops that have Tremulant counterparts.
    const tremStops = counterStops.filter(
        stop =>
            stop.tremulantInstrument !== undefined &&
            stop.tremulantInstrument !== null
    );

    let offset = 0;

    tremStops.forEach(stop => {
        const normalVal = stop.val;
        const tremVal = stop.tremulantInstrument;

        const normalCheckbox =
            document.getElementById(`stop-${normalVal}`);

        const normalIsOn =
            normalCheckbox && normalCheckbox.checked;

        if (isChecked) {
            // -------------------------------
            // TREMULANT ON
            // -------------------------------
            //
            // Normal stop ON
            //      ↓
            // Trem stop ON
            // Normal stop OFF
            //
            // Example:
            // TrFlute ON
            // Flute OFF

            if (normalIsOn) {
                addRegistrationEvent(
                    81,
                    tremVal,
                    baseTick + offset
                );
                offset++;

                addRegistrationEvent(
                    80,
                    normalVal,
                    baseTick + offset
                );
                offset++;
            }

        } else {
            // -------------------------------
            // TREMULANT OFF
            // -------------------------------
            //
            // Trem stop ON
            //      ↓
            // Trem stop OFF
            // Normal stop ON
            //
            // Example:
            // TrFlute OFF
            // Flute ON

            const tremIsOn = getStopStateAtTick(
                track,
                tremVal,
                baseTick
            );

            if (tremIsOn) {
                addRegistrationEvent(
                    80,
                    tremVal,
                    baseTick + offset
                );
                offset++;

                addRegistrationEvent(
                    81,
                    normalVal,
                    baseTick + offset
                );
                offset++;
            }
        }
    });

    tremulantActive = isChecked;

// Update the visual state immediately.
updateTremulantVisuals();

// Only reconstruct from the MIDI when there are actual
// Tremulant registration events at/before this tick.
// If there are none, preserve the manual Tremulant state.
syncSwitchesToTimeline(baseTick, isChecked);

renderLog();
draw();

    if (isPlaying) {
        killAllNotes();
        startMidiSeconds =
            currentMidi.header.ticksToSeconds(baseTick);
        startTimeMs = performance.now();
    }
};

function addRegistrationEvent(cc, val, tick) {
    if (!currentMidi) return;

    const track = getOrCreateSystemTrack();

    if (!track.controlChanges[cc]) {
        track.controlChanges[cc] = [];
    }

    track.controlChanges[cc].push({
        ticks: tick,
        number: cc,
        value: val / 127,
        time: currentMidi.header.ticksToSeconds(tick)
    });

    track.controlChanges[cc].sort(
        (a, b) => a.ticks - b.ticks
    );
}


function getStopStateAtTick(track, val, tick) {
    if (!track) return false;

    let state = false;
    let events = [];

    [80, 81].forEach(cc => {
        if (!track.controlChanges[cc]) return;

        track.controlChanges[cc].forEach(e => {
            if (
                e.ticks <= tick &&
                Math.round(e.value * 127) === val
            ) {
                events.push({
                    cc: cc,
                    ticks: e.ticks
                });
            }
        });
    });

    // Process the events in the exact order they occur.
    events.sort((a, b) => a.ticks - b.ticks);

    events.forEach(e => {
        state = e.cc === 81;
    });

    return state;
}


// Writes ONE accordion stop event, but only if the stop is not already in that state.
function setAccordionStop(track, val, label, on, tick) {
    if (val === undefined || val === null) return;
    if (getStopStateAtTick(track, val, tick) === on) return;
    addEvent(on ? 81 : 80, val, `${label} ${on ? "ON" : "OFF"}`, "Accordion");
}

// Writes both real stops of a register: Swell (melody) and Great (countermelody).
function writeAccordionRegister(track, reg, swellOn, greatOn, tick) {
    setAccordionStop(track, reg.val,        `${reg.name} (melody)`,        swellOn, tick);
    setAccordionStop(track, reg.counterVal, `${reg.name} (countermelody)`, greatOn,  tick);
}

// Accordion registers behave like radio buttons. Switching one on writes OFF
// events for every stop of any other accordion register that is on, then turns
// on this register's stops for the "Plays in" choice. The MIDI file itself never
// has two accordion registers on at once.
function handleAccordionToggle(val, name, isChecked) {
    const registers = getAccordionStops();
    const reg = registers.find(s => s.val === val);
    if (!reg) return;

    if (isChecked) {
        // Update the switches on screen straight away.
        registers.forEach(other => {
            if (other === reg) return;
            const cb = document.getElementById(`stop-${other.val}`);
            if (cb) cb.checked = false;
        });
    }

    if (!currentMidi) return;

    const baseTick = parseInt(document.getElementById('tick-slider').value);
    const track = getOrCreateSystemTrack();

    if (isChecked) {
        registers.forEach(other => {
            if (other === reg) return;
            writeAccordionRegister(track, other, false, false, baseTick);
        });
        writeAccordionRegister(track, reg,
            accordionDivisionMode !== "counter",
            accordionDivisionMode !== "melody",
            baseTick);
    } else {
        writeAccordionRegister(track, reg, false, false, baseTick);
    }

    draw();
}

// "Plays in" selector: both / melody only / countermelody only.
window.handleAccordionDivisionChange = function(mode) {
    accordionDivisionMode = mode;

    if (!currentMidi) return;

    const track = getSystemTrack();
    if (!track) return;

    const baseTick = parseInt(document.getElementById('tick-slider').value);

    const reg = getAccordionStops().find(s =>
        getStopStateAtTick(track, s.val, baseTick) ||
        getStopStateAtTick(track, s.counterVal, baseTick));

    // No register on yet: the choice is used when one is switched on.
    if (!reg) return;

    writeAccordionRegister(track, reg, mode !== "counter", mode !== "melody", baseTick);
    draw();
};

window.handleStopToggle = function(val, name, manual, isChecked) {
    if (isUpdatingSwitches) return;

    if (manual === "Accordion") {
        handleAccordionToggle(val, name, isChecked);
        return;
    }

    const baseTick = parseInt(
        document.getElementById('tick-slider').value
    );

    // -----------------------------------------
    // FIND WHETHER THIS IS A TREMULANT STOP
    // -----------------------------------------

    const counterStops =
        organStructure["Countermelody (Ch 4)"] || [];

    const stop = counterStops.find(s => s.val === val);

    const hasTremulant =
        stop &&
        stop.tremulantInstrument !== undefined &&
        stop.tremulantInstrument !== null;

    // -----------------------------------------
    // TREMULANT COUNTERMELODY STOP
    // -----------------------------------------

    if (
        manual === "Countermelody" &&
        hasTremulant &&
        tremulantActive
    ) {
        const tremVal = stop.tremulantInstrument;

        /*
         * Remove any conflicting registration event for
         * BOTH the normal and Tremulant versions at this
         * exact tick.
         */
        removeRegistrationAtTick(80, val, baseTick);
        removeRegistrationAtTick(81, val, baseTick);

        removeRegistrationAtTick(80, tremVal, baseTick);
        removeRegistrationAtTick(81, tremVal, baseTick);

        if (isChecked) {

            // -----------------------------------------
            // STOP ON WHILE TREMULANT IS ACTIVE
            // -----------------------------------------
            //
            // Normal stop must remain OFF.
            // Tremulant version becomes ON.
            //
            // Flute:
            //     Flute OFF
            //     TrFlute ON
            //

            addRegistrationEvent(
                80,
                val,
                baseTick
            );

            addRegistrationEvent(
                81,
                tremVal,
                baseTick + 1
            );

        } else {

            // -----------------------------------------
            // STOP OFF WHILE TREMULANT IS ACTIVE
            // -----------------------------------------
            //
            // Turn the Tremulant version OFF.
            //
            // TrFlute OFF
            //

            addRegistrationEvent(
                80,
                tremVal,
                baseTick
            );
        }

        renderLog();

syncSwitchesToTimeline(
    baseTick + (isChecked ? 1 : 0),
    true
);

updateTremulantVisuals();
draw();

        return;
    }

    // -----------------------------------------
    // NORMAL STOP
    // -----------------------------------------

        if (isChecked) {
        addEvent(
            81,
            val,
            `${name} ON`,
            manual
        );
    } else {
        addEvent(
            80,
            val,
            `${name} OFF`,
            manual
        );
    }

    // Immediately update the switch appearance.
    // Do not wait for playback/timeline synchronization.
    updateTremulantVisuals();
    draw();
};

function removeRegistrationAtTick(cc, val, tick) {
    const track = getSystemTrack();

    if (!track || !track.controlChanges[cc]) return;

    track.controlChanges[cc] =
        track.controlChanges[cc].filter(e =>
            !(
                e.ticks === tick &&
                Math.round(e.value * 127) === val
            )
        );
}

function renderLog() {
    listEvents();
    if (document.getElementById('page-export').classList.contains('active')) buildRollPage();   // it is on the same page
}

function listEvents() {
    const tbody = document.getElementById('log-body'); tbody.innerHTML = '';
    if (!currentMidi) return; let track = getSystemTrack(); if (!track) return;
    let events = []; [swellCC, 80, 81].forEach(cc => { if (track.controlChanges[cc]) track.controlChanges[cc].forEach(e => { events.push({ cc: cc, val: Math.round(e.value * 127), ticks: e.ticks }); }); });
    events.sort((a, b) => b.ticks - a.ticks);
    events.forEach(e => {
        let label = ""; let manual = "Sys"; let labelColor = "var(--text-color)";
        if (e.cc === swellCC) { label = e.val >= 127 ? "Swell OPEN" : "Swell CLOSED"; manual = "Exp"; labelColor = "#9b59b6"; }
        else {
           let foundName = "Unknown";
let isTremulantStop = false;

// First check normal stops.
for (const [man, stops] of Object.entries(organStructure)) {
    const stop = stops.find(s => s.val === e.val);

    if (stop) {
        foundName = stop.name;
        manual = man.split(' ')[0];
        break;
    }
}

// Accordion: one register, two real stops (Swell + Great).
const accSwell = getAccordionStops().find(s => s.val === e.val);
const accGreat = getAccordionStops().find(s => s.counterVal === e.val);

if (accSwell) { foundName = accSwell.name + " (melody)"; manual = "Accordion"; }
if (accGreat) { foundName = accGreat.name + " (countermelody)"; manual = "Accordion"; }

// Then check Tremulant mappings.
const counterStops =
    organStructure["Countermelody (Ch 4)"] || [];

const tremStop = counterStops.find(
    s => s.tremulantInstrument === e.val
);

if (tremStop) {
    foundName = tremStop.tremulantName || `Tr${tremStop.name}`;
    manual = "Exp";
    isTremulantStop = true;
}

// Percussion.
if (e.val === percCC) {
    foundName = "Percussion Master";
    manual = "Perc";
}

if (e.cc === 81) {
    label = foundName + " ON";
    labelColor = "#27ae60";
} else {
    label = foundName + " OFF";
    labelColor = "#e74c3c";
}
} // closes the outer "else" from the swell check

let displayTime = formatTimeDisplay(e.ticks);
        
        tbody.innerHTML += `<tr><td><strong>${displayTime}</strong></td><td>${manual}</td><td style="color:${labelColor}"><strong>${label}</strong></td><td><button class="del-btn" onclick="removeEvent(${e.cc}, ${e.val}, ${e.ticks})">X</button></td></tr>`;
    });
}

window.applyRegistrationState = function(pistonIndex) {
    if (!currentMidi) return alert("Please load a MIDI file first!");
    let p = pistons[pistonIndex];
    let baseTick = parseInt(document.getElementById('tick-slider').value);
    let track = getOrCreateSystemTrack();

    // General Cancel must also cancel Tremulant.
if (p.name === "General Cancel") {
    tremulantActive = false;

    const counterStops =
        organStructure["Countermelody (Ch 4)"] || [];

    const allStops = Object.values(organStructure)
        .flat()
        .filter(s => s.visible !== false && !s.fixed);

    let cancelOffset = 0;

    allStops.forEach(stop => {
        addRegistrationEvent(
            80,
            stop.val,
            baseTick + cancelOffset
        );

        cancelOffset++;

        // Also cancel the Tremulant version.
        if (
            stop.tremulantInstrument !== undefined &&
            stop.tremulantInstrument !== null
        ) {
            addRegistrationEvent(
                80,
                stop.tremulantInstrument,
                baseTick + cancelOffset
            );

            cancelOffset++;
        }
    });

    updateTremulantVisuals();
}
    
    [swellCC, 80, 81].forEach(cc => { 
        if (track.controlChanges[cc]) {
            track.controlChanges[cc] = track.controlChanges[cc].filter(e => Math.abs(e.ticks - baseTick) > 40); 
        }
    });
    
    let currentOffset = 0; 
    
    if (p.swellState !== 0) {
        let swellVal = p.swellState === 1 ? 127 : 64;
        if (!track.controlChanges[swellCC]) track.controlChanges[swellCC] = [];
        track.controlChanges[swellCC].push({ ticks: baseTick + currentOffset, number: swellCC, value: swellVal / 127, time: currentMidi.header.ticksToSeconds(baseTick + currentOffset) });
        currentOffset++;
    }
    
    let activeOrganStops = Object.values(organStructure).flat().filter(s => s.visible !== false && !s.fixed).map(s => s.val);
    
    activeOrganStops.forEach(val => {
        let targetCC = null;
        if (p.activeStops.includes(val)) targetCC = 81;
        else if (p.offStops.includes(val)) targetCC = 80;

        // Accordion registers are written separately below (two stops each).
        if (isAccordionVal(val)) targetCC = null;
        
        if (targetCC !== null) {
            if (!track.controlChanges[targetCC]) track.controlChanges[targetCC] = [];
            track.controlChanges[targetCC].push({ ticks: baseTick + currentOffset, number: targetCC, value: val / 127, time: currentMidi.header.ticksToSeconds(baseTick + currentOffset) });
            currentOffset++;
        }
    });
    
    // Accordion: a piston switches at most ONE register on (in both divisions);
    // every other register goes off. Each register is two real stops.
    const chosenAccordion = getAccordionStops().find(s => p.activeStops.includes(s.val));
    getAccordionStops().forEach(reg => {
        if (reg.visible === false) return;

        let ccForReg = null;
        if (chosenAccordion) ccForReg = (reg === chosenAccordion) ? 81 : 80;
        else if (p.offStops.includes(reg.val)) ccForReg = 80;
        if (ccForReg === null) return;

        [reg.val, reg.counterVal].forEach(stopVal => {
            if (stopVal === undefined) return;
            if (!track.controlChanges[ccForReg]) track.controlChanges[ccForReg] = [];
            track.controlChanges[ccForReg].push({
                ticks: baseTick + currentOffset,
                number: ccForReg,
                value: stopVal / 127,
                time: currentMidi.header.ticksToSeconds(baseTick + currentOffset)
            });
            currentOffset++;
        });
    });

    [swellCC, 80, 81].forEach(cc => { if(track.controlChanges[cc]) track.controlChanges[cc].sort((a,b) => a.ticks - b.ticks); });
    let syncTick = Math.min(parseInt(document.getElementById('tick-slider').max), baseTick + currentOffset);
    document.getElementById('tick-slider').value = syncTick; 
    updateDisplays(syncTick);
    renderLog(); syncSwitchesToTimeline(syncTick); draw(); 
    if (isPlaying) { killAllNotes(); startMidiSeconds = currentMidi.header.ticksToSeconds(syncTick); startTimeMs = performance.now(); }
};

function addEvent(cc, val, label, manual) {
    if (!currentMidi) return;

    let baseTick = parseInt(
        document.getElementById('tick-slider').value
    );

    let track = getOrCreateSystemTrack();

    const systemCCs = [
    swellCC,
    80,
    81
];

    systemCCs.forEach(checkCc => {

        if (!track.controlChanges[checkCc]) return;

        track.controlChanges[checkCc] =
            track.controlChanges[checkCc].filter(e => {

                const sameSwell =
                    cc === swellCC &&
                    checkCc === swellCC;

                const sameStopValue =
                    (cc === 80 || cc === 81) &&
                    (checkCc === 80 || checkCc === 81) &&
                    Math.round(e.value * 127) === val;

                return !(
    (sameSwell || sameStopValue) &&
    Math.abs(e.ticks - baseTick) <= 10
);
            });
    });

    if (!track.controlChanges[cc]) {
        track.controlChanges[cc] = [];
    }

    let safeTick = baseTick;

    while (
        track.controlChanges[cc].some(
            e => e.ticks === safeTick
        )
    ) {
        safeTick++;
    }

    track.controlChanges[cc].push({
        ticks: safeTick,
        number: cc,
        value: val / 127,
        time: currentMidi.header.ticksToSeconds(safeTick)
    });

    track.controlChanges[cc].sort(
        (a, b) => a.ticks - b.ticks
    );

    renderLog();
    draw();
}

window.removeEvent = function(cc, val, tick) {
    let track = getSystemTrack();
    if (track && track.controlChanges[cc]) track.controlChanges[cc] = track.controlChanges[cc].filter(e => !(e.ticks === tick && Math.round(e.value * 127) === val));
    renderLog(); syncSwitchesToTimeline(parseInt(document.getElementById('tick-slider').value)); draw();
};

function syncSwitchesToTimeline(currentTick, preserveTremulant = false) {
    if (!currentMidi) return;

    isUpdatingSwitches = true;

    let track = getSystemTrack();

   let stopStates = {};
let swellState = false;

if (track) {
    let events = [];

    [swellCC, 80, 81].forEach(cc => {
        if (!track.controlChanges[cc]) return;

        track.controlChanges[cc].forEach(e => {
            if (e.ticks <= currentTick) {
                events.push({
                    cc: cc,
                    val: Math.round(e.value * 127),
                    ticks: e.ticks
                });
            }
        });
    });

    // IMPORTANT:
    // Sort by tick so registration history is reconstructed
    // in the same order the MIDI events actually occur.
    events.sort((a, b) => a.ticks - b.ticks);

    events.forEach(e => {

        // -----------------------------------------
        // NORMAL REGISTRATION EVENTS
        // -----------------------------------------

        if (e.cc === 81) {
            setStopState(stopStates, e.val, true);
        }

        if (e.cc === 80) {
            setStopState(stopStates, e.val, false);
        }

        // -----------------------------------------
        // SWELL
        // -----------------------------------------

        if (e.cc === swellCC) {
            swellState = e.val >= 127;
        }
    });
}

// -----------------------------------------
// DETERMINE TREMULANT STATE
// -----------------------------------------

const counterStops =
    organStructure["Countermelody (Ch 4)"] || [];

let tremState = false;

counterStops.forEach(stop => {
    if (
        stop.tremulantInstrument !== undefined &&
        stop.tremulantInstrument !== null
    ) {
        if (stopStates[stop.tremulantInstrument]) {
            tremState = true;
        }
    }
});

    /*
     * Tremulant state is reconstructed from the actual
     * Tr... registration events in the MIDI.
     */
    if (!preserveTremulant) {
    tremulantActive = tremState;
}

    /*
     * Update normal Countermelody switches.
     *
     * A Tremulant stop being active still means the
     * corresponding physical stop is ON.
     */
    Object.values(organStructure).flat().forEach(s => {

        if (s.visible === false) return;

        let cb = document.getElementById(`stop-${s.val}`);

        if (!cb) return;

        let state = s.fixed || !!stopStates[s.val];

        // An accordion register shows as ON when either of its stops is on.
        if (s.counterVal !== undefined) state = state || !!stopStates[s.counterVal];

        // Countermelody Tremulant mapping.
        if (
            s.tremulantInstrument !== undefined &&
            s.tremulantInstrument !== null &&
            tremulantActive
        ) {
            state =
                !!stopStates[s.val] ||
                !!stopStates[s.tremulantInstrument];
        }

        cb.checked = state;
    });

    // Accordion "Plays in" selector follows the register that is on.
    const activeAccordion = getAccordionStops().find(s =>
        stopStates[s.val] || stopStates[s.counterVal]);

    if (activeAccordion) {
        accordionDivisionMode =
            (stopStates[activeAccordion.val] && stopStates[activeAccordion.counterVal]) ? "both" :
            (stopStates[activeAccordion.val] ? "melody" : "counter");

        const divSelect = document.getElementById('accordion-division');
        if (divSelect) divSelect.value = accordionDivisionMode;
    }

    // Percussion
    let pc = document.getElementById(`stop-${percCC}`);

    if (pc) {
        pc.checked = true;
    }

    // Swell
    let sw = document.getElementById('swell-switch');

    if (sw) {
        sw.checked = swellState;
    }

    // Tremulant
    let trem = document.getElementById('tremulant-switch');

    if (trem) {
    trem.checked = tremulantActive;
    }

    // Immediately update all Tremulant-related visuals
    // after reconstructing the MIDI state.
    updateTremulantVisuals();
    updateCoupledRegisterVisuals();   // the register switches follow the song too

    isUpdatingSwitches = false;
}

function isTremulantValue(val) {
    const counterStops =
        organStructure["Countermelody (Ch 4)"] || [];

    return counterStops.some(
        stop =>
            stop.tremulantInstrument !== undefined &&
            stop.tremulantInstrument !== null &&
            stop.tremulantInstrument === val
    );
}

function draw() {
    if (!currentMidi) return;
    const canvas = document.getElementById('piano-roll'); if (canvas.offsetParent === null) return; 
    const ctx = canvas.getContext('2d'); const rect = canvas.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr; canvas.height = rect.height * dpr; ctx.scale(dpr, dpr);
    ctx.fillStyle = document.documentElement.getAttribute('data-theme') === 'dark' ? '#111' : '#1a1a1a';
    ctx.fillRect(0, 0, rect.width, rect.height);
    const sliderMax = parseInt(document.getElementById('tick-slider').max); const currentTick = parseInt(document.getElementById('tick-slider').value);
    const zoom = parseFloat(document.getElementById('zoom-slider').value); const windowTicks = sliderMax / zoom;
    let st = Math.max(0, Math.min(sliderMax - windowTicks, currentTick - (windowTicks / 2)));
    const scaleX = rect.width / windowTicks; const noteHeight = rect.height / (maxMidiNote - minMidiNote + 4);
    // Timing grid
ctx.strokeStyle = '#333';
ctx.lineWidth = 1;

for (
    let i = Math.ceil(st / ppq) * ppq;
    i <= st + windowTicks;
    i += ppq
) {
    ctx.beginPath();
    ctx.moveTo((i - st) * scaleX, 0);
    ctx.lineTo((i - st) * scaleX, rect.height);
    ctx.stroke();
}

// Current tick / playhead line
const playheadX = (currentTick - st) * scaleX;

if (playheadX >= 0 && playheadX <= rect.width) {
    ctx.strokeStyle = '#1683ff';
    ctx.lineWidth = 2;

    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, rect.height);
    ctx.stroke();
}
    currentMidi.tracks.forEach(t => {
        if (hiddenChannels.has(t.channel)) return; ctx.fillStyle = channelColors[t.channel % 16];
        t.notes.forEach(n => { if (n.ticks + n.durationTicks > st && n.ticks < st + windowTicks) ctx.fillRect((n.ticks - st) * scaleX, rect.height - ((n.midi - minMidiNote + 2) * noteHeight), Math.max(n.durationTicks * scaleX, 2), Math.max(noteHeight - 1, 3)); });
    });
    let trk = getSystemTrack();

if (trk) {
    [swellCC, 80, 81].forEach(cc => {
        if (!trk.controlChanges[cc]) return;

        trk.controlChanges[cc].forEach(e => {
            if (e.ticks < st || e.ticks > st + windowTicks) return;

            const val = Math.round(e.value * 127);

            // Swell Shutters
            if (cc === swellCC) {
                ctx.fillStyle = '#9b59b6';
                ctx.fillRect(
                    ((e.ticks - st) * scaleX) - 2,
                    16,
                    4,
                    12
                );
                return;
            }

            // Tremulant registration
            if (isTremulantValue(val)) {
                ctx.fillStyle = '#8e44ad';
                ctx.fillRect(
                    ((e.ticks - st) * scaleX) - 2,
                    32,
                    4,
                    12
                );
                return;
            }

            // Normal stop registration
            ctx.fillStyle =
                cc === 81 ? '#2ecc71' : '#e74c3c';

            ctx.fillRect(
                ((e.ticks - st) * scaleX) - 2,
                0,
                4,
                12
            );
        });
    });
}
}

window.exportMidi = function() { 
    if (!currentMidi) return; 
    saveLabel();
    
    // Safety sync: Ensure Tone.js binds the notes to the newly updated track channels before compiling
    currentMidi.tracks.forEach(t => {
        t.notes.forEach(n => n.channel = t.channel);
        Object.values(t.controlChanges).flat().forEach(cc => cc.channel = t.channel);
    });

    const blob = new Blob([currentMidi.toArray()], { type: "audio/midi" }); 
    const a = document.createElement("a"); 
    a.href = URL.createObjectURL(blob); 
    a.download = fileName + "_W153.mid"; 
    a.click(); 
};

// ==========================================
// 5. PAPER ROLL & SONG STRING  (core.js, render.js, luau.js)
// ==========================================
const ROLL_WIDTH  = 1024;   // pixels
const ROLL_HEIGHT = 4096;
const ROLL_LEAD   = 0.5;    // blank paper before the song when there is no label, in seconds
const PAPER_COLORS = { tan: '#dcbc7c', green: '#b9c79c', white: '#e8e6e0' };
const STAMPS = ['padderalt', 'showtime'];   // logos.js

window.setMissingNotes = function(mode) { missingNotes = mode; };

// When each stop hole's register is on: { 1: [[on, off], ...], 2: ..., 3: ... } in seconds.
// "split" counts the moments where only some ranks of a register are on, which a hole can't do.
function getStopSpans(length) {
    refreshRegistrationTimeline();
    const spans = {};
    let split = 0;

    for (const [registerName, hole] of Object.entries(REGISTER_HOLES)) {
        const vals = getCoupledStops(registerName).map(getStopByName).filter(Boolean).map(s => s.val);
        const on = new Set();
        let start = null;
        spans[hole] = [];

        registrationTimeline.filter(e => vals.includes(e.val)).forEach((e, i, list) => {
            const time = currentMidi.header.ticksToSeconds(e.ticks);
            if (e.cc === 81) on.add(e.val); else on.delete(e.val);

            if (on.size && start === null) start = time;
            if (!on.size && start !== null) { spans[hole].push([start, time]); start = null; }

            // Events up to 10 ticks apart belong to the same change.
            const next = list[i + 1];
            if (on.size && on.size < vals.length && (!next || next.ticks - e.ticks > 10)) split++;
        });
        if (start !== null) spans[hole].push([start, length]);
        spans[hole] = Organ.tidyStops(spans[hole], length);
    }
    return { spans, split };
}

// The MIDI in the editor, as notes for the 54 holes of the roll.
function getRollSong() {
    let lost = 0;
    const roles = [];
    const parts = [];

    currentMidi.tracks.forEach(t => {
        if (!t.notes.length) return;
        const groups = {};

        t.notes.forEach(n => {
            let role = null, key = n.midi;
            if (t.channel === PERCUSSION_CHANNEL) {
                key = getDrumNote(n.midi);
                role = key ? "Drums" : null;
            } else {
                for (const manual of Object.keys(organStructure)) {
                    if (parseInt(manual.match(/Ch (\d+)/)[1]) - 1 !== t.channel) continue;
                    const division = manual.split(' ')[0];
                    key = getPipeNote(division, n.midi);
                    if (key) { role = DIVISION_SECTION[division]; break; }
                }
            }
            if (!role) { lost++; return; }
            (groups[role] = groups[role] || []).push({ key, t0: n.time, t1: n.time + n.duration });
        });

        for (const role in groups) {
            roles.push(role);
            parts.push({ name: t.name, ch: t.channel, notes: groups[role], ccs: [] });
        }
    });

    const song = Organ.buildSong({ title: fileName, map: null, metas: [], parts }, roles, {});
    const { spans, split } = getStopSpans(song.len);
    song.stops = spans;
    return { song, lost, split };
}

// ------------------------------------------
// The label printed at the start of the paper
// ------------------------------------------
// Saved in the MIDI as text like "/composer: Paul Lincke", the way piano roll scans do it.
const LABEL_FIELDS = { title: "title", composer: "composer", arranger: "arranger", number: "roll_number", year: "year", extra: "note" };

// Text in a MIDI is bytes, so it is written as UTF-8. Older files may not be, and are read as they are.
const toMidiText = text => String.fromCharCode(...new TextEncoder().encode(text));
function fromMidiText(text) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(text, c => c.charCodeAt(0))); }
    catch (err) { return text; }
}

function songTitle() {   // "Glowworm_Wurlitzer153" -> "Glowworm"
    return fileName.replace(/(_?W(urlitzer_?)?153)+$/i, "").replace(/_/g, " ").trim() || fileName;
}

function fillLabel(title) {
    const label = { title };
    const name = (currentMidi.header.name || "").replace(/\s*-\s*Wurlitzer 153.*$/i, "").trim();
    const parts = name.match(/^(.+?)\s*\(([^(),]+),\s*(\d{4})\)$/);   // "The Glow-Worm (Paul Lincke, 1902)"

    if (parts) Object.assign(label, { title: parts[1], composer: parts[2], year: parts[3] });
    else if (name && !/^(untitled|control track|track \d+)$/i.test(name) && !importRoles.some((r, i) => importParts.parts[i].name === name)) label.title = name;

    currentMidi.header.meta.forEach(m => {
        const found = String(m.text).match(/^\/([\w ]+):\s*(.*?)\s*$/s);
        if (!found) return;
        for (const field in LABEL_FIELDS) if (found[1] === LABEL_FIELDS[field]) label[field] = fromMidiText(found[2]);
        if (found[1] === "copyright" && !label.year && /^\d{4}$/.test(found[2])) label.year = found[2];
    });
    for (const field in LABEL_FIELDS) document.getElementById('label-' + field).value = label[field] || "";

    const saved = name => (currentMidi.header.meta.map(m => String(m.text).match(/^\/(\w+): (.*)$/)).find(m => m && m[1] === name) || [])[2] || "";
    document.getElementById('roll-color').value = PAPER_COLORS[saved("paper_color")] ? saved("paper_color") : "tan";
    STAMPS.forEach(id => { document.getElementById('stamp-' + id).checked = saved("stamps").split(" ").includes(id); });

    // Picture IDs belong to one song.
    document.getElementById('roll-ids').value = "";
}

function saveLabel() {
    const names = [...Object.values(LABEL_FIELDS), "paper_color", "stamps"];
    currentMidi.header.meta = currentMidi.header.meta.filter(m => !names.some(n => String(m.text).startsWith(`/${n}:`)));
    for (const field in LABEL_FIELDS) {
        const text = document.getElementById('label-' + field).value.trim();
        if (text) currentMidi.header.meta.unshift({ ticks: 0, type: "text", text: toMidiText(`/${LABEL_FIELDS[field]}: ${text}`) });
    }
    currentMidi.header.meta.unshift({ ticks: 0, type: "text", text: "/paper_color: " + document.getElementById('roll-color').value });
    if (getStamps().length) currentMidi.header.meta.unshift({ ticks: 0, type: "text", text: "/stamps: " + getStamps().join(" ") });
}

const getStamps = () => STAMPS.filter(id => document.getElementById('stamp-' + id).checked);

// Only the lines that are filled in. The first one is printed large.
function getLabelLines(seconds) {
    const get = field => document.getElementById('label-' + field).value.trim();
    const time = Math.round(seconds);
    const lines = [
        get('title'),
        get('composer') && "Music by " + get('composer'),
        get('arranger') && RollModel.arranged(get('arranger')),
        "Wurlitzer 153",
        get('extra'),
        [get('number') && "Roll No. " + get('number'), get('year'),
         document.getElementById('label-time').checked && `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`].filter(Boolean).join("  ·  ")
    ];
    return document.getElementById('label-on').checked ? lines.filter(Boolean) : [];
}

let roll = null;   // what the page shows now

window.buildRollPage = function() {
    if (!currentMidi) return;

    const { song, lost, split } = getRollSong();
    const box = document.getElementById('roll-pictures');
    box.innerHTML = '';
    if (!song.notes.length) {
        roll = null;
        document.getElementById('string-out').value = '';
        document.getElementById('roll-info').innerText = document.getElementById('string-info').innerText =
            "None of the notes fit the organ. Check the track routing.";
        return;
    }

    const speedBox = document.getElementById('roll-speed');
    const pixels = Math.min(4000, Math.max(20, parseFloat(speedBox.value) || 243));
    speedBox.value = pixels;

    const options = {
        px: ROLL_WIDTH, tile: ROLL_HEIGHT,
        speed: pixels / (ROLL_WIDTH / Render.PAPER.width) * 5,   // feet per minute
        color: PAPER_COLORS[document.getElementById('roll-color').value], style: 'chain',
        stamps: getStamps(),
        label: getLabelLines(song.len),
        holes: document.getElementById('roll-holes').value,
        start: document.getElementById('roll-start').value
    };
    // The song waits until the label has passed.
    const labelTime = Render.labelPixels(options.label.length || !options.stamps.length ? options.label : [' '], ROLL_WIDTH) / pixels;
    let lead = Math.max(ROLL_LEAD, Math.ceil(labelTime * 1000) / 1000 + Organ.CANCEL_DELAY);
    lead += Render.quietJoins(Organ.rollHoles(song, { lead }), options);
    const holes = Organ.rollHoles(song, { lead });
    options.end = Math.max(...holes.map(h => h.t1)) + 0.5;
    options.cuts = Render.cuts(holes, options);

    const size = Render.layout(options);
    roll = { holes, options, size, lead, string: Organ.encodeString(holes) };

    let info = `${size.tiles} picture${size.tiles === 1 ? '' : 's'}, ${ROLL_WIDTH} × ${ROLL_HEIGHT} pixels each. ` +
               `Each one lasts ${(ROLL_HEIGHT / size.pps).toFixed(1)} seconds. The song starts ${lead.toFixed(1)} seconds into the paper. Click a picture to download only that one.`;
    if (lost) info += ` ⚠️ ${lost} note${lost === 1 ? '' : 's'} left out because the organ has no pipe for ${lost === 1 ? 'it' : 'them'} (see Settings).`;
    if (split) info += ` ⚠️ In ${split} place${split === 1 ? '' : 's'} only part of a register is on. One hole works the whole register, so the roll turns all of it on.`;
    document.getElementById('roll-info').innerText = info;

    for (let i = 0; i < size.tiles; i++) {
        const canvas = document.createElement('canvas');
        Render.drawTile(canvas, holes, options, i, 0.125);
        canvas.style.cssText = "height: 440px; flex: none; cursor: pointer;";
        canvas.title = `Download picture ${i + 1}`;
        canvas.onclick = async () => Render.save(await rollPicture(i), rollPictureName(i));
        box.appendChild(canvas);
    }

    document.getElementById('string-out').value = roll.string;
    document.getElementById('string-info').innerText =
        `${roll.string.length.toLocaleString()} characters: milliseconds since the last event, then +hole (opens) or -hole (closes).`;
    checkRollIds();
};

function rollPictureName(i) {
    return `${fileName}_roll_${String(i + 1).padStart(2, '0')}.png`;
}

function rollPicture(i) {
    const canvas = document.createElement('canvas');
    Render.drawTile(canvas, roll.holes, roll.options, i);
    return Render.png(canvas, roll.options.color);
}

window.downloadRoll = async function() {
    if (!roll) return;
    const button = document.getElementById('roll-btn');
    const files = [];
    button.disabled = true;
    for (let i = 0; i < roll.size.tiles; i++) {
        button.innerText = `Drawing ${i + 1} of ${roll.size.tiles}...`;
        files.push({ name: rollPictureName(i), data: new Uint8Array(await (await rollPicture(i)).arrayBuffer()) });
    }
    Render.save(Render.zip(files), fileName + "_roll.zip");
    button.innerText = "Download Roll Pictures";
    button.disabled = false;
};

async function copyText(text, id, name) {
    const button = document.getElementById(id);
    let copied = true;
    try { await navigator.clipboard.writeText(text); }
    catch (err) {
        const box = document.createElement('textarea');
        box.value = text; document.body.appendChild(box); box.select();
        copied = document.execCommand('copy'); box.remove();
    }
    button.innerText = copied ? "Copied!" : "Couldn't copy";
    setTimeout(() => { button.innerText = name; }, 1500);
}
window.copyString = () => roll && copyText(roll.string, 'string-copy', "Copy String");
window.copyPictureFix = () => copyText(Luau.FIX_PICTURES, 'fix-copy', "Copy Picture Script");

window.downloadString = function() {
    if (roll) Render.save(new Blob([roll.string], { type: 'text/plain' }), fileName + "_string.txt");
};

window.downloadRoblox = function() {
    if (!roll) return;
    // The title is the text on the song's button in the game.
    const title = document.getElementById('label-title').value.trim() || songTitle();
    const song = Luau.songModules(title, roll.options.end, roll.string, roll.size, roll.options.label, roll.lead)[0];
    song.name = title;
    Render.save(new Blob([Luau.rbxmx([song])], { type: 'application/xml' }), fileSafe(title) + "_song.rbxmx");
};

// ------------------------------------------
// The paper roll as a Roblox model  (model.js)
// ------------------------------------------
window.checkRollIds = function() {
    if (!roll) return;
    const ids = RollModel.readIds(document.getElementById('roll-ids').value);
    const need = roll.size.tiles;
    const twice = ids.length - new Set(ids).size;

    let info = ids.length === need ? `✅ All ${need} picture IDs are here.` : `${ids.length} of ${need} picture IDs.`;
    if (ids.length > need) info = `⚠️ ${ids.length} picture IDs, but this song has ${need} pictures.`;
    if (twice) info += ` ⚠️ ${twice} of them ${twice === 1 ? 'is' : 'are'} in the list twice.`;
    document.getElementById('roll-ids-info').innerText = info;

    listRollSongs();
    const songs = getRollSongs(), length = seconds(songs);
    const inches = length * roll.size.studsPerSecond * 12;
    let size = `${clock(length)} of ${clock(RollModel.MOST_SECONDS)} used. ${(inches / 12).toFixed(1)} feet of paper. Wound up, the roll is ${RollModel.across(inches).toFixed(2)} inches across, on a ${RollModel.SIZE.tube} inch tube.`;
    if (roll.string.length > 190000 || roll.options.end > 600) size += " ⚠️ The Roblox organ can't play this song, because it is longer than 10 minutes or 190,000 characters.";
    if (songs.some(s => s.paper !== songs[0].paper)) size += " ⚠️ The songs have different paper colors, so the paper changes color where the next song starts.";
    document.getElementById('roll-size').innerText = size;
};

window.reverseRollIds = function() {
    const box = document.getElementById('roll-ids');
    box.value = RollModel.readIds(box.value).reverse().join("\n");
    checkRollIds();
};

// ---------- More songs on one roll ----------
// Songs from other paper roll files, in playing order, with THIS_SONG where the open song goes.
const THIS_SONG = {};
let rollSongs = [THIS_SONG];

function getThisSong() {
    const get = field => document.getElementById('label-' + field).value.trim();
    return {
        title: get('title') || songTitle(), composer: get('composer'), arranger: get('arranger'),
        label: roll.options.label, length: roll.options.end, leader: roll.lead, tileStuds: roll.size.tileStuds, notes: roll.string,
        pictures: RollModel.readIds(document.getElementById('roll-ids').value),
        paper: document.getElementById('roll-color').value
    };
}

const seconds = songs => songs.reduce((t, s) => t + s.length, 0);
const clock = time => `${Math.floor(Math.round(time) / 60)}:${String(Math.round(time) % 60).padStart(2, '0')}`;
const getRollSongs = () => rollSongs.map(s => s === THIS_SONG ? getThisSong() : s);

window.addRollFiles = async function(input) {
    const files = [...input.files];
    input.value = '';   // so the same file can be picked again
    for (const file of files) {
        try {
            const songs = RollModel.readFile(await file.text(), Organ.decodeString);
            if (rollSongs.length + songs.length > RollModel.MOST_SONGS) throw new Error(`A roll can have ${RollModel.MOST_SONGS} songs at most.`);
            if (songs.some(s => Math.abs(s.studsPerSecond / roll.size.studsPerSecond - 1) > 0.001)) throw new Error("Its paper speed is not the same as this song's. One roll has one speed.");
            const used = seconds(getRollSongs()), more = seconds(songs);
            if (used + more > RollModel.MOST_SECONDS) throw new Error(`This doesn't fit. It is ${clock(more)} long, and the roll has ${clock(Math.max(0, RollModel.MOST_SECONDS - used))} left of ${clock(RollModel.MOST_SECONDS)}.`);
            rollSongs.push(...songs);
        } catch (err) {
            alert(`${file.name}: ${err.message}`);
        }
    }
    checkRollIds();
};

function listRollSongs() {
    const body = document.getElementById('roll-songs');
    document.getElementById('roll-more').style.display = rollSongs.length > 1 ? 'block' : 'none';
    body.innerHTML = '';
    getRollSongs().forEach((song, i) => {
        const row = body.insertRow();
        const button = (text, name, off, act) => {
            const b = document.createElement('button');
            b.className = text === 'X' ? 'del-btn' : 'nudge-btn'; b.innerText = text; b.title = name; b.disabled = off;
            b.onclick = () => { act(); checkRollIds(); };
            return b;
        };
        const move = step => () => { const [s] = rollSongs.splice(i, 1); rollSongs.splice(i + step, 0, s); };
        row.insertCell().innerText = i + 1;
        row.insertCell().innerText = song.title + (rollSongs[i] === THIS_SONG ? " (open now)" : "");
        row.insertCell().innerText = clock(song.length);
        row.insertCell().innerText = song.pictures.length || "None yet";
        row.insertCell().append(button('▲', 'Move up', i === 0, move(-1)), ' ', button('▼', 'Move down', i === rollSongs.length - 1, move(1)));
        row.insertCell().append(rollSongs[i] === THIS_SONG ? '' : button('X', 'Remove', false, () => rollSongs.splice(i, 1)));
    });
}

window.downloadPaperRoll = function() {
    if (!roll) return;
    const songs = getRollSongs(), ids = getThisSong().pictures;
    if (ids.length && ids.length !== roll.size.tiles &&
        !confirm(`This song has ${roll.size.tiles} pictures, but there are ${ids.length} IDs. Download the roll anyway?`)) return;

    const one = songs.length === 1, paper = songs[0].paper;
    const title = one ? songs[0].title : document.getElementById('roll-name').value.trim() || `${songs[0].title} and ${songs.length - 1} More`;
    const model = RollModel.rbxmx({
        title, songs, paper,
        number: document.getElementById('label-number').value.trim(),
        labelRows: { px: ROLL_WIDTH, ...Render.labelRows(roll.options.label, ROLL_WIDTH) },
        studsPerSecond: roll.size.studsPerSecond,
        letters: rows => Logos.boxes('wurlitzer', rows),
        lettering: Logos.LOGOS.wurlitzer,
        stamps: roll.options.stamps.map(id => ({ ...Logos.LOGOS[id], boxes: Logos.boxes(id, RollModel.STAMP_ROWS) })),
        color: [205, 200, 190].map((tint, i) => Math.round(parseInt(PAPER_COLORS[paper].slice(1 + 2 * i, 3 + 2 * i), 16) * tint / 255))   // dimmed like the paper in the organ
    }, document.getElementById('roll-box').checked);
    Render.save(new Blob([model], { type: 'application/xml' }), fileSafe(title) + "_paper_roll.rbxmx");
};

const fileSafe = title => title.replace(/[^\p{L}\p{N}\- ]+/gu, "").replace(/ /g, "_");

window.downloadDecoder = function() {
    Render.save(new Blob([Luau.rbxmx(Luau.DECODER)], { type: 'application/xml' }), "Wurlitzer153_decoder.rbxmx");
};

// Decoder: string -> notes and stops -> the editor
window.loadString = function() {
    let song;
    try {
        const holes = Organ.decodeString(document.getElementById('string-in').value);
        song = Organ.songFromHoles(holes, Organ.leadOf(holes));
    } catch (err) {
        alert(err.message);
        return;
    }

    stopPlayback();
    currentMidi = new Midi();
    ppq = currentMidi.header.ppq;
    fileName = "wurlitzer153_string";
    initAudio();

    const divisions = {
        Accomp: ["Accompaniment", 1], Melody: ["Melody", 2], Counter: ["Countermelody", 3],
        Bass: ["Bass", 3], Trombone: ["Trombone", 4], Drums: ["Percussion (Rhythm)", 9]
    };
    const tracks = {};
    song.notes.forEach(n => {
        const hole = Organ.HOLES[n.hole];
        const drum = { [Organ.DRUM]: 35, [Organ.SNARE]: 38 }[n.hole];
        if (!drum && !hole.key) return;

        const section = drum ? "Drums" : hole.section;
        if (!tracks[section]) {
            tracks[section] = currentMidi.addTrack();
            [tracks[section].name, tracks[section].channel] = divisions[section];
        }
        tracks[section].addNote({ midi: drum || hole.key, time: n.t0, duration: n.t1 - n.t0, velocity: 100 / 127 });
    });
    writeStopSpans(song.stops);
    fillLabel("");

    document.getElementById('upload-panel').style.display = 'block';
    document.getElementById('routing-panel').style.display = 'none';
    finalizeImport();
};

// ==========================================
// 6. WINDOW BINDINGS FOR HTML INTERACTION
// ==========================================
window.togglePlay = togglePlay;
window.stopPlayback = stopPlayback;
window.toggleDarkMode = toggleDarkMode;
window.toggleMidiVals = toggleMidiVals;

buildSettingsUI(); buildEditorUI();
