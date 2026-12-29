// The before/after picture: the hidden slider moves the edge between the two.
const compare = document.getElementById('compare')
const slider = compare?.querySelector('input')
if (compare && slider) {
  const move = () => compare.style.setProperty('--pos', `${slider.value}%`)
  slider.addEventListener('input', move)
  move()
}
