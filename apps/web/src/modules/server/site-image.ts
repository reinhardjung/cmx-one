/** längste Seite der Bilder für generierte Websites; grössere Fotos machen die Website nur langsam */
const MAX_PX = 2000;

/** Bild fürs Web verkleinern; neu gezeichnet, also ohne Aufnahmeort und andere Metadaten */
export async function webImage(file: File, maxBytes: number): Promise<File> {
  const bmp = await createImageBitmap(file).catch(() => {
    throw new Error(`„${file.name}“ lässt sich nicht lesen.`);
  });
  const scale = Math.min(1, MAX_PX / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  for (const q of [0.88, 0.75, 0.6]) {
    const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, file.type, q));
    // Browser ohne WebP-Ausgabe liefern PNG: der Typ des Ergebnisses zählt
    if (blob && blob.size <= maxBytes) return new File([blob], file.name, { type: blob.type });
  }
  throw new Error(`„${file.name}“ ist zu gross.`);
}
