// rekey original.jpg cut.png out.png x,y,w,h,core|open ...   cuts an edge again from the photograph by its distance from the old plain background
// Boxes in 1200-wide units. core: the inside stays as it was. open: gaps inside are cleared too (between fingers).
import AppKit
let a=CommandLine.arguments
func load(_ p:String,_ W:Int,_ H:Int)->[UInt8]{let c=CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(URL(fileURLWithPath:p) as CFURL,nil)!,0,nil)!,x=CGContext(data:nil,width:W,height:H,bitsPerComponent:8,bytesPerRow:W*4,space:CGColorSpace(name:CGColorSpace.sRGB)!,bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!;x.interpolationQuality = .high;x.draw(c,in:CGRect(x:0,y:0,width:W,height:H));return Array(UnsafeBufferPointer(start:x.data!.assumingMemoryBound(to:UInt8.self),count:W*H*4))}
let c0=CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(URL(fileURLWithPath:a[2]) as CFURL,nil)!,0,nil)!,W=c0.width,H=c0.height,k=Double(W)/1200
let o=load(a[1],W,H);var d=load(a[2],W,H)
for q in a[4...]{let f=q.split(separator:","),b=f[0..<4].map{Int(Double($0)!*k)},x0=max(b[0],0),y0=max(b[1],0),x1=min(b[0]+b[2],W),y1=min(b[1]+b[3],H),core=f[4]=="core",old=d
 let m0=Int(150*k),gx=max(x0-m0,0),gy=max(y0-m0,0),cell=Int(40*k),gw=(min(x1+m0,W)-gx)/cell+1,gh=(min(y1+m0,H)-gy)/cell+1;var g=[[Float]?](repeating:nil,count:gw*gh),all:[[Float]]=[]
 // the old background, measured cell by cell where the cut is empty
 for j in 0..<gh{for i in 0..<gw{var v:[[Float]]=[[],[],[]];for y in stride(from:gy+j*cell,to:min(gy+(j+1)*cell,H),by:3){for x in stride(from:gx+i*cell,to:min(gx+(i+1)*cell,W),by:3){let n=(y*W+x)*4;if old[n+3]<3{for c in 0..<3{v[c].append(Float(o[n+c]))}}}};if v[0].count>25{let m=v.map{$0.sorted()[$0.count/2]};g[j*gw+i]=m;all.append(m)}}}
 if all.isEmpty{print("no empty background in \(q)");exit(1)}
 func bg(_ x:Int,_ y:Int)->[Float]{var s:[Float]=[0,0,0],w:Float=0;for j in 0..<gh{for i in 0..<gw{if let m=g[j*gw+i]{let dx=Float(x-gx-i*cell-cell/2),dy=Float(y-gy-j*cell-cell/2),u=1/(dx*dx+dy*dy+900);let uu=u*u;for c in 0..<3{s[c]+=m[c]*uu};w+=uu}}};return s.map{$0/w}}
 let r=Int(9*k),lo:Float=core ? 26:34,hi:Float=core ? 95:110
 for y in y0..<y1{for x in x0..<x1{let n=(y*W+x)*4
  if core||true{var inn=true,out=true;for (dx,dy) in [(r,0),(-r,0),(0,r),(0,-r),(r*7/10,r*7/10),(-r*7/10,r*7/10),(r*7/10,-r*7/10),(-r*7/10,-r*7/10)]{let xx=min(max(x+dx,0),W-1),yy=min(max(y+dy,0),H-1),v=old[(yy*W+xx)*4+3];if v<250{inn=false};if v>5{out=false}};if inn&&old[n+3]>250&&core{continue};if out&&old[n+3]<5{continue}}
  let p=[Float(o[n]),Float(o[n+1]),Float(o[n+2])],m=bg(x,y),e=sqrt(pow(p[0]-m[0],2)+pow(p[1]-m[1],2)+pow(p[2]-m[2],2));var t=min(max((e-lo)/(hi-lo),0),1);t=t*t*(3-2*t)
  for c in 0..<3{let v=t>0.02 ? min(max((p[c]-(1-t)*m[c])/t,0),255):0;d[n+c]=UInt8(v*t)};d[n+3]=UInt8(t*255)}}}
d.withUnsafeMutableBytes{p in let x=CGContext(data:p.baseAddress,width:W,height:H,bitsPerComponent:8,bytesPerRow:W*4,space:CGColorSpace(name:CGColorSpace.sRGB)!,bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!;let u=CGImageDestinationCreateWithURL(URL(fileURLWithPath:a[3]) as CFURL,"public.png" as CFString,1,nil)!;CGImageDestinationAddImage(u,x.makeImage()!,nil);CGImageDestinationFinalize(u)}
