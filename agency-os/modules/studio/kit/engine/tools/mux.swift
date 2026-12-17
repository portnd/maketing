import AVFoundation
// mux video.mp4 music.mp3 start out.mp4 [volume] : lay the track from `start` under the clip, soft end
let a=CommandLine.arguments, v=AVURLAsset(url:URL(fileURLWithPath:a[1])), m=AVURLAsset(url:URL(fileURLWithPath:a[2]),options:[AVURLAssetPreferPreciseDurationAndTimingKey:true])
let c=AVMutableComposition(), vt=v.tracks(withMediaType:.video)[0], mt=m.tracks(withMediaType:.audio)[0], d=vt.timeRange.duration
let cv=c.addMutableTrack(withMediaType:.video,preferredTrackID:1)!, ca=c.addMutableTrack(withMediaType:.audio,preferredTrackID:2)!
try! cv.insertTimeRange(vt.timeRange,of:vt,at:.zero)
try! ca.insertTimeRange(CMTimeRange(start:CMTime(seconds:Double(a[3])!,preferredTimescale:44100),duration:d),of:mt,at:.zero)
let g=a.count>5 ? Float(a[5])! : 0.85
let p=AVMutableAudioMixInputParameters(track:ca); p.setVolume(g,at:.zero)
p.setVolumeRamp(fromStartVolume:g,toEndVolume:0,timeRange:CMTimeRange(start:d-CMTime(seconds:1.1,preferredTimescale:600),duration:CMTime(seconds:1.1,preferredTimescale:600)))
let mix=AVMutableAudioMix(); mix.inputParameters=[p]
try? FileManager.default.removeItem(atPath:a[4])
let e=AVAssetExportSession(asset:c,presetName:AVAssetExportPresetHighestQuality)!; e.outputURL=URL(fileURLWithPath:a[4]); e.outputFileType = .mp4; e.audioMix=mix; e.shouldOptimizeForNetworkUse=true
let s=DispatchSemaphore(value:0); e.exportAsynchronously{s.signal()}; s.wait(); print(e.status.rawValue,e.error as Any,d.seconds)
