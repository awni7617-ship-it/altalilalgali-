/** True in the claude.ai artifact build (no server: storage, Claude and downloads go through the page runtime). */
declare const __ARTIFACT__: boolean;

/** A file bundled as a base64 string (see vite.config.ts). */
declare module '*?b64' {
  const data: string;
  export default data;
}
