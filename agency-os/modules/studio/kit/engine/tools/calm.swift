// calm in.jpg out.png amount tx,ty,tw,th x,y x,y x,y ...   eases red patches on skin inside a shape, for a whole photograph (retouch is for cut-outs)
// The target colour is the same person's own calmer skin, measured in the box tx,ty,tw,th. Brightness and texture stay. Units: 1200 wide.
import AppKit
let a = CommandLine.arguments
let c0 = CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(URL(fileURLWithPath: a[1]) as CFURL, nil)!, 0, nil)!, W = c0.width, H = c0.height, k = Double(W) / 1200
let x = CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
x.draw(c0, in: CGRect(x: 0, y: 0, width: W, height: H))
let d = x.data!.assumingMemoryBound(to: UInt8.self), amount = Double(a[3])!
let t = a[4].split(separator: ",").map { Int(Double($0)! * k) }, p = a[5...].map { $0.split(separator: ",").map { Double($0)! * k } }
func lum(_ r: Double, _ g: Double, _ b: Double) -> Double { 0.299 * r + 0.587 * g + 0.114 * b }
var u: [Double] = [], v: [Double] = []
for y in t[1]..<t[1] + t[3] { for q in t[0]..<t[0] + t[2] { let n = (y * W + q) * 4, r = Double(d[n]), g = Double(d[n + 1]), b = Double(d[n + 2]), l = lum(r, g, b); u.append((r - l) / l); v.append((b - l) / l) } }
u.sort(); v.sort(); let tu = u[u.count / 2], tv = v[v.count / 2]
for y in 0..<H { for q in 0..<W {
  let fx = Double(q), fy = Double(y); var on = false, j = p.count - 1, near = 1e9
  for i in 0..<p.count {
    if (p[i][1] > fy) != (p[j][1] > fy), fx < (p[j][0] - p[i][0]) * (fy - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0] { on.toggle() }
    let dx = p[j][0] - p[i][0], dy = p[j][1] - p[i][1], s = min(max(((fx - p[i][0]) * dx + (fy - p[i][1]) * dy) / (dx * dx + dy * dy), 0), 1)
    near = min(near, hypot(fx - p[i][0] - s * dx, fy - p[i][1] - s * dy)); j = i }
  if !on { continue }
  let n = (y * W + q) * 4, r = Double(d[n]), g = Double(d[n + 1]), b = Double(d[n + 2]), l = max(lum(r, g, b), 1), cu = (r - l) / l, cv = (b - l) / l
  // only skin that is redder than the target, softly; gloves and paper have no red in them
  let w = amount * min(max((cu - tu) / 0.05, 0), 1) * min(near / (14 * k), 1)
  if w <= 0 { continue }
  let nu = cu + (tu - cu) * w, nv = cv + (tv - cv) * w, nr = l * (1 + nu), nb = l * (1 + nv), ng = (l - 0.299 * nr - 0.114 * nb) / 0.587
  d[n] = UInt8(min(max(nr, 0), 255)); d[n + 1] = UInt8(min(max(ng, 0), 255)); d[n + 2] = UInt8(min(max(nb, 0), 255))
} }
let o = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[2]) as CFURL, "public.png" as CFString, 1, nil)!
CGImageDestinationAddImage(o, x.makeImage()!, nil); CGImageDestinationFinalize(o)
