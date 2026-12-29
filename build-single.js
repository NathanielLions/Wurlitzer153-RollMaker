// node build-single.js out.html : the whole app in one file.
const fs = require('fs'), r = f => fs.readFileSync(__dirname + '/' + f, 'utf8');
fs.writeFileSync(process.argv[2], r('index.html').replace('<link rel="stylesheet" href="css/style.css">', () => '<style>' + r('css/style.css') + '</style>').replace(/<script src="(.+?)"><\/script>/g, (_, f) => '<script>' + r(f).replace(/<\/script/g, '<\\/script') + '</script>'));
