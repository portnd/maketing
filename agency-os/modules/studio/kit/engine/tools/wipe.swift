// wipe in.png out.png x,y x,y x,y ...  -> clears a polygon (pixels of the picture, from its top left) out of a cut-out
import AppKit
let a=CommandLine.arguments,i=NSImage(contentsOfFile:a[1])!.cgImage(forProposedRect:nil,context:nil,hints:nil)!
let c=CGContext(data:nil,width:i.width,height:i.height,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpace(name:CGColorSpace.sRGB)!,bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
c.draw(i,in:CGRect(x:0,y:0,width:i.width,height:i.height))
let p=a.dropFirst(3).map{s->CGPoint in let q=s.split(separator:",").map{Double($0)!};return CGPoint(x:q[0],y:Double(i.height)-q[1])}
c.setBlendMode(.clear);c.beginPath();c.addLines(between:p);c.closePath();c.fillPath()
try! NSBitmapImageRep(cgImage:c.makeImage()!).representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:a[2]))
