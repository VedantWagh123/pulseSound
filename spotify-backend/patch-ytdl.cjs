const fs = require('fs');
const path = require('path');

function patchYtdl(baseDir) {
  const solverDir = path.join(baseDir, 'node_modules', '@distube', 'ytdl-core', 'dist', 'solver');
  const workerPath = path.join(solverDir, 'worker.js');
  const indexPath = path.join(solverDir, 'index.js');

  let patchedCount = 0;

  // 1. Patch worker.js
  if (fs.existsSync(workerPath)) {
    let content = fs.readFileSync(workerPath, 'utf8');

    // Add Object.prototype.addOnDisposeCallback & dispose stubs so no YouTube closure object ever throws
    if (!content.includes('Object.prototype.addOnDisposeCallback')) {
      if (content.includes('globalThis.addOnDisposeCallback = function() {};')) {
        content = content.replace(
          'globalThis.addOnDisposeCallback = function() {};',
          'globalThis.addOnDisposeCallback = function() {};\nObject.prototype.addOnDisposeCallback = function() {};\nObject.prototype.dispose = function() {};'
        );
        patchedCount++;
      } else {
        const target = 'var document = Object.create(null), navigator = Object.create(null), self = globalThis, window = globalThis;';
        const replacement = 'var document = { addOnDisposeCallback: function() {} }, navigator = Object.create(null), self = globalThis, window = globalThis;\nObject.prototype.addOnDisposeCallback = function() {};\nObject.prototype.dispose = function() {};\nglobalThis.addOnDisposeCallback = function() {};';
        if (content.includes(target)) {
          content = content.replace(target, replacement);
          patchedCount++;
        } else if (content.includes('var document = Object.create(null)')) {
          content = content.replace(
            'var document = Object.create(null)',
            'var document = { addOnDisposeCallback: function() {} }; Object.prototype.addOnDisposeCallback = function() {}; Object.prototype.dispose = function() {}; globalThis.addOnDisposeCallback = function() {}; var _unused = Object.create(null)'
          );
          patchedCount++;
        }
      }
    }

    // Increase worker vm timeout from 2000ms to 15000ms for cloud instances (Render CPU throttling)
    if (content.includes('const TIMEOUT_MS = 2000;')) {
      content = content.replace('const TIMEOUT_MS = 2000;', 'const TIMEOUT_MS = 15000;');
      patchedCount++;
    }

    fs.writeFileSync(workerPath, content, 'utf8');
  }

  // 2. Patch index.js
  if (fs.existsSync(indexPath)) {
    let indexContent = fs.readFileSync(indexPath, 'utf8');

    // Increase RPC deadline from 10,000ms to 30,000ms for cloud instances
    if (indexContent.includes('const CALL_DEADLINE_MS = 10_000;')) {
      indexContent = indexContent.replace('const CALL_DEADLINE_MS = 10_000;', 'const CALL_DEADLINE_MS = 30_000;');
      patchedCount++;
      fs.writeFileSync(indexPath, indexContent, 'utf8');
    }
  }

  console.log(`✅ [@distube/ytdl-core] Applied ${patchedCount} patches (addOnDisposeCallback, TIMEOUT_MS=15s, CALL_DEADLINE_MS=30s).`);
  return patchedCount;
}

// Run for current directory and parent directory if applicable
patchYtdl(__dirname);
if (fs.existsSync(path.join(__dirname, 'spotify-backend'))) {
  patchYtdl(path.join(__dirname, 'spotify-backend'));
}

module.exports = { patchYtdl };

