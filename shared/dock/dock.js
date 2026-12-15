/* DOCK: the one bar at the bottom of the screen. Everything that used to float there on its own
   (the Listen player, the "you are here" section pill, the station buttons and the drawing tools)
   now lives in this single, centred stack, so the bars can never pile up and cover the lesson.

   The stack, from top to bottom:
   - main card: ONE of these at a time, chosen by priority (the highest that is active wins):
       3  Listen player     (listen/listen.js)
       2  Station buttons   (station/station.js)
       1  Section pill      (study/study.js)
   - draw card: the pen, highlighter and eraser (draw/draw.js), shown only while drawing is on.
   - a small floating note above the stack for short messages.

   A part joins the dock with zpDock.register({ name, priority, active(), mount(host), unmount(host) }).
   Call zpDock.refresh() whenever active() may have changed. The dock then mounts the best part into
   the main card (host) and unmounts the one it replaces.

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
    line: noop,
    note: noop,
    drawCard: function () { return null },
    setDraw: noop,
    height: function () { return 0 },
    card: function () { return null }
  }
  window.zpDock = api
  if (off) return

  var providers = []
  var current = null
  var dock = null
  var main = null
  var host = null
  var lineEl = null
  var drawEl = null
  var noteEl = null
  var noteTimer = null
  var drawOpen = false
  var watcher = null

  function build() {
    if (dock) return
    dock = document.createElement('div')
    dock.className = 'zp-dock'
    dock.hidden = true

    noteEl = document.createElement('div')
    noteEl.className = 'zp-dock-note'
    noteEl.setAttribute('role', 'status')
    noteEl.setAttribute('aria-live', 'polite')

    main = document.createElement('div')
    main.className = 'zp-dock-card zp-dock-main'
    main.hidden = true
    lineEl = document.createElement('div')
    lineEl.className = 'zp-dock-line'
    lineEl.setAttribute('aria-hidden', 'true')
    lineEl.innerHTML = '<span></span>'
    host = document.createElement('div')
    host.className = 'zp-dock-host'
    main.appendChild(lineEl)
    main.appendChild(host)

    drawEl = document.createElement('div')
    drawEl.className = 'zp-dock-card zp-dock-draw'
    drawEl.hidden = true

    dock.appendChild(noteEl)
    dock.appendChild(main)
    dock.appendChild(drawEl)
    document.body.appendChild(dock)

    if (window.ResizeObserver) {
      watcher = new window.ResizeObserver(measure)
      watcher.observe(dock)
    }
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

  function refresh() {
    if (!providers.length) return
    build()
    var pick = best()
    if (pick !== current) {
      if (current && current.unmount) {
        try { current.unmount(host) } catch (error) { /* a broken part must not break the dock */ }
      }
      host.innerHTML = ''
      lineEl.firstChild.style.width = '0'
      current = pick
      main.setAttribute('role', 'region')
      main.setAttribute('aria-label', pick ? pick.label || 'Lesson controls' : 'Lesson controls')
      if (current && current.mount) {
        main.hidden = false
        main.classList.remove('is-in')
        void main.offsetWidth
        main.classList.add('is-in')
        current.mount(host)
      }
    }
    main.hidden = !current
    dock.hidden = !current && !drawOpen
    measure()
  }

  /* a thin progress line along the top edge of the main card, in the colour of the current section */
  function line(percent, color) {
    if (!lineEl) return
    lineEl.firstChild.style.width = Math.max(0, Math.min(100, percent)) + '%'
    if (color) main.style.setProperty('--sec', color)
    else main.style.removeProperty('--sec')
  }

  /* a short message above the stack. tip is a quiet message, otherwise it is a warning */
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
    dock.hidden = !current && !drawOpen
    measure()
  }

  api.register = function (provider) {
    providers.push(provider)
  }
  api.refresh = refresh
  api.line = line
  api.note = note
  api.setDraw = setDraw
  api.drawCard = function () {
    build()
    return drawEl
  }
  api.card = function () {
    build()
    return main
  }
  api.height = function () {
    return dock && !dock.hidden ? Math.ceil(dock.getBoundingClientRect().height) : 0
  }
})()
