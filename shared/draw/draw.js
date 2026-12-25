/* DRAW: pen, highlighter and eraser for the student's own notes.
   The Draw button beside the tools button (tools/tools.js) opens the small tool bar.

   The small satisfying things (the way the best note apps work):
   - Draw and hold: draw a shape, then keep the pen (or finger, or mouse) still for a moment and the stroke
     snaps into a clean line, circle, ellipse, triangle or rectangle, with a short morph, a pulse and a tiny buzz.
     While holding a snapped line you can drag to change its length and angle (it clicks to 0, 45 and 90 degrees).
   - The highlighter straightens itself: it draws a straight line from where you start to where you are, and snaps to
     horizontal, so highlighting a line of text is a single clean swipe. The ruler button switches this off or on
     (the pen has it too, off by default). Holding Shift draws one straight line on a computer.
   - Tap the active pen or highlighter again to change its size (thin, medium, thick).
   - A ring shows the tip size and follows the mouse or pen before you touch the page.
   - Erased strokes fade away. Undo and redo bring them back.
   - The bar remembers your colours, sizes and ruler choices.

   HOW THE INK STAYS IN PLACE (the rules the best annotation tools follow):
   1. Every stroke is tied to ONE small part of the lesson (an "anchor"): the smallest part that is under the pen when
      the stroke starts. A part that contains the pen always wins over a bigger one, so a stroke drawn on a question never
      attaches to the picture that sits beside it. Question rows, their text and their answers, a written-question card's
      question and answer, and a quick check's question and answer are separate anchors.
   2. A stroke is stored as a distance from the top-left corner of its anchor, measured in widths of that anchor
      (not as a share of its height). So when an answer opens and the anchor grows downward, the ink above stays put,
      and it still follows when the text size or the screen width changes.
   3. The ink is placed again whenever anything it depends on changes: the window, the text size, the size of an anchor
      (a ResizeObserver watches each one), an answer opening or closing, and every frame of an animation that moves the layout.
      Only the lines that changed are touched, so this stays cheap.
   4. An anchor that is "sticky" (the picture that stays in view beside the questions) holds its own ink inside itself, so the
      ink moves with the picture natively, with no lag and no jumping while scrolling. The answer of a written question, of a
      quick check and of a station question does the same (see RIDERS below): its ink lives inside the answer, so it opens,
      closes, fades and hides together with the answer, and it is cut off at the edge of the answer while that moves.
      Everything else is drawn on one layer over the page.
   5. Ink on a part that is hidden (a station that is not shown, a card filtered out) is hidden with it and comes back when the
      part is shown again. The ink of a closed answer stays inside that answer, so it is simply there again the moment it opens.

   MORE PEN HABITS from note apps:
   - Pressure: the pen draws thicker when pressed harder (freehand pen lines only, on screens and pens that report it).
   - Side button: holding the pen's side button (or using its eraser end) rubs out until the pen lifts.
   - Scribble to erase: scratching back and forth over pen writing with the pen removes it. Highlights are left alone.
   - Two-finger tap: undoes the last step.

   STYLUS AND FINGER (tablets with a pen such as Apple Pencil or S Pen):
   - Until a pen has been used on this device, a finger (or mouse) draws.
   - From the first pen touch on, the pen draws and a finger scrolls and pinch-zooms. The device remembers this.
   - A quick finger tap still works on the lesson underneath (open an answer or a quick check, turn a card), and a swipe scrolls.
     Taps are ignored while the pen is down, just after it lifts (a resting palm), during a pinch and while the page is moving.
   - The "Pen only" button (shown only on pen devices, on by default) lets a finger draw too when it is switched off, for example
     when the pen is flat. That choice is for this visit only and is never saved.

   THE TOOLS (they live in the shared dock at the bottom, dock/dock.js, one row of six 44px buttons):
   pen, highlighter, eraser, hand, undo and "more". Tap the pen or highlighter again for its colours and size.
   "More" holds redo, draw with finger, straight lines, clear all notes and close.

   Notes are saved on this device only (localStorage) and never appear in the PDF.
   Storage is wrapped so the tool keeps working where storage is blocked (notes then last for this visit).
   Notes saved by older versions (stored as shares of the height) still load and still show in the right place.
   Hand tool: switches drawing off so the page scrolls normally. */
(function () {
  var root = document.documentElement
  if (window.top === window && window.location.hash === '#print') return
  if (root.classList.contains('zp-print-view')) return

  var supported = !!(window.PointerEvent && window.zpDock && window.zpDock.supported)
  var KEY = 'zp-ink:' + String(window.location.pathname || '')
  var PREF_KEY = 'zp-draw-prefs'
  var NS = 'http://www.w3.org/2000/svg'
  var PEN_W = [1.6, 2.6, 4.4]
  var HI_W = [11, 16, 24]
  var SIZE_NAMES = ['Thin', 'Medium', 'Thick']
  var ERASE_R = 14
  var MIN_STEP = 1.6
  var MAX_BYTES = 3500000
  var HOLD_MS = 520
  var HOLD_SLOP = 4
  var MORPH_MS = 170
  var TAP_SLOP = 10        /* a finger that moves further than this is scrolling, not tapping */
  var TAP_MS = 500         /* a longer press is not a tap */
  var PEN_REST_MS = 400    /* no taps just after the pen lifts: the hand is often still settling */
  var SCROLL_REST_MS = 150 /* a touch that only stops a moving page is not a tap */
  var SETTLE_MS = 650      /* how long the ink is placed again, every frame, after something starts to move the layout */

  /* a part that has its own pieces: written-question cards and quick checks. Their pieces are separate anchors. */
  var PART_ROOT = '.zp-qa, details.zp-recall'

  /* the answers that open and close: the answer of a written question, of a quick check and of a station question.
     Their ink is kept inside them (see rule 4 above), so it moves, fades and hides together with them. */
  var RIDERS = '.zp-qa-body, .zp-recall-answer, .zp-sq-answer'

  var PEN = [['ink', 'var(--zp-text)', 'Black'], ['red', '#e11d48', 'Red'], ['blue', '#2563eb', 'Blue'], ['green', '#059669', 'Green']]
  var HI = [['y', '#facc15', 'Yellow'], ['g', '#4ade80', 'Green'], ['p', '#f472b6', 'Pink'], ['b', '#60a5fa', 'Blue']]

  function svg(inner) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true">' + inner + '</svg>'
  }

  var ICON = {
    pen: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>'),
    hi: svg('<path d="M9 11l-5 5v4h4l5-5"/><path d="M12 8l4-4 4 4-4 4z"/>'),
    erase: svg('<path d="M7 21h10"/><path d="M5.5 13.5L13 6a2 2 0 0 1 2.8 0l3 3a2 2 0 0 1 0 2.8L11.5 19H8z"/>'),
    hand: svg('<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12"/><path d="M11 5.5V4a1.5 1.5 0 0 1 3 0v8"/><path d="M14 5.5a1.5 1.5 0 0 1 3 0V12"/><path d="M17 8.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.5a6 6 0 0 1-4.8-2.4L4.5 14.5a1.5 1.5 0 0 1 2.4-1.8L8 14"/>'),
    ruler: svg('<rect x="2" y="8" width="20" height="8" rx="1.5"/><path d="M6 8v3M10 8v2M14 8v3M18 8v2"/>'),
    undo: svg('<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>'),
    redo: svg('<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 15-6.7L21 13"/>'),
    clear: svg('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>'),
    done: svg('<polyline points="20 6 9 17 4 12"/>'),
    finger: svg('<path d="M9.5 3v8.5a2.5 2.5 0 0 0 5 0V3"/><path d="M11 11h2"/><path d="M3 19.5c2-2.6 4-2.6 6 0s4 2.6 6 0 4-2.6 6 0"/>')
  }

  var prefs = { pz: 1, hz: 1, ps: false, hs: true, pc: 'ink', hc: 'y', tip: false, pen: false }
  var fingerDraws = false   /* "Pen only" switched off: for this visit only, never saved */
  var strokes = []
  var undoStack = []
  var redoStack = []
  var tool = 'pen'
  var penDown = false      /* true while the pen touches the drawing surface */
  var strokeType = ''      /* what is drawing the current stroke: pen, touch or mouse */
  var penLiftedAt = 0
  var scrolledAt = 0
  var tap = null           /* a finger touch that may still turn out to be a tap */
  var temp = null          /* 'erase' while the pen's side button or eraser end is in use */
  var fingers = null       /* the finger touches that may turn out to be a two-finger tap */
  var opened = false
  var layer = null
  var gMain = null
  var gGhost = null
  var layerW = -1
  var layerH = -1
  var surface = null
  var bar = null
  var ring = null
  var parts = {}
  var frame = 0
  var loopFrame = 0
  var settleUntil = 0
  var saveTimer = null
  var confirmTimer = null
  var pointer = null
  var cur = null
  var live = null
  var erasing = null
  var serial = 0
  var stampCounter = 0
  var hostList = []
  var watcher = null
  var sigCache = typeof WeakMap === 'function' ? new WeakMap() : null

  /* ---------- storage ---------- */
  function load() {
    try {
      var data = JSON.parse(window.localStorage.getItem(KEY) || 'null')
      return data && data.v === 1 && Array.isArray(data.s) ? data.s : []
    } catch (error) {
      return []
    }
  }

  function loadPrefs() {
    try {
      var data = JSON.parse(window.localStorage.getItem(PREF_KEY) || 'null')
      if (data && typeof data === 'object') {
        Object.keys(prefs).forEach(function (key) { if (data[key] !== undefined) prefs[key] = data[key] })
      }
    } catch (error) { /* blocked: defaults */ }
  }

  function savePrefs() {
    try { window.localStorage.setItem(PREF_KEY, JSON.stringify(prefs)) } catch (error) { /* blocked */ }
  }

  /* u = 1 means the points are measured in widths of the anchor (the current way). A stroke without u is an older one,
     measured as shares of the anchor's width and height, and is still drawn that way. */
  function clean(s) {
    var out = { i: s.i, t: s.t, c: s.c, a: s.a, g: s.g, p: s.p }
    if (s.z !== undefined && s.z !== 1) out.z = s.z
    if (s.sh) out.sh = s.sh
    if (s.u) out.u = 1
    return out
  }

  function message(text, tip) {
    if (window.zpDock) window.zpDock.note(text, tip, 4500)
  }

  function save() {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(function () {
      var data = JSON.stringify({ v: 1, s: strokes.map(clean) })
      if (data.length > MAX_BYTES) {
        message('Your notes are too large to save. Clear some ink.')
        return
      }
      try {
        if (strokes.length) window.localStorage.setItem(KEY, data)
        else window.localStorage.removeItem(KEY)
      } catch (error) {
        message('Notes could not be saved on this device.')
      }
    }, 400)
  }

  /* ---------- anchors: the small parts of the page that strokes are tied to ---------- */
  function normal(text) {
    return String(text || '').replace(/\s+/g, ' ').trim()
  }

  function base(el) {
    return el.tagName + ':' + normal(el.textContent).slice(0, 24)
  }

  /* the position of el inside rootEl as child numbers, for example "2.0.1" */
  function pathIn(el, rootEl) {
    var list = []
    var node = el
    while (node && node !== rootEl && node.parentNode) {
      list.unshift([].indexOf.call(node.parentNode.children, node))
      node = node.parentNode
    }
    return list.join('.')
  }

  function computeSignature(el) {
    var station = el.closest ? el.closest('.zp-station') : null
    if (station) {
      var all = document.querySelectorAll('.zp-station')
      return 'ST' + [].indexOf.call(all, station) + ':' + pathIn(el, station)
    }
    var part = el.closest ? el.closest(PART_ROOT) : null
    if (part && part !== el) return base(part) + '#' + pathIn(el, part)
    return base(el)
  }

  /* a name for an anchor that survives reloads. The name is worked out once and remembered. */
  function signature(el) {
    if (sigCache) {
      var hit = sigCache.get(el)
      if (hit) return hit
    }
    var sig = computeSignature(el)
    if (sigCache) sigCache.set(el, sig)
    return sig
  }

  /* true for an answer that opens and closes, whose ink lives inside it */
  function rides(el) {
    return !!(el && el.matches && el.matches(RIDERS))
  }

  function add(el, all, pick, anchor) {
    all.push(el)
    if (anchor !== false) pick.push(el)
  }

  function collectStation(part, all, pick) {
    if (part.tagName === 'OL' && part.classList.contains('zp-sq')) {
      /* the whole list is only kept so that notes from older versions can still find it */
      add(part, all, pick, false)
      ;[].forEach.call(part.children, function (li) {
        add(li, all, pick)
        var text = li.querySelector('.zp-sq-text')
        var answer = li.querySelector('.zp-sq-answer')
        if (text) add(text, all, pick)
        if (answer) add(answer, all, pick)
      })
    } else {
      add(part, all, pick)
    }
  }

  function collect(el, all, pick) {
    var c = el.classList
    /* the search bar is a control, not lesson text: no ink is tied to it */
    if (c.contains('zp-qa-bar') || c.contains('zp-qa-none')) return
    if (c.contains('zp-section') || c.contains('zp-qa-list')) {
      ;[].forEach.call(el.children, function (child) { collect(child, all, pick) })
      return
    }
    if (c.contains('zp-ospe')) {
      ;[].forEach.call(el.children, function (station) {
        ;[].forEach.call(station.children, function (part) { collectStation(part, all, pick) })
      })
      return
    }
    if (c.contains('zp-qa')) {
      add(el, all, pick)
      var q = el.querySelector('.zp-qa-q')
      var body = el.querySelector('.zp-qa-body')
      if (q) add(q, all, pick)
      if (body) add(body, all, pick)
      return
    }
    if (el.tagName === 'DETAILS' && c.contains('zp-recall')) {
      add(el, all, pick)
      var summary = el.querySelector('summary')
      var answer = el.querySelector('.zp-recall-answer')
      if (summary) add(summary, all, pick)
      if (answer) add(answer, all, pick)
      return
    }
    add(el, all, pick)
  }

  /* all: every anchor a saved stroke can be found in. pick: the ones a new stroke may start on. */
  function blocks() {
    var all = []
    var pick = []
    var main = document.querySelector('main')
    if (!main) return { all: all, pick: pick }
    ;[].forEach.call(main.children, function (child) { collect(child, all, pick) })
    return { all: all, pick: pick }
  }

  /* what is known about an anchor right now: its box, whether it can be seen, whether it is sticky.
     One reading per anchor and per pass (the stamp), so the page is never asked twice. */
  function measure(el, stamp) {
    if (el._zpStamp === stamp) return el._zpInfo
    var info = { ok: false }
    var r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) {
      var det = el.closest ? el.closest('details') : null
      var inClosed = det && det !== el && !det.open && !(el.closest('summary'))
      var cs = window.getComputedStyle(el)
      if (!inClosed && cs.visibility !== 'hidden') {
        var ow = el.offsetWidth || r.width
        /* without zoom the real width is the one with decimals: using it keeps the ink exactly where it was drawn */
        if (Math.abs(r.width - ow) < 1) ow = r.width
        var scale = ow ? r.width / ow : 1
        if (!(scale > 0.2 && scale < 5)) scale = 1
        info.ok = true
        info.r = r
        info.sticky = cs.position === 'sticky'
        info.ow = ow
        info.oh = el.offsetHeight || r.height
        info.scale = scale
        info.cl = el.clientLeft || 0
        info.ct = el.clientTop || 0
      }
    }
    el._zpStamp = stamp
    el._zpInfo = info
    return info
  }

  function resolveAll(all) {
    var sigs = all.map(signature)
    var lookup = Object.create(null)
    sigs.forEach(function (sig, i) { if (lookup[sig] === undefined) lookup[sig] = i })
    strokes.forEach(function (s) {
      var el = null
      if (all[s.a] && sigs[s.a] === s.g) el = all[s.a]
      else if (lookup[s.g] !== undefined) el = all[lookup[s.g]]
      s._el = el
    })
  }

  function colorOf(key) {
    var list = PEN.concat(HI)
    for (var i = 0; i < list.length; i++) if (list[i][0] === key) return list[i][1]
    return 'var(--zp-text)'
  }

  function widthOf(type, z) {
    return (type === 'h' ? HI_W : PEN_W)[z === undefined ? 1 : z]
  }

  function isSharp(sh) { return sh === 'l' || sh === 'p' }

  /* ---------- geometry ---------- */
  function dist(a, b) { return Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1])) }

  function pathLength(pts) {
    var total = 0
    for (var i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i])
    return total
  }

  function bbox(pts) {
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
    pts.forEach(function (p) {
      if (p[0] < x0) x0 = p[0]
      if (p[0] > x1) x1 = p[0]
      if (p[1] < y0) y0 = p[1]
      if (p[1] > y1) y1 = p[1]
    })
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }

  function resample(pts, n, closed) {
    var list = closed && dist(pts[0], pts[pts.length - 1]) > 0.5 ? pts.concat([pts[0]]) : pts
    var total = pathLength(list)
    if (!total) return pts.map(function (p) { return p.slice() })
    var step = total / (n - 1)
    var out = [list[0].slice()]
    var carried = 0
    for (var i = 1; i < list.length && out.length < n; i++) {
      var a = list[i - 1]
      var b = list[i]
      var seg = dist(a, b)
      while (carried + seg >= step * out.length - 1e-6 + 0 && out.length < n) {
        var target = step * out.length - carried
        var t = seg ? target / seg : 0
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
        if (t >= 1) break
      }
      carried += seg
    }
    while (out.length < n) out.push(list[list.length - 1].slice())
    return out
  }

  function simplify(pts, epsilon) {
    if (pts.length < 3) return pts.slice()
    var a = pts[0]
    var b = pts[pts.length - 1]
    var far = -1
    var index = 0
    for (var i = 1; i < pts.length - 1; i++) {
      var d = lineDistance(pts[i], a, b)
      if (d > far) {
        far = d
        index = i
      }
    }
    if (far <= epsilon) return [a, b]
    var left = simplify(pts.slice(0, index + 1), epsilon)
    var right = simplify(pts.slice(index), epsilon)
    return left.slice(0, -1).concat(right)
  }

  function lineDistance(p, a, b) {
    var dx = b[0] - a[0]
    var dy = b[1] - a[1]
    var len = Math.sqrt(dx * dx + dy * dy)
    if (!len) return dist(p, a)
    return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len
  }

  /* snaps an end point to 0, 45 or 90 degrees when it is close to one of them */
  function straightEnd(start, point, type) {
    var dx = point[0] - start[0]
    var dy = point[1] - start[1]
    var length = Math.sqrt(dx * dx + dy * dy)
    if (!length) return point
    var angle = Math.atan2(dy, dx) * 180 / Math.PI
    var snapped = Math.round(angle / 45) * 45
    var tolerance = type === 'h' ? 11 : 6
    if (Math.abs(angle - snapped) <= tolerance) {
      var r = snapped * Math.PI / 180
      return [start[0] + length * Math.cos(r), start[1] + length * Math.sin(r)]
    }
    return point
  }

  /* what the stroke is meant to be: a line, an ellipse or circle, a triangle or a rectangle (or nothing) */
  function recognize(pts) {
    if (pts.length < 4) return null
    var length = pathLength(pts)
    if (length < 28) return null
    var first = pts[0]
    var last = pts[pts.length - 1]
    var gap = dist(first, last)
    var box = bbox(pts)
    var diagonal = Math.sqrt(box.w * box.w + box.h * box.h)
    var closed = gap < 0.22 * length && length > 70

    if (!closed) {
      if (gap < 22) return null
      var worst = 0
      pts.forEach(function (p) { worst = Math.max(worst, lineDistance(p, first, last)) })
      if (worst / gap < 0.085) return { kind: 'line', sh: 'l', pts: [first.slice(), last.slice()], closed: false }
      return null
    }

    var cx = box.x + box.w / 2
    var cy = box.y + box.h / 2
    var a = box.w / 2
    var b = box.h / 2
    if (a < 8 || b < 8) return null

    var radii = pts.map(function (p) { return Math.sqrt(Math.pow((p[0] - cx) / a, 2) + Math.pow((p[1] - cy) / b, 2)) })
    var mean = radii.reduce(function (s, v) { return s + v }, 0) / radii.length
    var spread = Math.sqrt(radii.reduce(function (s, v) { return s + (v - mean) * (v - mean) }, 0) / radii.length)
    if (mean > 0.78 && mean < 1.18 && spread < 0.13) {
      if (Math.abs(a - b) / Math.max(a, b) < 0.16) {
        a = b = (a + b) / 2
      }
      var round = []
      for (var i = 0; i <= 72; i++) {
        var t = i / 72 * Math.PI * 2
        round.push([cx + a * Math.cos(t), cy + b * Math.sin(t)])
      }
      return { kind: 'ellipse', sh: 'e', pts: round, closed: true }
    }

    var corners = simplify(pts, 0.07 * diagonal)
    if (corners.length > 2 && dist(corners[0], corners[corners.length - 1]) < 0.22 * length) corners.pop()
    if (corners.length === 3) {
      return { kind: 'triangle', sh: 'p', pts: corners.concat([corners[0]]).map(function (p) { return p.slice() }), closed: true }
    }
    if (corners.length === 4) {
      var tilted = false
      for (var k = 0; k < 4; k++) {
        var p1 = corners[k]
        var p2 = corners[(k + 1) % 4]
        var angle = Math.abs(Math.atan2(p2[1] - p1[1], p2[0] - p1[0]) * 180 / Math.PI) % 90
        if (angle > 14 && angle < 76) tilted = true
      }
      if (!tilted) {
        return {
          kind: 'rectangle',
          sh: 'p',
          pts: [[box.x, box.y], [box.x + box.w, box.y], [box.x + box.w, box.y + box.h], [box.x, box.y + box.h], [box.x, box.y]],
          closed: true
        }
      }
      return { kind: 'quadrilateral', sh: 'p', pts: corners.concat([corners[0]]).map(function (p) { return p.slice() }), closed: true }
    }
    return null
  }

  /* ---------- drawing the layers ---------- */
  function ensureLayer() {
    if (layer) return
    layer = document.createElementNS(NS, 'svg')
    layer.setAttribute('class', 'zp-ink')
    layer.setAttribute('aria-hidden', 'true')
    gMain = document.createElementNS(NS, 'g')
    gGhost = document.createElementNS(NS, 'g')
    layer.appendChild(gMain)
    layer.appendChild(gGhost)
    document.body.appendChild(layer)
  }

  /* A sticky anchor (the picture that stays in view) and an answer that opens and closes hold their own ink,
     so the ink moves with them natively. */
  function hostFor(el) {
    var host = el._zpHost
    if (host) {
      /* another script may have moved the holder (a station answer is rebuilt when the page starts): put it back */
      if (host.svg.parentNode !== el) el.appendChild(host.svg)
      return host
    }
    var box = document.createElementNS(NS, 'svg')
    box.setAttribute('class', 'zp-ink-host')
    box.setAttribute('aria-hidden', 'true')
    if (rides(el)) {
      /* the holder fills the answer, so the answer must be the box it is placed in */
      if (window.getComputedStyle(el).position === 'static') el.style.position = 'relative'
      /* the ink is cut off at the edge of the answer while it opens and closes */
      box.style.overflow = 'hidden'
      /* the answer's own "lines settle in" animation must not touch the ink */
      box.style.animation = 'none'
    }
    var g = document.createElementNS(NS, 'g')
    box.appendChild(g)
    el.appendChild(box)
    host = { svg: box, g: g }
    el._zpHost = host
    hostList.push(el)
    return host
  }

  function pathData(pts, sharp) {
    var d = 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1)
    if (pts.length === 1) return d + ' l0.01 0'
    var i
    if (sharp || pts.length === 2) {
      for (i = 1; i < pts.length; i++) d += ' L' + pts[i][0].toFixed(1) + ' ' + pts[i][1].toFixed(1)
      return d
    }
    for (i = 1; i < pts.length - 1; i++) {
      var mx = (pts[i][0] + pts[i + 1][0]) / 2
      var my = (pts[i][1] + pts[i + 1][1]) / 2
      d += ' Q' + pts[i][0].toFixed(1) + ' ' + pts[i][1].toFixed(1) + ' ' + mx.toFixed(1) + ' ' + my.toFixed(1)
    }
    var last = pts[pts.length - 1]
    return d + ' L' + last[0].toFixed(1) + ' ' + last[1].toFixed(1)
  }

  /* a pressure line: a dot at every point, joined by tapered pieces. Each point is [x, y, thickness factor] */
  function outline(pts, width) {
    var d = ''
    function f(n) { return n.toFixed(2) }
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i]
      var r = width * p[2] / 2
      d += 'M' + f(p[0] - r) + ' ' + f(p[1]) + 'a' + f(r) + ' ' + f(r) + ' 0 1 0 ' + f(2 * r) + ' 0a' +
        f(r) + ' ' + f(r) + ' 0 1 0 ' + f(-2 * r) + ' 0z'
      if (!i) continue
      var q = pts[i - 1]
      var len = dist(q, p)
      if (!len) continue
      var nx = -(p[1] - q[1]) / len
      var ny = (p[0] - q[0]) / len
      var a = width * q[2] / 2
      d += 'M' + f(q[0] + nx * a) + ' ' + f(q[1] + ny * a) + 'L' + f(p[0] + nx * r) + ' ' + f(p[1] + ny * r) +
        'L' + f(p[0] - nx * r) + ' ' + f(p[1] - ny * r) + 'L' + f(q[0] - nx * a) + ' ' + f(q[1] - ny * a) + 'z'
    }
    return d
  }

  /* puts a shape on a path: a filled outline for a pressure line, an ordinary stroked line otherwise */
  function paintPath(path, color, pts, width, sharp) {
    var varies = !sharp && pts[0].length > 2
    var d = varies ? outline(pts, width) : pathData(pts, sharp)
    path.style.fill = varies ? colorOf(color) : ''
    path.style.stroke = varies ? 'none' : colorOf(color)
    if (path._d !== d) {
      path.setAttribute('d', d)
      path._d = d
    }
  }

  function makePath(type, color, pts, z, sharp) {
    var path = document.createElementNS(NS, 'path')
    var width = widthOf(type, z)
    path.setAttribute('class', type === 'h' ? 'zp-ink-h' : 'zp-ink-p')
    paintPath(path, color, pts, width, sharp)
    path.style.strokeWidth = String(width)
    path.style.setProperty('--w', String(width))
    if (type === 'h') path.style.strokeLinecap = 'butt'
    return path
  }

  /* the line of a saved stroke is made once and only changed when its shape or width changes */
  function strokePath(s) {
    if (s._path) return s._path
    var path = document.createElementNS(NS, 'path')
    path.setAttribute('class', s.t === 'h' ? 'zp-ink-h' : 'zp-ink-p')
    path.style.stroke = colorOf(s.c)
    if (s.t === 'h') path.style.strokeLinecap = 'butt'
    path._s = s
    s._path = path
    return path
  }

  function sweep(group, stamp) {
    var node = group.firstChild
    while (node) {
      var next = node.nextSibling
      if (node._s && node._s._seen !== stamp) group.removeChild(node)
      node = next
    }
  }

  function render() {
    frame = 0
    if (!layer && !strokes.length && !live) return
    ensureLayer()

    var stamp = ++stampCounter
    var sx = window.pageXOffset || 0
    var sy = window.pageYOffset || 0
    var width = root.clientWidth
    var height = Math.ceil(document.body.getBoundingClientRect().bottom + sy)
    if (width !== layerW || height !== layerH) {
      layerW = width
      layerH = height
      layer.setAttribute('width', String(width))
      layer.setAttribute('height', String(height))
      layer.style.width = width + 'px'
      layer.style.height = height + 'px'
    }

    if (strokes.length) resolveAll(blocks().all)

    strokes.forEach(function (s) {
      s._d = null
      var el = s._el
      if (!el) return
      var info = measure(el, stamp)
      if (!info.ok) {
        /* a closed answer keeps its ink inside itself, where the answer hides it and shows it again */
        if (rides(el) && el._zpHost && s._path && s._path.parentNode === el._zpHost.g) s._seen = stamp
        return
      }

      var r = info.r
      var w = r.width
      var pts = s.p.map(function (q) {
        var point = [r.left + sx + q[0] * w, r.top + sy + q[1] * (s.u ? w : r.height)]
        if (q.length > 2) point.push(q[2])
        return point
      })
      s._d = pts

      var target = gMain
      var local = pts
      var lineWidth = widthOf(s.t, s.z)
      if (info.sticky || rides(el)) {
        target = hostFor(el).g
        local = s.p.map(function (q) {
          var point = [q[0] * info.ow - info.cl, (s.u ? q[1] * info.ow : q[1] * info.oh) - info.ct]
          if (q.length > 2) point.push(q[2])
          return point
        })
        lineWidth = Math.round(lineWidth / info.scale * 100) / 100
      }

      var path = strokePath(s)
      paintPath(path, s.c, local, lineWidth, isSharp(s.sh))
      if (path._w !== lineWidth) {
        path.style.strokeWidth = String(lineWidth)
        path.style.setProperty('--w', String(lineWidth))
        path._w = lineWidth
      }
      if (path.parentNode !== target) target.appendChild(path)
      s._seen = stamp
    })

    sweep(gMain, stamp)
    hostList.forEach(function (el) { sweep(el._zpHost.g, stamp) })
    if (live && live.path.parentNode !== gMain) gMain.appendChild(live.path)

    watchAnchors()
  }

  function schedule() {
    if (frame) return
    frame = window.requestAnimationFrame(render)
  }

  /* places the ink again, every frame, for a short time: an answer that is opening or a card that is sliding
     moves the layout without any event that says so while it moves */
  function settle(ms) {
    if (!strokes.length && !live) return
    settleUntil = Math.max(settleUntil, Date.now() + (ms || SETTLE_MS))
    if (loopFrame) return
    loopFrame = window.requestAnimationFrame(loop)
  }

  function loop() {
    loopFrame = 0
    render()
    if (Date.now() < settleUntil) loopFrame = window.requestAnimationFrame(loop)
  }

  /* every anchor that holds ink is watched, so ink follows when its anchor changes size */
  function watchAnchors() {
    if (!window.ResizeObserver) return
    if (!watcher) watcher = new window.ResizeObserver(schedule)
    strokes.forEach(function (s) {
      if (s._el && !s._el._zpWatched) {
        s._el._zpWatched = true
        watcher.observe(s._el)
      }
    })
  }

  /* ---------- erasing ---------- */
  function segmentDistance(px, py, ax, ay, bx, by) {
    var dx = bx - ax
    var dy = by - ay
    var len = dx * dx + dy * dy
    var t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0
    var cx = ax + t * dx
    var cy = ay + t * dy
    return Math.sqrt((px - cx) * (px - cx) + (py - cy) * (py - cy))
  }

  function hits(pts, x, y, radius) {
    if (pts.length === 1) return segmentDistance(x, y, pts[0][0], pts[0][1], pts[0][0], pts[0][1]) <= radius
    for (var i = 0; i < pts.length - 1; i++) {
      if (segmentDistance(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) <= radius) return true
    }
    return false
  }

  /* an erased stroke leaves a ghost that fades away */
  function fadeOut(stroke) {
    if (!stroke._d || !gGhost) return
    var ghost = makePath(stroke.t, stroke.c, stroke._d, stroke.z, isSharp(stroke.sh))
    ghost.classList.add('zp-ink-fade')
    gGhost.appendChild(ghost)
    setTimeout(function () { if (ghost.parentNode) ghost.parentNode.removeChild(ghost) }, 280)
  }

  function eraseAt(x, y) {
    var dx = x + (window.pageXOffset || 0)
    var dy = y + (window.pageYOffset || 0)
    var removed = false
    for (var i = strokes.length - 1; i >= 0; i--) {
      var s = strokes[i]
      if (!s._d) continue
      if (hits(s._d, dx, dy, ERASE_R + widthOf(s.t, s.z) / 2)) {
        fadeOut(s)
        strokes.splice(i, 1)
        erasing.push(s)
        removed = true
      }
    }
    if (removed) {
      render()
      buzz(6)
    }
  }

  function buzz(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms) } catch (error) { /* not supported */ }
  }

  /* ---------- pointer handling ---------- */

  /* The anchor for a new stroke: among the parts that can be seen, the one the pen is inside (the smallest, when
     several contain it). When the pen starts in a gap between parts, the nearest part, measured in both directions. */
  function anchorAt(x, y, list, stamp) {
    var best = null
    var bestDistance = 1e12
    var bestArea = 1e12
    list.forEach(function (el) {
      var info = measure(el, stamp)
      if (!info.ok) return
      var r = info.r
      var dx = x < r.left ? r.left - x : (x > r.right ? x - r.right : 0)
      var dy = y < r.top ? r.top - y : (y > r.bottom ? y - r.bottom : 0)
      var d = Math.sqrt(dx * dx + dy * dy)
      var area = r.width * r.height
      if (d < bestDistance - 0.5 || (d <= bestDistance + 0.5 && area < bestArea)) {
        best = el
        bestDistance = d
        bestArea = area
      }
    })
    return best
  }

  function liveUpdate() {
    if (!cur || !live) return
    var pts = cur.pts.map(function (q) {
      var point = [q[0] + cur.sx, q[1] + cur.sy]
      if (q.length > 2) point.push(q[2])
      return point
    })
    var sharp = cur.line || (cur.snapped && isSharp(cur.snapped.sh))
    paintPath(live.path, cur.c, pts, widthOf(cur.t, cur.z), !!sharp && !cur.morphing)
  }

  function dropLive() {
    if (live && live.path && live.path.parentNode) live.path.parentNode.removeChild(live.path)
    live = null
  }

  function addPoint(x, y, pressure) {
    var last = cur.pts[cur.pts.length - 1]
    if (Math.abs(x - last[0]) + Math.abs(y - last[1]) < MIN_STEP) return
    var point = [x, y]
    if (last.length > 2) point.push(thickness(pressure, last[2]))
    cur.pts.push(point)
  }

  /* 0.5 pressure is the chosen size; lighter is thinner, harder is thicker. Smoothed so the line does not wobble. */
  function thickness(pressure, before) {
    var f = Math.max(0.45, Math.min(1.6, 0.45 + 1.1 * (pressure || 0.5)))
    if (before !== undefined) f = before * 0.6 + f * 0.4
    return Math.round(f * 100) / 100
  }

  /* the side button (2) or the eraser end (32) of a pen */
  function penButton(event) {
    return event.pointerType === 'pen' && (event.button === 2 || event.button === 5 || (event.buttons & 34) !== 0)
  }

  /* drops the stroke in progress and puts back anything it had rubbed out */
  function undoStroke() {
    if (erasing) erasing.forEach(function (s) { strokes.push(s) })
    erasing = null
    abortStroke()
    render()
  }

  function startErasing(x, y) {
    erasing = []
    render()
    eraseAt(x, y)
  }

  /* how many times the line turns back on itself, left and right or up and down */
  function turns(pts, k) {
    var count = 0
    var dir = 0
    var edge = pts[0][k]
    pts.forEach(function (p) {
      var v = p[k]
      if (!dir) {
        if (Math.abs(v - edge) > 12) {
          dir = v > edge ? 1 : -1
          edge = v
        }
      } else if ((v - edge) * dir > 0) {
        edge = v
      } else if ((edge - v) * dir > 12) {
        count += 1
        dir = -dir
        edge = v
      }
    })
    return count
  }

  function crosses(a, b, c, d) {
    function side(p, q, r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) }
    return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
  }

  /* scratching back and forth over pen writing removes it. Writing and shading that touch nothing stay as ink. */
  function scribbleErase() {
    var pts = cur.pts.map(function (q) { return [q[0] + cur.sx, q[1] + cur.sy] })
    var box = bbox(pts)
    if (Math.max(turns(pts, 0), turns(pts, 1)) < 4) return false
    if (pathLength(pts) < 3 * Math.sqrt(box.w * box.w + box.h * box.h)) return false
    var gone = strokes.filter(function (s) {
      if (s.t !== 'p' || !s._d) return false
      var inside = s._d.every(function (p) {
        return p[0] >= box.x - 6 && p[0] <= box.x + box.w + 6 && p[1] >= box.y - 6 && p[1] <= box.y + box.h + 6
      })
      var hit = 0
      for (var i = 1; i < pts.length; i++) {
        for (var j = 1; j < s._d.length; j++) {
          if (crosses(pts[i - 1], pts[i], s._d[j - 1], s._d[j])) hit += 1
          if (hit > 1 || (hit && inside)) return true
        }
      }
      /* a dot, such as the one on an i */
      return inside && pathLength(s._d) < 6 && hits(pts, s._d[0][0], s._d[0][1], 8)
    })
    if (!gone.length) return false
    gone.forEach(function (s) {
      fadeOut(s)
      strokes.splice(strokes.indexOf(s), 1)
    })
    undoStack.push({ k: 'del', list: gone })
    redoStack = []
    buzz(12)
    return true
  }

  /* ---------- two-finger tap: undo ---------- */
  function fingerTouches(list) {
    return [].filter.call(list, function (t) { return t.touchType !== 'stylus' })
  }

  function gestureStart(event) {
    var list = fingerTouches(event.touches)
    if (penDown || Date.now() - penLiftedAt < 250) {
      fingers = null
      return
    }
    if (list.length === 1) fingers = { at: Date.now(), most: 1, spots: {}, bad: false }
    if (!fingers) return
    list.forEach(function (t) {
      if (!fingers.spots[t.identifier]) fingers.spots[t.identifier] = [t.clientX, t.clientY]
    })
    fingers.most = Math.max(fingers.most, list.length)
    /* the first finger of a two-finger tap must not leave a dot behind */
    if (list.length > 1 && pointer !== null && strokeType === 'touch' && Date.now() - fingers.at < 250) undoStroke()
  }

  function gestureMove(event) {
    if (!fingers) return
    fingerTouches(event.touches).forEach(function (t) {
      var spot = fingers.spots[t.identifier]
      if (spot && dist(spot, [t.clientX, t.clientY]) > 12) fingers.bad = true
    })
  }

  function gestureEnd(event) {
    if (!fingers || fingerTouches(event.touches).length) return
    var g = fingers
    fingers = null
    if (event.type === 'touchend' && g.most === 2 && !g.bad && !penDown && Date.now() - g.at < 350 && undoStack.length) {
      undo()
      buzz(8)
    }
  }

  /* hold still after drawing: the stroke becomes the clean shape it was meant to be */
  function armHold() {
    if (!cur) return
    clearTimeout(cur.timer)
    if (cur.line || cur.snapped) return
    cur.timer = setTimeout(trySnap, HOLD_MS)
  }

  function trySnap() {
    if (!cur || cur.snapped || cur.pts.length < 4) return
    var found = recognize(cur.pts)
    if (!found && cur.t === 'h' && pathLength(cur.pts) > 30) {
      var first = cur.pts[0]
      var last = cur.pts[cur.pts.length - 1]
      found = { kind: 'line', sh: 'l', pts: [first.slice(), straightEnd(first, last, 'h')], closed: false }
    }
    if (!found) return
    snapTo(found)
  }

  function snapTo(found) {
    var from = resample(cur.pts, 64, false)
    var to = resample(found.pts, 64, found.closed)
    if (found.closed) {
      var best = 0
      var bestDistance = 1e9
      for (var i = 0; i < to.length - 1; i++) {
        var d = dist(to[i], from[0])
        if (d < bestDistance) {
          bestDistance = d
          best = i
        }
      }
      to = to.slice(best, to.length - 1).concat(to.slice(0, best)).concat([to[best]])
    }
    cur.snapped = { kind: found.kind, sh: found.sh, start: found.pts[0].slice(), target: found.pts.map(function (p) { return p.slice() }) }
    cur.morphing = true
    buzz(12)
    if (live && live.path) {
      live.path.classList.add('zp-ink-snap')
      setTimeout(function () { if (live && live.path) live.path.classList.remove('zp-ink-snap') }, 260)
    }
    var begin = null
    function step(now) {
      if (!cur) return
      if (begin === null) begin = now
      var t = Math.min(1, (now - begin) / MORPH_MS)
      var eased = 1 - Math.pow(1 - t, 3)
      cur.pts = from.map(function (p, k) { return [p[0] + (to[k][0] - p[0]) * eased, p[1] + (to[k][1] - p[1]) * eased] })
      liveUpdate()
      if (t < 1) {
        window.requestAnimationFrame(step)
      } else {
        cur.morphing = false
        cur.pts = found.pts.map(function (p) { return p.slice() })
        liveUpdate()
      }
    }
    window.requestAnimationFrame(step)
  }

  function onDown(event) {
    if (event.pointerType === 'pen') {
      penDown = true
      notePen()
      /* a palm or finger that landed first gives way to the pen */
      if (pointer !== null && strokeType === 'touch') abortStroke()
    } else if (event.pointerType === 'touch' && (penDown || fingerScrolls())) {
      return
    }
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (pointer !== null) return
    event.preventDefault()
    try { surface.setPointerCapture(event.pointerId) } catch (error) { /* ignore */ }
    pointer = event.pointerId
    strokeType = event.pointerType
    temp = penButton(event) ? 'erase' : null
    if (event.pointerType === 'touch') hideRing()
    else updateRing()

    if ((temp || tool) === 'erase') {
      startErasing(event.clientX, event.clientY)
      return
    }

    var stamp = ++stampCounter
    var pack = blocks()
    var anchor = anchorAt(event.clientX, event.clientY, pack.pick, stamp)
    if (!anchor) {
      pointer = null
      return
    }
    var type = tool === 'pen' ? 'p' : 'h'
    var color = tool === 'pen' ? prefs.pc : prefs.hc
    var z = tool === 'pen' ? prefs.pz : prefs.hz
    var rect = anchor.getBoundingClientRect()
    ensureLayer()
    cur = {
      t: type,
      c: color,
      z: z,
      a: pack.all.indexOf(anchor),
      g: signature(anchor),
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      sx: window.pageXOffset || 0,
      sy: window.pageYOffset || 0,
      sticky: !!measure(anchor, stamp).sticky,
      pts: [type === 'p' && event.pointerType === 'pen'
        ? [event.clientX, event.clientY, thickness(event.pressure)]
        : [event.clientX, event.clientY]],
      start: [event.clientX, event.clientY],
      holdAt: [event.clientX, event.clientY],
      line: !!(type === 'p' ? prefs.ps : prefs.hs) || !!event.shiftKey,
      snapped: null,
      morphing: false,
      timer: null
    }
    live = { path: makePath(type, color, [[event.clientX + cur.sx, event.clientY + cur.sy]], z, false) }
    gMain.appendChild(live.path)
    armHold()
  }

  function onMove(event) {
    if (event.pointerId !== pointer) return
    var events = event.getCoalescedEvents ? event.getCoalescedEvents() : []
    if (!events.length) events = [event]
    /* the side button pressed after the pen already touched */
    if (cur && penButton(event)) {
      var id = pointer
      var type = strokeType
      abortStroke()
      pointer = id
      strokeType = type
      temp = 'erase'
      updateRing()
      startErasing(event.clientX, event.clientY)
    }
    if ((temp || tool) === 'erase') {
      events.forEach(function (e) { eraseAt(e.clientX, e.clientY) })
      return
    }
    if (!cur) return
    /* if the page moves during the stroke, the ink stays on the words (a sticky picture does not move) */
    var movedX = cur.sticky ? 0 : (window.pageXOffset || 0) - cur.sx
    var movedY = cur.sticky ? 0 : (window.pageYOffset || 0) - cur.sy
    events.forEach(function (e) {
      var point = [e.clientX + movedX, e.clientY + movedY]
      if (cur.snapped) {
        /* a snapped line can still be pulled to a new length and angle */
        if (cur.snapped.kind === 'line' && !cur.morphing && dist(point, cur.holdAt) > HOLD_SLOP) {
          cur.pts = [cur.snapped.start, straightEnd(cur.snapped.start, point, cur.t)]
        }
        return
      }
      if (cur.line || e.shiftKey) {
        cur.line = true
        clearTimeout(cur.timer)
        cur.pts = [cur.start, straightEnd(cur.start, point, cur.t)]
        return
      }
      addPoint(point[0], point[1], e.pressure)
      if (dist(point, cur.holdAt) > HOLD_SLOP) {
        cur.holdAt = point
        armHold()
      }
    })
    liveUpdate()
  }

  function round(value) {
    return Math.round(value * 10000) / 10000
  }

  function onUp(event) {
    if (event.pointerId !== pointer) return
    pointer = null
    try { surface.releasePointerCapture(event.pointerId) } catch (error) { /* ignore */ }

    var erased = (temp || tool) === 'erase'
    temp = null
    updateRing()

    if (erased) {
      if (erasing && erasing.length) {
        undoStack.push({ k: 'del', list: erasing })
        redoStack = []
        save()
      }
      erasing = null
      updateButtons()
      return
    }
    if (!cur) return
    clearTimeout(cur.timer)

    if (strokeType === 'pen' && cur.t === 'p' && !cur.snapped && !cur.line && scribbleErase()) {
      cur = null
      dropLive()
      render()
      save()
      updateButtons()
      return
    }

    var points = cur.pts
    if (cur.snapped && cur.morphing) points = cur.snapped.target || points
    if (points.length === 1) points = [points[0], points[0].slice()]
    var r = cur.rect
    var w = r.width || 1
    serial += 1
    /* measured from the top-left corner of the anchor, in widths of the anchor (u = 1) */
    var stroke = {
      i: Date.now().toString(36) + serial,
      t: cur.t,
      c: cur.c,
      z: cur.z,
      a: cur.a,
      g: cur.g,
      u: 1,
      p: points.map(function (q) {
        var point = [round((q[0] - r.left) / w), round((q[1] - r.top) / w)]
        if (q.length > 2) point.push(q[2])
        return point
      })
    }
    if (cur.snapped) stroke.sh = cur.snapped.sh
    else if (cur.line) stroke.sh = 'l'
    strokes.push(stroke)
    undoStack.push({ k: 'add', s: stroke })
    if (undoStack.length > 150) undoStack.shift()
    redoStack = []
    cur = null
    dropLive()
    render()
    save()
    updateButtons()
  }

  function onCancel(event) {
    if (event.pointerId !== pointer) return
    pointer = null
    temp = null
    if (cur) clearTimeout(cur.timer)
    cur = null
    dropLive()
    if (erasing && erasing.length) {
      undoStack.push({ k: 'del', list: erasing })
      save()
    }
    erasing = null
    render()
  }

  /* ---------- pen draws, finger scrolls ---------- */
  function fingerScrolls() {
    return !!(prefs.pen && !fingerDraws)
  }

  /* 'manipulation' lets the browser scroll and pinch-zoom; an empty value keeps the stylesheet's 'none' */
  function paintInput() {
    if (!surface) return
    surface.style.touchAction = fingerScrolls() ? 'manipulation' : ''
    parts.finger.hidden = !prefs.pen
    /* the button says what is on: Pen only is on until the student switches it off */
    parts.finger.classList.toggle('is-on', !fingerDraws)
    parts.finger.setAttribute('aria-pressed', String(!fingerDraws))
  }

  function notePen() {
    if (prefs.pen) return
    prefs.pen = true
    savePrefs()
    paintInput()
    message('Pen found: the pen draws and your finger scrolls.', true)
  }

  function toggleFinger() {
    fingerDraws = !fingerDraws
    paintInput()
    message(fingerDraws ? 'Pen only is off: your finger draws too.' : 'Pen only: the pen draws and your finger scrolls.', true)
  }

  /* The pen must never scroll the page. Safari marks a pen touch as 'stylus'; other browsers send the pen's
     pointer event first, which sets penDown. While the pen is down this also stops a resting palm. */
  function holdPage(event) {
    var stylus = penDown
    var list = event.changedTouches
    for (var i = 0; !stylus && i < list.length; i++) stylus = list[i].touchType === 'stylus'
    if (stylus && event.cancelable) event.preventDefault()
  }

  function penLifted(event) {
    if (event.pointerType !== 'pen') return
    penDown = false
    penLiftedAt = Date.now()
  }

  /* ---------- a finger tap reaches the lesson under the drawing surface ---------- */
  function tapStart(event) {
    if (event.pointerType === 'pen') tap = null
    if (event.pointerType !== 'touch' || !fingerScrolls()) return
    var now = Date.now()
    /* a second finger means a pinch, not a tap */
    if (!event.isPrimary) {
      tap = null
      return
    }
    if (penDown || now - penLiftedAt < PEN_REST_MS || now - scrolledAt < SCROLL_REST_MS) {
      tap = null
      return
    }
    tap = { id: event.pointerId, x: event.clientX, y: event.clientY, at: now }
  }

  function tapMove(event) {
    if (!tap || event.pointerId !== tap.id) return
    if (Math.abs(event.clientX - tap.x) > TAP_SLOP || Math.abs(event.clientY - tap.y) > TAP_SLOP) tap = null
  }

  /* the browser cancels the pointer when it starts to scroll or zoom */
  function tapCancel(event) {
    if (tap && event.pointerId === tap.id) tap = null
  }

  function tapEnd(event) {
    if (!tap || event.pointerId !== tap.id) return
    var start = tap
    tap = null
    if (penDown || Date.now() - start.at > TAP_MS) return
    surface.style.pointerEvents = 'none'
    var el = document.elementFromPoint(start.x, start.y)
    surface.style.pointerEvents = ''
    /* an icon inside a button has no click() of its own */
    while (el && !el.click) el = el.parentNode
    if (!el) return
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') el.focus()
    if (el.tagName === 'SELECT') {
      try { el.showPicker() } catch (error) { el.focus() }
      return
    }
    el.click()
  }

  /* drops the stroke in progress without saving it */
  function abortStroke() {
    if (cur) clearTimeout(cur.timer)
    cur = null
    dropLive()
    if (erasing && erasing.length) {
      undoStack.push({ k: 'del', list: erasing })
      save()
    }
    erasing = null
    pointer = null
    temp = null
  }

  /* ---------- the ring that shows the tip ---------- */
  function ringSize() {
    if ((temp || tool) === 'erase') return ERASE_R * 2
    if ((temp || tool) === 'pen') return Math.max(8, PEN_W[prefs.pz] + 5)
    return HI_W[prefs.hz]
  }

  function updateRing() {
    if (!ring) return
    var size = ringSize()
    ring.style.width = size + 'px'
    ring.style.height = size + 'px'
    ring.style.marginLeft = (-size / 2) + 'px'
    ring.style.marginTop = (-size / 2) + 'px'
    ring.className = 'zp-draw-ring is-' + (temp || tool)
    var color = (temp || tool) === 'pen' ? colorOf(prefs.pc) : ((temp || tool) === 'hi' ? colorOf(prefs.hc) : '')
    ring.style.setProperty('--ring', color || 'var(--zp-muted)')
  }

  function hideRing() {
    if (ring) ring.hidden = true
  }

  function onHover(event) {
    if (!opened || tool === 'hand' || event.pointerType === 'touch') {
      hideRing()
      return
    }
    ring.hidden = false
    ring.style.transform = 'translate(' + event.clientX + 'px,' + event.clientY + 'px)'
  }

  /* ---------- undo, redo, clear ---------- */
  function undo() {
    var op = undoStack.pop()
    if (!op) return
    if (op.k === 'add') {
      var at = strokes.indexOf(op.s)
      if (at > -1) strokes.splice(at, 1)
    } else {
      op.list.forEach(function (s) { strokes.push(s) })
    }
    redoStack.push(op)
    render()
    save()
    updateButtons()
  }

  function redo() {
    var op = redoStack.pop()
    if (!op) return
    if (op.k === 'add') {
      strokes.push(op.s)
    } else {
      op.list.forEach(function (s) {
        var at = strokes.indexOf(s)
        if (at > -1) strokes.splice(at, 1)
      })
    }
    undoStack.push(op)
    render()
    save()
    updateButtons()
  }

  function clearAll() {
    if (!strokes.length) return
    if (!parts.clear.classList.contains('is-confirm')) {
      parts.clear.classList.add('is-confirm')
      message('Tap Clear again to remove all your notes.')
      clearTimeout(confirmTimer)
      confirmTimer = setTimeout(resetConfirm, 3500)
      return
    }
    resetConfirm()
    strokes.forEach(fadeOut)
    undoStack.push({ k: 'del', list: strokes.slice() })
    redoStack = []
    strokes = []
    render()
    save()
    updateButtons()
  }

  function resetConfirm() {
    clearTimeout(confirmTimer)
    if (!parts.clear) return
    parts.clear.classList.remove('is-confirm')
    message('')
  }

  /* ---------- the tool bar ---------- */
  function updateButtons() {
    if (!bar) return
    parts.undo.disabled = !undoStack.length
    parts.redo.disabled = !redoStack.length
    parts.clear.disabled = !strokes.length
  }

  /* the colours and sizes of the active pen or highlighter. They are always on the bar, so the layout never jumps:
     with the eraser or the hand they stay in place and are dimmed. */
  function buildSwatches() {
    var live = tool === 'pen' || tool === 'hi'
    var set = tool === 'hi' ? HI : PEN
    var current = tool === 'hi' ? prefs.hc : prefs.pc
    var size = tool === 'hi' ? prefs.hz : prefs.pz
    parts.colors.innerHTML = ''
    parts.sizes.innerHTML = ''
    set.forEach(function (entry) {
      var button = document.createElement('button')
      button.type = 'button'
      button.className = 'zp-draw-sw' + (live && entry[0] === current ? ' is-on' : '')
      button.style.setProperty('--c', entry[1])
      button.setAttribute('data-color', entry[0])
      button.setAttribute('aria-label', entry[2])
      button.setAttribute('aria-pressed', String(live && entry[0] === current))
      button.disabled = !live
      parts.colors.appendChild(button)
    })
    SIZE_NAMES.forEach(function (name, index) {
      var button = document.createElement('button')
      button.type = 'button'
      button.className = 'zp-draw-size' + (live && index === size ? ' is-on' : '')
      button.setAttribute('data-size', String(index))
      button.setAttribute('aria-label', name + ' size')
      button.setAttribute('aria-pressed', String(live && index === size))
      button.innerHTML = '<span></span>'
      button.disabled = !live
      parts.sizes.appendChild(button)
    })
  }

  function paintTool() {
    ;['pen', 'hi', 'erase', 'hand'].forEach(function (name) {
      parts[name].classList.toggle('is-on', name === tool)
      parts[name].setAttribute('aria-pressed', String(name === tool))
    })
    parts.pen.setAttribute('data-size', String(prefs.pz))
    parts.hi.setAttribute('data-size', String(prefs.hz))
    var ruled = tool === 'pen' ? prefs.ps : prefs.hs
    parts.straight.disabled = !(tool === 'pen' || tool === 'hi')
    parts.straight.classList.toggle('is-on', !!ruled)
    parts.straight.setAttribute('aria-pressed', String(!!ruled))
  }

  function setTool(next) {
    tool = next
    surface.hidden = tool === 'hand'
    surface.style.cursor = tool === 'erase' ? 'cell' : 'crosshair'
    paintTool()
    buildSwatches()
    updateRing()
    if (tool === 'hand') hideRing()
  }

  function setSize(index) {
    if (tool === 'pen') prefs.pz = index
    else if (tool === 'hi') prefs.hz = index
    else return
    savePrefs()
    paintTool()
    buildSwatches()
    updateRing()
  }

  function toggleStraight() {
    if (tool === 'pen') prefs.ps = !prefs.ps
    else if (tool === 'hi') prefs.hs = !prefs.hs
    else return
    savePrefs()
    paintTool()
    var on = tool === 'pen' ? prefs.ps : prefs.hs
    message(on ? 'Straight lines on' : 'Straight lines off. Hold still at the end of a stroke to straighten it.', true)
  }

  function button(act, label, icon, extra) {
    return '<button type="button" class="zp-draw-btn" data-act="' + act + '" aria-label="' + label + '" title="' + label + '"' + (extra || '') + '>' + icon + '</button>'
  }

  function item(act, label, icon) {
    return '<button type="button" class="zp-draw-item" data-act="' + act + '">' + icon + '<span>' + label + '</span></button>'
  }

  function ensureUi() {
    if (bar) return
    surface = document.createElement('div')
    surface.className = 'zp-draw-surface'
    surface.hidden = true
    document.body.appendChild(surface)

    ring = document.createElement('div')
    ring.className = 'zp-draw-ring'
    ring.hidden = true
    ring.setAttribute('aria-hidden', 'true')
    document.body.appendChild(ring)

    /* the card is made by the shared dock, under the main card */
    bar = window.zpDock.drawCard()
    bar.classList.add('zp-draw-bar')
    bar.innerHTML =
      '<div class="zp-draw-row" role="toolbar" aria-label="Drawing tools">' +
        '<div class="zp-draw-group">' +
          button('pen', 'Pen', ICON.pen) +
          button('hi', 'Highlighter', ICON.hi) +
          button('erase', 'Eraser', ICON.erase) +
          button('hand', 'Hand: scroll the page', ICON.hand) +
        '</div>' +
        '<div class="zp-draw-group">' +
          button('undo', 'Undo', ICON.undo) +
          button('redo', 'Redo', ICON.redo) +
        '</div>' +
        '<div class="zp-draw-style">' +
          '<div class="zp-draw-group zp-draw-colors" role="group" aria-label="Colour"></div>' +
          '<div class="zp-draw-group zp-draw-sizes" role="group" aria-label="Size"></div>' +
        '</div>' +
        '<div class="zp-draw-group">' +
          '<button type="button" class="zp-draw-pill" data-act="finger" aria-pressed="true" title="Only the pen draws. Your finger scrolls.">' + ICON.pen + '<span>Pen only</span></button>' +
          button('straight', 'Straight lines', ICON.ruler) +
        '</div>' +
        '<div class="zp-draw-group">' +
          button('clear', 'Clear all notes', ICON.clear) +
          button('done', 'Close drawing', ICON.done) +
        '</div>' +
      '</div>'

    parts = {
      pen: bar.querySelector('[data-act="pen"]'),
      hi: bar.querySelector('[data-act="hi"]'),
      erase: bar.querySelector('[data-act="erase"]'),
      hand: bar.querySelector('[data-act="hand"]'),
      finger: bar.querySelector('[data-act="finger"]'),
      straight: bar.querySelector('[data-act="straight"]'),
      undo: bar.querySelector('[data-act="undo"]'),
      redo: bar.querySelector('[data-act="redo"]'),
      clear: bar.querySelector('[data-act="clear"]'),
      colors: bar.querySelector('.zp-draw-colors'),
      sizes: bar.querySelector('.zp-draw-sizes')
    }

    bar.addEventListener('click', function (event) {
      var swatch = event.target.closest ? event.target.closest('.zp-draw-sw') : null
      if (swatch) {
        if (tool === 'pen') prefs.pc = swatch.getAttribute('data-color')
        else prefs.hc = swatch.getAttribute('data-color')
        savePrefs()
        buildSwatches()
        updateRing()
        return
      }
      var sized = event.target.closest ? event.target.closest('.zp-draw-size') : null
      if (sized) {
        setSize(parseInt(sized.getAttribute('data-size'), 10))
        return
      }
      var target = event.target.closest ? event.target.closest('[data-act]') : null
      if (!target || target.disabled) return
      var act = target.getAttribute('data-act')
      if (act === 'pen' || act === 'hi' || act === 'erase' || act === 'hand') setTool(act)
      else if (act === 'finger') toggleFinger()
      else if (act === 'straight') toggleStraight()
      else if (act === 'undo') undo()
      else if (act === 'redo') redo()
      else if (act === 'clear') clearAll()
      else if (act === 'done') close()
    })

    surface.addEventListener('pointerdown', onDown)
    surface.addEventListener('pointerdown', tapStart)
    surface.addEventListener('pointermove', tapMove)
    surface.addEventListener('pointerup', tapEnd)
    surface.addEventListener('pointercancel', tapCancel)
    window.addEventListener('scroll', function () { scrolledAt = Date.now() }, { passive: true, capture: true })
    surface.addEventListener('pointermove', function (event) {
      if (event.pointerType === 'pen') notePen()
      onHover(event)
      onMove(event)
    })
    surface.addEventListener('pointerup', onUp)
    surface.addEventListener('pointercancel', onCancel)
    surface.addEventListener('pointerup', penLifted)
    surface.addEventListener('pointercancel', penLifted)
    surface.addEventListener('touchstart', holdPage, { passive: false })
    surface.addEventListener('touchmove', holdPage, { passive: false })
    surface.addEventListener('touchstart', gestureStart, { passive: true })
    surface.addEventListener('touchmove', gestureMove, { passive: true })
    surface.addEventListener('touchend', gestureEnd)
    surface.addEventListener('touchcancel', gestureEnd)
    surface.addEventListener('pointerleave', hideRing)
    surface.addEventListener('contextmenu', function (event) { event.preventDefault() })

    document.addEventListener('keydown', function (event) {
      if (!opened) return
      var tag = event.target && event.target.tagName
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
      var key = String(event.key || '').toLowerCase()
      if ((event.ctrlKey || event.metaKey) && key === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
      } else if ((event.ctrlKey || event.metaKey) && key === 'y') {
        event.preventDefault()
        redo()
      } else if (event.key === 'Escape') {
        close()
      }
    })

    setTool('pen')
    paintInput()
  }

  function announce() {
    try {
      document.dispatchEvent(new CustomEvent('zp-draw-state', { detail: { open: opened } }))
    } catch (error) { /* very old browser: the button just will not light up */ }
  }

  function open() {
    if (opened || !supported) return
    ensureUi()
    opened = true
    window.zpDock.setDraw(true)
    setTool(tool)
    render()
    updateButtons()
    announce()
    if (!prefs.tip) {
      prefs.tip = true
      savePrefs()
      message('Tip: hold still at the end of a stroke to snap it into a clean line or shape.', true)
    }
  }

  function close() {
    if (!opened) return
    opened = false
    pointer = null
    penDown = false
    tap = null
    temp = null
    fingers = null
    if (cur) clearTimeout(cur.timer)
    cur = null
    dropLive()
    resetConfirm()
    hideRing()
    window.zpDock.setDraw(false)
    surface.hidden = true
    render()
    announce()
  }

  window.zpDraw = {
    supported: supported,
    isOpen: function () { return opened },
    open: open,
    close: close,
    toggle: function () {
      if (opened) close()
      else open()
    }
  }

  /* ---------- keeping the ink in place ---------- */
  function init() {
    loadPrefs()
    strokes = load()
    if (!strokes.length) return
    schedule()
    window.addEventListener('load', function () { setTimeout(schedule, 200) })
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule)
  }

  /* things that move the layout without a resize: a transition or an animation that changes size or position */
  var MOVES = /grid|height|width|margin|padding|transform|top|left|right|bottom|flex|inset/

  function ignored(target) {
    return !!(target && target.closest && target.closest('.zp-ink, .zp-ink-host, .zp-draw-bar, .zp-draw-ring, .zp-tools, .zp-listen, .zp-toast, .zp-confetti, .zp-here'))
  }

  function onMotion(event) {
    if (!strokes.length || ignored(event.target)) return
    if (event.type === 'transitionrun' && !MOVES.test(event.propertyName || '')) return
    settle(SETTLE_MS)
  }

  window.addEventListener('resize', schedule)
  /* an answer or a card opening and closing, and parts that fade or slide in */
  document.addEventListener('transitionrun', onMotion, true)
  document.addEventListener('transitionstart', onMotion, true)
  document.addEventListener('animationstart', onMotion, true)
  document.addEventListener('transitionend', schedule, true)
  document.addEventListener('animationend', schedule, true)
  /* a quick check opens or closes at once (no transition), and any tap may open something in a browser without those events */
  document.addEventListener('toggle', schedule, true)
  document.addEventListener('click', function (event) {
    if (!strokes.length || ignored(event.target)) return
    settle(SETTLE_MS)
  }, true)

  function watch() {
    if (window.ResizeObserver) new window.ResizeObserver(schedule).observe(document.body)
    if (window.MutationObserver) new window.MutationObserver(schedule).observe(root, { attributes: true, attributeFilter: ['data-size'] })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      init()
      watch()
    })
  } else {
    init()
    watch()
  }
})()
