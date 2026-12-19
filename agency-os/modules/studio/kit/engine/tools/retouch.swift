// retouch cut.png spec.json out.png   calms oily shine, creases and blotches on skin. Nails listed in the spec stay pixel for pixel.
// spec, in 1200-wide sheet units: {"nails":[[[x,y],...],...],"spots":[[x,y,r],...],"keep":0.4}   keep = share of skin detail that stays. "size": 1 for a hand that fills the sheet, 0.5 for one half as large
// "nails" is required, [] only for a picture with no nail, ring, prop or cloth in it: whatever is not listed is treated as skin.
// It prints "lines kept", the share of the skin's creases and pores left (1 = as photographed). Under 0.9 the skin reads
// as wax: the file is still written, but the run ends with code 3 and the picture is not finished (19 Dec 2026).
import AppKit
let a=CommandLine.arguments,c=CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(URL(fileURLWithPath:a[1]) as CFURL,nil)!,0,nil)!
let j=try! JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:a[2]))) as! [String:Any],W=c.width,H=c.height,k=Double(W)/1200,srgb=CGColorSpace(name:CGColorSpace.sRGB)!
let x=CGContext(data:nil,width:W,height:H,bitsPerComponent:8,bytesPerRow:W*4,space:srgb,bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
x.draw(c,in:CGRect(x:0,y:0,width:W,height:H));let d=x.data!.assumingMemoryBound(to:UInt8.self),N=W*H
func mask(_ draw:(CGContext)->Void,_ soft:Int)->[Float]{let m=CGContext(data:nil,width:W,height:H,bitsPerComponent:8,bytesPerRow:W,space:CGColorSpaceCreateDeviceGray(),bitmapInfo:0)!;m.setFillColor(gray:1,alpha:1);m.setStrokeColor(gray:1,alpha:1);m.translateBy(x:0,y:Double(H));m.scaleBy(x:k,y:-k);draw(m);let v=withExtendedLifetime(m){()->[Float] in let p=m.data!.assumingMemoryBound(to:UInt8.self);return (0..<N).map{Float(p[$0])/255}};return blur(v,soft)}
func blur(_ s:[Float],_ r:Int)->[Float]{if r<1{return s};var i=s,o=s;for _ in 0..<2{for y in 0..<H{var t:Float=0;for q in -r...r{t+=i[y*W+min(max(q,0),W-1)]};for v in 0..<W{o[y*W+v]=t/Float(2*r+1);t+=i[y*W+min(v+r+1,W-1)]-i[y*W+max(v-r,0)]}};for v in 0..<W{var t:Float=0;for q in -r...r{t+=o[min(max(q,0),H-1)*W+v]};for y in 0..<H{i[y*W+v]=t/Float(2*r+1);t+=o[min(y+r+1,H-1)*W+v]-o[max(y-r,0)*W+v]}}};return i}
guard let nails=j["nails"] as? [[[Double]]] else{print("list every nail, ring, prop and piece of cloth under \"nails\" first (an empty list only for bare skin)");exit(2)}
let spots=(j["spots"] as? [[Double]] ?? []),keep=Float(j["keep"] as? Double ?? 0.4),z=k*(j["size"] as? Double ?? 1)
let hard=mask({m in for n in nails{m.beginPath();m.addLines(between:n.map{CGPoint(x:$0[0],y:$0[1])});m.closePath();m.fillPath()}},0),edge=blur(hard,max(Int(4*z),1))
var I=[[Float]](repeating:[Float](repeating:0,count:N),count:3),S=[Float](repeating:0,count:N)
for i in 0..<N{let al=Float(d[i*4+3]);if al>0{for q in 0..<3{I[q][i]=min(Float(d[i*4+q])*255/al,255)}};S[i]=al>200&&hard[i]<0.5 ? 1:0}
let O=I
func low(_ r:Int)->[[Float]]{let w=blur(S,r);return I.map{ch in let b=blur((0..<N).map{ch[$0]*S[$0]},r);return (0..<N).map{w[$0]>0.02 ? b[$0]/w[$0]:ch[$0]}}}
let lum={(p:[[Float]],i:Int)->Float in 0.3*p[0][i]+0.59*p[1][i]+0.11*p[2][i]}
// small marks: fill from the skin around them
let sm=mask({m in for s in spots{m.fillEllipse(in:CGRect(x:s[0]-s[2],y:s[1]-s[2],width:2*s[2],height:2*s[2]))}},Int(3*k))
if !spots.isEmpty{let was=S;for i in 0..<N where sm[i]>0.05{S[i]=0};let b=low(Int(10*k));S=was;for i in 0..<N{for q in 0..<3{I[q][i]+=(b[q][i]-I[q][i])*min(sm[i]*1.6,1)}}}
// oily shine: ease only real glints, well above the tone around them, part of the way down; pulling every bright
// point down flattened the skin's own grain into wax and took the gloss off unlisted nails (19 Dec 2026)
for (r,t) in [(26,Float(16))]{let b=low(max(Int(Double(r)*z),1));for i in 0..<N where S[i]>0{let e=lum(I,i)-lum(b,i);if e>t{let f=(t+(e-t)*0.6)/e;for q in 0..<3{I[q][i]=b[q][i]+(I[q][i]-b[q][i])*f}}}}
let T=I,fine=low(Int(2*k))   // real skin grain, kept for the end
// darker knuckles: lift them a third of the way to the tone around them, leave the deep line between fingers
do{let n=low(max(Int(12*z),1)),w=low(max(Int(38*z),2));for i in 0..<N where S[i]>0{let e=lum(w,i)-lum(n,i);if e>0{let up=min(e,18)*0.36*max(0,1-max(0,e-18)/18);for q in 0..<3{I[q][i]+=up}}}}
// creases and blotches: edge-keeping smoothing, so the line between two fingers stays
for (r,sg) in [(max(Int(13*z),2),Float(26)),(max(Int(7*z),2),Float(18))]{let src=I;var out=I;let L=(0..<N).map{lum(src,$0)},st=max(r/7,1)
 let lock=NSLock()
 DispatchQueue.concurrentPerform(iterations:H){y in var row=[[Float]](repeating:[Float](repeating:0,count:W),count:3)
  for v in 0..<W{let i=y*W+v;if S[i]==0{for q in 0..<3{row[q][v]=src[q][i]};continue};var s0=src[0][i],s1=src[1][i],s2=src[2][i],w:Float=1
   for dy in stride(from:-r,through:r,by:st){let yy=y+dy;if yy<0||yy>=H{continue};for dx in stride(from:-r,through:r,by:st){let xx=v+dx;if xx<0||xx>=W||dx*dx+dy*dy>r*r{continue};let n=yy*W+xx;if S[n]==0{continue};let g=(L[n]-L[i])/sg,u=exp(-g*g*0.5);s0+=src[0][n]*u;s1+=src[1][n]*u;s2+=src[2][n]*u;w+=u}}
   row[0][v]=s0/w;row[1][v]=s1/w;row[2][v]=s2/w}
  lock.lock();for q in 0..<3{for v in 0..<W{out[q][y*W+v]=row[q][v]}};lock.unlock()}
 for i in 0..<N where S[i]>0{for q in 0..<3{I[q][i]=out[q][i]+(src[q][i]-out[q][i])*keep}}}
for i in 0..<N where S[i]>0{for q in 0..<3{let g=T[q][i]-fine[q][i];I[q][i]+=min(max(g,-9),5)*0.55}}
// lines kept: the band of creases and pores, between 2 and 12 sheet px, after against before, on skin only
var kept:Double=1
do{let r=max(Int(2*k),1),R=max(Int(12*k),2),lb=(0..<N).map{lum(O,$0)},la=(0..<N).map{lum(I,$0)},b1=blur(lb,r),b2=blur(lb,R),a1=blur(la,r),a2=blur(la,R);var eb:Double=0,ea:Double=0
 for i in 0..<N where S[i]>0{let x=Double(b1[i]-b2[i]),y=Double(a1[i]-a2[i]);eb+=x*x;ea+=y*y}
 if eb>0{kept=(ea/eb).squareRoot()}}
print(String(format:"lines kept %.2f",kept))
for i in 0..<N{let al=Float(d[i*4+3])/255;if al==0{continue};let m=1-min(edge[i]*2,1);if m<=0{continue};for q in 0..<3{let v=O[q][i]+(I[q][i]-O[q][i])*m;d[i*4+q]=UInt8(min(max(v*al,0),al*255))}}
let o=CGImageDestinationCreateWithURL(URL(fileURLWithPath:a[3]) as CFURL,"public.png" as CFString,1,nil)!;CGImageDestinationAddImage(o,x.makeImage()!,nil);if !CGImageDestinationFinalize(o){print("not written");exit(1)}
if kept<0.9{print("WAXY: the skin lost its lines; raise keep, list fewer spots, or leave the skin as photographed");exit(3)}
