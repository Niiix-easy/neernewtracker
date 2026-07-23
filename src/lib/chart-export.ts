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
 * Converte uma string SVG em PNG Blob no fator `scale` desejado.
 * Útil para bundling em ZIP sem disparar download individual.
 */
export async function svgStringToPngBlob(svgSource: string, scale = 2): Promise<Blob> {
  const match = svgSource.match(/<svg[^>]*\swidth="(\d+(?:\.\d+)?)"[^>]*\sheight="(\d+(?:\.\d+)?)"/);
  const baseW = match ? Number(match[1]) : 800;
  const baseH = match ? Number(match[2]) : 300;
  const w = Math.max(1, Math.round(baseW * scale));
  const h = Math.max(1, Math.round(baseH * scale));
  const url = URL.createObjectURL(new Blob([svgSource], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Falha ao renderizar imagem"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas indisponível");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png"),
    );
    if (!blob) throw new Error("Falha ao gerar PNG");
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
