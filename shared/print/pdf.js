/* PDF VIEW: when a lesson is opened with #print (the Save as PDF button does this), lay it out
   as numbered A4 pages. The PDF is built in the background, and Download PDF stays disabled until
   it is ready, so each tap starts the save straight away.
   iPhone and iPad (any browser): the share sheet opens, with "Save to Files".
   Android, Mac and computers: the file downloads directly.
   The pages carry their own numbers and have no margin, so the browser adds no header or footer.
   The PDF is always a clean version: the student's own notes (pen and highlighter) are not in it.
   A station page (.zp-ospe) is laid out as landscape 16:9 slides instead: a title slide, then for every station
   a question slide (names on the picture covered) followed by its answer slide, with the picture on the right.
   A station with too many questions for one slide carries on over more question and answer slides.
   If the PDF cannot be built, the bar says why, and tapping Download PDF tries again. */
(function () {
  var root = document.documentElement
  if (!root.classList.contains('zp-print-view')) return

  var MM = 96 / 25.4
  var PAGE_HEIGHT = 296 * MM
  var CAPACITY = PAGE_HEIGHT - (14 + 22) * MM
  var STICKY = /^(H2|H3|H4)$/

  var CDN = 'https://cdnjs.cloudflare.com/ajax/libs/'
  var LIBRARIES = [
    CDN + 'html2canvas/1.4.1/html2canvas.min.js',
    CDN + 'jspdf/2.5.1/jspdf.umd.min.js'
  ]

  var pdfBlob = null
  var pdfName = 'ZNU Pulse lesson.pdf'
  var button = null
  var status = null

  function isSticky(node) {
    return STICKY.test(node.tagName) ||
      node.classList.contains('zp-source') ||
      node.classList.contains('zp-short')
  }

  /* true on iPhone and iPad, in any browser (iPads in desktop mode report a Mac platform with touch) */
  function isIOS() {
    if (/iPhone|iPad|iPod/i.test(navigator.userAgent || '')) return true
    return navigator.maxTouchPoints > 1 && /Mac/i.test(navigator.platform || '')
  }

  /* going back from the PDF pages to the lesson in the same window */
  window.addEventListener('hashchange', function () {
    if (window.location.hash !== '#print') window.location.reload()
  })

  /* page size and a layout as wide as an A4 page, so phones lay it out like a desktop */
  function prepare() {
    var style = document.createElement('style')
    style.textContent = '@page { size: A4; margin: 0; }'
    document.head.appendChild(style)

    var meta = document.querySelector('meta[name="viewport"]')
    if (!meta) {
      meta = document.createElement('meta')
      meta.name = 'viewport'
      document.head.appendChild(meta)
    }
    meta.setAttribute('content', 'width=794')
  }

  /* split the lesson into units that are never cut across two pages */
  function collectUnits() {
    var units = []
    var header = document.querySelector('.zp-meta')
    if (header) units.push({ nodes: [header] })

    var main = document.querySelector('main')
    var children = main ? [].slice.call(main.children) : []

    children.forEach(function (child) {
      if (!child.classList.contains('zp-section')) {
        units.push({ nodes: [child] })
        return
      }

      var computed = window.getComputedStyle(child)
      var info = {
        sec: computed.getPropertyValue('--sec').trim(),
        soft: computed.getPropertyValue('--sec-soft').trim(),
        icon: computed.getPropertyValue('--ic').trim()
      }

      var group = []
      var first = true
      ;[].slice.call(child.children).forEach(function (part) {
        if (part.classList.contains('zp-done-btn') || part.classList.contains('zp-recall-progress')) return
        group.push(part)
        if (isSticky(part)) return
        units.push({ nodes: group, section: info, first: first })
        first = false
        group = []
      })
      if (group.length) units.push({ nodes: group, section: info, first: first })
    })

    var footer = document.querySelector('footer.zp-footer')
    if (footer) units.push({ nodes: [footer] })
    return units
  }

  function wrap(unit) {
    if (!unit.section) return unit.nodes[0]
    var wrapper = document.createElement('section')
    wrapper.className = unit.first ? 'zp-section' : 'zp-section zp-sec-part'
    if (unit.section.sec) wrapper.style.setProperty('--sec', unit.section.sec)
    if (unit.section.soft) wrapper.style.setProperty('--sec-soft', unit.section.soft)
    if (unit.section.icon) wrapper.style.setProperty('--ic', unit.section.icon)
    unit.nodes.forEach(function (node) { wrapper.appendChild(node) })
    return wrapper
  }

  function paginate(units) {
    var sheets = document.createElement('div')
    sheets.className = 'zp-sheets'
    document.body.appendChild(sheets)

    var pageMain = null

    function newPage() {
      var sheet = document.createElement('div')
      sheet.className = 'zp-sheet'
      pageMain = document.createElement('main')
      sheet.appendChild(pageMain)
      sheets.appendChild(sheet)
    }

    newPage()

    /* puts one element on the current page, or on a fresh page when it does not fit */
    function place(element) {
      pageMain.appendChild(element)

      if (pageMain.scrollHeight > CAPACITY && pageMain.children.length > 1) {
        newPage()
        pageMain.appendChild(element)
      }

      if (pageMain.scrollHeight > CAPACITY) {
        /* a single part taller than a page is scaled down to fit */
        var factor = Math.max(0.55, (CAPACITY - 4) / pageMain.scrollHeight)
        element.style.zoom = String(factor)
      }
    }

    units.forEach(function (unit) { place(wrap(unit)) })

    var pages = sheets.querySelectorAll('.zp-sheet')
    for (var i = 0; i < pages.length; i++) {
      var number = document.createElement('div')
      number.className = 'zp-sheet-num'
      number.textContent = String(i + 1)
      pages[i].appendChild(number)
    }
    return pages.length
  }

  /* ---------- station pages: landscape slides ---------- */
  function element(tag, className, parent) {
    var node = document.createElement(tag)
    if (className) node.className = className
    if (parent) parent.appendChild(node)
    return node
  }

  /* one slide: text on the left, the pictures on the right */
  function stationSlide(sheets, station, items, answers) {
    var slide = element('div', 'zp-sheet zp-slide ' + (answers ? 'zp-slide--a' : 'zp-slide--q'), sheets)
    var head = element('div', 'zp-sl-head', slide)
    var name = station.querySelector('.zp-st-name')
    element('span', 'zp-sl-name', head).textContent = name ? name.textContent : 'Station'
    element('span', 'zp-sl-kind', head).textContent = answers ? 'Answers' : 'Questions'

    var body = element('div', 'zp-sl-body', slide)
    var text = element('div', 'zp-sl-text', body)
    var numbers = items.map(function (item) { return item.n })

    items.forEach(function (item) {
      var row = element('div', 'zp-sl-row', text)
      element('span', 'zp-sl-num', row).textContent = String(item.n)
      var content = element('div', 'zp-sl-content', row)
      var question = item.li.querySelector('.zp-sq-text')
      if (question) element('div', 'zp-sl-question', content).innerHTML = question.innerHTML
      var answer = item.li.querySelector('.zp-sq-answer')
      if (answers && answer) element('div', 'zp-sl-answer', content).innerHTML = answer.innerHTML
    })

    var media = station.querySelector('.zp-station-media')
    if (media) {
      var pictures = media.cloneNode(true)
      pictures.className = 'zp-sl-media'
      body.appendChild(pictures)
      var figures = pictures.querySelectorAll('.zp-sfig')
      var height = Math.floor((590 - 12 * (figures.length - 1)) / Math.max(1, figures.length))
      ;[].forEach.call(pictures.querySelectorAll('.zp-sfig img'), function (img) { img.style.maxHeight = height + 'px' })
      /* the answer slide uncovers the names it answers; the other names stay covered */
      ;[].forEach.call(pictures.querySelectorAll('.zp-cover'), function (cover) {
        var n = parseInt(cover.getAttribute('data-q'), 10)
        if (answers && (!n || numbers.indexOf(n) > -1)) cover.classList.add('is-shown')
      })
    } else {
      slide.classList.add('zp-slide--wide')
    }
    return slide
  }

  function fits(slide) {
    var text = slide.querySelector('.zp-sl-text')
    return text.scrollHeight <= text.clientHeight + 1
  }

  /* text that does not fit gets smaller, in two steps */
  function shrink(slide) {
    if (!fits(slide)) slide.classList.add('zp-slide--small')
    if (!fits(slide)) slide.classList.add('zp-slide--tiny')
  }

  /* how many questions go on one slide: as many as fit with their answers, at normal or small text */
  function chunks(sheets, station, items) {
    var groups = []
    var group = []
    items.forEach(function (item) {
      var trial = stationSlide(sheets, station, group.concat([item]), true)
      trial.classList.add('zp-slide--small')
      if (!fits(trial) && group.length) {
        groups.push(group)
        group = [item]
      } else {
        group.push(item)
      }
      sheets.removeChild(trial)
    })
    groups.push(group)
    return groups
  }

  function makeSlides() {
    root.classList.add('zp-slides')
    var style = document.createElement('style')
    style.textContent = '@page { size: 338.67mm 190.5mm; margin: 0; }'
    document.head.appendChild(style)
    var meta = document.querySelector('meta[name="viewport"]')
    if (meta) meta.setAttribute('content', 'width=1280')

    var sheets = element('div', 'zp-sheets', document.body)

    var title = element('div', 'zp-sheet zp-slide zp-slide--title', sheets)
    var header = document.querySelector('.zp-meta')
    if (header) title.appendChild(header)
    element('div', 'zp-sl-brand', title).textContent = 'ZNU PULSE'

    ;[].forEach.call(document.querySelectorAll('.zp-ospe .zp-station'), function (station) {
      var items = [].map.call(station.querySelectorAll('.zp-sq > li'), function (li, i) { return { li: li, n: i + 1 } })
      chunks(sheets, station, items).forEach(function (group) {
        shrink(stationSlide(sheets, station, group, false))
        shrink(stationSlide(sheets, station, group, true))
      })
    })

    var pages = sheets.querySelectorAll('.zp-slide')
    for (var i = 1; i < pages.length; i++) element('div', 'zp-sheet-num', pages[i]).textContent = String(i + 1)

    var footer = document.querySelector('footer.zp-footer')
    if (footer) footer.parentNode.removeChild(footer)
    return pages.length
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script')
      script.src = src
      script.onload = resolve
      script.onerror = function () { reject(new Error('Could not load ' + src.split('/').slice(-1)[0])) }
      document.head.appendChild(script)
    })
  }

  function loadLibraries() {
    if (window.html2canvas && window.jspdf) return Promise.resolve()
    return LIBRARIES.reduce(function (chain, src) {
      return chain.then(function () { return loadScript(src) })
    }, Promise.resolve())
  }

  function pdfFileName() {
    var title = document.getElementById('zp-lesson')
    var name = (title ? title.textContent : 'ZNU Pulse lesson')
      .replace(/[\\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return name + '.pdf'
  }

  /* html2canvas 1.4.1 cannot read the modern forms that a browser gives for color-mix() and similar,
     such as color(srgb ...), and stops with "unsupported color function". Before each page is drawn,
     every such colour in the copy of the page is turned into plain rgb (or removed when it sits in a
     shadow or a gradient), so one stray modern colour can never stop the whole PDF. */
  var MODERN = /(^|[^-\w])(color|oklch|oklab|lab|lch|hwb)\(/
  var COLOR_PROPS = {
    color: 'color',
    backgroundColor: 'background-color',
    borderTopColor: 'border-top-color',
    borderRightColor: 'border-right-color',
    borderBottomColor: 'border-bottom-color',
    borderLeftColor: 'border-left-color',
    outlineColor: 'outline-color',
    textDecorationColor: 'text-decoration-color'
  }
  var DROP_PROPS = {
    boxShadow: 'box-shadow',
    textShadow: 'text-shadow',
    backgroundImage: 'background-image',
    borderImageSource: 'border-image-source'
  }
  var swatch = null

  function plainColor(value) {
    try {
      if (!swatch) swatch = document.createElement('canvas').getContext('2d')
      swatch.fillStyle = '#123456'
      swatch.fillStyle = value
      var result = swatch.fillStyle
      return result === '#123456' ? null : result
    } catch (error) {
      return null
    }
  }

  function sanitizeColors(clonedDoc) {
    var view = clonedDoc.defaultView || window
    var all = clonedDoc.querySelectorAll('.zp-sheet, .zp-sheet *')
    for (var i = 0; i < all.length; i++) {
      var node = all[i]
      var computed = view.getComputedStyle(node)
      Object.keys(COLOR_PROPS).forEach(function (prop) {
        var value = computed[prop]
        if (value && MODERN.test(value)) node.style.setProperty(COLOR_PROPS[prop], plainColor(value) || 'transparent', 'important')
      })
      Object.keys(DROP_PROPS).forEach(function (prop) {
        var value = computed[prop]
        if (value && MODERN.test(value)) node.style.setProperty(DROP_PROPS[prop], 'none', 'important')
      })
    }
  }

  /* builds the whole PDF once, in the background, and keeps it in memory */
  function buildPdf() {
    button.disabled = true
    pdfName = pdfFileName()

    loadLibraries().then(function () {
      var slides = root.classList.contains('zp-slides')
      var size = slides ? [338.67, 190.5] : [210, 296]
      var shape = slides ? 'landscape' : 'portrait'
      var pdf = new window.jspdf.jsPDF({ unit: 'mm', format: slides ? size : 'a4', orientation: shape, compress: true })
      var sheets = [].slice.call(document.querySelectorAll('.zp-sheet'))

      /* one page at a time, so a phone does not run out of memory */
      return sheets.reduce(function (chain, sheet, index) {
        return chain.then(function () {
          return window.html2canvas(sheet, {
            scale: 2,
            useCORS: true,
            backgroundColor: '#ffffff',
            logging: false,
            onclone: sanitizeColors
          }).then(function (canvas) {
            if (index > 0) pdf.addPage(slides ? size : 'a4', shape)
            pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, size[0], size[1])

            /* free the picture's memory, or iPhone may turn later pages blank */
            canvas.width = 0
            canvas.height = 0

            status.textContent = 'Preparing your PDF... ' + (index + 1) + ' of ' + sheets.length
          })
        })
      }, Promise.resolve()).then(function () {
        pdfBlob = pdf.output('blob')
      })
    }).then(function () {
      status.textContent = 'Your PDF is ready.'
      button.disabled = false
    }, function (error) {
      pdfBlob = null
      var reason = error && error.message ? String(error.message).replace(/\s+/g, ' ').slice(0, 100) : ''
      if (window.console && console.error) console.error('ZNU Pulse PDF', error)
      status.textContent = 'Could not make the PDF' + (reason ? ' (' + reason + ')' : '') + '. Tap Download PDF to try again.'
      button.disabled = false
    })
  }

  /* a normal download for Android, Mac and computers */
  function saveAsDownload(blob, name) {
    var url = URL.createObjectURL(blob)
    var link = document.createElement('a')
    link.href = url
    link.download = name

    if ('download' in link) {
      document.body.appendChild(link)
      link.click()
      link.remove()
      status.textContent = 'PDF downloaded'
    } else {
      window.open(url, '_blank')
      status.textContent = 'PDF opened in a new tab'
    }

    setTimeout(function () { URL.revokeObjectURL(url) }, 60000)
  }

  /* runs inside the tap, so the browser allows the save or share */
  function onDownloadTap() {
    if (!pdfBlob) {
      buildPdf()
      return
    }

    /* iPhone and iPad: the share sheet has "Save to Files" in one tap */
    if (isIOS() && navigator.share && navigator.canShare) {
      var file = null
      try {
        file = new File([pdfBlob], pdfName, { type: 'application/pdf' })
      } catch (error) {
        file = null
      }

      if (file && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: pdfName }).then(function () {
          status.textContent = 'Done'
        }, function (error) {
          if (error && error.name === 'AbortError') {
            status.textContent = 'Saving cancelled'
          } else {
            saveAsDownload(pdfBlob, pdfName)
          }
        })
        return
      }
    }

    /* Android, Mac and computers: the file downloads straight away */
    saveAsDownload(pdfBlob, pdfName)
  }

  function addBar(pageCount) {
    var bar = document.createElement('div')
    bar.className = 'zp-pdf-bar'

    status = document.createElement('span')
    var unit = root.classList.contains('zp-slides') ? 'slide' : 'page'
    status.textContent = pageCount + ' ' + unit + (pageCount === 1 ? '' : 's') + ' ready.'

    button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Download PDF'
    button.disabled = true
    button.addEventListener('click', onDownloadTap)

    bar.appendChild(status)
    bar.appendChild(button)
    document.body.insertBefore(bar, document.body.firstChild)

    buildPdf()
  }

  function run() {
    var images = [].slice.call(document.images).map(function (image) {
      return image.decode ? image.decode().catch(function () {}) : Promise.resolve()
    })
    var fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()

    Promise.all(images.concat([fonts])).then(function () {
      var checks = document.querySelectorAll('details.zp-recall')
      for (var i = 0; i < checks.length; i++) checks[i].open = true

      var main = document.querySelector('main')
      var pageCount = document.querySelector('.zp-ospe .zp-station') ? makeSlides() : paginate(collectUnits())
      if (main && main.parentNode) main.parentNode.removeChild(main)
      addBar(pageCount)
    })
  }

  prepare()

  if (document.readyState === 'complete') {
    setTimeout(run, 400)
  } else {
    window.addEventListener('load', function () { setTimeout(run, 400) })
  }
})()
