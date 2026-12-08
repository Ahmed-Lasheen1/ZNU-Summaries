/* LISTEN, SPEECH ENGINE: speaks a list of texts out loud with the voices of the browser.
   It knows nothing about the lesson page. reading.js decides what is spoken and listen.js shows the player.

   Built around known browser problems:
   - Long text is spoken one short sentence at a time, because some voices cut out after about 15 seconds.
   - One sentence is spoken at a time and the next one starts when it ends.
   - Pause stops the sound and remembers the place, because pause and resume do not work on every phone.
   - The first sentence is spoken straight inside the tap, because iPhone only allows speech that starts from a tap.
   - Events from a sentence that was cancelled are ignored.
   - A sentence that never starts is tried once more, and one that never ends is moved past.

   PAUSES. The Web Speech API has no pause control of its own (SSML breaks are ignored by most voices),
   so the silences are made here with timers, the way read-aloud players do it:
   - a short silence between two sentences of the same passage,
   - a longer silence between two passages (a bullet, a paragraph, a table row),
   - the longest silence after a heading.
   The length after a passage comes from reading.js (the "wait" of each item). Short silences are shortened a little
   at fast speeds and lengthened at slow speeds. A long wait (a quick-check thinking time of 2 seconds or more) is never changed.
   If the browser cannot speak, window.zpSpeech.supported is false and nothing else happens. */
(function () {
  var synth = window.speechSynthesis
  var supported = !!(synth && typeof window.SpeechSynthesisUtterance === 'function')

  var CHUNK_MAX = 170      /* longest piece of text spoken at once, in characters */
  var START_WAIT = 4000    /* milliseconds to wait for a sentence to start before trying once more */
  var AFTER_CANCEL = 60    /* milliseconds between cancelling and speaking again (Safari needs this) */

  var GAP_SENTENCE = 220   /* silence after a sentence that ends a thought, inside one passage */
  var GAP_CLAUSE = 70      /* silence after a piece cut at a comma or a semicolon */
  var GAP_ITEM = 450       /* silence after a passage when reading.js does not say otherwise */
  var LONG_WAIT = 2000     /* a wait this long is a thinking time and is never scaled with the speed */

  var ENDS_SENTENCE = /[.!?]["'\u201D\u2019)\]]*$/

  /* ---------- voices ---------- */
  var voiceList = []
  var voiceWatchers = []

  function readVoices() {
    var found = []
    try { found = synth.getVoices() || [] } catch (error) { found = [] }
    if (!found.length || found.length === voiceList.length) return
    voiceList = [].slice.call(found)
    voiceWatchers.slice().forEach(function (fn) {
      try { fn(voiceList) } catch (error) { /* a broken listener must not stop the others */ }
    })
  }

  /* Voices often load a moment after the page. Safari has no addEventListener for this event,
     so the property is used, and a short check runs as a safety net. */
  function watchVoices() {
    readVoices()
    try { synth.onvoiceschanged = readVoices } catch (error) { /* ignore */ }
    var tries = 0
    var timer = setInterval(function () {
      readVoices()
      tries += 1
      if (voiceList.length || tries > 20) clearInterval(timer)
    }, 250)
  }

  function voices() {
    return voiceList.slice()
  }

  function onVoices(fn) {
    voiceWatchers.push(fn)
    if (voiceList.length) fn(voiceList)
  }

  function isEnglish(voice) {
    return /^en([-_]|$)/i.test(voice.lang || '')
  }

  function english(list) {
    return list.filter(isEnglish)
  }

  /* Novelty and joke voices that Apple devices list (the "Eloquence" group on iPhone and iPad and the old
     Mac fun voices). They sound bad for study, so they are pushed to the bottom of the list. */
  var NOVELTY = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Deranged|Good News|Hysterical|Junior|Organ|Princess|Ralph|Trinoids|Whisper|Wobble|Zarvox|Fred|Superstar|Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/i

  /* A rough quality guess used to put the best voices first. The student can always pick another. */
  function score(voice) {
    var points = 0
    var name = voice.name || ''
    if (NOVELTY.test(name)) points -= 20
    var lang = String(voice.lang || '').replace('_', '-')
    if (/natural|neural|premium|enhanced/i.test(name)) points += 5
    if (/google/i.test(name)) points += 2
    if (/^en-US$/i.test(lang)) points += 2
    else if (/^en-GB$/i.test(lang)) points += 1.5
    if (voice.localService) points += 1
    return points
  }

  /* Voices that sound good for study. To always keep another voice, add its name here, for example Karen. */
  var PREFERRED = /^(Samantha|Daniel)\b/i
  var GOOD_WORDS = /natural|neural|premium|enhanced|google/i

  function isGood(voice) {
    var name = voice.name || ''
    return !NOVELTY.test(name) && (PREFERRED.test(name) || GOOD_WORDS.test(name))
  }

  /* Some devices list the same voice more than once (for example a standard and an enhanced copy).
     Only one of each name and language is kept, preferring the enhanced or on-device copy. */
  function copyQuality(voice) {
    var text = (voice.voiceURI || '') + ' ' + (voice.name || '')
    return (/premium|enhanced|siri/i.test(text) ? 2 : 0) + (voice.localService ? 1 : 0)
  }

  function withoutCopies(list) {
    var kept = {}
    var order = []
    list.forEach(function (voice) {
      var key = String(voice.name || '').toLowerCase() + '|' + String(voice.lang || '').replace('_', '-').toLowerCase()
      if (kept[key] === undefined) {
        order.push(key)
        kept[key] = voice
      } else if (copyQuality(voice) > copyQuality(kept[key])) {
        kept[key] = voice
      }
    })
    return order.map(function (key) { return kept[key] })
  }

  /* The voices worth showing the student: only the good ones when there are any,
     otherwise every normal English voice, otherwise whatever the device has. Best first. */
  function recommended(list) {
    var pool = english(list)
    if (!pool.length) pool = list.slice()
    var good = pool.filter(isGood)
    if (!good.length) {
      good = pool.filter(function (voice) { return !NOVELTY.test(voice.name || '') })
    }
    if (!good.length) good = pool
    return withoutCopies(good).sort(function (a, b) {
      return score(b) - score(a) || ((a.name || '') < (b.name || '') ? -1 : 1)
    })
  }

  /* ---------- cutting text into sentences ---------- */
  function splitLong(piece) {
    var parts = []
    var rest = piece
    while (rest.length > CHUNK_MAX) {
      var cut = -1
      for (var i = CHUNK_MAX; i > CHUNK_MAX * 0.4; i--) {
        if (rest.charAt(i) === ' ' && /[;:,]/.test(rest.charAt(i - 1))) {
          cut = i
          break
        }
      }
      if (cut < 0) cut = rest.lastIndexOf(' ', CHUNK_MAX)
      if (cut < 1) cut = CHUNK_MAX
      parts.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).trim()
    }
    if (rest) parts.push(rest)
    return parts
  }

  function split(text) {
    var marked = String(text).replace(/([.!?]["')\]]*)\s+(?=[A-Z"'(])/g, '$1\u0001')
    var out = []
    marked.split('\u0001').forEach(function (sentence) {
      var trimmed = sentence.trim()
      if (trimmed) splitLong(trimmed).forEach(function (part) { out.push(part) })
    })
    return out
  }

  /* ---------- the player ---------- */
  function createPlayer() {
    var items = []         /* [{ chunks: [...], wait: milliseconds of silence after the item }] */
    var item = 0
    var chunk = 0
    var state = 'idle'     /* idle, playing or paused */
    var ended = false
    var rate = 1
    var voice = null
    var token = 0          /* changes whenever speech is stopped, so late events can be ignored */
    var serial = 0
    var activeId = 0
    var timer = null
    var guard = null
    var current = null     /* keeps the sentence alive, some browsers lose it otherwise */
    var gapping = false    /* true while the player is in one of its silences */
    var carryOn = false    /* the player was paused inside a silence: go on with the NEXT sentence */
    var handlers = { item: [], state: [], end: [], error: [] }

    function emit(name, value) {
      handlers[name].slice().forEach(function (fn) {
        try { fn(value) } catch (error) { /* ignore */ }
      })
    }

    function on(name, fn) {
      if (handlers[name]) handlers[name].push(fn)
    }

    function setState(next) {
      if (state === next) return
      state = next
      emit('state', next)
    }

    function clamp(index) {
      return Math.max(0, Math.min(items.length - 1, index))
    }

    /* stops the sound and every waiting timer; the place in the text is kept */
    function halt(keepSound) {
      token += 1
      activeId = 0
      clearTimeout(timer)
      clearTimeout(guard)
      timer = null
      guard = null
      current = null
      gapping = false
      if (!keepSound) {
        try { synth.cancel() } catch (error) { /* ignore */ }
      }
    }

    function fail(reason) {
      halt()
      carryOn = false
      setState('paused')
      emit('error', reason || 'error')
    }

    function finish() {
      halt()
      carryOn = false
      ended = true
      chunk = 0
      setState('idle')
      emit('end')
    }

    /* the silence after the current sentence. Short silences follow the speed a little, long thinking times do not. */
    function scaled(ms) {
      if (ms >= LONG_WAIT) return ms
      return Math.round(ms / Math.sqrt(rate))
    }

    function gapAfter(entry, index) {
      if (index + 1 < entry.chunks.length) {
        return scaled(ENDS_SENTENCE.test(entry.chunks[index]) ? GAP_SENTENCE : GAP_CLAUSE)
      }
      return scaled(entry.wait)
    }

    /* moves to the next sentence, or to the first sentence of the next passage, and speaks it */
    function forward(mine) {
      if (mine !== token) return
      var entry = items[item]
      if (!entry) return
      if (chunk + 1 < entry.chunks.length) {
        chunk += 1
        speak(mine, 0)
        return
      }
      if (item + 1 >= items.length) {
        finish()
        return
      }
      item += 1
      chunk = 0
      emit('item', item)
      speak(mine, 0)
    }

    function advance(mine) {
      if (mine !== token) return
      clearTimeout(guard)
      var entry = items[item]
      var lastChunk = chunk + 1 >= entry.chunks.length
      if (lastChunk && item + 1 >= items.length) {
        finish()
        return
      }
      var gap = gapAfter(entry, chunk)
      if (gap > 0) {
        gapping = true
        timer = setTimeout(function () {
          if (mine !== token) return
          gapping = false
          forward(mine)
        }, gap)
      } else {
        forward(mine)
      }
    }

    function speak(mine, attempt) {
      if (mine !== token || !items[item]) return
      var text = items[item].chunks[chunk]
      var utterance = new window.SpeechSynthesisUtterance(text)
      if (voice) {
        utterance.voice = voice
        utterance.lang = voice.lang || 'en-US'
      } else {
        utterance.lang = 'en-US'
      }
      utterance.rate = rate
      utterance.pitch = 1
      utterance.volume = 1

      serial += 1
      var id = serial
      activeId = id
      var started = false

      utterance.onstart = function () {
        if (mine !== token || id !== activeId) return
        started = true
        clearTimeout(guard)
        /* if the end never arrives, move on after a generous time */
        guard = setTimeout(function () {
          if (mine === token && id === activeId) advance(mine)
        }, 8000 + (text.length / (11 * rate)) * 2000)
      }

      utterance.onend = function () {
        if (mine === token && id === activeId) advance(mine)
      }

      utterance.onerror = function (event) {
        if (mine !== token || id !== activeId) return
        var reason = event && event.error
        if (reason === 'interrupted' || reason === 'canceled') return
        fail(reason)
      }

      current = utterance

      /* if the sentence never starts, try once more, then give up */
      clearTimeout(guard)
      guard = setTimeout(function () {
        if (mine !== token || id !== activeId || started) return
        if (attempt < 1) {
          activeId = 0
          try { synth.cancel() } catch (error) { /* ignore */ }
          timer = setTimeout(function () { speak(mine, attempt + 1) }, AFTER_CANCEL)
        } else {
          fail('not-allowed')
        }
      }, START_WAIT)

      try {
        if (synth.paused) synth.resume()
        synth.speak(utterance)
      } catch (error) {
        fail('error')
      }
    }

    /* starts speaking from the current place. If the player was in a silence (paused or changing speed or voice
       between two sentences), the sentence before the silence was already spoken, so it goes on with the next one. */
    function begin() {
      var skip = carryOn || gapping
      carryOn = false
      var busy = false
      try { busy = !!(synth.speaking || synth.pending) } catch (error) { busy = false }
      halt(!busy)
      setState('playing')
      var mine = token
      var go = function () {
        if (skip) forward(mine)
        else speak(mine, 0)
      }
      if (busy) {
        timer = setTimeout(go, AFTER_CANCEL)
      } else {
        /* nothing was playing: speak at once, so the tap that started it still counts */
        go()
      }
    }

    function load(list) {
      halt()
      carryOn = false
      items = list.map(function (entry) {
        var chunks = split(entry.text)
        return {
          chunks: chunks.length ? chunks : [String(entry.text)],
          wait: typeof entry.wait === 'number' ? entry.wait : GAP_ITEM
        }
      })
      item = 0
      chunk = 0
      ended = false
      setState('idle')
    }

    function play(index) {
      if (!items.length) return
      if (typeof index === 'number') {
        item = clamp(index)
        chunk = 0
        ended = false
        carryOn = false
        gapping = false
        emit('item', item)
      } else if (ended) {
        item = 0
        chunk = 0
        ended = false
        carryOn = false
        gapping = false
        emit('item', item)
      }
      begin()
    }

    function pause() {
      if (state !== 'playing') return
      var inGap = gapping
      halt()
      carryOn = inGap
      setState('paused')
    }

    function stop() {
      halt()
      carryOn = false
      ended = false
      setState('idle')
    }

    function seek(index) {
      if (!items.length) return
      item = clamp(index)
      chunk = 0
      ended = false
      carryOn = false
      gapping = false
      emit('item', item)
      if (state === 'playing') begin()
      else setState('paused')
    }

    function setRate(value) {
      rate = value
      if (state === 'playing') begin()
    }

    function setVoice(value) {
      if (value === voice) return
      voice = value
      if (state === 'playing') begin()
    }

    return {
      load: load,
      play: play,
      pause: pause,
      stop: stop,
      seek: seek,
      setRate: setRate,
      setVoice: setVoice,
      on: on,
      state: function () { return state },
      position: function () { return item },
      count: function () { return items.length }
    }
  }

  window.zpSpeech = {
    supported: supported,
    voices: voices,
    onVoices: onVoices,
    english: english,
    recommended: recommended,
    score: score,
    split: split,
    createPlayer: createPlayer
  }

  if (supported) watchVoices()
})()
