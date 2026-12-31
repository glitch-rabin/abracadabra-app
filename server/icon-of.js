// Saves the icon the Mac shows for an app as a PNG, the way the Finder and the Dock show it, but without the
// clear rim the Mac leaves around every icon: the icon's own shape goes right up to the edge of the picture,
// so it fills the place it is shown in.
// Run by the Mac's own script runner, so nothing has to be installed:
//   osascript -l JavaScript server/icon-of.js /Applications/Some.app OUT.png 128
// The last number is how many points a side the saved picture has.
ObjC.import("AppKit");

// In this bridge, a method without arguments is called by naming it, without brackets.

/** Draws `icon` into a new picture of `side` by `side`, in the rectangle given. */
function drawn(icon, side, x, y, width) {
  const out = $.NSImage.alloc.initWithSize($.NSMakeSize(side, side));
  out.lockFocus;
  icon.drawInRectFromRectOperationFraction($.NSMakeRect(x, y, width, width), $.NSZeroRect, $.NSCompositingOperationSourceOver, 1);
  out.unlockFocus;
  return $.NSBitmapImageRep.imageRepWithData(out.TIFFRepresentation);
}

/** How wide the clear rim around the icon's shape is, as a share of the whole picture (0.09 on today's Macs). */
function rim(picture) {
  const wide = picture.pixelsWide;
  const high = picture.pixelsHigh;
  const solid = (x, y) => {
    const colour = picture.colorAtXY(x, y);
    return !colour.isNil() && colour.alphaComponent > 0.5;
  };
  const first = (length, at) => {
    for (let step = 0; step < length / 2; step++) if (at(step)) return step;
    return length / 2;
  };
  const midX = Math.floor(wide / 2);
  const midY = Math.floor(high / 2);
  const rims = [first(wide, (step) => solid(step, midY)) / wide, first(wide, (step) => solid(wide - 1 - step, midY)) / wide, first(high, (step) => solid(midX, step)) / high, first(high, (step) => solid(midX, high - 1 - step)) / high];
  const least = Math.min.apply(null, rims);
  // An icon that is mostly clear in the middle is not a shape with a rim: leave it as it is.
  return least > 0.3 ? 0 : least;
}

function run(argv) {
  const [from, to, size = "128"] = argv;
  // Pictures are drawn at the screen's own scale: divide by it, so the saved one has `size` points a side on any Mac.
  const screen = $.NSScreen.mainScreen;
  const scale = screen.isNil() ? 1 : screen.backingScaleFactor;
  const side = Number(size) / scale;
  const icon = $.NSWorkspace.sharedWorkspace.iconForFile(from);
  const share = rim(drawn(icon, side, 0, 0, side));
  // Drawn larger by just the rim, and moved so that the rim falls outside the picture.
  const width = side / (1 - 2 * share);
  const picture = drawn(icon, side, -share * width, -share * width, width);
  const png = picture.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $());
  return png.writeToFileAtomically(to, true) ? `saved ${picture.pixelsWide} by ${picture.pixelsHigh}, rim ${Math.round(share * 1000) / 10} %` : "not saved";
}
