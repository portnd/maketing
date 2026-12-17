import Foundation
import ImageIO
import CoreGraphics
// alpha bounding box and photo edges the subject touches, in 1200-wide units
for p in CommandLine.arguments.dropFirst(){
 let i=CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(URL(fileURLWithPath:p) as CFURL,nil)!,0,nil)!
 let w=600,h=i.height*600/i.width; var d=[UInt8](repeating:0,count:w*h*4)
 let c=CGContext(data:&d,width:w,height:h,bitsPerComponent:8,bytesPerRow:w*4,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
 c.draw(i,in:CGRect(x:0,y:0,width:w,height:h))
 var x0=w,x1=0,y0=h,y1=0,L=0,R=0,T=0,B=0
 for y in 0..<h{for x in 0..<w where d[(y*w+x)*4+3]>128{x0=min(x0,x);x1=max(x1,x);y0=min(y0,y);y1=max(y1,y);if x<3{L+=1};if x>w-4{R+=1};if y<3{T+=1};if y>h-4{B+=1}}}
 let n=((p as NSString).lastPathComponent as NSString).replacingOccurrences(of:"_cut.png",with:"")
 print("\"\(n)\":{\"w\":1200,\"h\":\(h*2),\"box\":[\(x0*2),\(y0*2),\(x1*2),\(y1*2)],\"touches\":\"\((L>8 ? "L":"")+(R>8 ? "R":"")+(T>8 ? "T":"")+(B>8 ? "B":""))\"},")
}
