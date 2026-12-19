// face a.jpg ...  -> where a face is (never who), on a 1200-wide sheet, so no word is laid over it
import Vision
import AppKit
for p in CommandLine.arguments.dropFirst(){guard let i=NSImage(contentsOfFile:p)?.cgImage(forProposedRect:nil,context:nil,hints:nil) else{continue}
let r=VNDetectFaceRectanglesRequest();try? VNImageRequestHandler(cgImage:i).perform([r]);let k=1200.0,h=k*Double(i.height)/Double(i.width)
let f=(r.results ?? []).max{$0.boundingBox.width<$1.boundingBox.width};let n=(p as NSString).lastPathComponent.replacingOccurrences(of:".jpg",with:"")
if let b=f?.boundingBox{print(n,Int(b.minX*k),Int((1-b.maxY)*h),Int(b.maxX*k),Int((1-b.minY)*h))}else{print(n,"none")}}
