// node build-single.js out.html libs : the whole app with its soundfont and libraries in one file that works offline.
// libs = a folder with node_modules (@tonejs/midi, spessasynth_lib@4.4.1) and spessa.js:
//   npm i @tonejs/midi spessasynth_lib@4.4.1 esbuild
//   echo 'export * from "spessasynth_lib"' > s.js && npx esbuild s.js --bundle --format=esm --minify --outfile=spessa.js
const fs = require('fs'), [out, lib] = process.argv.slice(2), r = f => fs.readFileSync(__dirname + '/' + f, 'utf8');
const safe = s => s.replace(/<\/script/gi, '<\\/script'), data = (type, f) => JSON.stringify('data:' + type + ';base64,' + fs.readFileSync(f).toString('base64'));
const swap = (s, a, b) => { if (!a.test(s)) throw new Error('not found: ' + a); return s.replace(a, () => b); };
let main = r('js/main.js');
main = swap(main, /"Wurlitzer153\.sf2"/, 'await embedded("sf2")');
main = swap(main, /"https:[^"]*\+esm"/, 'await embedded("synth")');
main = swap(main, /"https:[^"]*processor\.min\.js"/, 'EMBEDDED.worklet');
main = 'const embedded = async id => URL.createObjectURL(await (await fetch(EMBEDDED[id])).blob());\n' + main;
let page = r('index.html');
page = swap(page, /<link rel="stylesheet" href="css\/styles.css">/, '<style>' + r('css/styles.css') + '</style>');
page = swap(page, /<script src="https:[^"]*midi"><\/script>/, '<script>' + safe(fs.readFileSync(lib + '/node_modules/@tonejs/midi/build/Midi.js', 'utf8')) + '</script>');
page = page.replace(/<script src="(js\/.+?)"><\/script>/g, (_, f) => '<script>' + safe(r(f)) + '</script>');
page = swap(page, /<script type="module" src="js\/main.js"><\/script>/, '<script>const EMBEDDED = { sf2: ' + data('application/octet-stream', __dirname + '/Wurlitzer153.sf2') + ', synth: ' + data('text/javascript', lib + '/spessa.js') + ', worklet: ' + data('text/javascript', lib + '/node_modules/spessasynth_lib/dist/spessasynth_processor.min.js') + ' };</script>\n<script type="module">' + safe(main) + '</script>');
fs.writeFileSync(out, page);
