// clipcheck <clip.mp4>: measures what can be measured and prints JSON. Exit 0 = no hard fail, 1 = hard fail, 2 = unreadable.
import AVFoundation
import AppKit
import Vision
let args = CommandLine.arguments
guard args.count == 2, FileManager.default.fileExists(atPath: args[1]) else { print("usage: clipcheck <clip.mp4>"); exit(2) }
let asset = AVURLAsset(url: URL(fileURLWithPath: args[1]))
guard let v = asset.tracks(withMediaType: .video).first else { print("no video track"); exit(2) }
let dur = CMTimeGetSeconds(v.timeRange.duration), size = v.naturalSize.applying(v.preferredTransform)
let w = abs(size.width), h = abs(size.height)
let gen = AVAssetImageGenerator(asset: asset); gen.appliesPreferredTrackTransform = true
gen.requestedTimeToleranceBefore = .zero; gen.requestedTimeToleranceAfter = .zero
func frame(_ t: Double) -> CGImage? { try? gen.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil) }
let gw = 54, gh = 96
func small(_ c: CGImage) -> [UInt8] {
  var b = [UInt8](repeating: 0, count: gw*gh*4)
  b.withUnsafeMutableBytes { p in
    let x = CGContext(data: p.baseAddress, width: gw, height: gh, bitsPerComponent: 8, bytesPerRow: gw*4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    x.interpolationQuality = .medium; x.draw(c, in: CGRect(x: 0, y: 0, width: gw, height: gh)) }
  return b }
func diff(_ a: [UInt8], _ b: [UInt8]) -> Double { var s = 0; for i in 0..<a.count where i % 4 != 3 { s += abs(Int(a[i]) - Int(b[i])) }; return Double(s)/Double(gw*gh*3*255) }
func luma(_ a: [UInt8]) -> Double { var s = 0.0; for i in stride(from: 0, to: a.count, by: 4) { s += 0.2126*Double(a[i]) + 0.7152*Double(a[i+1]) + 0.0722*Double(a[i+2]) }; return s/Double(gw*gh*255) }
func flat(_ a: [UInt8]) -> Double { var n: [Int: Int] = [:]; for i in stride(from: 0, to: a.count, by: 4) { n[(Int(a[i])>>3)<<10 | (Int(a[i+1])>>3)<<5 | Int(a[i+2])>>3, default: 0] += 1 }; return Double(n.values.max()!)/Double(gw*gh) }
let dt = 0.1
var cuts: [Double] = [0], prev: [UInt8]? = nil, lum: [Double] = [], moves: [Double] = []
var t = 0.02
while t < dur - 0.02 { autoreleasepool { if let c = frame(t) { let s = small(c); lum.append(luma(s)); if let p = prev { let d = diff(p, s); if d > 0.12 { cuts.append(t) } else { moves.append(d) } }; prev = s } }; t += dt }
let ends = cuts.dropFirst() + [dur]
func r(_ x: Double, _ n: Double = 100) -> Double { (x*n).rounded()/n }
var shots: [[String: Any]] = [], withWords = 0, unsafe: [String] = [], minText = 1.0, flatShots = 0
for (a, b) in zip(cuts, ends) {
  guard let c = frame(a + (b-a)*0.7) else { continue }
  let q = VNRecognizeTextRequest(); q.recognitionLevel = .accurate; q.recognitionLanguages = ["th-TH", "en-US"]; q.usesLanguageCorrection = false
  try? VNImageRequestHandler(cgImage: c, options: [:]).perform([q])
  let found = (q.results ?? []).filter { $0.confidence > 0.4 && $0.boundingBox.width > 0.08 && $0.boundingBox.height > 0.012 }
  var words: [String] = []
  for o in found { let x = o.boundingBox; words.append(o.topCandidates(1).first?.string ?? ""); minText = min(minText, Double(x.height))
    if x.maxY > 0.89 || x.minY < 0.18 || x.minX < 0.04 || x.maxX > 0.96 { unsafe.append("\(r(a))s: \(words.last!)") } }
  if !words.isEmpty { withWords += 1 }
  let f = flat(small(c)); if f > 0.45 { flatShots += 1 }
  shots.append(["start": r(a), "seconds": r(b-a), "words": words, "flat_share": r(f)]) }
var audio: [String: Any] = ["present": false]
if let at = asset.tracks(withMediaType: .audio).first, let rd = try? AVAssetReader(asset: asset) {
  let o = AVAssetReaderTrackOutput(track: at, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false])
  rd.add(o); rd.startReading(); var sum = 0.0, n = 0.0, peak = 0.0
  while let sb = o.copyNextSampleBuffer(), let bb = CMSampleBufferGetDataBuffer(sb) { var d = Data(count: CMBlockBufferGetDataLength(bb)); let k = d.count
    d.withUnsafeMutableBytes { _ = CMBlockBufferCopyDataBytes(bb, atOffset: 0, dataLength: k, destination: $0.baseAddress!) }
    d.withUnsafeBytes { for s in $0.bindMemory(to: Int16.self) { let x = Double(s)/32768; sum += x*x; n += 1; peak = max(peak, abs(x)) } } }
  let rms = n > 0 ? (sum/n).squareRoot() : 0
  audio = ["present": true, "rms_db": r(20*log10(max(rms, 1e-6)), 10), "peak_db": r(20*log10(max(peak, 1e-6)), 10), "silent": rms < 0.001] }
let lens = shots.map { $0["seconds"] as! Double }, n = Double(max(shots.count, 1))
var fail: [String] = [], warn: [String] = []
if w < 1080 || h < 1080 { fail.append("smaller than 1080 px on a side: \(Int(w))x\(Int(h))") }
if dur < 5 || dur > 60 { warn.append("length \(r(dur)) s is outside 5-60 s") }
if let m = lum.min(), m < 0.03 { fail.append("black or nearly black frame") }
if Double(withWords)/n > 0.5 { fail.append("words in \(withWords) of \(shots.count) shots: reads as a slide show (limit: half, aim: a third)") }
if Double(flatShots)/n > 0.5 { fail.append("flat colour fills over 45% of the frame in \(flatShots) of \(shots.count) shots: looks like a template") }
if !unsafe.isEmpty { fail.append("words outside the safe zone: \(unsafe.joined(separator: "; "))") }
if minText < 0.0165 { fail.append("words under 32 px high on a 1920 px frame") }
if let l = lens.last, l < 2 { fail.append("last shot holds \(l) s, needs 2") }
if let a = audio["present"] as? Bool, a, let p = audio["peak_db"] as? Double, p > -0.3 { warn.append("audio may clip") }
if audio["present"] as! Bool { warn.append("has sound: name its source and licence, and have a person listen. Sound made by an AI video tool is a hard fail.") }
if lens.count > 2, let a = lens.max(), let b = lens.min(), a - b < 0.4 { warn.append("every shot has the same length: no rhythm") }
if let a = lens.first, a > 2.5 { warn.append("first cut comes late, at \(a) s") }
let out: [String: Any] = ["file": args[1], "seconds": r(dur), "size": "\(Int(w))x\(Int(h))", "fps": r(Double(v.nominalFrameRate)), "shots": shots, "audio": audio, "mean_brightness": r(lum.reduce(0, +)/Double(max(lum.count, 1))), "mean_motion": r(moves.reduce(0, +)/Double(max(moves.count, 1)), 10000), "hard_fails": fail, "warnings": warn]
print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .sortedKeys]), encoding: .utf8)!)
exit(fail.isEmpty ? 0 : 1)
