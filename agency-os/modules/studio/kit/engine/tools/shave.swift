// shave in.png px [smooth]  -> rounds off a jagged edge (smooth, default 1), pulls it inwards by px, in place
import CoreImage
import AppKit
let a=CommandLine.arguments,u=URL(fileURLWithPath:a[1]),r=Double(a[2])!
let i=CIImage(contentsOf:u)!,x=CIContext()
let m=i.applyingFilter("CIColorMatrix",parameters:["inputRVector":CIVector(x:0,y:0,z:0,w:1),"inputGVector":CIVector(x:0,y:0,z:0,w:1),"inputBVector":CIVector(x:0,y:0,z:0,w:1),"inputAVector":CIVector(x:0,y:0,z:0,w:0),"inputBiasVector":CIVector(x:0,y:0,z:0,w:1)])
let q=a.count>3 ? Double(a[3])! : 1
let e=m.clampedToExtent().applyingFilter("CIMorphologyMinimum",parameters:["inputRadius":r]).applyingGaussianBlur(sigma:q).applyingFilter("CIColorMatrix",parameters:["inputRVector":CIVector(x:q>1 ? 3:1,y:0,z:0,w:0),"inputGVector":CIVector(x:0,y:q>1 ? 3:1,z:0,w:0),"inputBVector":CIVector(x:0,y:0,z:q>1 ? 3:1,w:0),"inputBiasVector":CIVector(x:q>1 ? -1:0,y:q>1 ? -1:0,z:q>1 ? -1:0,w:0)]).applyingFilter("CIColorClamp").cropped(to:i.extent)
let o=i.applyingFilter("CIBlendWithMask",parameters:["inputBackgroundImage":CIImage(color:.clear).cropped(to:i.extent),"inputMaskImage":e])
try! x.writePNGRepresentation(of:o,to:u,format:.RGBA8,colorSpace:CGColorSpace(name:CGColorSpace.sRGB)!)
