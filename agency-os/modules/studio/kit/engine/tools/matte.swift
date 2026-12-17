// matte original.jpg cut.png out.png x,y,w,h,mode,in,out ...
// Cuts an edge again from the photograph, in one piece: how much of each pixel is old background, and the true colour without it.
// Boxes and distances in 1200-wide units. Modes:
//   hard  clothes, skin, props: a narrow band around the outline
//   hair  a wide band, judged against the dark of the hair, so loose strands come back
//   open  everything in the box that looks like the old background goes (earring hoops, loops of cord)
//   smooth  takes the ripple out of an outline (in = radius). fill:x,y;x,y;... puts the photograph back inside a shape
import AppKit
let a = CommandLine.arguments
let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!, info = CGImageAlphaInfo.premultipliedLast.rawValue
func image(_ p: String) -> CGImage { CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(URL(fileURLWithPath: p) as CFURL, nil)!, 0, nil)! }
func load(_ c: CGImage, _ W: Int, _ H: Int) -> [UInt8] {
  let x = CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W * 4, space: sRGB, bitmapInfo: info)!
  x.interpolationQuality = .high; x.draw(c, in: CGRect(x: 0, y: 0, width: W, height: H))
  return Array(UnsafeBufferPointer(start: x.data!.assumingMemoryBound(to: UInt8.self), count: W * H * 4))
}
let cut = image(a[2]), W = cut.width, H = cut.height, k = Float(W) / 1200
let o = load(image(a[1]), W, H); var d = load(cut, W, H)
let inside = (0..<W * H).map { d[$0 * 4 + 3] >= 128 }

// distance to the outline, chamfer 3-4
func distance(_ v: Bool) -> [Float] {
  var t = inside.map { $0 == v ? Float(1e6) : 0 }
  for y in 0..<H { for x in 0..<W { let i = y * W + x; var m = t[i]
    if x > 0 { m = min(m, t[i - 1] + 1) }
    if y > 0 { m = min(m, t[i - W] + 1); if x > 0 { m = min(m, t[i - W - 1] + 1.35) }; if x < W - 1 { m = min(m, t[i - W + 1] + 1.35) } }
    t[i] = m } }
  for y in stride(from: H - 1, through: 0, by: -1) { for x in stride(from: W - 1, through: 0, by: -1) { let i = y * W + x; var m = t[i]
    if x < W - 1 { m = min(m, t[i + 1] + 1) }
    if y < H - 1 { m = min(m, t[i + W] + 1); if x > 0 { m = min(m, t[i + W - 1] + 1.35) }; if x < W - 1 { m = min(m, t[i + W + 1] + 1.35) } }
    t[i] = m } }
  return t
}
let din = distance(true), dout = distance(false)

// spread known colours smoothly over the unknown ones (push-pull)
func spread(_ weight: (Int) -> Float) -> [SIMD4<Float>] {
  var levels: [(Int, Int, [SIMD4<Float>])] = []
  var w = W, h = H
  var c = (0..<W * H).map { i -> SIMD4<Float> in let q = weight(i); return SIMD4(Float(o[i * 4]), Float(o[i * 4 + 1]), Float(o[i * 4 + 2]), 1) * q }
  levels.append((w, h, c))
  while w > 1 || h > 1 {
    let nw = (w + 1) / 2, nh = (h + 1) / 2; var n = [SIMD4<Float>](repeating: .zero, count: nw * nh)
    for y in 0..<h { for x in 0..<w { n[y / 2 * nw + x / 2] += c[y * w + x] } }
    for i in 0..<n.count where n[i].w > 1 { n[i] /= n[i].w }
    w = nw; h = nh; c = n; levels.append((w, h, c))
  }
  for l in stride(from: levels.count - 2, through: 0, by: -1) {
    let (cw, ch, up) = levels[l + 1], (fw, fh, _) = levels[l]
    for y in 0..<fh { for x in 0..<fw {
      let u = max(0, (Float(x) + 0.5) / 2 - 0.5), v = max(0, (Float(y) + 0.5) / 2 - 0.5)
      let x0 = min(Int(u), cw - 1), y0 = min(Int(v), ch - 1), x1 = min(x0 + 1, cw - 1), y1 = min(y0 + 1, ch - 1), p = u - Float(x0), q = v - Float(y0)
      var s = (up[y0 * cw + x0] * (1 - p) + up[y0 * cw + x1] * p) * (1 - q) + (up[y1 * cw + x0] * (1 - p) + up[y1 * cw + x1] * p) * q
      if s.w > 0 { s /= s.w }
      let i = y * fw + x, g = levels[l].2[i]
      levels[l].2[i] = g + s * (1 - min(g.w, 1))
    } }
  }
  return levels[0].2
}
func luma(_ i: Int) -> Float { 0.3 * Float(o[i * 4]) + 0.59 * Float(o[i * 4 + 1]) + 0.11 * Float(o[i * 4 + 2]) }
for box in a[4...] {
  if box.hasPrefix("fill:") { // put the photograph back inside a shape: fill:x,y;x,y;...
    let v = box.dropFirst(5).split(separator: ";").map { q -> (Float, Float) in let z = q.split(separator: ",").map { Float($0)! * k }; return (z[0], z[1]) }
    for y in max(0, Int(v.map { $0.1 }.min()!))..<min(H, Int(v.map { $0.1 }.max()!) + 1) { for x in max(0, Int(v.map { $0.0 }.min()!))..<min(W, Int(v.map { $0.0 }.max()!) + 1) {
      var on = false, j = v.count - 1
      for i in 0..<v.count { if (v[i].1 > Float(y)) != (v[j].1 > Float(y)), Float(x) < (v[j].0 - v[i].0) * (Float(y) - v[i].1) / (v[j].1 - v[i].1) + v[i].0 { on.toggle() }; j = i }
      if on { let n = (y * W + x) * 4; for c in 0..<4 { d[n + c] = o[n + c] } }
    } }
    continue
  }
  let f = box.split(separator: ",").map(String.init), b = f[0..<4].map { Int(Float($0)! * k) }, mode = f[4]
  let rin = Float(f[5])! * k, rout = Float(f[6])! * k
  if mode == "smooth" { // take the ripple out of an outline; only ever trims
    let r = Int(rin), old = d, x0 = max(b[0], r), x1 = min(b[0] + b[2], W - r), y0 = max(b[1], r), y1 = min(b[1] + b[3], H - r)
    for y in y0..<y1 { for x in x0..<x1 { let n = (y * W + x) * 4; if old[n + 3] == 0 || din[y * W + x] > rin * 2 { continue }
      var s: Float = 0, w: Float = 0
      for j in stride(from: -r, through: r, by: 2) { for i in stride(from: -r, through: r, by: 2) { let q = Float(i * i + j * j) / Float(r * r); if q > 1 { continue }; let g = exp(-2 * q); s += g * Float(old[((y + j) * W + x + i) * 4 + 3]); w += g } }
      let t = min(max((s / w / 255 - 0.5) / 0.14, 0), 1), was = Float(old[n + 3]) / 255, now = min(t, was)
      for c in 0..<3 { d[n + c] = UInt8(Float(old[n + c]) * now / was) }; d[n + 3] = UInt8(now * 255)
    } }
    continue
  }
  let B = spread { !inside[$0] && dout[$0] > rout ? 1 : 0 }
  let F = spread { inside[$0] && din[$0] > rin ? (mode == "hair" ? exp(-luma($0) / 18) + 1e-4 : 1) : 0 }
  for y in max(b[1], 0)..<min(b[1] + b[3], H) { for x in max(b[0], 0)..<min(b[0] + b[2], W) {
    let i = y * W + x, n = i * 4
    if mode != "open" && (inside[i] ? din[i] > rin : dout[i] > rout) { continue }
    let p = SIMD4<Float>(Float(o[n]), Float(o[n + 1]), Float(o[n + 2]), 0); var bg = B[i], fg = F[i]; bg.w = 0; fg.w = 0
    var t: Float
    if mode == "open" { let e = p - bg; t = ((e * e).sum().squareRoot() - 22) / 60 }
    else {
      let v = fg - bg, s = (v * v).sum(); if s < 900 { continue }
      t = ((p - bg) * v).sum() / s
      t = mode == "hair" ? (t - 0.15) / 0.58 : (t - 0.12) / 0.76
      // certain near the inner side, so nothing solid turns glassy
      if inside[i] { t += max(0, din[i] / rin - (mode == "hair" ? 0.55 : 0.4)) * 2 }
    }
    t = min(max(t, 0), 1)
    for c in 0..<3 { let q = t > 0.04 ? min(max((p[c] - (1 - t) * bg[c]) / t, 0), 255) : 0; d[n + c] = UInt8(q * t) }
    d[n + 3] = UInt8(t * 255)
  } }
}
d.withUnsafeMutableBytes { p in
  let x = CGContext(data: p.baseAddress, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W * 4, space: sRGB, bitmapInfo: info)!
  let u = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[3]) as CFURL, "public.png" as CFString, 1, nil)!
  CGImageDestinationAddImage(u, x.makeImage()!, nil); CGImageDestinationFinalize(u)
}
