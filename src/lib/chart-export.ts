/**
 * Utilitário para baixar um <svg> renderizado (recharts) como PNG ou SVG.
 * Mantém filtros/agrupagem porque o SVG capturado reflete o estado atual.
 */
export function serializeSvg(svg: SVGSVGElement): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  if (!clone.getAttribute("xmlns")) {
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }
  return new XMLSerializer().serializeToString(clone);
}

export function downloadSvg(filename: string, svg: SVGSVGElement) {
  const src = serializeSvg(svg);
  const blob = new Blob([src], { type: "image/svg+xml;charset=utf-8" });
  triggerDownload(filename, blob);
}

export async function downloadPngFromSvg(
  filename: string,
  svg: SVGSVGElement,
  scale = 2,
): Promise<void> {
  const src = serializeSvg(svg);
  const rect = svg.getBoundingClientRect();
  const w = Math.max(1, Math.round((rect.width || svg.clientWidth || 800) * scale));
  const h = Math.max(1, Math.round((rect.height || svg.clientHeight || 300) * scale));

  const url = URL.createObjectURL(new Blob([src], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Falha ao renderizar imagem"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas indisponível");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png"),
    );
    if (!blob) throw new Error("Falha ao gerar PNG");
    triggerDownload(filename, blob);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Opções de conversão SVG → PNG.
 *  - `scale`: multiplicador simples (1x, 2x, 3x, 4x). Ignorado se `dpi` estiver definido.
 *  - `dpi`: densidade alvo em pontos por polegada. Assume base 96 DPI (SVG default).
 *  - `maxBytes`: se definido, reduz escala progressivamente até caber no limite.
 *  - `onProgress`: recebe fases de execução para UIs com barra de progresso.
 */
export type PngRenderOptions = {
  scale?: number;
  dpi?: number;
  maxBytes?: number;
  onProgress?: (phase: "rendering" | "encoding" | "resizing" | "done", detail?: { bytes?: number; scale?: number }) => void;
};

/**
 * Converte uma string SVG em PNG Blob. Suporta `scale` OU `dpi` (base 96),
 * mais um limite opcional de bytes (`maxBytes`) que dispara reduções graduais
 * de escala mantendo a nitidez máxima possível dentro do limite.
 */
export async function svgStringToPngBlob(svgSource: string, opts: number | PngRenderOptions = 2): Promise<Blob> {
  const options: PngRenderOptions = typeof opts === "number" ? { scale: opts } : opts;
  const dpiScale = options.dpi ? options.dpi / 96 : undefined;
  let scale = Math.max(0.25, Math.min(8, dpiScale ?? options.scale ?? 2));

  const match = svgSource.match(/<svg[^>]*\swidth="(\d+(?:\.\d+)?)"[^>]*\sheight="(\d+(?:\.\d+)?)"/);
  const baseW = match ? Number(match[1]) : 800;
  const baseH = match ? Number(match[2]) : 300;

  const url = URL.createObjectURL(new Blob([svgSource], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Falha ao renderizar imagem"));
      img.src = url;
    });

    const encode = async (s: number): Promise<Blob> => {
      options.onProgress?.("rendering", { scale: s });
      const w = Math.max(1, Math.round(baseW * s));
      const h = Math.max(1, Math.round(baseH * s));
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas indisponível");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      options.onProgress?.("encoding", { scale: s });
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/png"),
      );
      if (!blob) throw new Error("Falha ao gerar PNG");
      return blob;
    };

    let blob = await encode(scale);
    // Reduz escala se estourar maxBytes (mínimo 0.5x).
    while (options.maxBytes && blob.size > options.maxBytes && scale > 0.5) {
      const nextScale = Math.max(0.5, scale * 0.8);
      options.onProgress?.("resizing", { bytes: blob.size, scale: nextScale });
      scale = nextScale;
      blob = await encode(scale);
    }
    options.onProgress?.("done", { bytes: blob.size, scale });
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}



function triggerDownload(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
