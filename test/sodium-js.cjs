const Module = require('module')
const orig = Module._resolveFilename
Module._resolveFilename = function (req, ...rest) {
  if (req === 'sodium-native' && process.env.SODIUM_JS) req = require('path').resolve(__dirname, '../src/shims/sodium.cjs')
  return orig.call(this, req, ...rest)
}
