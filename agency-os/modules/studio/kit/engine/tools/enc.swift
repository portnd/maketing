import AVFoundation
import AppKit
let a=CommandLine.arguments // dir hold out
let fs=try! FileManager.default.contentsOfDirectory(atPath:a[1]).filter{$0.hasSuffix(".png")}.sorted(), hold=Int(a[2])!
let out=URL(fileURLWithPath:a[3]); try? FileManager.default.removeItem(at:out)
let wr=try! AVAssetWriter(outputURL:out,fileType:.mp4)
let inp=AVAssetWriterInput(mediaType:.video,outputSettings:[AVVideoCodecKey:AVVideoCodecType.h264,AVVideoWidthKey:1080,AVVideoHeightKey:1920,AVVideoColorPropertiesKey:[AVVideoColorPrimariesKey:AVVideoColorPrimaries_ITU_R_709_2,AVVideoTransferFunctionKey:AVVideoTransferFunction_ITU_R_709_2,AVVideoYCbCrMatrixKey:AVVideoYCbCrMatrix_ITU_R_709_2],AVVideoCompressionPropertiesKey:[AVVideoAverageBitRateKey:16_000_000,AVVideoProfileLevelKey:AVVideoProfileLevelH264HighAutoLevel]])
let ad=AVAssetWriterInputPixelBufferAdaptor(assetWriterInput:inp,sourcePixelBufferAttributes:[kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32BGRA,kCVPixelBufferWidthKey as String:1080,kCVPixelBufferHeightKey as String:1920])
wr.add(inp); wr.startWriting(); wr.startSession(atSourceTime:.zero)
let ci=CIContext(), cs=CGColorSpace(name:CGColorSpace.itur_709)!; var f=0
for n in fs{ autoreleasepool{ let im=CIImage(contentsOf:URL(fileURLWithPath:a[1]+"/"+n))!
 var pb:CVPixelBuffer?; CVPixelBufferPoolCreatePixelBuffer(nil,ad.pixelBufferPool!,&pb); ci.render(im,to:pb!,bounds:CGRect(x:0,y:0,width:1080,height:1920),colorSpace:cs)
 for _ in 0..<hold{ while !inp.isReadyForMoreMediaData{usleep(2000)}; ad.append(pb!,withPresentationTime:CMTime(value:CMTimeValue(f),timescale:30)); f+=1 }}}
inp.markAsFinished(); let s=DispatchSemaphore(value:0); wr.finishWriting{s.signal()}; s.wait(); print("frames",f,wr.status.rawValue)
