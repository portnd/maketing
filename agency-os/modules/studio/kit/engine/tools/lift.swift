import Vision
import AppKit
import CoreImage
let a=CommandLine.arguments
let h=VNImageRequestHandler(url:URL(fileURLWithPath:a[1])); let r=VNGenerateForegroundInstanceMaskRequest(); try! h.perform([r])
let o=r.results!.first!; print(a[1],"instances",o.allInstances.count)
let b=try! o.generateMaskedImage(ofInstances:o.allInstances,from:h,croppedToInstancesExtent:false)
let ci=CIImage(cvPixelBuffer:b); let c=CIContext()
try! c.writePNGRepresentation(of:ci,to:URL(fileURLWithPath:a[2]),format:.RGBA8,colorSpace:CGColorSpace(name:CGColorSpace.sRGB)!)
