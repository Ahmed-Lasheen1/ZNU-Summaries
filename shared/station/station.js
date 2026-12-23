/* STATION: makes an OSPE station page work (see station/station.css for the markup).
   It builds, above the stations:
   - a tab row, Study and Mock exam, with an animated thumb;
   - a centered header with the title, the station (tap it to pick one) and the timer;
   - a segmented rail with one segment per station (tap a segment to jump, a dot marks stations missed in the last mock);
   and a card in the shared dock at the bottom of the screen (dock/dock.js): your marks on the left, the station in the middle, and one row of buttons under them: previous, show answers, next (a mock shows its own buttons there).
   Two modes:
   - Study: one station at a time. Tap a question to show or hide its answer, or tap Show answers for
     the whole station. Under each answer the student taps "Got it" or "Missed it". The row turns green or red.
   - Mock exam: a timed run. The number of stations, questions per station and minutes per station start at the values
     written on the page (data-mock-stations, data-mock-questions, data-mock-minutes) and the student can change them.
     Stations are drawn from every topic in proportion to its size, never purely at random. When the mock has fewer
     stations than there are topics, that many different topics are drawn at random (a bigger topic a little more
     likely) and one station is taken from each.
     When a station shows fewer questions than it has, every question marked data-must is always included first
     (a marked question is never dropped, even when there are more marked questions than places) and the other
     questions fill the rest at random.
     During a station the answers are locked and the timer runs. Then the answers open and the student marks each one.
     At the end there is a score by topic. Stations below 60 percent are remembered on this device.
     Switching to Study, switching to another browser tab or closing the page pauses the clock by itself,
     and the Mock exam tab returns exactly where the student stopped (tap Resume).
   Numbered covers (the hide-one, reveal-one way of image occlusion):
   - A picture with labels carries one cover box per labelled structure, and each cover has data-q="N",
     the position of its question inside the station. The cover shows the number of that question.
   - Opening a question's answer removes only its own cover. Show answers removes them all.
   - Tapping a cover (or pressing Enter or Space on it) opens the answer of its question. The page does not move:
     the answer is already in view, on the picture under the cover. Pointing at a cover
     or at a question lights up the other one, so the student can see which belongs to which.
   - The number on a cover is the question's position among the questions shown, so it stays right
     when a mock shows only some of the questions. A cover whose question is not shown is removed.
   - A cover without data-q (older pages) keeps the old behaviour: it fades when all the answers are shown.
   Every question is worth one point. Marks written in the markup (data-marks, zp-st-marks, zp-sq-marks) are ignored.
   Mouse and trackpad (Study only): drag a station sideways with the mouse, or swipe sideways with two fingers on a
   trackpad. One gesture moves one station. Answer text is left alone, so it can still be selected.
   Swipe (touch screens, Study only): swipe a station to the left for the next one and to the right for the previous one.
   The buttons, the rail, the station list and the arrow keys still work. Swiping is off in a mock, while the page is
   pinch-zoomed (so a finger can move around the zoomed picture), at the very edges of the screen (they belong to
   the phone's own Back gesture) and with a stylus.
   Keyboard: left and right arrows change station, Space shows or hides all the answers, 1 to 9 show one answer.
   After a mouse or touch click on a question, a cover or a Got it / Missed it button, that element gives up keyboard
   focus, so Space goes back to showing or hiding all the answers instead of toggling the thing that was just tapped.
   Keyboard users are not affected: Enter and Space on a focused question or cover still work.
   Listen and Draw work here too. While Listen reads, the answers open when it reaches them.
   The student's own ink needs nothing from this file: draw/draw.js ties every stroke to the part under the pen
   (a question, an answer, or the picture) and keeps it there when answers open or the picture stays in view.
   Without this script, or in the PDF view, every station is simply shown one under the other with its answers.
   Storage is wrapped so the page keeps working where storage is blocked. */
(function () {
  var root = document.documentElement
  if (root.classList.contains('zp-print-view')) return
  if (window.top === window && window.location.hash === '#print') return
  if (!window.zpDock || !window.zpDock.supported) return

  var KEY = 'zp-ospe:' + String(window.location.pathname || '')
  var PASS = 0.6
  var CELEBRATE = 0.8

  function svg(inner) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + inner + '</svg>' }

  var ICON = {
    left: svg('<polyline points="15 18 9 12 15 6"/>'),
    right: svg('<polyline points="9 18 15 12 9 6"/>'),
    check: svg('<polyline points="20 6 9 17 4 12"/>')
  }

  var wrap, ui, tabsEl, head, railEl, barEl, selectEl
  var foot, slotL, slotC, slotR, markChip, midNum, midTitle
  var headEls = {}
  var segs = []
  var railState = { current: -1, done: null, flag: null }
  var stations = []
  var lessonName = ''
  var mode = 'study'
  var swipe = null
  var swipedAt = 0
  var idx = 0
  var shown = null
  var plan = null
  var timer = null
  var saved = { missed: [], last: null }

  /* ---------- small helpers ---------- */
  function readSaved() {
    try {
      var data = JSON.parse(window.localStorage.getItem(KEY) || 'null')
      if (data && Array.isArray(data.missed)) saved = data
    } catch (error) { /* blocked: nothing remembered */ }
  }

  function writeSaved() {
    try { window.localStorage.setItem(KEY, JSON.stringify(saved)) } catch (error) { /* blocked: lasts for this visit */ }
  }

  function el(tag, className, html) {
    var node = document.createElement(tag)
    if (className) node.className = className
    if (html !== undefined) node.innerHTML = html
    return node
  }

  function esc(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  }

  function shuffle(list) {
    var a = list.slice()
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1))
      var t = a[i]
      a[i] = a[j]
      a[j] = t
    }
    return a
  }

  function pad(n) { return n < 10 ? '0' + n : String(n) }
  function add(a, b) { return a + b }
  function number(value, fallback) {
    var n = parseInt(value, 10)
    return isNaN(n) ? fallback : n
  }

  function reduced() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  }

  /* After a real mouse or touch click (event.detail > 0; a keyboard press has 0), the tapped element lets go of
     keyboard focus, so the next Space press is not "pressed" on it again. */
  function dropFocus(event, node) {
    if (!event || !(event.detail > 0) || !node || !node.blur) return
    if (document.activeElement === node) node.blur()
  }

  /* when the page has been scrolled down, a new station starts at the tab row. Otherwise nothing moves. */
  function toTop() {
    var rect = ui.getBoundingClientRect()
    if (rect.top >= 0) return
    try { ui.scrollIntoView({ block: 'start' }) } catch (error) { window.scrollTo(0, (window.pageYOffset || 0) + rect.top - 12) }
  }

  /* puts new content in the panel under the rail and plays its entrance again */
  function swapBar(html) {
    barEl.innerHTML = html
    barEl.classList.remove('is-in')
    void barEl.offsetWidth
    if (html) barEl.classList.add('is-in')
  }

  /* counts a number up (used for the score) */
  function countUp(node, target) {
    if (reduced() || target <= 0) {
      node.textContent = String(target)
      return
    }
    var begin = null
    function step(now) {
      if (begin === null) begin = now
      var t = Math.min(1, (now - begin) / 800)
      node.textContent = String(Math.round(target * (1 - Math.pow(1 - t, 3))))
      if (t < 1) window.requestAnimationFrame(step)
    }
    node.textContent = '0'
    window.requestAnimationFrame(step)
  }

  /* ---------- the tab row ---------- */
  function syncTabs() {
    tabsEl.setAttribute('data-active', mode)
    syncSwipe()
    ;[].forEach.call(tabsEl.querySelectorAll('.zp-tab'), function (tab) {
      var on = tab.getAttribute('data-act') === 'tab-' + mode
      tab.classList.toggle('is-on', on)
      tab.setAttribute('aria-selected', String(on))
    })
    /* a dot on Mock exam while a mock is waiting for the student */
    tabsEl.querySelector('[data-act="tab-mock"]').classList.toggle('has-run', !!(plan && plan.phase !== 'results'))
  }

  /* the clock stops by itself whenever the student leaves the running station */
  function autoPause() {
    if (mode === 'mock' && plan && plan.phase === 'answer' && plan.minutes > 0 && !plan.paused) togglePause()
  }

  function showStudy() {
    if (mode === 'study') return
    autoPause()
    study(idx, true)
  }

  /* the mock comes back exactly where it was left */
  function showMock() {
    if (mode === 'mock') return
    if (!plan) {
      mockSetup()
      return
    }
    if (plan.phase === 'answer') renderAnswer(null, false)
    else if (plan.phase === 'mark') renderMark(false)
    else renderResults(false)
    toTop()
  }

  /* ---------- the header ---------- */
  function buildHead() {
    head = el('div', 'zp-st-head',
      '<div class="zp-st-eyebrow"></div>' +
      '<div class="zp-st-statusrow"><label class="zp-st-status"><span class="zp-st-status-text"></span>' +
        '<svg class="zp-st-caret" viewBox="0 0 24 24" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>' +
        '<select aria-label="Choose a station"></select></label></div>' +
      '<div class="zp-st-timer" hidden></div><div class="zp-st-timebar" hidden><span></span></div>')
    headEls = {
      eyebrow: head.querySelector('.zp-st-eyebrow'),
      statusLabel: head.querySelector('.zp-st-status'),
      statusText: head.querySelector('.zp-st-status-text'),
      timer: head.querySelector('.zp-st-timer'),
      timebar: head.querySelector('.zp-st-timebar')
    }
    selectEl = head.querySelector('select')
  }

  /* o: eyebrow, status, select (the status opens a station list), timer */
  function setHead(o) {
    headEls.eyebrow.textContent = o.eyebrow
    headEls.statusText.textContent = o.status
    headEls.statusLabel.classList.toggle('is-static', !o.select)
    headEls.timer.hidden = !o.timer
    headEls.timebar.hidden = !o.timer
    if (!o.timer) headEls.timer.classList.remove('is-low')
  }

  function rebuildSelect() {
    var options = ''
    stations.forEach(function (st, i) {
      var missed = saved.missed.indexOf(st._n) > -1
      options += '<option value="' + i + '">Station ' + st._n + ' \u00B7 ' + esc(st._topic) + (missed ? ' \u2022' : '') + '</option>'
    })
    selectEl.innerHTML = options
    selectEl.value = String(idx)
  }

  /* ---------- the rail ---------- */
  function buildRail(total, current, interactive, done, flag) {
    railEl.innerHTML = ''
    segs = []
    railState = { current: current, done: done || null, flag: flag || null }
    railEl.setAttribute('role', interactive ? 'group' : 'progressbar')
    if (interactive) railEl.setAttribute('aria-label', 'Stations')
    for (var i = 0; i < total; i++) {
      var item = el('div', 'zp-rail-item')
      var dot = el('span', 'zp-rail-dot')
      var seg = interactive ? el('button', 'zp-rail-seg', '<span></span>') : el('div', 'zp-rail-seg', '<span></span>')
      if (interactive) {
        seg.type = 'button'
        seg.setAttribute('data-go', String(i))
        seg.setAttribute('aria-label', 'Go to station ' + (i + 1))
      }
      item.appendChild(dot)
      item.appendChild(seg)
      railEl.appendChild(item)
      segs.push({ item: item, dot: dot, seg: seg })
    }
    refreshRail()
  }

  function refreshRail() {
    var count = 0
    segs.forEach(function (s, i) {
      var isDone = !!(railState.done && railState.done(i))
      if (isDone) count += 1
      s.item.classList.toggle('is-current', i === railState.current)
      s.item.classList.toggle('is-done', isDone)
      s.dot.classList.toggle('is-flag', !!(railState.flag && railState.flag(i)))
      if (i === railState.current) s.seg.setAttribute('aria-current', 'step')
      else s.seg.removeAttribute('aria-current')
    })
    if (railEl.getAttribute('role') === 'progressbar') {
      railEl.setAttribute('aria-valuemin', '0')
      railEl.setAttribute('aria-valuemax', String(segs.length))
      railEl.setAttribute('aria-valuenow', String(count))
    }
  }

  /* ---------- the bar at the bottom ---------- */
  /* o: cls (extra classes), title, aria, disabled, iconL, iconR */
  function bbtn(act, label, o) {
    o = o || {}
    return '<button type="button" class="zp-btn ' + (o.cls || '') + '" data-act="' + act + '"' +
      (o.title ? ' title="' + o.title + '"' : '') +
      (o.aria ? ' aria-label="' + o.aria + '"' : '') +
      (o.disabled ? ' disabled' : '') + '>' +
      (o.iconL || '') + '<span class="zp-bar-label">' + label + '</span>' + (o.iconR || '') + '</button>'
  }

  /* the middle of the top row: a badge with the number and a title. Leave the number out for none. */
  function setMid(number, title) {
    midNum.textContent = number === '' || number === undefined ? '' : String(number)
    midTitle.textContent = title || ''
  }

  /* left, center and right are the three buttons of the row. count shows your marks on the left of the top row. */
  function setFoot(left, center, right, count) {
    slotL.innerHTML = left || ''
    slotC.innerHTML = center || ''
    slotR.innerHTML = right || ''
    markChip.hidden = !count
    if (count) refreshBar()
  }

  /* ---------- getting the stations ready ---------- */
  function markBox() {
    return el('div', 'zp-sq-tick',
      '<span>How did you do?</span>' +
      '<button type="button" data-mark="got" aria-pressed="false">\u2713 Got it</button>' +
      '<button type="button" data-mark="miss" aria-pressed="false">\u2715 Missed it</button>')
  }

  function prepare() {
    stations.forEach(function (st, i) {
      st._n = i + 1
      st._topic = st.getAttribute('data-topic') || 'General'
      st._title = st.querySelector('.zp-station-title')
      st._name = st.querySelector('.zp-st-name')

      /* every question is one point: marks written in the page are emptied, so Listen never reads them */
      ;[].forEach.call(st.querySelectorAll('.zp-st-marks, .zp-sq-marks'), function (mark) { mark.textContent = '' })

      st._qs = [].slice.call(st.querySelectorAll('.zp-sq > li'))
      if (!st.querySelector('.zp-station-media')) st.classList.add('zp-station--nomedia')

      st._qs.forEach(function (li) {
        li._st = st
        li._question = li.querySelector('.zp-sq-text')
        var answer = li.querySelector('.zp-sq-answer')
        li._hasAnswer = !!answer
        if (!answer) return

        /* the answer grows open: its content sits in two wrappers */
        var inner = el('div', 'zp-sq-answer-in')
        var body = el('div', 'zp-sq-answer-body')
        while (answer.firstChild) body.appendChild(answer.firstChild)
        inner.appendChild(body)
        answer.appendChild(inner)
        body.appendChild(markBox())

        li.setAttribute('data-q', '')
        if (li._question) {
          li._question.setAttribute('role', 'button')
          li._question.setAttribute('tabindex', '0')
          li._question.setAttribute('aria-expanded', 'false')
        }
      })

      /* a numbered cover (data-q="N") belongs to the N-th question of this station and is a button for it */
      st._covers = [].slice.call(st.querySelectorAll('.zp-cover'))
      st._covers.forEach(function (cover) {
        var n = number(cover.getAttribute('data-q'), 0)
        cover._li = n > 0 ? (st._qs[n - 1] || null) : null
        if (!cover._li) return
        cover.classList.add('is-linked')
        cover.setAttribute('role', 'button')
        cover.setAttribute('tabindex', '0')
      })
    })
  }

  /* ---------- the state of a question and of a station ---------- */
  function visibleQs(st) {
    return st._qs.filter(function (li) { return !li.hidden })
  }

  /* every question is one point */
  function scoreOf(st) {
    var qs = visibleQs(st)
    var got = 0
    var missed = 0
    qs.forEach(function (li) {
      if (li.classList.contains('is-got')) got += 1
      else if (li.classList.contains('is-missed')) missed += 1
    })
    return { got: got, total: qs.length, marked: got + missed }
  }

  /* each numbered cover shows the number of its question (its place among the questions shown),
     goes away when that answer is open, and is removed when its question is not part of this run */
  function syncCovers(st) {
    if (!st._covers || !st._covers.length) return
    var vis = visibleQs(st)
    var locked = st.classList.contains('is-locked')
    st._covers.forEach(function (cover) {
      var li = cover._li
      if (!li) return
      var pos = vis.indexOf(li)
      var gone = pos < 0 || li.classList.contains('is-open')
      cover.setAttribute('data-n', pos > -1 ? String(pos + 1) : '')
      cover.classList.toggle('is-gone', gone)
      cover.setAttribute('aria-hidden', String(gone))
      cover.setAttribute('aria-disabled', String(locked))
      cover.setAttribute('tabindex', gone || locked ? '-1' : '0')
      cover.setAttribute('aria-label', 'Structure ' + (pos + 1) + (locked ? '' : ', tap to show its answer'))
    })
  }

  /* the station counts as revealed when every one of its answers is open (the older, unnumbered cover boxes fade away then) */
  function syncStation(st) {
    syncCovers(st)
    var qs = visibleQs(st).filter(function (li) { return li._hasAnswer })
    var all = qs.length > 0 && qs.every(function (li) { return li.classList.contains('is-open') })
    st.classList.toggle('is-revealed', all)
    if (st === shown) refreshBar()
  }

  function setQ(li, open) {
    if (!li._hasAnswer) return
    li.classList.toggle('is-open', open)
    if (li._question) li._question.setAttribute('aria-expanded', String(open))
    syncStation(li._st)
  }

  function toggleQ(li) {
    if (!li || !li._hasAnswer || li._st.classList.contains('is-locked')) return
    setQ(li, !li.classList.contains('is-open'))
  }

  /* tapping a cover opens the answer of its question. The page stays where it is: the label under the cover
     is the answer, and the student is already looking at it */
  function openCover(cover) {
    var li = cover && cover._li
    if (!li || li.hidden || !li._hasAnswer || li._st.classList.contains('is-locked')) return
    if (!li.classList.contains('is-open')) setQ(li, true)
  }

  /* pointing at a question lights up its cover and the other way round (mouse and pen only, harmless on touch) */
  function hot(target, on) {
    if (!target || !target.closest) return
    var cover = target.closest('.zp-cover.is-linked')
    var li = cover ? cover._li : target.closest('.zp-sq > li')
    if (!li || !li._st) return
    li.classList.toggle('is-hot', on)
    li._st._covers.forEach(function (c) {
      if (c._li === li) c.classList.toggle('is-hot', on)
    })
  }

  function setMark(li, value) {
    var current = li.classList.contains('is-got') ? 'got' : (li.classList.contains('is-missed') ? 'miss' : '')
    var next = current === value ? '' : value
    li.classList.toggle('is-got', next === 'got')
    li.classList.toggle('is-missed', next === 'miss')
    ;[].forEach.call(li.querySelectorAll('.zp-sq-tick button'), function (button) {
      var on = button.getAttribute('data-mark') === next
      button.classList.toggle('is-on', on)
      button.setAttribute('aria-pressed', String(on))
    })
    if (li._st === shown) refreshBar()
    else refreshRail()
  }

  /* closes the answers and forgets the marks */
  function resetStation(st) {
    st._qs.forEach(function (li) {
      li.classList.remove('is-open', 'is-got', 'is-missed', 'is-hot')
      if (li._question) li._question.setAttribute('aria-expanded', 'false')
      ;[].forEach.call(li.querySelectorAll('.zp-sq-tick button'), function (button) {
        button.classList.remove('is-on')
        button.setAttribute('aria-pressed', 'false')
      })
    })
    st.classList.remove('is-revealed')
    syncCovers(st)
  }

  /* closes the answers but keeps the marks, so a station you come back to shows how you did */
  function collapseStation(st) {
    st._qs.forEach(function (li) {
      li.classList.remove('is-open')
      if (li._question) li._question.setAttribute('aria-expanded', 'false')
    })
    st.classList.remove('is-revealed')
    syncCovers(st)
  }

  /* keeps the bar and the rail in step */
  function refreshBar() {
    if (!shown || !foot) return
    var score = scoreOf(shown)
    var reveal = foot.querySelector('[data-act="reveal"] .zp-bar-label')
    if (reveal) reveal.textContent = shown.classList.contains('is-revealed') ? 'Hide answers' : 'Show answers'
    markChip.textContent = score.marked + '/' + score.total
    markChip.setAttribute('aria-label', score.marked + ' of ' + score.total + ' answers marked')
    refreshRail()
  }

  function hideAll() {
    stations.forEach(function (st) { st.hidden = true })
    shown = null
  }

  /* dir is 'next' or 'prev': the station slides in from the side you are moving towards */
  function showStation(st, options) {
    hideAll()
    st.hidden = false
    shown = st
    st.classList.remove('zp-st-in-next', 'zp-st-in-prev', 'is-paused')
    if (options.dir && !reduced()) {
      void st.offsetWidth
      st.classList.add('zp-st-in-' + options.dir)
    }
    if (options.reset) resetStation(st)
    else collapseStation(st)
    st.classList.toggle('is-locked', !!options.locked)
    st._qs.forEach(function (li) { li.hidden = !!(options.only && options.only.indexOf(li) < 0) })
    if (st._name) st._name.textContent = options.name || ('Station ' + st._n)
    /* a mock never shows the topic, it would give a hint */
    if (st._title) {
      if (options.mock) st._title.removeAttribute('data-topic')
      else st._title.setAttribute('data-topic', st._topic)
    }
    syncStation(st)
    /* if the Listen player is open, it starts again on the new station */
    if (window.zpListen && window.zpListen.isOpen && window.zpListen.isOpen()) window.zpListen.reload()
  }

  /* ---------- study ---------- */
  function study(index, scroll, dir) {
    mode = 'study'
    var before = idx
    idx = Math.max(0, Math.min(stations.length - 1, index))
    if (!dir && idx !== before) dir = idx > before ? 'next' : 'prev'
    ui.setAttribute('data-view', 'study')
    syncTabs()

    setHead({ eyebrow: lessonName, status: 'Station ' + (idx + 1) + ' / ' + stations.length, select: true, timer: false })
    rebuildSelect()
    buildRail(
      stations.length, idx, true,
      function (i) {
        var s = scoreOf(stations[i])
        return s.total > 0 && s.marked === s.total
      },
      function (i) { return saved.missed.indexOf(stations[i]._n) > -1 }
    )
    swapBar(saved.missed.length ? '<p class="zp-ospe-note"><i></i>Scored below 60 percent in your last mock.</p>' : '')

    setMid(stations[idx]._n, stations[idx]._topic)
    setFoot(
      bbtn('prev', 'Previous', { cls: 'zp-bar-nav', iconL: ICON.left, aria: 'Previous station', title: 'Previous station (\u2190)', disabled: idx === 0 }),
      bbtn('reveal', 'Show answers', { cls: 'zp-bar-wide zp-btn--main', title: 'Show or hide all the answers (Space)' }),
      bbtn('next', 'Next', { cls: 'zp-bar-nav', iconR: ICON.right, aria: 'Next station', title: 'Next station (\u2192)', disabled: idx === stations.length - 1 }),
      true
    )
    showStation(stations[idx], { dir: dir })
    refreshBar()
    if (scroll) toTop()
  }

  function toggleReveal() {
    if (!shown) return
    var open = !shown.classList.contains('is-revealed')
    visibleQs(shown).forEach(function (li) { setQ(li, open) })
  }

  /* ---------- mock: choosing the stations ---------- */
  function pickStations(count) {
    var groups = {}
    var order = []
    stations.forEach(function (st) {
      if (!groups[st._topic]) {
        groups[st._topic] = []
        order.push(st._topic)
      }
      groups[st._topic].push(st)
    })
    var g = order.map(function (topic) { return shuffle(groups[topic]) })
    var total = stations.length
    var n = Math.max(1, Math.min(count, total))
    var every = n >= g.length

    var q
    if (!every) {
      /* fewer places than topics: one station from each of n different topics,
         chosen at random, a bigger topic being a little more likely */
      q = g.map(function () { return 0 })
      var open = g.map(function (list, i) { return i })
      for (var p = 0; p < n; p++) {
        var weight = open.reduce(function (s, i) { return s + g[i].length }, 0)
        var roll = Math.random() * weight
        var chosenTopic = open[open.length - 1]
        for (var k = 0; k < open.length; k++) {
          roll -= g[open[k]].length
          if (roll < 0) {
            chosenTopic = open[k]
            break
          }
        }
        q[chosenTopic] = 1
        open.splice(open.indexOf(chosenTopic), 1)
      }
    } else {
      q = g.map(function (list) { return Math.min(list.length, Math.floor(n * list.length / total)) })
      q = q.map(function (v) { return Math.max(1, v) })
      var sum = q.reduce(add, 0)

      while (sum > n) {
        var most = -1
        q.forEach(function (v, i) {
          if (v > 1 && (most < 0 || v > q[most])) most = i
        })
        if (most < 0) break
        q[most] -= 1
        sum -= 1
      }
      while (sum < n) {
        var pick = -1
        var best = -1
        q.forEach(function (v, i) {
          if (v >= g[i].length) return
          var want = n * g[i].length / total - v + Math.random() * 0.01
          if (want > best) {
            best = want
            pick = i
          }
        })
        if (pick < 0) break
        q[pick] += 1
        sum += 1
      }
    }

    var chosen = []
    g.forEach(function (list, i) { chosen = chosen.concat(list.slice(0, q[i])) })
    return shuffle(chosen)
  }

  /* the questions a station shows in a mock. A question marked data-must is always taken first, even when
     there are more marked questions than places; random questions fill the rest. They stay in the page's order. */
  function pickQuestions(st, count) {
    var all = st._qs
    if (!count || count >= all.length) return all.slice()

    var must = all.filter(function (li) { return li.hasAttribute('data-must') })
    if (must.length >= count) return must

    var rest = all.filter(function (li) { return must.indexOf(li) < 0 })
    var drawn = shuffle(rest).slice(0, count - must.length)
    return all.filter(function (li) { return must.indexOf(li) > -1 || drawn.indexOf(li) > -1 })
  }

  /* ---------- mock: setting it up ---------- */
  function defaults() {
    return {
      n: Math.min(stations.length, Math.max(1, number(wrap.getAttribute('data-mock-stations'), Math.min(10, stations.length)))),
      q: Math.max(0, number(wrap.getAttribute('data-mock-questions'), 0)),
      m: Math.max(0, number(wrap.getAttribute('data-mock-minutes'), 0))
    }
  }

  function mockSetup() {
    stopTimer()
    plan = null
    mode = 'mock'
    ui.setAttribute('data-view', 'setup')
    syncTabs()
    hideAll()
    setHead({ eyebrow: lessonName, status: 'Mock exam', select: false, timer: false })
    buildRail(0, -1, false)
    var d = defaults()
    var maxQ = stations.reduce(function (most, st) { return Math.max(most, st._qs.length) }, 1)
    var topics = []
    stations.forEach(function (st) { if (topics.indexOf(st._topic) < 0) topics.push(st._topic) })
    swapBar(
      '<div class="zp-ospe-form">' +
        '<label>Stations<input type="number" inputmode="numeric" enterkeyhint="go" name="n" min="1" max="' + stations.length + '" value="' + d.n + '"><small>1 to ' + stations.length + '</small></label>' +
        '<label>Questions per station<input type="number" inputmode="numeric" enterkeyhint="go" name="q" min="0" max="' + maxQ + '" value="' + d.q + '"><small>0 = all</small></label>' +
        '<label>Minutes per station<input type="number" inputmode="numeric" enterkeyhint="go" name="m" min="0" max="60" value="' + d.m + '"><small>0 = no timer</small></label>' +
      '</div>' +
      '<p class="zp-ospe-note">Stations are drawn from all ' + topics.length + (topics.length === 1 ? ' topic' : ' topics') + ', in proportion to their size. Every question is one point.</p>'
    )
    setMid('', 'Mock exam')
    setFoot(
      saved.missed.length ? bbtn('retry', 'Retry missed (' + saved.missed.length + ')', { cls: 'zp-bar-wide' }) : '',
      '',
      bbtn('start', 'Start mock', { cls: 'zp-bar-wide zp-btn--main' }),
      false
    )
  }

  function startMock(list) {
    var inputs = {
      n: barEl.querySelector('[name="n"]'),
      q: barEl.querySelector('[name="q"]'),
      m: barEl.querySelector('[name="m"]')
    }
    var d = defaults()
    var n = inputs.n ? Math.max(1, Math.min(stations.length, number(inputs.n.value, d.n))) : d.n
    var q = inputs.q ? Math.max(0, number(inputs.q.value, d.q)) : d.q
    var m = inputs.m ? Math.max(0, Math.min(60, number(inputs.m.value, d.m))) : d.m

    var chosen = list || pickStations(n)
    if (!chosen.length) return
    plan = {
      items: chosen.map(function (st) { return { st: st, qs: pickQuestions(st, q) } }),
      minutes: m,
      k: 0,
      phase: 'answer',
      results: [],
      summary: null,
      endAt: null,
      left: 0,
      paused: false
    }
    renderAnswer('next', true)
    toTop()
  }

  /* ---------- mock: running it ---------- */
  function stopTimer() {
    if (timer) clearInterval(timer)
    timer = null
  }

  function setClock(ms) {
    var seconds = Math.max(0, Math.ceil(ms / 1000))
    headEls.timer.textContent = pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60)
    headEls.timer.classList.toggle('is-low', seconds <= 10)
    headEls.timebar.firstElementChild.style.width = Math.max(0, Math.min(100, ms / (plan.minutes * 60000) * 100)) + '%'
  }

  function tick() {
    if (!plan || !plan.endAt) return
    var left = plan.endAt - Date.now()
    setClock(left)
    if (left <= 0) {
      stopTimer()
      markPhase(true)
    }
  }

  function mockRail(current) {
    buildRail(plan.items.length, current, false, function (i) { return i < plan.k })
  }

  /* draws the running station. fresh is true for a new station (the clock starts) and false when the student
     comes back from Study (the clock stays paused until Resume). */
  function renderAnswer(dir, fresh) {
    stopTimer()
    var item = plan.items[plan.k]
    var timed = plan.minutes > 0
    mode = 'mock'
    plan.phase = 'answer'
    ui.setAttribute('data-view', 'run')
    syncTabs()
    setHead({ eyebrow: lessonName + ' \u00B7 mock', status: 'Station ' + (plan.k + 1) + ' / ' + plan.items.length, select: false, timer: timed })
    mockRail(plan.k)
    swapBar('<p class="zp-ospe-note">Answer from the picture, then tap I\u2019m done.</p>')
    setMid(plan.k + 1, 'Mock station')
    setFoot(
      timed ? bbtn('pause', fresh ? 'Pause' : 'Resume', { cls: 'zp-bar-wide' }) : '',
      '',
      bbtn('done', 'I\u2019m done', { cls: 'zp-bar-wide zp-btn--main', iconR: ICON.check }),
      false
    )
    showStation(item.st, { reset: true, only: item.qs, name: 'Station ' + (plan.k + 1), dir: dir, locked: true, mock: true })
    if (!timed) {
      plan.endAt = null
      return
    }
    if (fresh) {
      plan.left = plan.minutes * 60000
      plan.endAt = Date.now() + plan.left
      plan.paused = false
      headEls.timebar.firstElementChild.style.width = '100%'
      setClock(plan.left)
      timer = setInterval(tick, 250)
    } else {
      plan.paused = true
      plan.endAt = null
      setClock(plan.left)
      shown.classList.add('is-paused')
    }
  }

  function togglePause() {
    if (!plan || !plan.minutes || plan.phase !== 'answer') return
    var label = foot.querySelector('[data-act="pause"] .zp-bar-label')
    if (plan.paused) {
      plan.paused = false
      plan.endAt = Date.now() + plan.left
      timer = setInterval(tick, 250)
      if (shown) shown.classList.remove('is-paused')
      if (label) label.textContent = 'Pause'
    } else {
      plan.paused = true
      plan.left = Math.max(0, plan.endAt - Date.now())
      plan.endAt = null
      stopTimer()
      if (shown) shown.classList.add('is-paused')
      if (label) label.textContent = 'Resume'
    }
  }

  function markPhase(timeUp) {
    stopTimer()
    plan.phase = 'mark'
    plan.paused = false
    plan.timeUp = !!timeUp
    renderMark(true)
  }

  /* draws the marking step: every answer open (so every cover is gone), a Got it or Missed it under each */
  function renderMark(fresh) {
    var item = plan.items[plan.k]
    var last = plan.k === plan.items.length - 1
    mode = 'mock'
    ui.setAttribute('data-view', 'run')
    syncTabs()
    setHead({ eyebrow: lessonName + ' \u00B7 mock', status: 'Station ' + (plan.k + 1) + ' / ' + plan.items.length, select: false, timer: false })
    mockRail(plan.k)
    swapBar('<p class="zp-ospe-note">' + (plan.timeUp ? 'Time is up. ' : '') + 'Check each answer, then tap Got it or Missed it.</p>')
    setMid(plan.k + 1, 'Mark your answers')
    setFoot(
      '',
      '',
      bbtn('next-station', last ? 'See results' : 'Next station', { cls: 'zp-bar-wide zp-btn--main', iconR: last ? ICON.check : ICON.right }),
      true
    )
    showStation(item.st, { reset: false, only: item.qs, name: 'Station ' + (plan.k + 1), locked: false, mock: true })
    visibleQs(item.st).forEach(function (li) { setQ(li, true) })
    refreshBar()
  }

  function nextStation() {
    var item = plan.items[plan.k]
    var score = scoreOf(item.st)
    plan.results.push({ n: item.st._n, topic: item.st._topic, got: score.got, total: score.total })
    if (plan.k + 1 < plan.items.length) {
      plan.k += 1
      plan.timeUp = false
      renderAnswer('next', true)
      toTop()
    } else {
      results()
    }
  }

  /* ---------- mock: the results ---------- */
  function results() {
    stopTimer()
    plan.phase = 'results'
    var got = 0
    var total = 0
    var byTopic = {}
    var order = []
    var missed = []
    plan.results.forEach(function (r) {
      got += r.got
      total += r.total
      if (!byTopic[r.topic]) {
        byTopic[r.topic] = { got: 0, total: 0 }
        order.push(r.topic)
      }
      byTopic[r.topic].got += r.got
      byTopic[r.topic].total += r.total
      if (r.total > 0 && r.got / r.total < PASS) missed.push(r.n)
    })
    plan.summary = { got: got, total: total, percent: total ? Math.round(got / total * 100) : 0, missed: missed, order: order, byTopic: byTopic }

    saved.missed = missed
    saved.last = { got: got, total: total, date: new Date().toISOString().slice(0, 10) }
    writeSaved()
    renderResults(true)
  }

  function renderResults(first) {
    var s = plan.summary
    mode = 'mock'
    hideAll()
    ui.setAttribute('data-view', 'results')
    syncTabs()
    setHead({ eyebrow: lessonName + ' \u00B7 mock', status: 'Results', select: false, timer: false })
    buildRail(plan.items.length, -1, false, function () { return true })

    var rows = s.order.map(function (topic) {
      var t = s.byTopic[topic]
      var p = t.total ? Math.round(t.got / t.total * 100) : 0
      return '<div class="zp-ospe-topic' + (p < PASS * 100 ? ' is-weak' : '') + '"><span>' + esc(topic) + '</span>' +
        '<div class="zp-ospe-bar-track"><span data-w="' + p + '" style="width:0"></span></div><b>' + t.got + ' / ' + t.total + '</b></div>'
    }).join('')

    swapBar(
      '<div class="zp-ospe-result"><h3><span class="zp-ospe-got">' + s.got + '</span> / ' + s.total + ' <small class="zp-ospe-pct">(' + s.percent + '%)</small></h3>' +
      '<p class="zp-ospe-note">Every question was one point. Score by topic:</p>' + rows +
      (s.missed.length
        ? '<p class="zp-ospe-note">Below 60 percent: station ' + s.missed.join(', ') + '. They are marked with a dot in the station list.</p>'
        : '<p class="zp-ospe-note">No station below 60 percent. Well done.</p>') +
      '</div>'
    )
    setMid('', 'Results')
    setFoot(
      bbtn('mode-study', 'Study', { cls: 'zp-bar-wide' }),
      s.missed.length ? bbtn('newmock', 'New mock', { cls: 'zp-bar-wide' }) : '',
      s.missed.length
        ? bbtn('retry-now', 'Retry missed', { cls: 'zp-bar-wide zp-btn--main' })
        : bbtn('newmock', 'New mock', { cls: 'zp-bar-wide zp-btn--main' }),
      false
    )

    /* the numbers count up and the bars fill in */
    countUp(barEl.querySelector('.zp-ospe-got'), s.got)
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(function () {
        ;[].forEach.call(barEl.querySelectorAll('.zp-ospe-bar-track span'), function (bar) {
          bar.style.width = bar.getAttribute('data-w') + '%'
        })
      })
    })
    if (first && s.total && s.got / s.total >= CELEBRATE && window.zpCelebrate) window.zpCelebrate('Score ' + s.percent + '%. Excellent work!')
    toTop()
  }

  function retryList() {
    return stations.filter(function (st) { return saved.missed.indexOf(st._n) > -1 })
  }

  /* ---------- taps and keys ---------- */
  function onClick(event) {
    var go = event.target.closest ? event.target.closest('[data-go]') : null
    if (go) {
      study(number(go.getAttribute('data-go'), 0), true)
      return
    }
    var target = event.target.closest ? event.target.closest('[data-act]') : null
    if (!target || target.disabled) return
    var act = target.getAttribute('data-act')
    if (act === 'tab-study' || act === 'mode-study') showStudy()
    else if (act === 'tab-mock') showMock()
    else if (act === 'prev') study(idx - 1, true, 'prev')
    else if (act === 'next') study(idx + 1, true, 'next')
    else if (act === 'reveal') toggleReveal()
    else if (act === 'start') startMock(null)
    else if (act === 'retry' || act === 'retry-now') startMock(retryList())
    else if (act === 'newmock') mockSetup()
    else if (act === 'pause') togglePause()
    else if (act === 'done') markPhase(false)
    else if (act === 'next-station') nextStation()
  }

  /* ---------- swipe between stations (Study only) ---------- */
  var EDGE = 24          /* a touch that starts this close to the side of the screen is left to the phone */
  var SLOP = 10          /* movement needed before deciding between a swipe and a scroll */

  function zoomed() {
    return !!(window.visualViewport && window.visualViewport.scale > 1.01)
  }

  /* the browser only hands sideways movement to the page while it is not zoomed in */
  function syncSwipe() {
    root.classList.toggle('zp-swipe', mode === 'study' && !zoomed())
  }

  /* puts a dragged station back in its place */
  function release(animate) {
    if (!swipe) return
    var st = swipe.st
    var moved = swipe.axis === 'x'
    swipe = null
    root.classList.remove('zp-st-dragging')
    if (!moved) return
    if (animate && !reduced()) {
      st.classList.add('zp-st-back')
      setTimeout(function () { st.classList.remove('zp-st-back') }, 260)
    }
    st.style.transform = ''
  }

  function onSwipeStart(event) {
    if (event.touches.length !== 1) {
      release(true)
      return
    }
    var touch = event.touches[0]
    swipe = null
    if (mode !== 'study' || !shown || zoomed() || touch.touchType === 'stylus') return
    if (touch.clientX < EDGE || touch.clientX > root.clientWidth - EDGE) return
    if (event.target.closest && event.target.closest('input, select, textarea')) return
    swipe = { st: shown, x: touch.clientX, y: touch.clientY, at: Date.now(), dx: 0, axis: '' }
  }

  function onSwipeMove(event) {
    if (!swipe) return
    if (event.touches.length !== 1) {
      release(true)
      return
    }
    drag(event.touches[0].clientX, event.touches[0].clientY)
  }

  function drag(x, y) {
    var dx = x - swipe.x
    var dy = y - swipe.y
    if (!swipe.axis) {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return
      /* mostly up or down: it is a scroll, leave it alone */
      if (Math.abs(dx) < Math.abs(dy) * 1.5) {
        swipe = null
        return
      }
      swipe.axis = 'x'
      /* the entrance animation would otherwise hold the card still */
      swipe.st.classList.remove('zp-st-in-next', 'zp-st-in-prev', 'zp-st-back')
    }
    swipe.dx = dx
    if (reduced()) return
    /* the card follows the finger a little, and barely moves when there is no station that way */
    var free = window.zpStation.can(dx < 0 ? 1 : -1)
    var offset = Math.max(-70, Math.min(70, dx * (free ? 0.4 : 0.12)))
    swipe.st.style.transform = 'translateX(' + offset + 'px)'
  }

  function onSwipeEnd() {
    if (!swipe || swipe.axis !== 'x') {
      swipe = null
      return
    }
    swipedAt = Date.now()
    var dx = swipe.dx
    var distance = Math.abs(dx)
    var dir = dx < 0 ? 1 : -1
    var far = distance > Math.min(90, Math.max(56, root.clientWidth * 0.18))
    var flick = distance > 34 && distance / Math.max(1, Date.now() - swipe.at) > 0.4
    var go = (far || flick) && window.zpStation.can(dir)
    release(!go)
    if (go) window.zpStation.step(dir)
  }

  function onSwipeCancel() {
    release(true)
  }

  /* ---------- mouse drag ---------- */
  function onMouseStart(event) {
    if (event.pointerType !== 'mouse' || event.button !== 0 || mode !== 'study' || !shown) return
    /* answer text stays selectable */
    if (event.target.closest && event.target.closest('input, select, textarea, a, .zp-sq-answer')) return
    swipe = { st: shown, x: event.clientX, y: event.clientY, at: Date.now(), dx: 0, axis: '', mouse: true }
  }

  function onMouseMove(event) {
    if (!swipe || !swipe.mouse) return
    /* the button was let go outside the window */
    if (!(event.buttons & 1)) {
      release(true)
      return
    }
    drag(event.clientX, event.clientY)
    if (swipe && swipe.axis === 'x') {
      root.classList.add('zp-st-dragging')
      if (window.getSelection) window.getSelection().removeAllRanges()
    }
  }

  function onMouseEnd(event) {
    if (!swipe || !swipe.mouse) return
    root.classList.remove('zp-st-dragging')
    if (event.type === 'pointercancel') release(true)
    else onSwipeEnd()
  }

  /* ---------- two-finger trackpad swipe ---------- */
  var wheelSum = 0
  var wheelUsed = false
  var wheelTimer = null
  var wheelDir = 0       /* the way the last change went */
  var wheelAt = 0        /* when it happened */
  var wheelPeak = 0      /* the fastest point of that swipe */
  var wheelLow = 0       /* the slowest point since then */

  function onWheel(event) {
    /* ctrl with the wheel is a pinch zoom */
    if (mode !== 'study' || !shown || event.ctrlKey || zoomed()) return
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.5) return
    /* a gesture that already changed the station is followed to its end, wherever the pointer is now */
    if (!wheelUsed && !wrap.contains(event.target)) return
    /* stops the browser from treating it as Back or Forward */
    event.preventDefault()
    clearTimeout(wheelTimer)
    wheelTimer = setTimeout(function () {
      wheelSum = 0
      wheelUsed = false
    }, 110)
    var move = event.deltaX * (event.deltaMode === 1 ? 16 : 1)
    var speed = Math.abs(move)
    if (wheelUsed) {
      /* after the fingers lift, a trackpad keeps sending a fading tail. A new swipe shows up as the other direction,
         or as speed climbing again once it had faded, so there is no need to wait for the tail to end */
      if (speed > wheelPeak && wheelLow > wheelPeak * 0.5) wheelPeak = wheelLow = speed
      var turned = move * wheelDir < 0 && speed > 8
      var again = wheelLow < wheelPeak * 0.5 && speed > wheelLow * 2 && speed > wheelLow + 12
      wheelLow = Math.min(wheelLow, speed)
      if (Date.now() - wheelAt < 150 || !(turned || again)) return
      wheelUsed = false
      wheelSum = 0
    }
    wheelSum += move
    if (Math.abs(wheelSum) < 60) return
    wheelUsed = true
    var dir = wheelSum > 0 ? 1 : -1
    wheelDir = dir
    wheelAt = Date.now()
    wheelPeak = wheelLow = speed
    wheelSum = 0
    if (window.zpStation.can(dir)) window.zpStation.step(dir)
  }

  /* tapping anywhere on a question row shows or hides its answer; the buttons inside the answer do their own thing */
  function onPageClick(event) {
    var target = event.target
    if (!target || !target.closest) return
    /* the end of a swipe is not a tap */
    if (Date.now() - swipedAt < 300) return
    var cover = target.closest('.zp-cover.is-linked')
    if (cover) {
      openCover(cover)
      dropFocus(event, cover)
      return
    }
    var mark = target.closest('[data-mark]')
    if (mark) {
      var row = mark.closest('li')
      if (row) setMark(row, mark.getAttribute('data-mark'))
      dropFocus(event, mark)
      return
    }
    if (target.closest('.zp-sq-answer')) return
    var item = target.closest('.zp-sq > li')
    toggleQ(item)
    if (item) dropFocus(event, item._question)
  }

  function onPageKey(event) {
    if (event.key !== 'Enter' && event.key !== ' ') return
    var target = event.target
    if (!target || !target.classList) return
    if (target.classList.contains('zp-sq-text')) {
      event.preventDefault()
      toggleQ(target.closest('li'))
    } else if (target.classList.contains('zp-cover') && target.classList.contains('is-linked')) {
      event.preventDefault()
      openCover(target)
    }
  }

  function onKey(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    var tag = event.target && event.target.tagName
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
    if (window.zpDraw && window.zpDraw.isOpen && window.zpDraw.isOpen()) return
    var role = event.target && event.target.getAttribute ? event.target.getAttribute('role') : null
    var onButton = tag === 'BUTTON' || role === 'button' || role === 'tab'
    var key = event.key

    if (mode === 'study' && shown) {
      if (key === 'ArrowLeft') study(idx - 1, true, 'prev')
      else if (key === 'ArrowRight') study(idx + 1, true, 'next')
      else if ((key === ' ' || key === 'Enter') && !onButton) {
        event.preventDefault()
        toggleReveal()
      } else if (/^[1-9]$/.test(key)) toggleQ(visibleQs(shown)[parseInt(key, 10) - 1])
    } else if (mode === 'mock' && plan && plan.phase === 'mark' && key === 'Enter' && !onButton) {
      event.preventDefault()
      nextStation()
    }
  }

  function init() {
    wrap = document.querySelector('.zp-ospe')
    if (!wrap) return
    stations = [].slice.call(wrap.querySelectorAll('.zp-station'))
    if (!stations.length) return

    var lesson = document.getElementById('zp-lesson')
    lessonName = (lesson && lesson.textContent.trim()) || document.title || 'Stations'

    root.classList.add('zp-station-page')
    readSaved()
    prepare()

    /* the tab row, the header, the rail and the panel for the mock setup and results sit above the stations */
    ui = el('div', 'zp-ospe-ui')
    tabsEl = el('div', 'zp-tabs',
      '<span class="zp-tabs-thumb" aria-hidden="true"></span>' +
      '<button type="button" role="tab" class="zp-tab" data-act="tab-study">Study</button>' +
      '<button type="button" role="tab" class="zp-tab" data-act="tab-mock">Mock exam</button>')
    tabsEl.setAttribute('role', 'tablist')
    tabsEl.setAttribute('aria-label', 'Study or mock exam')
    buildHead()
    railEl = el('div', 'zp-rail')
    barEl = el('div', 'zp-ospe-bar')
    ui.appendChild(tabsEl)
    ui.appendChild(head)
    ui.appendChild(el('div', 'zp-st-divider'))
    ui.appendChild(railEl)
    ui.appendChild(barEl)
    wrap.parentNode.insertBefore(ui, wrap)

    /* the card in the shared dock, outside the lesson column, so text size never scales it */
    foot = el('div', 'zp-station-ui',
      '<div class="zp-dock-top">' +
        '<div class="zp-dock-l"><span class="zp-dchip zp-dchip--static zp-bar-count" title="Answers marked" hidden></span></div>' +
        '<div class="zp-dock-mid"><span class="zp-dock-badge"></span><span class="zp-dock-title"></span></div>' +
        '<div class="zp-dock-r"></div>' +
      '</div>' +
      '<div class="zp-dock-row zp-st-row" role="toolbar" aria-label="Station controls">' +
        '<div class="zp-bar-l"></div><div class="zp-bar-c"></div><div class="zp-bar-r"></div></div>')
    slotL = foot.querySelector('.zp-bar-l')
    slotC = foot.querySelector('.zp-bar-c')
    slotR = foot.querySelector('.zp-bar-r')
    markChip = foot.querySelector('.zp-bar-count')
    midNum = foot.querySelector('.zp-dock-badge')
    midTitle = foot.querySelector('.zp-dock-title')

    window.zpDock.register({
      name: 'station',
      priority: 2,
      label: 'Station controls',
      active: function () { return true },
      mount: function (host) { host.appendChild(foot) },
      unmount: function () {}
    })

    /* what the Listen player needs to move between stations */
    window.zpStation = {
      active: true,
      label: function () {
        return mode === 'study' ? 'Station ' + (idx + 1) + ' of ' + stations.length : 'Station ' + (plan ? plan.k + 1 : '')
      },
      can: function (dir) {
        return mode === 'study' && idx + dir >= 0 && idx + dir < stations.length
      },
      step: function (dir) {
        if (mode === 'study') study(idx + dir, true, dir > 0 ? 'next' : 'prev')
      }
    }

    ui.addEventListener('click', onClick)
    foot.addEventListener('click', onClick)
    selectEl.addEventListener('change', function () { study(number(selectEl.value, 0), true) })
    ui.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && event.target.matches && event.target.matches('.zp-ospe-form input')) startMock(null)
    })
    wrap.addEventListener('click', onPageClick)
    wrap.addEventListener('keydown', onPageKey)
    wrap.addEventListener('touchstart', onSwipeStart, { passive: true })
    wrap.addEventListener('touchmove', onSwipeMove, { passive: true })
    wrap.addEventListener('touchend', onSwipeEnd)
    wrap.addEventListener('touchcancel', onSwipeCancel)
    wrap.addEventListener('pointerdown', onMouseStart)
    window.addEventListener('pointermove', onMouseMove)
    window.addEventListener('pointerup', onMouseEnd)
    window.addEventListener('pointercancel', onMouseEnd)
    window.addEventListener('wheel', onWheel, { passive: false })
    /* dragging a picture must move the station, not the picture */
    wrap.addEventListener('dragstart', function (event) { event.preventDefault() })
    if (window.visualViewport) window.visualViewport.addEventListener('resize', syncSwipe)
    wrap.addEventListener('mouseover', function (event) { hot(event.target, true) })
    wrap.addEventListener('mouseout', function (event) { hot(event.target, false) })
    document.addEventListener('keydown', onKey)

    /* leaving the page, or the browser tab, pauses a running mock */
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') autoPause()
    })
    window.addEventListener('pagehide', autoPause)

    /* while Listen reads an answer, that answer opens by itself (not during a timed station) */
    if (window.MutationObserver) {
      new window.MutationObserver(function (changes) {
        changes.forEach(function (change) {
          var target = change.target
          if (!target.classList || !target.classList.contains('zp-reading')) return
          var answer = target.closest ? target.closest('.zp-sq-answer') : null
          var row = answer ? answer.closest('li') : null
          if (row && row._st && !row._st.classList.contains('is-locked') && !row.classList.contains('is-open')) setQ(row, true)
        })
      }).observe(wrap, { attributes: true, attributeFilter: ['class'], subtree: true })
    }

    study(0, false)
    window.zpDock.refresh()
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
})()
