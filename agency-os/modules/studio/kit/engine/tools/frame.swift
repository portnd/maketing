// frame <clip> <prefix> <seconds>...: writes <prefix>-<seconds>.png, each frame at full size, exact to the frame.
import AVFoundation
import AppKit
let a = CommandLine.arguments
guard a.count >= 4 else { print("usage: frame <clip> <prefix> <seconds>..."); exit(2) }
let g = AVAssetImageGenerator(asset: AVURLAsset(url: URL(fileURLWithPath: a[1])))
g.requestedTimeToleranceBefore = .zero; g.requestedTimeToleranceAfter = .zero; g.appliesPreferredTrackTransform = true
for t in a[3...] {
  guard let s = Double(t) else { print("not a time: \(t)"); exit(2) }
  do {
    let im = try g.copyCGImage(at: CMTime(seconds: s, preferredTimescale: 600), actualTime: nil)
    let out = URL(fileURLWithPath: "\(a[2])-\(t).png")
    try NSBitmapImageRep(cgImage: im).representation(using: .png, properties: [:])!.write(to: out)
    print(out.path)
  } catch { print("no frame at \(t): \(error.localizedDescription)"); exit(1) }
}
