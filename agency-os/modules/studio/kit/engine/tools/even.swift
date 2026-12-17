// even in.jpg out.png spec.json   evens patchy skin in a whole photograph: colour and broad brightness move toward the same person's own calm skin.
// spec, 1200-wide units: {"areas":[{"shape":[[x,y],...],"like":[x,y,w,h],"amount":0.8,"reach":45}]}   Texture finer than `reach` stays. Only skin-coloured pixels change.
import AppKit
let a = CommandLine.arguments, c = CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(URL(fileURLWithPath: a[1]) as CFURL, nil)!, 0, nil)!, W = c.width, H = c.height, N = W * H, k = Double(W) / 1200
let srgb = CGColorSpace(name: CGColorSpace.sRGB)!, x = CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W * 4, space: srgb, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
x.draw(c, in: CGRect(x: 0, y: 0, width: W, height: H)); let d = x.data!.assumingMemoryBound(to: UInt8.self)
let spec = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: a[3]))) as! [String: Any]
func blur(_ s: [Float], _ r: Int) -> [Float] { if r < 1 { return s }; var i = s, o = s
  for _ in 0..<2 { for y in 0..<H { var t: Float = 0; for q in -r...r { t += i[y * W + min(max(q, 0), W - 1)] }; for v in 0..<W { o[y * W + v] = t / Float(2 * r + 1); t += i[y * W + min(v + r + 1, W - 1)] - i[y * W + max(v - r, 0)] } }
    for v in 0..<W { var t: Float = 0; for q in -r...r { t += o[min(max(q, 0), H - 1) * W + v] }; for y in 0..<H { i[y * W + v] = t / Float(2 * r + 1); t += o[min(y + r + 1, H - 1) * W + v] - o[max(y - r, 0) * W + v] } } }; return i }
for e in spec["areas"] as! [[String: Any]] {
  var ch = (0..<3).map { q in (0..<N).map { Float(d[$0 * 4 + q]) } }
  let m = CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!; m.setFillColor(gray: 1, alpha: 1); m.translateBy(x: 0, y: Double(H)); m.scaleBy(x: k, y: -k)
  m.addLines(between: (e["shape"] as! [[Double]]).map { CGPoint(x: $0[0], y: $0[1]) }); m.closePath(); m.fillPath()
  let p = m.data!.assumingMemoryBound(to: UInt8.self), inside = (0..<N).map { Float(p[$0]) / 255 }
  // skin: clearly warmer than grey, and not in deep shadow
  let skin = (0..<N).map { i -> Float in let r = ch[0][i], g = ch[1][i], b = ch[2][i]; return r > 70 && r > g * 1.1 && r > b * 1.12 ? 1 : 0 }, near = blur(skin, Int(3 * k)), far = blur(inside, Int(14 * k)), soft = (0..<N).map { max(0, near[$0] - 0.55) / 0.45 * far[$0] }
  let t = (e["like"] as! [Double]).map { Int($0 * k) }; var want: [Float] = [0, 0, 0], n: Float = 0
  for y in t[1]..<t[1] + t[3] { for v in t[0]..<t[0] + t[2] { n += 1; for q in 0..<3 { want[q] += ch[q][y * W + v] } } }; want = want.map { $0 / n }
  let reach = Int((e["reach"] as? Double ?? 45) * k), amount = Float(e["amount"] as? Double ?? 0.8), sum = blur(skin, reach)
  for q in 0..<3 { let low = blur((0..<N).map { ch[q][$0] * skin[$0] }, reach); for i in 0..<N where soft[i] > 0.01 && sum[i] > 0.02 { let own = low[i] / sum[i]; ch[q][i] *= 1 + amount * soft[i] * (min(max(want[q] / own, 0.7), 1.5) - 1) } }
  for q in 0..<3 { for i in 0..<N { d[i * 4 + q] = UInt8(min(max(ch[q][i], 0), 255)) } }
}
let o = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[2]) as CFURL, "public.png" as CFString, 1, nil)!; CGImageDestinationAddImage(o, x.makeImage()!, nil); CGImageDestinationFinalize(o)
