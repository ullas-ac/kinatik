/**
 * Official Kinatik square-to-circle ribbon brand mark loaded from bundled raster assets.
 */
export function BrandLogo({ size = 22 }: { size?: number }) {
  return (
    <img
      src="/kinatik-logo-64.png"
      alt="Kinatik"
      width={size}
      height={size}
      className="rounded-[6px] object-cover shadow-sm shrink-0 select-none"
    />
  );
}
