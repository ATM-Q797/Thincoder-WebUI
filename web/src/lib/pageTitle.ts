let desiredTitle = "thincoder-webui"
let printing = false

export function setDesiredPageTitle(title: string) {
  desiredTitle = title || "thincoder-webui"
  if (!printing) document.title = desiredTitle
}

export function printWithPageTitle(title: string) {
  printing = true
  document.title = title
  const restore = () => {
    printing = false
    document.title = desiredTitle
  }
  window.addEventListener("afterprint", restore, { once: true })
  try { window.print() }
  catch (error) {
    window.removeEventListener("afterprint", restore)
    restore()
    throw error
  }
}
