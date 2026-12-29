const paths: Record<string, string> = {
  book: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  history: 'M3 5v5h5M3 10a9 9 0 1 1 1 7M12 7v5l3 2',
  add: 'M12 5v14M5 12h14',
  external: 'M10 5H4v15h15v-6M14 4h6v6m0-6L10 14',
  close: 'M5 5l14 14M19 5 5 19',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
  export: 'M12 15V3m-5 5 5-5 5 5M4 14v6h16v-6',
  folder: 'M2 19V5h8l2 3h10v11z',
  film: 'M3 4h18v16H3zM7 4v16M17 4v16M3 9h4m10 0h4M3 15h4m10 0h4',
  cut: 'M8 8l12 12M8 16 20 4 M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  play: 'M6 4v16l13-8z',
  pause: 'M8 5v14m8-14v14',
  next: 'M5 5v14l11-7zM19 5v14',
  back: 'M19 5v14L8 12zM5 5v14',
  reset: 'M4 10a8 8 0 1 1 1 7M4 4v6h6',
  crop: 'M6 2v16h16M2 6h16v16',
  sound: 'M3 9v6h4l6 5V4L7 9zM16 9q3 3 0 6M19 6q6 6 0 12',
  text: 'M4 7V4h16v3M12 4v16M8 20h8',
}
export const icon = (key: string) =>
  '<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  paths[key] +
  '"/></svg>'
document.querySelectorAll<HTMLElement>('[data-icon]').forEach((i) => {
  i.innerHTML = icon(i.dataset.icon!)
  const svg = i.querySelector('svg')!
  if (i.closest('.dads-button')) svg.classList.add('dads-button__icon')
  if (i.closest('.dads-link')) svg.classList.add('dads-link__icon')
  i.replaceWith(svg)
})
