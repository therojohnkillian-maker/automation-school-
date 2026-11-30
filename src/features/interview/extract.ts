/**
 * Reading a job post on the device. Nothing is uploaded anywhere.
 * - Text: used as it is.
 * - PDF: text layer read with pdf.js (scanned PDFs with no text layer fall back to OCR of each page).
 * - Photo / image: on-device OCR with tesseract.js, using files the app serves itself (public/ocr).
 */
export type Progress = (message: string, fraction?: number) => void;

export const OCR_BASE = `${import.meta.env.BASE_URL}ocr/`;
/** The OCR core build this device can run (picked the same way tesseract.js does). */
async function coreFile(): Promise<string> {
  const { simd, relaxedSimd } = await import('wasm-feature-detect');
  if (await relaxedSimd()) return 'tesseract-core-relaxedsimd-lstm.wasm.js';
  if (await simd()) return 'tesseract-core-simd-lstm.wasm.js';
  return 'tesseract-core-lstm.wasm.js';
}
async function ocrFiles(): Promise<string[]> {
  return ['worker.min.js', await coreFile(), 'eng.traineddata.gz'];
}
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

export function tidy(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function ocrImages(images: (Blob | HTMLCanvasElement)[], progress: Progress): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  progress('Starting text recognition on this device…', 0);
  const worker = await createWorker('eng', 1, {
    workerPath: `${OCR_BASE}worker.min.js`,
    corePath: `${OCR_BASE}${await coreFile()}`,
    langPath: OCR_BASE,
    gzip: true,
    workerBlobURL: false,
    logger: (m: { status: string; progress: number }) => {
      if (m.status === 'recognizing text') progress('Reading the text…', m.progress);
    },
  });
  try {
    const parts: string[] = [];
    for (let i = 0; i < images.length; i++) {
      if (images.length > 1) progress(`Reading page ${i + 1} of ${images.length}…`, i / images.length);
      const { data } = await worker.recognize(images[i]);
      parts.push(data.text);
    }
    return parts.join('\n\n');
  } finally {
    await worker.terminate();
  }
}

async function readPdf(file: Blob, progress: Progress): Promise<string> {
  progress('Opening the PDF…', 0);
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = Math.min(doc.numPages, 8);
  const texts: string[] = [];
  for (let n = 1; n <= pages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    let line = '';
    const lines: string[] = [];
    for (const item of content.items as { str?: string; hasEOL?: boolean }[]) {
      line += item.str ?? '';
      if (item.hasEOL) {
        lines.push(line);
        line = '';
      }
    }
    lines.push(line);
    texts.push(lines.join('\n'));
  }
  const text = tidy(texts.join('\n\n'));
  if (text.replace(/\s/g, '').length > 80) return text;
  // No text layer: a scanned PDF. Render the pages and read them with OCR.
  progress('This PDF is a scan. Reading it as pictures…', 0);
  const canvases: HTMLCanvasElement[] = [];
  for (let n = 1; n <= Math.min(pages, 4); n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise;
    canvases.push(canvas);
  }
  return tidy(await ocrImages(canvases, progress));
}

/** Reads a job post file. Throws an Error with a learner-friendly message. */
export async function readJobPostFile(file: File, progress: Progress): Promise<string> {
  if (file.size > MAX_FILE_BYTES) throw new Error('That file is larger than 15 MB. Try a smaller photo or a PDF.');
  const name = file.name.toLowerCase();
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) return readPdf(file, progress);
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/.test(name)) return tidy(await ocrImages([file], progress));
  if (file.type.startsWith('text/') || /\.(txt|md)$/.test(name)) return tidy(await file.text());
  throw new Error('Use a photo (JPG or PNG), a PDF, or a text file. Or paste the text instead.');
}

/** Fetch the OCR engine files once (about 7 MB) so photo reading works offline later. */
export async function prepareOcrOffline(progress: Progress): Promise<void> {
  const files = await ocrFiles();
  for (let i = 0; i < files.length; i++) {
    progress(`Downloading ${i + 1} of ${files.length}…`, i / files.length);
    const r = await fetch(`${OCR_BASE}${files[i]}`);
    if (!r.ok) throw new Error('Could not download the photo reader. Check the connection and try again.');
    await r.blob();
  }
  progress('Ready: photos can now be read offline on this device.', 1);
}

export async function ocrReadyOffline(): Promise<boolean> {
  if (!('caches' in window)) return false;
  try {
    const cache = await caches.open('ocr-engine');
    const hits = await Promise.all((await ocrFiles()).map((f) => cache.match(`${OCR_BASE}${f}`)));
    return hits.every(Boolean);
  } catch {
    return false;
  }
}
