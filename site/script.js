// The header gets a line under it once the page has moved.
const header = document.querySelector('.top')
const onScroll = () => header?.classList.toggle('stuck', window.scrollY > 8)
window.addEventListener('scroll', onScroll, { passive: true })
onScroll()

// The before/after picture: the hidden slider moves the edge between the two.
const compare = document.getElementById('compare')
const slider = compare?.querySelector('input')
let sweeping = 0

function setEdge(percent) {
  slider.value = String(percent)
  compare.style.setProperty('--pos', `${percent}%`)
}

/** Redacts the letter once by itself, then rests in the middle. Touching it takes over. */
function sweep(rest) {
  const start = performance.now()
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2)
  const step = (now) => {
    const t = now - start - 400
    if (t < 1900) setEdge(100 - 100 * ease(Math.max(t, 0) / 1900))
    else setEdge(rest * ease(Math.min((t - 2500) / 900, 1) * (t > 2500 ? 1 : 0)))
    sweeping = t < 3400 ? requestAnimationFrame(step) : 0
  }
  sweeping = requestAnimationFrame(step)
}

if (compare && slider) {
  const stop = () => {
    cancelAnimationFrame(sweeping)
    sweeping = 0
  }
  slider.addEventListener('pointerdown', stop)
  slider.addEventListener('keydown', stop)
  slider.addEventListener('input', () => {
    stop()
    setEdge(Number(slider.value))
  })
  setEdge(Number(slider.value))
}

// Each scene plays once, when most of it is on screen. The finished picture is
// under it, so nothing is lost without motion.
if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  document.documentElement.classList.add('anim')
  const rest = Number(slider?.value ?? 50)
  if (compare && slider) setEdge(100)
  const seen = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue
        seen.unobserve(target)
        if (target === compare) {
          // Already moved by hand: leave it there.
          if (slider.value === '100') sweep(rest)
          continue
        }
        target.classList.add('play')
        setTimeout(() => target.classList.add('done'), 3000)
      }
    },
    { threshold: 0.6 }
  )
  for (const scene of document.querySelectorAll('[data-scene], #compare')) seen.observe(scene)
}

// The smaller pictures enlarge on the page. Without this, their links open the file.
const viewer = document.getElementById('viewer')
const large = viewer?.querySelector('img')
if (viewer?.showModal && large) {
  for (const link of document.querySelectorAll('.more a')) {
    link.addEventListener('click', (e) => {
      // Ctrl, Shift or the like: the visitor wants a tab or window of their own.
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      e.preventDefault()
      large.src = link.href
      large.alt = link.querySelector('img').alt.replace(' Enlarge.', '')
      viewer.showModal()
    })
  }
  // A click anywhere closes it; so do Esc and the button.
  viewer.addEventListener('click', () => viewer.close())
  viewer.addEventListener('close', () => large.removeAttribute('src'))
}
