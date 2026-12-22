// The Zest mark: a thick Z with a leaf growing out of its corner, on zest yellow. The site's icons
// (client/public/icon.svg and the PNGs next to it) are the same drawing.

export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="15" fill="#ffd43b" />
      <path d="M13 17h23c-1 4 1 8 6 9L28.5 40H51v11H13v-9L29 28H13Z" fill="#1d2413" />
      <path d="M40 21.5C39 12 45.5 6.5 57 7 58 18.5 51 24 40 21.5Z" fill="#17a35b" />
    </svg>
  );
}

/** The mark and the name, for headers. */
export const Brand = ({ size = 26 }: { size?: number }) => (
  <>
    <Mark size={size} />
    <span className="brand-name">Zest Studio</span>
  </>
);
