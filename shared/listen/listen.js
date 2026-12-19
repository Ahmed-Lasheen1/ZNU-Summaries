/* LISTEN: the read-aloud player. The Listen button in the tools menu (tools/tools.js) opens it.
   It reads the lesson with the voice of the device, highlights what is being read, follows along
   on the screen, and lets the student skip, change speed and pick a voice.
   The player lives in the shared dock at the bottom of the screen (dock/dock.js), as one symmetric card:
   - top row: the speed (opens speed and voice), the section being read in the middle, and close;
   - one row of five 44px buttons around a larger play button:
     previous section, previous passage, play or pause, next passage, next section.
     On a station page the two outer buttons go to the previous and next station instead.
   It needs speech.js, reading.js and dock.js (loaded before it). Without them, or without speech support in
   the browser, nothing is added and the lesson works exactly as before.
   Opening the player never moves the page by itself: it starts reading where the student is, and only
   scrolls later, when the reading moves on to a passage that is off the screen.
   Other files talk to it through window.zpListen and the "zp-listen-state" event. */
(function () {
  var root = document.documentElement
  if (window.top === window && window.location.hash === '#print') return
  if (root.classList.contains('zp-print-view')) return

  var speech = window.zpSpeech
  var reading = window.zpReading
  var dock = window.zpDock
  var supported = !!(speech && reading && speech.supported && dock && dock.supported)

  var RATE_KEY = 'zp-listen-rate'
  var VOICE_KEY = 'zp-listen-voice'
  var RATES = [0.75, 1, 1.25, 1.5, 2]

  window.zpListen = {
    supported: supported,
    isOpen: function () { return false },
    open: function () {},
    close: function () {},
    toggle: function () {},
    reload: function () {}
  }

  if (!supported) return

  var parts = {}
  var ui = null
  var player = null
  var data = null
  var opened = false
  var follow = true
  var marked = null
  var held = null
  var rate = 1
  var voicePool = []
  var lastVoices = null
  var justOpened = false

  /* ---------- small helpers ---------- */
  function read(key) {
    try { return localStorage.getItem(key) } catch (error) { return null }
  }

  function write(key, value) {
    try { localStorage.setItem(key, value) } catch (error) { /* storage blocked: lasts for this visit */ }
  }

  function svg(inner, className) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"' + (className ? ' class="' + className + '"' : '') + '>' + inner + '</svg>'
  }

  var ICON = {
    play: svg('<polygon points="6 3 20 12 6 21 6 3"/>', 'zp-fill'),
    pause: svg('<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>', 'zp-fill'),
    replay: svg('<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>'),
    left: svg('<polyline points="15 18 9 12 15 6"/>'),
    right: svg('<polyline points="9 18 15 12 9 6"/>'),
    skipBack: svg('<polygon points="19 20 9 12 19 4 19 20"/><line x1="5" y1="19" x2="5" y2="5"/>'),
    skipForward: svg('<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/>'),
    close: svg('<line x1="5" y1="5" x2="19" y2="19"/><line x1="19" y1="5" x2="5" y2="19"/>')
  }

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  }

  function pad(number) {
    return number < 10 ? '0' + number : String(number)
  }

  function formatRate(value) {
    return String(value) + '\u00D7'
  }

  function announce(isOpen) {
    try {
      document.dispatchEvent(new CustomEvent('zp-listen-state', { detail: { open: isOpen } }))
    } catch (error) { /* very old browser: the tools button just will not light up */ }
  }

  /* a station page has stations instead of sections (station/station.js) */
  function stations() {
    return window.zpStation && window.zpStation.active ? window.zpStation : null
  }

  function message(text) {
    dock.note(text, false, 6000)
  }

  /* ---------- highlight and follow along ---------- */
  function clearMark() {
    if (!marked) return
    marked.classList.remove('zp-reading')
    marked.classList.remove('zp-reading--tint')
    marked = null
  }

  function mark(el) {
    clearMark()
    if (!el) return
    marked = el
    el.classList.add('zp-reading')
    if (/^(P|LI|H3|H4)$/.test(el.tagName) && !el.closest('.zp-layers, .zp-tree-branch')) {
      el.classList.add('zp-reading--tint')
    }
  }

  /* Scrolls only when the passage has left the screen, so the page never jumps for nothing.
     When the player has just opened (quiet), nothing moves at all if the passage is already in view. */
  function ensureVisible(el, quiet) {
    var rect = el.getBoundingClientRect()
    var top = 70
    var bottom = window.innerHeight - dock.height() - 24

    if (quiet) {
      if (rect.bottom > 40 && rect.top < bottom) return
    } else if (rect.top >= 8 && rect.bottom <= bottom) {
      return
    }

    /* put the passage in the upper part of the screen, or at the top if it is taller than the screen */
    var wanted = rect.height > bottom - top
      ? top
      : Math.max(top, Math.min(bottom - rect.height, window.innerHeight * 0.3))
    var delta = rect.top - wanted
    try {
      window.scrollBy({ top: delta, left: 0, behavior: reducedMotion() ? 'auto' : 'smooth' })
    } catch (error) {
      window.scrollBy(0, delta)
    }
  }

  function setAway(flag) {
    if (parts.where) parts.where.classList.toggle('is-away', flag)
  }

  /* the passage nearest the top of the screen, so listening starts where the student is reading */
  function startIndex() {
    for (var i = 0; i < data.items.length; i++) {
      var rect = data.items[i].el.getBoundingClientRect()
      if (rect.height > 0 && rect.bottom > 90) return i
    }
    return 0
  }

  /* ---------- the card ---------- */
  function skipLabels() {
    var st = stations()
    if (!parts['section-back']) return
    var back = parts['section-back']
    var next = parts['section-forward']
    back.setAttribute('aria-label', st ? 'Previous station' : 'Previous section')
    next.setAttribute('aria-label', st ? 'Next station' : 'Next section')
    back.title = back.getAttribute('aria-label')
    next.title = next.getAttribute('aria-label')
    var noBack = !!(st && !st.can(-1))
    var noNext = !!(st && !st.can(1))
    back.setAttribute('aria-disabled', String(noBack))
    next.setAttribute('aria-disabled', String(noNext))
  }

  /* still is true when the card has only just been built and is being filled in: the page must not move then */
  function show(index, still) {
    if (!opened || !data || !parts.where) return
    var item = data.items[index]
    if (!item) return
    var section = data.sections[item.sec]
    var st = stations()

    mark(item.el)

    var title = section ? section.title : data.title
    var number = section && section.number ? pad(section.number) : ''
    var color = section ? window.getComputedStyle(section.el).getPropertyValue('--sec').trim() : ''
    if (st) {
      title = st.label()
      number = ''
      color = ''
    }

    parts.num.textContent = number
    parts.title.textContent = title
    parts.where.setAttribute('aria-label', 'Show the part being read: ' + title)
    dock.tint(color)
    skipLabels()

    if (still) return

    var quiet = justOpened
    justOpened = false
    if (follow) ensureVisible(item.el, quiet)
  }

  function updatePlay(state) {
    if (!parts.play) return
    var label = state === 'playing' ? 'Pause' : (state === 'idle' ? 'Play again' : 'Play')
    parts.play.innerHTML = state === 'playing' ? ICON.pause : (state === 'idle' ? ICON.replay : ICON.play)
    parts.play.setAttribute('aria-label', label)
  }

  function hidePanel() {
    if (!parts.panel) return
    parts.panel.hidden = true
    parts.speed.setAttribute('aria-expanded', 'false')
  }

  function paintRate() {
    if (!parts.speed) return
    parts.speed.textContent = formatRate(rate)
    ;[].forEach.call(parts.panel.querySelectorAll('[data-rate]'), function (button) {
      var on = parseFloat(button.getAttribute('data-rate')) === rate
      button.setAttribute('aria-pressed', String(on))
    })
  }

  /* ---------- voices ---------- */
  function voiceKey(voice) {
    return voice.voiceURI || voice.name
  }

  function fillVoices(list) {
    if (list) lastVoices = list
    if (!lastVoices) return
    var pool = speech.recommended(lastVoices)
    voicePool = pool

    var saved = read(VOICE_KEY)
    var pick = pool[0]
    pool.forEach(function (voice) {
      if (voiceKey(voice) === saved) pick = voice
    })
    if (pick) player.setVoice(pick)

    if (!parts.select) return
    parts.select.innerHTML = ''
    pool.forEach(function (voice) {
      var option = document.createElement('option')
      option.value = voiceKey(voice)
      option.textContent = voice.name + (voice.lang ? ' (' + voice.lang + ')' : '')
      parts.select.appendChild(option)
    })
    parts.voiceBox.hidden = !pool.length
    if (pick) parts.select.value = voiceKey(pick)
  }

  function onVoiceChange() {
    var key = parts.select.value
    voicePool.forEach(function (voice) {
      if (voiceKey(voice) === key) {
        write(VOICE_KEY, key)
        player.setVoice(voice)
      }
    })
  }

  /* ---------- controls ---------- */
  function go(index) {
    follow = true
    setAway(false)
    player.seek(index)
  }

  function sectionOf(index) {
    return data.items[index] ? data.items[index].sec : -1
  }

  function playPressed() {
    if (player.state() === 'playing') {
      player.pause()
      return
    }
    follow = true
    setAway(false)
    player.play()
  }

  function sectionBack() {
    var st = stations()
    if (st) {
      if (st.can(-1)) st.step(-1)
      return
    }
    var position = player.position()
    var current = sectionOf(position)
    var start = current >= 0 ? data.sections[current].item : 0
    if (position > start) go(start)
    else go(current > 0 ? data.sections[current - 1].item : 0)
  }

  function sectionForward() {
    var st = stations()
    if (st) {
      if (st.can(1)) st.step(1)
      return
    }
    var next = sectionOf(player.position()) + 1
    if (next < data.sections.length) go(data.sections[next].item)
    else go(data.items.length - 1)
  }

  function setRate(value) {
    rate = value
    write(RATE_KEY, String(rate))
    paintRate()
    player.setRate(rate)
  }

  function togglePanel() {
    var open = parts.panel.hidden
    parts.panel.hidden = !open
    parts.speed.setAttribute('aria-expanded', String(open))
    if (open) parts.panel.querySelector('[aria-pressed="true"]').focus()
  }

  function onClick(event) {
    var target = event.target.closest ? event.target.closest('[data-act], [data-rate]') : null
    if (!target || !data) return
    if (target.hasAttribute('data-rate')) {
      setRate(parseFloat(target.getAttribute('data-rate')))
      return
    }
    if (target.getAttribute('aria-disabled') === 'true') return
    var act = target.getAttribute('data-act')
    if (act === 'play') playPressed()
    else if (act === 'back') go(player.position() - 1)
    else if (act === 'forward') go(player.position() + 1)
    else if (act === 'section-back') sectionBack()
    else if (act === 'section-forward') sectionForward()
    else if (act === 'speed') togglePanel()
    else if (act === 'close') close()
    else if (act === 'where') {
      follow = true
      setAway(false)
      var item = data.items[player.position()]
      if (item) ensureVisible(item.el)
    }
  }

  /* when the student scrolls by hand, the page stops following until they ask it to come back */
  function onUserScroll(event) {
    if (!opened) return
    if (event.target && event.target.closest && event.target.closest('.zp-dock')) return
    follow = false
    setAway(true)
  }

  function onKeyScroll(event) {
    if (!opened) return
    var tag = event.target && event.target.tagName
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return
    if (/^(PageUp|PageDown|Home|End|ArrowUp|ArrowDown)$/.test(event.key)) onUserScroll(event)
  }

  /* ---------- the player (made once) ---------- */
  function ensurePlayer() {
    if (player) return

    var savedRate = parseFloat(read(RATE_KEY))
    rate = RATES.indexOf(savedRate) > -1 ? savedRate : 1

    player = speech.createPlayer()
    player.setRate(rate)

    player.on('item', show)
    player.on('state', updatePlay)
    player.on('end', function () {
      if (!opened || !parts.title) return
      parts.num.textContent = ''
      parts.title.textContent = 'End of the lesson'
      clearMark()
    })
    player.on('error', function (reason) {
      if (reason === 'not-allowed' || reason === 'blocked') {
        message('Speech did not start. Tap play to try again.')
      } else {
        message('This voice could not speak. Try another voice.')
      }
    })

    window.addEventListener('wheel', onUserScroll, { passive: true })
    window.addEventListener('touchmove', onUserScroll, { passive: true })
    window.addEventListener('keydown', onKeyScroll)

    /* a tap outside the speed and voice panel closes it */
    document.addEventListener('click', function (event) {
      if (!opened || !parts.panel || parts.panel.hidden) return
      if (event.target.closest && event.target.closest('.zp-listen-pop, [data-act="speed"]')) return
      hidePanel()
    })

    /* speech stops when the page is left, and the highlight never reaches the printed page */
    window.addEventListener('pagehide', function () { player.stop() })
    window.addEventListener('beforeprint', function () {
      if (marked) {
        held = marked
        clearMark()
      }
    })
    window.addEventListener('afterprint', function () {
      if (held && opened) mark(held)
      held = null
    })

    speech.onVoices(fillVoices)
  }

  /* ---------- the card in the dock ---------- */
  function mount(host) {
    ui = document.createElement('div')
    ui.className = 'zp-listen-ui'

    var rates = RATES.map(function (value) {
      return '<button type="button" class="zp-seg-btn" data-rate="' + value + '" aria-pressed="false">' + formatRate(value) + '</button>'
    }).join('')

    ui.innerHTML =
      '<div class="zp-dock-top">' +
        '<div class="zp-dock-l"><button type="button" class="zp-dchip" data-act="speed" aria-haspopup="dialog" aria-expanded="false" aria-label="Speed and voice"></button></div>' +
        '<button type="button" class="zp-dock-mid" data-act="where" aria-label="Show the part being read">' +
          '<span class="zp-dock-badge"></span><span class="zp-dock-title"></span></button>' +
        '<div class="zp-dock-r"><button type="button" class="zp-dbtn zp-dbtn--soft" data-act="close" aria-label="Close the player" title="Close the player">' + ICON.close + '</button></div>' +
      '</div>' +
      '<div class="zp-dock-row" role="toolbar" aria-label="Listening controls">' +
        '<button type="button" class="zp-dbtn zp-dbtn--soft" data-act="section-back" aria-label="Previous section">' + ICON.skipBack + '</button>' +
        '<button type="button" class="zp-dbtn" data-act="back" aria-label="Previous passage" title="Previous passage">' + ICON.left + '</button>' +
        '<button type="button" class="zp-dbtn zp-dbtn--main" data-act="play" aria-label="Pause">' + ICON.pause + '</button>' +
        '<button type="button" class="zp-dbtn" data-act="forward" aria-label="Next passage" title="Next passage">' + ICON.right + '</button>' +
        '<button type="button" class="zp-dbtn zp-dbtn--soft" data-act="section-forward" aria-label="Next section">' + ICON.skipForward + '</button>' +
      '</div>' +
      '<div class="zp-pop zp-listen-pop" role="dialog" aria-label="Speed and voice" hidden>' +
        '<span class="zp-pop-label">Speed</span>' +
        '<div class="zp-seg" role="group" aria-label="Speed">' + rates + '</div>' +
        '<div class="zp-listen-voice" hidden>' +
          '<label class="zp-pop-label" for="zp-listen-voice">Voice</label>' +
          '<select class="zp-listen-select" id="zp-listen-voice"></select>' +
          '<div class="zp-listen-hint">Voices come from your device. Pick the one that sounds best to you.</div>' +
        '</div>' +
      '</div>'
    host.appendChild(ui)

    parts = {
      panel: ui.querySelector('.zp-listen-pop'),
      select: ui.querySelector('.zp-listen-select'),
      voiceBox: ui.querySelector('.zp-listen-voice'),
      where: ui.querySelector('[data-act="where"]'),
      num: ui.querySelector('.zp-dock-badge'),
      title: ui.querySelector('.zp-dock-title'),
      speed: ui.querySelector('[data-act="speed"]'),
      play: ui.querySelector('[data-act="play"]'),
      'section-back': ui.querySelector('[data-act="section-back"]'),
      'section-forward': ui.querySelector('[data-act="section-forward"]')
    }

    ui.addEventListener('click', onClick)
    parts.select.addEventListener('change', onVoiceChange)
    ui.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !parts.panel.hidden) {
        hidePanel()
        parts.speed.focus()
      }
    })

    paintRate()
    fillVoices()
    updatePlay(player.state())
    skipLabels()
    /* only fill in the card: the player is still at the first passage here, and scrolling to it would
       throw the page to the top before reading starts where the student is */
    if (data) show(player.position(), true)
  }

  function unmount() {
    parts = {}
    ui = null
  }

  dock.register({
    name: 'listen',
    priority: 3,
    label: 'Listen to this lesson',
    active: function () { return opened },
    mount: mount,
    unmount: unmount
  })

  /* ---------- opening, closing and starting again ---------- */
  function load() {
    player.load(data.items.map(function (item) {
      return { text: item.text, wait: item.wait }
    }))
  }

  function open() {
    if (opened) return
    ensurePlayer()
    data = reading.build()
    if (!data.items.length) return

    var start = startIndex()
    load()

    opened = true
    follow = true
    dock.refresh()
    setAway(false)
    message('')
    root.classList.add('zp-listening')
    announce(true)

    /* this runs inside the tap, which iPhone requires for the first sound */
    justOpened = true
    player.play(start)
  }

  function close() {
    if (!opened) return
    opened = false
    player.stop()
    clearMark()
    hidePanel()
    message('')
    root.classList.remove('zp-listening')
    dock.refresh()
    announce(false)
  }

  /* the page changed under the player (another station was opened): read it from the start */
  function reload() {
    if (!opened) return
    data = reading.build()
    if (!data.items.length) {
      close()
      return
    }
    load()
    follow = true
    setAway(false)
    justOpened = true
    player.play(0)
  }

  window.zpListen.isOpen = function () { return opened }
  window.zpListen.open = open
  window.zpListen.close = close
  window.zpListen.reload = reload
  window.zpListen.toggle = function () {
    if (opened) close()
    else open()
  }
})()
