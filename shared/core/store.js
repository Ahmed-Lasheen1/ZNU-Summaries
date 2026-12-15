/* ZNU Pulse shared script: storage bridge.
   Where the browser blocks storage (the saved offline copy), this provides a localStorage
   stand-in that starts from data the app injects and sends every change to the app.
   Must stay first in ZNU_PULSE_FILES: other modules read storage as they load. */
;(function () {
  var PAGE_KEY = /^(zp-(?:ink|done|qa|resume|ospe)):[\s\S]*$/

  var embedded = true
  try { embedded = window.top !== window } catch (error) { embedded = true }

  var usable = true
  try { window.localStorage.getItem('zp-probe') } catch (error) { usable = false }

  function canon(key) {
    return String(key).replace(PAGE_KEY, '$1:')
  }

  function send(message) {
    if (!embedded) return
    try { window.parent.postMessage(message, '*') } catch (error) { /* ignore */ }
  }

  // Reports this page's saved keys to the app (one-time import of notes made on the live page).
  function exportKeys() {
    var entries = {}
    try {
      var path = String(window.location.pathname || '')
      for (var i = 0; i < window.localStorage.length; i++) {
        var key = window.localStorage.key(i)
        if (!key || key.indexOf('zp-') !== 0) continue
        var match = PAGE_KEY.exec(key)
        if (match && key.slice(match[1].length + 1) !== path) continue
        entries[canon(key)] = window.localStorage.getItem(key)
      }
    } catch (error) { /* ignore */ }
    send({ zp: 1, type: 'export', entries: entries })
  }

  if (usable) {
    if (embedded && window.location.hash === '#zp-export') exportKeys()
    return
  }

  var memory = {}
  var seed = window.__ZP_SEED__
  if (seed && typeof seed === 'object') {
    for (var name in seed) {
      if (Object.prototype.hasOwnProperty.call(seed, name) && typeof seed[name] === 'string') memory[name] = seed[name]
    }
  }
  try { window.__ZP_SEED__ = undefined } catch (error) { /* ignore */ }

  var shim = {
    getItem: function (key) {
      var name = canon(key)
      return Object.prototype.hasOwnProperty.call(memory, name) ? memory[name] : null
    },
    setItem: function (key, value) {
      var name = canon(key)
      var text = String(value)
      memory[name] = text
      send({ zp: 1, type: 'set', key: name, value: text })
    },
    removeItem: function (key) {
      var name = canon(key)
      delete memory[name]
      send({ zp: 1, type: 'remove', key: name })
    },
    clear: function () {
      Object.keys(memory).forEach(function (name) { shim.removeItem(name) })
    },
    key: function (index) {
      return Object.keys(memory)[index] || null
    },
  }
  Object.defineProperty(shim, 'length', { get: function () { return Object.keys(memory).length } })

  try {
    Object.defineProperty(window, 'localStorage', { configurable: true, get: function () { return shim } })
  } catch (error) { /* modules already tolerate missing storage */ }
})()
