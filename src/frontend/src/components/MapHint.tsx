/** How a drawing is moved, for a mouse and for fingers (Round LM-C351), and what else there is to know of it. */
export function MapHint({ mouse, finger, more }: { mouse?: string; finger?: string; more?: string }) {
  const line = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" · ");
  return (
    <>
      <span className="with-mouse">{line("scroll to zoom", "drag to pan", more ?? mouse)}</span>
      <span className="with-finger">{line("two fingers move and zoom it", more ?? finger)}</span>
    </>
  );
}
