/**
 * Horizontal scroll cue for code blocks. Long lines scroll (they never wrap
 * mid-token); when a block is wider than its box, the block gets
 * data-more="right|left|both" so the CSS can show a "scroll" hint in the
 * header next to the edge shadow. Hidden scrollbars (touch, overlay) leave
 * no other cue.
 */
const ro =
  typeof ResizeObserver === 'undefined'
    ? null
    : new ResizeObserver((entries) => entries.forEach((e) => update(e.target as HTMLElement)))

function update(pre: HTMLElement): void {
  const box = pre.closest<HTMLElement>('.code')
  const max = pre.scrollWidth - pre.clientWidth
  if (max <= 1) {
    pre.removeAttribute('data-more')
    box?.removeAttribute('data-more')
    return
  }
  const x = pre.scrollLeft
  const more = x <= 1 ? 'right' : x >= max - 1 ? 'left' : 'both'
  pre.dataset.more = more
  if (box) box.dataset.more = more
}

/** Watch one code block's <pre> (call again for every newly rendered block). */
export function watchCodeScroll(pre: HTMLElement): void {
  if (pre.dataset.scrollWatch) return
  pre.dataset.scrollWatch = '1'
  pre.addEventListener('scroll', () => update(pre), { passive: true })
  ro?.observe(pre)
  update(pre)
}

export function watchAllCodeScroll(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('.code pre').forEach(watchCodeScroll)
}

// Line widths change when the web fonts arrive, without resizing the box: measure again then.
if (typeof document !== 'undefined' && document.fonts) {
  void document.fonts.ready.then(() => {
    document.querySelectorAll<HTMLElement>('pre[data-scroll-watch]').forEach(update)
  })
}
