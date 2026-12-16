/* DOCK: the one bar at the bottom of the screen. Everything that used to float there on its own
   (the Listen player, the "you are here" section card, the station buttons and the drawing tools)
   now lives in this single bar, so the bars can never pile up and cover the lesson.

   It is ONE card with up to two parts, separated by a thin line:
   - the main part: ONE of these at a time, chosen by priority (the highest that is active wins):
       3  Listen player     (listen/listen.js)
       2  Station buttons   (station/station.js)
       1  Section card      (study/study.js)
   - the drawing tools (draw/draw.js), shown only while drawing is on.
   A small floating note above the card shows short messages.

   A part joins the dock with zpDock.register({ name, priority, active(), mount(host), unmount(host) }).
   Call zpDock.refresh() whenever active() may have changed. The dock then mounts the best part into
   the main part (host) and unmounts the one it replaces.

   The dock publishes its own height as --zp-dock-h on <html>, so the page, the toasts and the
   "continued where you left off" note always keep clear of it, whatever is open.
   Nothing here is shown on paper or in the PDF view. */
(function () {
  var root = document.documentElement
  var noop = function () {}
  var off = (window.top === window && window.location.hash === '#print') || root.classList.contains('zp-print-view')

  var api = {
    supported: !off,
    register: noop,
    refresh: noop,
    tint: noop,
    note: noop,
    drawCard: function () { return null },
    setDraw: noop,
    height: function () { return 0 }
  }
  window.zpDock = api
  if (off) return

  var providers = []
  var current = null
  var dock = null
  var card = null
  var host = null
  var drawEl = null
  var noteEl = null
  var noteTimer = null
  var drawOpen = false

  function build() {
    if (dock) return
    dock = document.createElement('div')
    dock.className = 'zp-dock'
    dock.hidden = true

    noteEl = document.createElement('div')
    noteEl.className = 'zp-dock-note'
    noteEl.setAttribute('role', 'status')
    noteEl.setAttribute('aria-live', 'polite')

    card = document.createElement('div')
    card.className = 'zp-dock-card'

    host = document.createElement('div')
    host.className = 'zp-dock-main'
    host.hidden = true

    drawEl = document.createElement('div')
    drawEl.className = 'zp-dock-draw'
    drawEl.hidden = true

    card.appendChild(host)
    card.appendChild(drawEl)
    dock.appendChild(noteEl)
    dock.appendChild(card)
    document.body.appendChild(dock)

    if (window.ResizeObserver) new window.ResizeObserver(measure).observe(dock)
    window.addEventListener('resize', measure)
  }

  /* tells the page how much room the dock takes */
  function measure() {
    if (!dock) return
    var visible = !dock.hidden
    var height = visible ? Math.ceil(dock.getBoundingClientRect().height) : 0
    root.style.setProperty('--zp-dock-h', height + 'px')
    root.classList.toggle('zp-docked', visible)
  }

  function best() {
    var pick = null
    providers.forEach(function (p) {
      var on = false
      try { on = !!p.active() } catch (error) { on = false }
      if (on && (!pick || p.priority > pick.priority)) pick = p
    })
    return pick
  }

  function show() {
    var wasHidden = dock.hidden
    dock.hidden = !current && !drawOpen
    if (wasHidden && !dock.hidden) {
      card.classList.remove('is-in')
      void card.offsetWidth
      card.classList.add('is-in')
    }
    measure()
  }

  function refresh() {
    if (!providers.length) return
    build()
    var pick = best()
    if (pick !== current) {
      if (current && current.unmount) {
        try { current.unmount(host) } catch (error) { /* a broken part must not break the dock */ }
      }
      host.innerHTML = ''
      current = pick
      host.setAttribute('role', 'region')
      host.setAttribute('aria-label', pick && pick.label ? pick.label : 'Lesson controls')
      host.hidden = !current
      if (current && current.mount) current.mount(host)
    }
    host.hidden = !current
    show()
  }

  /* the card takes the colour of the section being read or listened to */
  function tint(color) {
    build()
    if (color) card.style.setProperty('--sec', color)
    else card.style.removeProperty('--sec')
  }

  /* a short message above the card. tip is a quiet message, otherwise it is a warning */
  function note(text, tip, ms) {
    build()
    clearTimeout(noteTimer)
    noteEl.textContent = text || ''
    noteEl.classList.toggle('is-tip', !!tip)
    noteEl.classList.toggle('is-shown', !!text)
    if (text) {
      noteTimer = setTimeout(function () {
        noteEl.classList.remove('is-shown')
        noteEl.textContent = ''
      }, ms || 4500)
    }
  }

  function setDraw(open) {
    build()
    drawOpen = !!open
    drawEl.hidden = !drawOpen
    root.classList.toggle('zp-drawing', drawOpen)
    show()
  }

  api.register = function (provider) {
    providers.push(provider)
  }
  api.refresh = refresh
  api.tint = tint
  api.note = note
  api.setDraw = setDraw
  api.drawCard = function () {
    build()
    return drawEl
  }
  api.height = function () {
    return dock && !dock.hidden ? Math.ceil(dock.getBoundingClientRect().height) : 0
  }
})()
