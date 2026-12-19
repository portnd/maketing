import AVFoundation
import AppKit
let a=CommandLine.arguments
let asset=AVURLAsset(url:URL(fileURLWithPath:a[1]))
let g=AVAssetImageGenerator(asset:asset); g.appliesPreferredTrackTransform=true
g.requestedTimeToleranceBefore = .zero; g.requestedTimeToleranceAfter = .zero
let d=CMTimeGetSeconds(asset.duration)
let v=asset.tracks(withMediaType:.video)[0]
print("dur",d,"size",v.naturalSize,"fps",v.nominalFrameRate,"audio",asset.tracks(withMediaType:.audio).count)
let step=Double(a[3])!, n=Int(d/step), cols=8, w=216, h=384
let rows=(n+cols-1)/cols
let rep=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:cols*w,pixelsHigh:rows*h,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
NSGraphicsContext.current=NSGraphicsContext(bitmapImageRep:rep)
for i in 0..<n { let t=Double(i)*step+0.05
 if let c=try? g.copyCGImage(at:CMTime(seconds:t,preferredTimescale:600),actualTime:nil){
  let r=NSRect(x:(i%cols)*w,y:(rows-1-i/cols)*h,width:w,height:h)
  NSImage(cgImage:c,size:r.size).draw(in:r)
  NSString(string:String(format:"%.1f",t)).draw(at:NSPoint(x:r.minX+6,y:r.maxY-26),withAttributes:[.font:NSFont.boldSystemFont(ofSize:18),.foregroundColor:NSColor.yellow,.backgroundColor:NSColor.black])
 }}
try! rep.representation(using:.jpeg,properties:[.compressionFactor:0.8])!.write(to:URL(fileURLWithPath:a[2]))
