declare const __CMX_VERSION__: string;
/** Vite: Datei als data:-URL einbetten (Schriften der Netzwerkdokumentation) */
declare module '*?inline' {
  const url: string;
  export default url;
}
/** Vite: Datei als Text einbetten (Anweisungen an Claude, CI-Dateien der Website-Vorlagen) */
declare module '*?raw' {
  const text: string;
  export default text;
}
