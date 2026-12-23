/**
 * Helligkeit eines Logos mit durchsichtigem Grund (Regel 120): Ein dunkles Logo verschwindet im dunklen Design, ein
 * weisses im hellen; dann stellt das CSS (`data-tone`) eine ruhige Fläche dahinter. null = überall gut lesbar.
 */
export function logoTone(img: HTMLImageElement): 'dark' | 'light' | null {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 48;
    const x = c.getContext('2d')!;
    x.drawImage(img, 0, 0, 48, 48);
    const d = x.getImageData(0, 0, 48, 48).data;
    let sum = 0;
    let weight = 0;
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3]! / 255;
      sum += a * (0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!);
      weight += a;
    }
    // fast ganz deckend: das Logo bringt seinen eigenen Hintergrund mit
    if (!weight || weight > 48 * 48 * 0.95) return null;
    const mean = sum / weight;
    return mean < 95 ? 'dark' : mean > 205 ? 'light' : null;
  } catch {
    return null;
  }
}
