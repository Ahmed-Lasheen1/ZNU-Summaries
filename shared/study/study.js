/* STUDY: adds a "Mark this section as done" button to every section, and a "you are here" card in the
   shared dock at the bottom of the screen (dock/dock.js). The card is symmetric: how far you are
   ("3 of 8") on the left, the section's number and title in the middle, and a check button on the right that
   marks the section you are in as done. A thin line along its top edge shows how far through the lesson you are.
   Only used when a lesson has 3 or more sections. Ticks are remembered where the
   browser allows it (not in offline copies). Finishing every section celebrates.
   While the Listen player is open, it takes over the dock, and this card returns when it closes. */
(function () {
  var MIN_SECTIONS = 3
  var root = document.documentElement
  if (root.classList.contains('zp-print-view')) return

  var key = 'zp-done:' + String(window.location.pathname || '')

  function load() {
    try { return JSON.parse(window.localStorage.getItem(key) || '[]') } catch (error) { return [] }
  }

  function save(list) {
    try { window.localStorage.setItem(key, JSON.stringify(list)) } catch (error) { /* blocked: lasts for this visit */ }
  }

  function init() {
    var sections = [].slice.call(document.querySelectorAll('main .zp-section'))
    if (sections.length < MIN_SECTIONS) return
    var dock = window.zpDock

    var saved = load()
    var celebrated = false
    var titles = []
    var buttons = []
    var parts = {}
    var showing = false
    var current = -1

    function pad(number) {
      return number < 10 ? '0' + number : String(number)
    }

    function doneCount() {
      return sections.filter(function (section) { return section.classList.contains('is-done') }).length
    }

    function persist() {
      var list = []
      sections.forEach(function (section, index) { if (section.classList.contains('is-done')) list.push(index) })
      save(list)
    }

    function setDone(index, done) {
      sections[index].classList.toggle('is-done', done)
      buttons[index].setAttribute('aria-pressed', String(done))
      buttons[index].querySelector('.zp-done-text').textContent = done ? 'Section done' : 'Mark this section as done'
    }

    sections.forEach(function (section, index) {
      var heading = section.querySelector('h2')
      titles[index] = heading ? heading.textContent.replace(/\s+/g, ' ').trim() : 'Section ' + (index + 1)

      var button = document.createElement('button')
      button.type = 'button'
      button.className = 'zp-done-btn'
      button.setAttribute('aria-pressed', 'false')
      button.innerHTML = '<span class="zp-done-box" aria-hidden="true"></span><span class="zp-done-text">Mark this section as done</span>'
      section.appendChild(button)
      buttons[index] = button

      button.addEventListener('click', function () {
        setDone(index, !section.classList.contains('is-done'))
        persist()
        update()
        if (!celebrated && doneCount() === sections.length && window.zpCelebrate) {
          celebrated = true
          window.zpCelebrate('All ' + sections.length + ' sections done. Great work!')
        }
      })

      if (saved.indexOf(index) > -1) setDone(index, true)
    })

    /* ---------- the card in the dock ---------- */
    function paint() {
      if (!parts.title || current < 0) return
      parts.count.textContent = (current + 1) + ' of ' + sections.length
      parts.num.textContent = pad(current + 1)
      parts.title.textContent = titles[current]
      parts.done.setAttribute('aria-pressed', String(sections[current].classList.contains('is-done')))
      var color = window.getComputedStyle(sections[current]).getPropertyValue('--sec').trim()
      dock.line((current + 1) / sections.length * 100, color)
    }

    function mount(host) {
      var ui = document.createElement('div')
      ui.className = 'zp-study-ui'
      ui.innerHTML =
        '<div class="zp-dock-top">' +
          '<div class="zp-dock-l"><span class="zp-dchip zp-dchip--static zp-study-count"></span></div>' +
          '<div class="zp-dock-mid"><span class="zp-dock-badge"></span><span class="zp-dock-title"></span></div>' +
          '<div class="zp-dock-r"><button type="button" class="zp-dbtn" data-act="done" aria-pressed="false" aria-label="Mark this section as done" title="Mark this section as done">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg></button></div>' +
        '</div>'
      host.appendChild(ui)
      parts = {
        count: ui.querySelector('.zp-study-count'),
        num: ui.querySelector('.zp-dock-badge'),
        title: ui.querySelector('.zp-dock-title'),
        done: ui.querySelector('[data-act="done"]')
      }
      parts.done.addEventListener('click', function () {
        if (current > -1) buttons[current].click()
      })
      paint()
    }

    function unmount() {
      parts = {}
    }

    dock.register({
      name: 'study',
      priority: 1,
      label: 'Where you are in this lesson',
      active: function () { return showing },
      mount: mount,
      unmount: unmount
    })

    var waiting = false

    function update() {
      waiting = false
      var line = window.innerHeight * 0.4
      var now = -1
      for (var i = 0; i < sections.length; i++) {
        if (sections[i].getBoundingClientRect().top <= line) now = i
      }

      /* hidden above the first section and once the key points are reached */
      var end = document.querySelector('.zp-keypoints')
      var pastEnd = end && end.getBoundingClientRect().top <= line
      var show = !(now < 0 || pastEnd)

      if (show) current = now
      if (show !== showing) {
        showing = show
        dock.refresh()
      }
      if (showing) paint()
    }

    function onScroll() {
      if (waiting) return
      waiting = true
      window.requestAnimationFrame(update)
    }

    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    update()
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
})()
