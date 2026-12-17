/** Runs inside the compiled game frame. The game owns every image request. */
export function trackStartupArtwork() {
  const images = new Set<HTMLImageElement>()
  let collecting = true
  const ImageConstructor = window.Image
  const trackedImage = ImageConstructor
    ? new Proxy(ImageConstructor, {
        construct(target, args, newTarget) {
          const image = Reflect.construct(
            target,
            args,
            newTarget,
          ) as HTMLImageElement
          if (collecting) {
            if (images.size < 4) image.fetchPriority = 'high'
            images.add(image)
          }
          return image
        },
      })
    : undefined
  if (trackedImage) window.Image = trackedImage

  function stop() {
    collecting = false
    if (trackedImage && window.Image === trackedImage)
      window.Image = ImageConstructor
    images.clear()
  }

  function wait(redraw?: () => void) {
    const pending = [
      ...new Set([...images, ...Array.from(document.images ?? [])]),
    ].filter(
      (image) =>
        !image.complete &&
        image.loading !== 'lazy' &&
        /^https:\/\//i.test(image.currentSrc || image.src),
    )
    stop()
    if (!pending.length) return

    const status = document.createElement('div')
    status.textContent = 'Loading game artwork…'
    status.setAttribute('role', 'status')
    status.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:#18181b;color:#fafafa;font:500 16px system-ui'
    document.body.append(status)

    let revealed = false
    const loads = pending.map(async (image) => {
      // Game loaders can set their sprite-ready flag in the load handler.
      const loaded = await new Promise<boolean>((resolve) => {
        const finish = (event: Event) => {
          image.removeEventListener('load', finish)
          image.removeEventListener('error', finish)
          resolve(event.type === 'load')
        }
        image.addEventListener('load', finish)
        image.addEventListener('error', finish)
      })
      if (!loaded) return
      await image.decode().catch(() => undefined)
      if (revealed) redraw?.()
    })
    let timer: ReturnType<typeof setTimeout>
    return Promise.race([
      Promise.all(loads),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 2500)
      }),
    ]).finally(() => {
      clearTimeout(timer)
      revealed = true
      status.remove()
    })
  }

  return { stop, wait }
}
