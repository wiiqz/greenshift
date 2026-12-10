// The page transition (pt-vt) is CSS; this only keeps it off when the visitor has paused motion, because CSS can't read a
// stored choice. Both pages import it: skipping as the old page leaves (pageswap) means the new one never gets a transition.
const paused = () => {
  const set = document.documentElement.dataset.motion
  if (set) return set === 'paused'
  try { return localStorage.getItem('wattwindow:motion') === 'paused' } catch { return false }
}
const skip = (e) => { if (paused()) e.viewTransition?.skipTransition() }
addEventListener('pageswap', skip)
addEventListener('pagereveal', skip)
