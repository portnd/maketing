// sheet <out.jpg> <columns> <cell width> <cell height> <picture>...: lays pictures side by side on one sheet,
// each fitted into its cell, so a new piece can sit beside reference/ or beside approved pieces.
import AppKit
let a = CommandLine.arguments
guard a.count >= 6, let cols = Int(a[2]), let cw = Int(a[3]), let ch = Int(a[4]), cols > 0, cw > 6, ch > 6 else {
  print("usage: sheet <out.jpg> <columns> <cell width> <cell height> <picture>..."); exit(2)
}
let f = Array(a[5...]), rows = (f.count + cols - 1) / cols
let ctx = CGContext(data: nil, width: cols * cw, height: rows * ch, bitsPerComponent: 8, bytesPerRow: 0,
  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.interpolationQuality = .high
ctx.setFillColor(CGColor(gray: 0.13, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: cols * cw, height: rows * ch))
for (i, p) in f.enumerated() {
  guard let im = NSImage(contentsOfFile: p)?.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    print("cannot read \(p)"); exit(1)
  }
  let k = min(Double(cw - 6) / Double(im.width), Double(ch - 6) / Double(im.height))
  let w = Double(im.width) * k, h = Double(im.height) * k
  ctx.draw(im, in: CGRect(x: Double((i % cols) * cw) + (Double(cw) - w) / 2,
    y: Double((rows - 1 - i / cols) * ch) + (Double(ch) - h) / 2, width: w, height: h))
}
try! NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .jpeg, properties: [.compressionFactor: 0.92])!
  .write(to: URL(fileURLWithPath: a[1]))
print(a[1])
