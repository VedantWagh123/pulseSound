const fs = require('fs');
const path = require('path');

const workerPath = path.join(__dirname, 'node_modules', '@distube', 'ytdl-core', 'dist', 'solver', 'worker.js');

if (fs.existsSync(workerPath)) {
  let content = fs.readFileSync(workerPath, 'utf8');
  if (!content.includes('addOnDisposeCallback')) {
    const target = 'var document = Object.create(null), navigator = Object.create(null), self = globalThis, window = globalThis;';
    const replacement = 'var document = { addOnDisposeCallback: function() {} }, navigator = Object.create(null), self = globalThis, window = globalThis;\nglobalThis.addOnDisposeCallback = function() {};';
    if (content.includes(target)) {
      content = content.replace(target, replacement);
      fs.writeFileSync(workerPath, content, 'utf8');
      console.log('✅ [@distube/ytdl-core] Successfully patched addOnDisposeCallback for 1-2s instant YouTube resolving.');
    }
  } else {
    console.log('✅ [@distube/ytdl-core] addOnDisposeCallback patch already present.');
  }
}
