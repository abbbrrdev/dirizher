import { useEffect, useRef, useState } from 'react'
import { api } from '../api'

type Kind = 'image' | 'svg' | 'pdf' | 'video' | 'audio' | 'font'

const TYPES: Record<string, [Kind, string]> = {
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], gif: ['image', 'image/gif'],
  webp: ['image', 'image/webp'], avif: ['image', 'image/avif'], bmp: ['image', 'image/bmp'], ico: ['image', 'image/x-icon'],
  icns: ['image', 'image/icns'], tif: ['image', 'image/tiff'], tiff: ['image', 'image/tiff'], heic: ['image', 'image/heic'],
  svg: ['svg', 'image/svg+xml'], pdf: ['pdf', 'application/pdf'],
  mp4: ['video', 'video/mp4'], m4v: ['video', 'video/mp4'], mov: ['video', 'video/quicktime'], webm: ['video', 'video/webm'],
  mp3: ['audio', 'audio/mpeg'], wav: ['audio', 'audio/wav'], m4a: ['audio', 'audio/mp4'], aac: ['audio', 'audio/aac'],
  ogg: ['audio', 'audio/ogg'], flac: ['audio', 'audio/flac'],
  ttf: ['font', 'font/ttf'], otf: ['font', 'font/otf'], woff: ['font', 'font/woff'], woff2: ['font', 'font/woff2'],
}

const typeOf = (path: string) => TYPES[path.split('.').pop()!.toLowerCase()]
export const kindOf = (path: string): Kind | null => typeOf(path)?.[0] ?? null

const sizeText = (b: number) => (b < 1024 ? `${b} Б` : b < 1_048_576 ? `${(b / 1024).toFixed(1)} КБ` : `${(b / 1_048_576).toFixed(1)} МБ`)

export function Preview({ path, version }: { path: string; version: number }) {
  const [kind, mime] = typeOf(path)
  const [data, setData] = useState<{ bytes: ArrayBuffer; url: string } | null>(null)
  const [error, setError] = useState('')
  const [zoom, setZoom] = useState(0) // 0 — вписать в окно
  const [info, setInfo] = useState('')
  const [natural, setNatural] = useState(0)

  useEffect(() => {
    let url = ''
    let cancelled = false
    setError('')
    api.readBytes(path).then(
      (bytes) => {
        if (cancelled) return
        url = URL.createObjectURL(new Blob([bytes], { type: mime }))
        setData({ bytes, url })
      },
      (e) => !cancelled && setError(String(e)),
    )
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [path, mime, version])

  const zoomable = kind === 'image' || kind === 'svg' || kind === 'pdf'
  const step = (factor: number) => setZoom((z) => Math.min(8, Math.max(0.1, (z || 1) * factor)))

  return (
    <div className="preview">
      <div className="preview-bar">
        <span>{[info, data && sizeText(data.bytes.byteLength)].filter(Boolean).join(' · ')}</span>
        <span className="grow" />
        {zoomable && (
          <>
            <button className="b" aria-label="Уменьшить" onClick={() => step(1 / 1.25)}>−</button>
            <span>{zoom ? `${Math.round(zoom * 100)}%` : 'по окну'}</span>
            <button className="b" aria-label="Увеличить" onClick={() => step(1.25)}>+</button>
            <button className="b" onClick={() => setZoom(0)}>Вписать</button>
          </>
        )}
      </div>
      <div className="preview-body">
        {error && <p>{error}</p>}
        {!error && data && (kind === 'image' || kind === 'svg') && (
          <img
            src={data.url}
            alt={path}
            className={zoom ? '' : 'fit'}
            style={zoom ? { width: (natural || 300) * zoom } : kind === 'svg' ? { width: '60%' } : undefined}
            onLoad={(e) => {
              const img = e.currentTarget
              setNatural(img.naturalWidth)
              setInfo(kind === 'image' && img.naturalWidth ? `${img.naturalWidth} × ${img.naturalHeight}` : '')
            }}
            onError={() => setError('Этот формат картинки здесь не показывается. Откройте его через «Показать в Finder».')}
          />
        )}
        {!error && data && kind === 'pdf' && <Pdf bytes={data.bytes} zoom={zoom} onInfo={setInfo} onError={setError} />}
        {!error && data && kind === 'video' && <video src={data.url} controls onError={() => setError('Это видео здесь не проигрывается.')} />}
        {!error && data && kind === 'audio' && <audio src={data.url} controls />}
        {!error && data && kind === 'font' && <FontSample url={data.url} onError={setError} />}
      </div>
    </div>
  )
}

function Pdf({ bytes, zoom, onInfo, onError }: { bytes: ArrayBuffer; zoom: number; onInfo: (s: string) => void; onError: (s: string) => void }) {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    let close = () => {}
    void (async () => {
      try {
        const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')])
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default
        const task = pdfjs.getDocument({ data: bytes.slice(0), cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/' })
        close = () => void task.destroy()
        const doc = await task.promise
        if (cancelled) return
        const box = host.current!
        box.replaceChildren()
        onInfo(`страниц: ${doc.numPages}`)
        const width = box.parentElement!.clientWidth - 40
        const shown = Math.min(doc.numPages, 60)
        for (let i = 1; i <= shown; i++) {
          const page = await doc.getPage(i)
          if (cancelled) return
          const scale = zoom || Math.min(1.6, width / page.getViewport({ scale: 1 }).width)
          const viewport = page.getViewport({ scale })
          const ratio = window.devicePixelRatio || 1
          const canvas = document.createElement('canvas')
          canvas.width = viewport.width * ratio
          canvas.height = viewport.height * ratio
          canvas.style.width = `${viewport.width}px`
          canvas.style.height = `${viewport.height}px`
          box.append(canvas)
          await page.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] }).promise
        }
        if (shown < doc.numPages) onInfo(`показаны первые ${shown} страниц из ${doc.numPages}`)
      } catch (e) {
        if (!cancelled) onError(`Не получилось открыть PDF: ${e}`)
      }
    })()
    return () => {
      cancelled = true
      close()
    }
  }, [bytes, zoom, onInfo, onError])

  return <div className="pdf-pages" ref={host} />
}

function FontSample({ url, onError }: { url: string; onError: (s: string) => void }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const face = new FontFace('preview-font', `url(${url})`)
    face.load().then(
      () => {
        document.fonts.add(face)
        setReady(true)
      },
      () => onError('Не получилось загрузить шрифт.'),
    )
    return () => void document.fonts.delete(face)
  }, [url, onError])
  return (
    <div className="font-sample" style={{ fontFamily: ready ? 'preview-font' : undefined }}>
      АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЫЭЮЯ<br />абвгдеёжзийклмнопрстуфхцчшщыэюя<br />Әә Ғғ Ққ Ңң Өө Ұұ Үү Һһ Іі<br />
      ABCDEFGHIJKLMNOPQRSTUVWXYZ<br />abcdefghijklmnopqrstuvwxyz<br />0123456789 !?@#%&amp;*()
    </div>
  )
}
